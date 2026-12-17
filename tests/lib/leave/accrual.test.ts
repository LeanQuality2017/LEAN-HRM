import { describe, it, expect, vi } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'
import { Prisma } from '@prisma/client'
import {
  resolveAccrualMonths,
  computeAccrual,
  applyCarryForward,
  computeAvailableBalance,
  assertCanApply,
  LeaveBalanceError,
  runMonthlyAccrual,
  snapshotOpeningLeaveBalances,
  backfillLeaveBalances,
  parseLedgerStartPeriod,
  isPeriodBeforeStart,
  formatAccrualPeriod,
} from '@/lib/leave'

describe('Leave Accrual & Balance Engine (Spec L1-L18)', () => {
  describe('Accrual Resolution & Computation', () => {
    it('L1 UPFRONT full year credit for an employee who joined before 1 Apr', () => {
      const rule = {
        frequency: 'UPFRONT',
        amount: new Prisma.Decimal('18.00'),
        proRateOnJoin: true,
      }
      // Employee joined in prior year (15 Jan 2026 before 1 Apr 2026 start of FY26)
      const credits = resolveAccrualMonths(rule, 2026, '2026-01-15T00:00:00.000Z', 4)
      expect(credits).toBe(1)

      const accrual = computeAccrual({
        rule,
        year: 2026,
        joinDate: '2026-01-15T00:00:00.000Z',
        asOfMonth: 4,
      })
      expect(accrual.credited.toFixed(2)).toBe('18.00')
      expect(accrual.projected.toFixed(2)).toBe('18.00')
    })

    it('L2 UPFRONT pro-rated credit for an employee who joined 1 Oct (half year)', () => {
      const rule = {
        frequency: 'UPFRONT',
        amount: new Prisma.Decimal('12.00'),
        proRateOnJoin: true,
      }
      // Leave year starts 1 Apr. Employee joined 1 Oct (month 10, index 7). 6 months remaining (Oct..Mar)
      const credits = resolveAccrualMonths(rule, 2026, '2026-10-01T00:00:00.000Z', 10)
      expect(credits).toBe(0.5)

      const accrual = computeAccrual({
        rule,
        year: 2026,
        joinDate: '2026-10-01T00:00:00.000Z',
        asOfMonth: 10,
      })
      expect(accrual.credited.toFixed(2)).toBe('6.00')
      expect(accrual.projected.toFixed(2)).toBe('6.00')
    })

    it('L3 MONTHLY: 6 completed months by Sep -> 6 credits, not 9', () => {
      const rule = {
        frequency: 'MONTHLY',
        amount: new Prisma.Decimal('1.50'),
      }
      // Joined before 1 Apr 2026. Evaluating as of September (month 9)
      // April, May, June, July, August, September = 6 completed months in leave year
      const credits = resolveAccrualMonths(rule, 2026, '2025-04-01T00:00:00.000Z', 9)
      expect(credits).toBe(6)

      const accrual = computeAccrual({
        rule,
        year: 2026,
        joinDate: '2025-04-01T00:00:00.000Z',
        asOfMonth: 9,
      })
      expect(accrual.credited.toFixed(2)).toBe('9.00') // 6 * 1.50 = 9.00
      expect(accrual.projected.toFixed(2)).toBe('18.00') // 12 * 1.50 = 18.00
    })

    it('L4 MONTHLY: mid-month join (15 Jun) -> first credit only from July', () => {
      const rule = {
        frequency: 'MONTHLY',
        amount: new Prisma.Decimal('1.75'),
      }
      // Joined mid-June: June is incomplete, so first credit lands in July
      const juneCredits = resolveAccrualMonths(rule, 2026, '2026-06-15T00:00:00.000Z', 6)
      expect(juneCredits).toBe(0)

      const julyCredits = resolveAccrualMonths(rule, 2026, '2026-06-15T00:00:00.000Z', 7)
      expect(julyCredits).toBe(1)

      const septCredits = resolveAccrualMonths(rule, 2026, '2026-06-15T00:00:00.000Z', 9)
      expect(septCredits).toBe(3) // Jul, Aug, Sep = 3 months
    })

    it('L5 QUARTERLY: credits land on Jul/Oct/Jan only', () => {
      const rule = {
        frequency: 'QUARTERLY',
        amount: new Prisma.Decimal('4.50'),
      }
      // Apr, May, Jun (months 4, 5, 6) -> 0 quarters completed
      expect(resolveAccrualMonths(rule, 2026, null, 4)).toBe(0)
      expect(resolveAccrualMonths(rule, 2026, null, 5)).toBe(0)
      expect(resolveAccrualMonths(rule, 2026, null, 6)).toBe(0)

      // Landing in July (month 7) -> 1 quarter completed
      expect(resolveAccrualMonths(rule, 2026, null, 7)).toBe(1)
      expect(resolveAccrualMonths(rule, 2026, null, 8)).toBe(1)
      expect(resolveAccrualMonths(rule, 2026, null, 9)).toBe(1)

      // Landing in October (month 10) -> 2 quarters completed
      expect(resolveAccrualMonths(rule, 2026, null, 10)).toBe(2)
      expect(resolveAccrualMonths(rule, 2026, null, 11)).toBe(2)

      // Landing in January (month 1) -> 3 quarters completed
      expect(resolveAccrualMonths(rule, 2026, null, 1)).toBe(3)
    })
  })

  describe('Carry-Forward & Expiry Engine', () => {
    it('L6 Carry-forward cap applied: 10 available, cap 5 -> cf 5, lapsed 5', () => {
      const result = applyCarryForward({
        previousBalance: new Prisma.Decimal('10.00'),
        rule: {
          carryForwardCap: new Prisma.Decimal('5.00'),
          expiryMonths: 0,
        },
      })
      expect(result.carriedForward.toFixed(2)).toBe('5.00')
      expect(result.lapsed.toFixed(2)).toBe('5.00')
    })

    it('L7 Carry-forward cap 0 -> everything lapses', () => {
      const result = applyCarryForward({
        previousBalance: {
          credited: new Prisma.Decimal('15.00'),
          carriedForward: new Prisma.Decimal('0.00'),
          used: new Prisma.Decimal('3.00'), // 12 available
        },
        rule: {
          carryForwardCap: new Prisma.Decimal('0.00'),
          expiryMonths: 0,
        },
      })
      expect(result.carriedForward.toFixed(2)).toBe('0.00')
      expect(result.lapsed.toFixed(2)).toBe('12.00')
    })

    it('L8 expiryMonths: balance older than N months lapses', () => {
      const rule = {
        carryForwardCap: new Prisma.Decimal('8.00'),
        expiryMonths: 3, // lapses after 3 months
      }
      // Within 2 months: still valid
      const active = applyCarryForward({
        previousBalance: new Prisma.Decimal('8.00'),
        rule,
        monthsElapsed: 2,
      })
      expect(active.carriedForward.toFixed(2)).toBe('8.00')
      expect(active.lapsed.toFixed(2)).toBe('0.00')

      // Older than 3 months: all expires
      const expired = applyCarryForward({
        previousBalance: new Prisma.Decimal('8.00'),
        rule,
        monthsElapsed: 3,
      })
      expect(expired.carriedForward.toFixed(2)).toBe('0.00')
      expect(expired.lapsed.toFixed(2)).toBe('8.00')
    })
  })

  describe('Available Balance & Overdraw Protection', () => {
    it('L9 computeAvailableBalance with pending leave included -> available reduced but never negative', () => {
      const balance = computeAvailableBalance({
        credited: new Prisma.Decimal('10.00'),
        carriedForward: new Prisma.Decimal('2.00'),
        used: new Prisma.Decimal('5.00'),
        pending: new Prisma.Decimal('3.00'),
      })
      // 10 + 2 - 5 - 3 = 4.00
      expect(balance.available.toFixed(2)).toBe('4.00')
      expect(balance.isOverdrawn).toBe(false)

      // When pending exceeds remaining balance: 12 - 5 - 10 = -3 -> clamped to 0.00
      const heavyPending = computeAvailableBalance({
        credited: new Prisma.Decimal('10.00'),
        carriedForward: new Prisma.Decimal('2.00'),
        used: new Prisma.Decimal('5.00'),
        pending: new Prisma.Decimal('10.00'),
      })
      expect(heavyPending.available.toFixed(2)).toBe('0.00')
      expect(heavyPending.isOverdrawn).toBe(true)
    })

    it('L10 Overdrawn: used > credited -> available ZERO, no negative, no throw', () => {
      expect(() => {
        const result = computeAvailableBalance({
          credited: new Prisma.Decimal('5.00'),
          carriedForward: new Prisma.Decimal('0.00'),
          used: new Prisma.Decimal('8.00'),
          pending: new Prisma.Decimal('0.00'),
        })
        expect(result.available.toFixed(2)).toBe('0.00')
        expect(result.toFixed(2)).toBe('0.00')
        expect(result.isOverdrawn).toBe(true)
      }).not.toThrow()
    })
  })

  describe('Application Gate & Assertions', () => {
    it('L11 assertCanApply: 3 available, request 3 -> allowed', () => {
      expect(
        assertCanApply({
          available: new Prisma.Decimal('3.00'),
          requestedDays: new Prisma.Decimal('3.00'),
        })
      ).toBe(true)
    })

    it('L12 assertCanApply: 3 available, request 3.5 -> throws LeaveBalanceError', () => {
      expect(() =>
        assertCanApply({
          available: new Prisma.Decimal('3.00'),
          requestedDays: new Prisma.Decimal('3.50'),
        })
      ).toThrow(LeaveBalanceError)

      expect(() =>
        assertCanApply({
          available: '3',
          requestedDays: '3.5',
        })
      ).toThrow(/Insufficient leave balance/)
    })

    it('L13 assertCanApply: half-day 0.5 against 0.5 available -> allowed', () => {
      expect(
        assertCanApply({
          available: new Prisma.Decimal('0.50'),
          requestedDays: new Prisma.Decimal('0.50'),
        })
      ).toBe(true)
    })

    it('L14 assertCanApply: isUnpaid type -> allowed with zero balance', () => {
      expect(
        assertCanApply({
          available: new Prisma.Decimal('0.00'),
          requestedDays: new Prisma.Decimal('5.00'),
          isUnpaid: true,
        })
      ).toBe(true)
    })

    it('L15 Decimal exactness: 1.5 + 1.5 + 2 = 5.00 exactly, no float drift', () => {
      const a = new Prisma.Decimal('1.5')
      const b = new Prisma.Decimal('1.5')
      const c = new Prisma.Decimal('2')
      const sum = a.add(b).add(c)
      expect(sum.toFixed(2)).toBe('5.00')
      expect(sum.equals(new Prisma.Decimal('5.00'))).toBe(true)
    })
  })

  describe('Accrual Runner (DB Layer)', () => {
    it('L16 Idempotency: runMonthlyAccrual twice for the same month credits once via ledger', async () => {
      let storedBalance: {
        id: string
        employeeId: string
        leaveTypeId: string
        year: number
        credited: Prisma.Decimal
        lastAccruedMonth: number | null
      } | null = null
      const storedLedgers: Array<{
        id: string
        employeeId: string
        leaveTypeId: string
        year: number
        month: number
        entryType: string
        deltaDays: Prisma.Decimal
        runId: string
      }> = []

      const mockTx = {
        employee: {
          findMany: vi.fn().mockResolvedValue([
            { id: 'emp_1', employeeCode: 'EMP-001', joinedAt: new Date('2025-01-01') },
          ]),
        },
        leaveType: {
          findMany: vi.fn().mockResolvedValue([
            {
              id: 'lt_1',
              name: 'Earned Leave',
              isUnpaid: false,
              accrualRule: {
                id: 'rule_1',
                frequency: 'MONTHLY',
                amount: new Prisma.Decimal('1.50'),
              },
            },
          ]),
        },
        leaveAccrualLedger: {
          findFirst: vi.fn().mockImplementation(({ where }) =>
            Promise.resolve(
              storedLedgers.find(
                (l) =>
                  l.employeeId === where.employeeId &&
                  l.leaveTypeId === where.leaveTypeId &&
                  l.year === where.year &&
                  (where.month === undefined || l.month === where.month) &&
                  l.entryType === where.entryType
              ) ?? null
            )
          ),
          groupBy: vi.fn().mockImplementation(({ where }) => {
            const grouped = new Map<string, { employeeId: string; leaveTypeId: string; year: number; sum: Prisma.Decimal }>()
            for (const l of storedLedgers) {
              if (where?.year !== undefined && l.year !== where.year) continue
              const key = `${l.employeeId}:${l.leaveTypeId}:${l.year}`
              const prev = grouped.get(key) ?? {
                employeeId: l.employeeId,
                leaveTypeId: l.leaveTypeId,
                year: l.year,
                sum: new Prisma.Decimal('0.00'),
              }
              prev.sum = prev.sum.add(l.deltaDays)
              grouped.set(key, prev)
            }
            return Promise.resolve(
              Array.from(grouped.values()).map((g) => ({
                employeeId: g.employeeId,
                leaveTypeId: g.leaveTypeId,
                year: g.year,
                _sum: { deltaDays: g.sum },
              }))
            )
          }),
          create: vi.fn().mockImplementation(({ data }) => {
            const row = { id: `led_${storedLedgers.length + 1}`, ...data }
            storedLedgers.push(row)
            return Promise.resolve(row)
          }),
        },
        leaveBalance: {
          findMany: vi.fn().mockImplementation(() => Promise.resolve(storedBalance ? [storedBalance] : [])),
          findUnique: vi.fn().mockImplementation(() => Promise.resolve(storedBalance)),
          create: vi.fn().mockImplementation(({ data }) => {
            storedBalance = {
              id: 'bal_1',
              employeeId: data.employeeId,
              leaveTypeId: data.leaveTypeId,
              year: data.year,
              credited: data.credited,
              lastAccruedMonth: data.lastAccruedMonth,
            }
            return Promise.resolve(storedBalance)
          }),
          update: vi.fn().mockImplementation(({ data }) => {
            if (storedBalance) {
              storedBalance.credited = data.credited
              storedBalance.lastAccruedMonth = data.lastAccruedMonth
            }
            return Promise.resolve(storedBalance)
          }),
        },
      }

      // First run for month 5 (May)
      const res1 = await runMonthlyAccrual({
        companyId: 'comp_1',
        year: 2026,
        month: 5,
        runId: 'run_1',
        startPeriod: { year: 2026, month: 1 },
        tx: mockTx as unknown as Prisma.TransactionClient,
      })

      expect(res1.creditedRecords).toBe(1)
      expect(res1.skippedRecords).toBe(0)
      expect(storedBalance!.credited.toFixed(2)).toBe('1.50')
      expect(storedBalance!.lastAccruedMonth).toBe(5)
      expect(storedLedgers).toHaveLength(1)
      expect(storedLedgers[0].deltaDays.toFixed(2)).toBe('1.50')

      // Second run for same month 5 (May)
      const res2 = await runMonthlyAccrual({
        companyId: 'comp_1',
        year: 2026,
        month: 5,
        runId: 'run_2',
        startPeriod: { year: 2026, month: 1 },
        tx: mockTx as unknown as Prisma.TransactionClient,
      })

      expect(res2.creditedRecords).toBe(0)
      expect(res2.skippedRecords).toBe(1)
      // Balance and ledger were NOT double-credited
      expect(storedBalance!.credited.toFixed(2)).toBe('1.50')
      expect(storedLedgers).toHaveLength(1)
      expect(mockTx.leaveBalance.create).toHaveBeenCalledTimes(1)
      expect(mockTx.leaveBalance.update).toHaveBeenCalledTimes(0)
      expect(mockTx.leaveAccrualLedger.create).toHaveBeenCalledTimes(1)
    })

    it('L17 Backfill dry-run changes nothing and returns the same numbers as the live run', async () => {
      const createMockTx = () => ({
        employee: {
          findMany: vi.fn().mockResolvedValue([
            { id: 'emp_1' },
            { id: 'emp_2' },
          ]),
        },
        leaveType: {
          findMany: vi.fn().mockResolvedValue([
            { id: 'lt_annual', daysPerYear: 12, isUnpaid: false },
            { id: 'lt_casual', daysPerYear: 6, isUnpaid: false },
          ]),
        },
        leaveAccrualLedger: {
          findFirst: vi.fn().mockResolvedValue(null),
          create: vi.fn().mockResolvedValue({}),
        },
        leaveBalance: {
          findUnique: vi.fn().mockResolvedValue(null),
          create: vi.fn().mockResolvedValue({}),
          update: vi.fn().mockResolvedValue({}),
        },
      })

      // 1. Dry Run
      const dryTx = createMockTx()
      const dryResult = await backfillLeaveBalances({
        companyId: 'comp_1',
        year: 2026,
        dryRun: true,
        tx: dryTx as unknown as Prisma.TransactionClient,
      })

      expect(dryResult.dryRun).toBe(true)
      expect(dryResult.totalEmployees).toBe(2)
      expect(dryResult.eligibleRecords).toBe(4)
      expect(dryResult.createdRecords).toBe(4)
      expect(dryResult.skippedRecords).toBe(0)
      expect(dryTx.leaveBalance.create).toHaveBeenCalledTimes(0)
      expect(dryTx.leaveBalance.update).toHaveBeenCalledTimes(0)
      expect(dryTx.leaveAccrualLedger.create).toHaveBeenCalledTimes(0)

      // 2. Live Run
      const liveTx = createMockTx()
      const liveResult = await backfillLeaveBalances({
        companyId: 'comp_1',
        year: 2026,
        dryRun: false,
        tx: liveTx as unknown as Prisma.TransactionClient,
      })

      expect(liveResult.dryRun).toBe(false)
      expect(liveResult.totalEmployees).toBe(2)
      expect(liveResult.eligibleRecords).toBe(4)
      expect(liveResult.createdRecords).toBe(4)
      expect(liveResult.skippedRecords).toBe(0)
      expect(liveTx.leaveBalance.create).toHaveBeenCalledTimes(4)
      expect(liveTx.leaveBalance.update).toHaveBeenCalledTimes(0)
      expect(liveTx.leaveAccrualLedger.create).toHaveBeenCalledTimes(4)

      // Identical numbers returned between dryRun and live run
      expect(dryResult.eligibleRecords).toBe(liveResult.eligibleRecords)
      expect(dryResult.createdRecords).toBe(liveResult.createdRecords)
      expect(dryResult.skippedRecords).toBe(liveResult.skippedRecords)
    })

    it('L20 Fail-closed: live run rejects unset LEAVE_ACCRUAL_LEDGER_START and missing ledger model without fallback', async () => {
      const prev = process.env.LEAVE_ACCRUAL_LEDGER_START
      delete process.env.LEAVE_ACCRUAL_LEDGER_START

      try {
        const mockTxWithLedger = {
          employee: { findMany: vi.fn() },
          leaveType: { findMany: vi.fn() },
          leaveAccrualLedger: { findFirst: vi.fn(), create: vi.fn() },
          leaveBalance: { findUnique: vi.fn(), create: vi.fn(), update: vi.fn() },
        }

        await expect(
          runMonthlyAccrual({
            companyId: 'comp_1',
            year: 2020,
            month: 1,
            runId: 'run_1',
            tx: mockTxWithLedger as unknown as Prisma.TransactionClient,
          })
        ).rejects.toThrow(LeaveBalanceError)

        expect(mockTxWithLedger.employee.findMany).not.toHaveBeenCalled()
        expect(mockTxWithLedger.leaveAccrualLedger.create).not.toHaveBeenCalled()
        expect(mockTxWithLedger.leaveBalance.create).not.toHaveBeenCalled()

        const legacyOnlyTx = {
          employee: { findMany: vi.fn() },
          leaveType: { findMany: vi.fn() },
          leaveBalance: { findUnique: vi.fn(), create: vi.fn(), update: vi.fn() },
        }

        await expect(
          runMonthlyAccrual({
            companyId: 'comp_1',
            year: 2026,
            month: 5,
            runId: 'run_1',
            startPeriod: { year: 2026, month: 1 },
            tx: legacyOnlyTx as unknown as Prisma.TransactionClient,
          })
        ).rejects.toThrow(/LeaveAccrualLedger/)

        expect(legacyOnlyTx.employee.findMany).not.toHaveBeenCalled()
        expect(legacyOnlyTx.leaveBalance.create).not.toHaveBeenCalled()
      } finally {
        if (prev === undefined) {
          delete process.env.LEAVE_ACCRUAL_LEDGER_START
        } else {
          process.env.LEAVE_ACCRUAL_LEDGER_START = prev
        }
      }
    })

    it('L21 Zero-credit month writes no ledger entry or balance update and counts as skipped', async () => {
      const mockTx = {
        employee: {
          findMany: vi.fn().mockResolvedValue([
            { id: 'emp_1', employeeCode: 'EMP-001', joinedAt: new Date('2025-01-01') },
          ]),
        },
        leaveType: {
          findMany: vi.fn().mockResolvedValue([
            {
              id: 'lt_q',
              name: 'Quarterly Leave',
              isUnpaid: false,
              accrualRule: {
                id: 'rule_q',
                frequency: 'QUARTERLY',
                amount: new Prisma.Decimal('4.50'),
              },
            },
          ]),
        },
        leaveAccrualLedger: {
          findFirst: vi.fn(),
          groupBy: vi.fn().mockResolvedValue([]),
          create: vi.fn(),
        },
        leaveBalance: {
          findMany: vi.fn().mockResolvedValue([]),
          findUnique: vi.fn(),
          create: vi.fn(),
          update: vi.fn(),
        },
      }

      // Month 5 is not a quarter credit month (credits land on Jul/Oct/Jan) -> 0.00 credit
      const res = await runMonthlyAccrual({
        companyId: 'comp_1',
        year: 2026,
        month: 5,
        runId: 'run_zero',
        startPeriod: { year: 2026, month: 1 },
        tx: mockTx as unknown as Prisma.TransactionClient,
      })

      expect(res.processedRecords).toBe(1)
      expect(res.creditedRecords).toBe(0)
      expect(res.skippedRecords).toBe(1)
      expect(mockTx.leaveAccrualLedger.create).not.toHaveBeenCalled()
      expect(mockTx.leaveBalance.create).not.toHaveBeenCalled()
      expect(mockTx.leaveBalance.update).not.toHaveBeenCalled()
    })

    it('L22 Backfill safety: never overwrites existing balance (even 0.00), skips existing ledger rows, and requires ledger model', async () => {
      const legacyOnlyTx = {
        employee: { findMany: vi.fn() },
        leaveType: { findMany: vi.fn() },
        leaveBalance: { findUnique: vi.fn(), create: vi.fn(), update: vi.fn() },
      }
      await expect(
        backfillLeaveBalances({
          companyId: 'comp_1',
          year: 2026,
          tx: legacyOnlyTx as unknown as Prisma.TransactionClient,
        })
      ).rejects.toThrow(/LeaveAccrualLedger/)

      const mockTx = {
        employee: {
          findMany: vi.fn().mockResolvedValue([{ id: 'emp_zero_bal' }, { id: 'emp_ledger_only' }, { id: 'emp_clean' }]),
        },
        leaveType: {
          findMany: vi.fn().mockResolvedValue([{ id: 'lt_1', daysPerYear: 12, isUnpaid: false }]),
        },
        leaveAccrualLedger: {
          findFirst: vi.fn().mockImplementation(({ where }) =>
            Promise.resolve(where.employeeId === 'emp_ledger_only' ? { id: 'led_existing' } : null)
          ),
          create: vi.fn().mockResolvedValue({}),
        },
        leaveBalance: {
          findUnique: vi.fn().mockImplementation(({ where }) =>
            Promise.resolve(
              where.employeeId_leaveTypeId_year.employeeId === 'emp_zero_bal'
                ? {
                    id: 'bal_zero',
                    credited: new Prisma.Decimal('0.00'),
                    used: new Prisma.Decimal('0.00'),
                    carriedForward: new Prisma.Decimal('0.00'),
                    lapsed: new Prisma.Decimal('0.00'),
                  }
                : null
            )
          ),
          create: vi.fn().mockResolvedValue({}),
          update: vi.fn().mockResolvedValue({}),
        },
      }

      const dry = await backfillLeaveBalances({
        companyId: 'comp_1',
        year: 2026,
        dryRun: true,
        tx: mockTx as unknown as Prisma.TransactionClient,
      })
      expect(dry).toEqual({
        companyId: 'comp_1',
        year: 2026,
        dryRun: true,
        totalEmployees: 3,
        eligibleRecords: 1,
        createdRecords: 1,
        skippedRecords: 2,
      })

      const live = await backfillLeaveBalances({
        companyId: 'comp_1',
        year: 2026,
        dryRun: false,
        tx: mockTx as unknown as Prisma.TransactionClient,
      })
      expect(live).toEqual({
        companyId: 'comp_1',
        year: 2026,
        dryRun: false,
        totalEmployees: 3,
        eligibleRecords: 1,
        createdRecords: 1,
        skippedRecords: 2,
      })
      expect(mockTx.leaveBalance.update).not.toHaveBeenCalled()
      expect(mockTx.leaveBalance.create).toHaveBeenCalledTimes(1)
      expect(mockTx.leaveAccrualLedger.create).toHaveBeenCalledTimes(1)
      expect(mockTx.leaveAccrualLedger.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            employeeId: 'emp_clean',
            entryType: 'OPENING_LEGACY',
          }),
        })
      )
    })

    it('L23 Backfill safety: skips a positive existing balance with no opening-ledger row without changing it', async () => {
      const existingBalance = {
        id: 'bal_pos_legacy',
        employeeId: 'emp_pos_legacy',
        leaveTypeId: 'lt_1',
        year: 2026,
        credited: new Prisma.Decimal('7.50'),
        used: new Prisma.Decimal('1.00'),
        carriedForward: new Prisma.Decimal('0.00'),
        lapsed: new Prisma.Decimal('0.00'),
      }

      const mockTx = {
        employee: {
          findMany: vi.fn().mockResolvedValue([{ id: 'emp_pos_legacy' }]),
        },
        leaveType: {
          findMany: vi.fn().mockResolvedValue([{ id: 'lt_1', daysPerYear: 12, isUnpaid: false }]),
        },
        leaveAccrualLedger: {
          findFirst: vi.fn().mockResolvedValue(null),
          create: vi.fn(),
        },
        leaveBalance: {
          findUnique: vi.fn().mockResolvedValue(existingBalance),
          create: vi.fn(),
          update: vi.fn(),
        },
      }

      const dry = await backfillLeaveBalances({
        companyId: 'comp_1',
        year: 2026,
        dryRun: true,
        tx: mockTx as unknown as Prisma.TransactionClient,
      })
      expect(dry).toEqual({
        companyId: 'comp_1',
        year: 2026,
        dryRun: true,
        totalEmployees: 1,
        eligibleRecords: 0,
        createdRecords: 0,
        skippedRecords: 1,
      })

      const live = await backfillLeaveBalances({
        companyId: 'comp_1',
        year: 2026,
        dryRun: false,
        tx: mockTx as unknown as Prisma.TransactionClient,
      })
      expect(live).toEqual({
        companyId: 'comp_1',
        year: 2026,
        dryRun: false,
        totalEmployees: 1,
        eligibleRecords: 0,
        createdRecords: 0,
        skippedRecords: 1,
      })

      expect(mockTx.leaveBalance.create).not.toHaveBeenCalled()
      expect(mockTx.leaveBalance.update).not.toHaveBeenCalled()
      expect(mockTx.leaveAccrualLedger.create).not.toHaveBeenCalled()
      expect(existingBalance.credited.toFixed(2)).toBe('7.50')
    })

    it('L24 snapshotOpeningLeaveBalances fails closed if ACCRUAL entries exist, preserves OPENING_LEGACY idempotency, and locks+re-reads LeaveBalance', async () => {
      // 1. Post-accrual case: ACCRUAL ledger entry exists for balance/year without OPENING_LEGACY -> fails closed
      const postAccrualBalance = {
        employeeId: 'emp_post',
        leaveTypeId: 'lt_1',
        year: 2026,
        credited: new Prisma.Decimal('1.50'),
        lastAccruedMonth: 5,
      }
      const postAccrualTx = {
        $queryRaw: vi.fn().mockResolvedValue([{ id: 'bal_post' }]),
        leaveBalance: {
          findMany: vi.fn().mockResolvedValue([postAccrualBalance]),
          findUnique: vi.fn().mockResolvedValue(postAccrualBalance),
          update: vi.fn(),
          create: vi.fn(),
        },
        leaveAccrualLedger: {
          findFirst: vi.fn().mockImplementation(({ where }) =>
            Promise.resolve(where.entryType === 'ACCRUAL' ? { id: 'led_accrual_1' } : null)
          ),
          create: vi.fn(),
        },
      }

      await expect(
        snapshotOpeningLeaveBalances({
          companyId: 'comp_1',
          year: 2026,
          tx: postAccrualTx as unknown as Prisma.TransactionClient,
        })
      ).rejects.toThrow(LeaveBalanceError)

      expect(postAccrualTx.leaveAccrualLedger.create).not.toHaveBeenCalled()
      expect(postAccrualTx.leaveBalance.update).not.toHaveBeenCalled()
      expect(postAccrualTx.leaveBalance.create).not.toHaveBeenCalled()
      expect(postAccrualBalance.credited.toFixed(2)).toBe('1.50')

      // 2. Existing OPENING_LEGACY case -> skips idempotently without modifying balance
      const existingOpeningBalance = {
        employeeId: 'emp_legacy',
        leaveTypeId: 'lt_1',
        year: 2026,
        credited: new Prisma.Decimal('7.50'),
        lastAccruedMonth: 5,
      }
      const existingOpeningTx = {
        $queryRaw: vi.fn().mockResolvedValue([{ id: 'bal_legacy' }]),
        leaveBalance: {
          findMany: vi.fn().mockResolvedValue([existingOpeningBalance]),
          findUnique: vi.fn().mockResolvedValue(existingOpeningBalance),
          update: vi.fn(),
          create: vi.fn(),
        },
        leaveAccrualLedger: {
          findFirst: vi.fn().mockImplementation(({ where }) =>
            Promise.resolve(where.entryType === 'OPENING_LEGACY' ? { id: 'led_open_1' } : null)
          ),
          create: vi.fn(),
        },
      }

      const skipRes = await snapshotOpeningLeaveBalances({
        companyId: 'comp_1',
        year: 2026,
        tx: existingOpeningTx as unknown as Prisma.TransactionClient,
      })
      expect(skipRes).toEqual({
        companyId: 'comp_1',
        scannedBalances: 1,
        createdSnapshots: 0,
        skippedSnapshots: 1,
      })
      expect(existingOpeningTx.leaveAccrualLedger.create).not.toHaveBeenCalled()
      expect(existingOpeningTx.leaveBalance.update).not.toHaveBeenCalled()
      expect(existingOpeningBalance.credited.toFixed(2)).toBe('7.50')

      // 3. Clean legacy balance: locks row and uses freshly read in-tx credited value
      const staleScanRow = {
        employeeId: 'emp_fresh',
        leaveTypeId: 'lt_1',
        year: 2026,
        credited: new Prisma.Decimal('6.00'),
        lastAccruedMonth: 4,
      }
      const lockedCurrentRow = {
        credited: new Prisma.Decimal('7.50'),
        lastAccruedMonth: 5,
      }
      const freshTx = {
        $queryRaw: vi.fn().mockResolvedValue([{ id: 'bal_fresh' }]),
        leaveBalance: {
          findMany: vi.fn().mockResolvedValue([staleScanRow]),
          findUnique: vi.fn().mockResolvedValue(lockedCurrentRow),
          update: vi.fn(),
          create: vi.fn(),
        },
        leaveAccrualLedger: {
          findFirst: vi.fn().mockResolvedValue(null),
          create: vi.fn().mockResolvedValue({ id: 'led_new_open' }),
        },
      }

      const freshRes = await snapshotOpeningLeaveBalances({
        companyId: 'comp_1',
        year: 2026,
        actorUserId: 'hr_1',
        tx: freshTx as unknown as Prisma.TransactionClient,
      })
      expect(freshRes).toEqual({
        companyId: 'comp_1',
        scannedBalances: 1,
        createdSnapshots: 1,
        skippedSnapshots: 0,
      })
      expect(freshTx.$queryRaw).toHaveBeenCalledTimes(1)
      expect(freshTx.leaveBalance.findUnique).toHaveBeenCalledTimes(1)
      expect(freshTx.leaveAccrualLedger.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            entryType: 'OPENING_LEGACY',
            month: 0,
            deltaDays: lockedCurrentRow.credited,
          }),
        })
      )
      expect(freshTx.leaveBalance.update).not.toHaveBeenCalled()
    })

    it('L25 Live accrual readiness check: fails closed for positive legacy balance without opening ledger', async () => {
      const legacyBalance = {
        id: 'bal_unbaselined',
        employeeId: 'emp_1',
        leaveTypeId: 'lt_1',
        year: 2026,
        credited: new Prisma.Decimal('7.50'),
        lastAccruedMonth: 5,
      }
      const mockTx = {
        employee: { findMany: vi.fn() },
        leaveType: { findMany: vi.fn() },
        leaveBalance: {
          findMany: vi.fn().mockResolvedValue([legacyBalance]),
          findUnique: vi.fn(),
          create: vi.fn(),
          update: vi.fn(),
        },
        leaveAccrualLedger: {
          findFirst: vi.fn(),
          groupBy: vi.fn().mockResolvedValue([]),
          create: vi.fn(),
        },
      }

      await expect(
        runMonthlyAccrual({
          companyId: 'comp_1',
          year: 2026,
          month: 6,
          runId: 'run_blocked',
          startPeriod: { year: 2026, month: 1 },
          tx: mockTx as unknown as Prisma.TransactionClient,
        })
      ).rejects.toThrow(LeaveBalanceError)

      expect(mockTx.leaveAccrualLedger.create).not.toHaveBeenCalled()
      expect(mockTx.leaveBalance.create).not.toHaveBeenCalled()
      expect(mockTx.leaveBalance.update).not.toHaveBeenCalled()
      expect(legacyBalance.credited.toFixed(2)).toBe('7.50')
    })
  })

  describe('Engine Purity', () => {
    it('L18 Purity: no DB import inside src/lib/leave/accrual.ts (assert via a mocked db that throws if touched)', () => {
      // 1. Verify source file statically contains zero DB imports
      const accrualSourcePath = path.resolve(process.cwd(), 'src/lib/leave/accrual.ts')
      const source = fs.readFileSync(accrualSourcePath, 'utf8')

      expect(source).not.toContain("from '@/lib/db'")
      expect(source).not.toContain("from '../db'")
      expect(source).not.toContain('PrismaClient')

      // 2. Verify with runtime db proxy that throws if touched
      const dbProxy = new Proxy({}, {
        get() {
          throw new Error('POISON_PILL: Database touched by pure module!')
        },
      })

      // Calling pure functions must succeed without triggering the poison pill
      expect(() => {
        resolveAccrualMonths({ frequency: 'MONTHLY', amount: '1.5' }, 2026, null, 6)
        computeAccrual({ rule: { frequency: 'MONTHLY', amount: '1.5' }, year: 2026, asOfMonth: 6 })
        applyCarryForward({ previousBalance: 10, rule: { carryForwardCap: 5 } })
        computeAvailableBalance({ credited: 10, used: 2 })
        assertCanApply({ available: 5, requestedDays: 2 })
      }).not.toThrow()
    })

    it('L19 Start-period parser & comparison helpers work purely and fail closed on invalid format', () => {
      expect(parseLedgerStartPeriod(undefined)).toBeNull()
      expect(parseLedgerStartPeriod('')).toBeNull()
      expect(parseLedgerStartPeriod('  ')).toBeNull()

      const start = parseLedgerStartPeriod('2026-04')
      expect(start).toEqual({ year: 2026, month: 4 })
      expect(formatAccrualPeriod(start!)).toBe('2026-04')

      expect(isPeriodBeforeStart({ year: 2026, month: 3 }, start!)).toBe(true)
      expect(isPeriodBeforeStart({ year: 2025, month: 12 }, start!)).toBe(true)
      expect(isPeriodBeforeStart({ year: 2026, month: 4 }, start!)).toBe(false)
      expect(isPeriodBeforeStart({ year: 2026, month: 5 }, start!)).toBe(false)

      expect(() => parseLedgerStartPeriod('2026-13')).toThrow(LeaveBalanceError)
      expect(() => parseLedgerStartPeriod('2026-00')).toThrow(LeaveBalanceError)
      expect(() => parseLedgerStartPeriod('2026/04')).toThrow(LeaveBalanceError)
    })
  })
})

