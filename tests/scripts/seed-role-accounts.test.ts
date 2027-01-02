import { describe, it, expect, vi } from 'vitest'
import { Prisma } from '@prisma/client'
import {
  assertRoleSeedConnectedTarget,
  assertRoleSeedDatabaseName,
  assertRoleSeedDatabaseUrl,
  assertRoleSeedEnvironment,
  assertRoleSeedTarget,
  assertRoleSeedUser,
  seedRoleLeaveBalances,
  type SeedLeaveClient,
  type SeedLeaveTxClient,
} from '../../scripts/seed-role-accounts'
import { LEAVE_ACCRUAL_ENTRY_TYPE } from '@/lib/constants'

interface MockLeaveType {
  id: string
  companyId: string
  name: string
  daysPerYear: number
  isUnpaid: boolean
}

interface MockLeaveBalance {
  id: string
  employeeId: string
  leaveTypeId: string
  year: number
  credited: Prisma.Decimal
  carriedForward: Prisma.Decimal
  used: Prisma.Decimal
  lapsed: Prisma.Decimal
  lastAccruedMonth: number | null
}

interface MockLedgerEntry {
  id: string
  companyId: string
  employeeId: string
  leaveTypeId: string
  year: number
  month: number
  entryType: string
  deltaDays: Prisma.Decimal
  reason: string | null
  runId: string | null
  actorUserId: string | null
}

function createMockSeedClient(initial?: {
  leaveTypes?: MockLeaveType[]
  balances?: MockLeaveBalance[]
  ledgers?: MockLedgerEntry[]
  failOnLedgerCreate?: boolean
}) {
  let state = {
    leaveTypes: [...(initial?.leaveTypes ?? [])],
    balances: [...(initial?.balances ?? [])],
    ledgers: [...(initial?.ledgers ?? [])],
  }
  let seq = 1

  const makeTx = (draft: typeof state): SeedLeaveTxClient => ({
    leaveType: {
      upsert: (async ({ where, create }: {
        where: { companyId_name: { companyId: string; name: string } }
        create: { companyId: string; name: string; daysPerYear: number; isUnpaid?: boolean }
      }) => {
        const hit = draft.leaveTypes.find(
          (lt) =>
            lt.companyId === where.companyId_name.companyId &&
            lt.name === where.companyId_name.name
        )
        if (hit) return hit
        const created: MockLeaveType = {
          id: `lt_${seq++}`,
          companyId: create.companyId,
          name: create.name,
          daysPerYear: create.daysPerYear,
          isUnpaid: Boolean(create.isUnpaid),
        }
        draft.leaveTypes.push(created)
        return created
      }) as unknown as SeedLeaveTxClient['leaveType']['upsert'],
    },
    leaveBalance: {
      findUnique: (async ({ where }: {
        where: { employeeId_leaveTypeId_year: { employeeId: string; leaveTypeId: string; year: number } }
      }) => {
        const k = where.employeeId_leaveTypeId_year
        return (
          draft.balances.find(
            (b) =>
              b.employeeId === k.employeeId &&
              b.leaveTypeId === k.leaveTypeId &&
              b.year === k.year
          ) ?? null
        )
      }) as unknown as SeedLeaveTxClient['leaveBalance']['findUnique'],
      create: (async ({ data }: {
        data: {
          employeeId: string
          leaveTypeId: string
          year: number
          credited: Prisma.Decimal
          carriedForward: Prisma.Decimal
          used: Prisma.Decimal
          lapsed: Prisma.Decimal
        }
      }) => {
        const created: MockLeaveBalance = {
          id: `lb_${seq++}`,
          employeeId: data.employeeId,
          leaveTypeId: data.leaveTypeId,
          year: data.year,
          credited: new Prisma.Decimal(data.credited.toString()),
          carriedForward: new Prisma.Decimal(data.carriedForward.toString()),
          used: new Prisma.Decimal(data.used.toString()),
          lapsed: new Prisma.Decimal(data.lapsed.toString()),
          lastAccruedMonth: null,
        }
        draft.balances.push(created)
        return created
      }) as unknown as SeedLeaveTxClient['leaveBalance']['create'],
    },
    leaveAccrualLedger: {
      findMany: (async ({ where }: {
        where: { employeeId: string; leaveTypeId: string; year: number }
      }) => {
        return draft.ledgers.filter(
          (l) =>
            l.employeeId === where.employeeId &&
            l.leaveTypeId === where.leaveTypeId &&
            l.year === where.year
        )
      }) as unknown as SeedLeaveTxClient['leaveAccrualLedger']['findMany'],
      create: (async ({ data }: {
        data: {
          companyId: string
          employeeId: string
          leaveTypeId: string
          year: number
          month: number
          entryType: string
          deltaDays: Prisma.Decimal
          reason?: string | null
          runId?: string | null
          actorUserId?: string | null
        }
      }) => {
        if (initial?.failOnLedgerCreate) {
          throw new Error('simulated ledger write failure')
        }
        const created: MockLedgerEntry = {
          id: `led_${seq++}`,
          companyId: data.companyId,
          employeeId: data.employeeId,
          leaveTypeId: data.leaveTypeId,
          year: data.year,
          month: data.month,
          entryType: data.entryType,
          deltaDays: new Prisma.Decimal(data.deltaDays.toString()),
          reason: data.reason ?? null,
          runId: data.runId ?? null,
          actorUserId: data.actorUserId ?? null,
        }
        draft.ledgers.push(created)
        return created
      }) as unknown as SeedLeaveTxClient['leaveAccrualLedger']['create'],
    },
  })

  const transactionSpy = vi.fn(async (fn: (tx: SeedLeaveTxClient) => Promise<unknown>) => {
    const draft = {
      leaveTypes: state.leaveTypes.map((x) => ({ ...x })),
      balances: state.balances.map((x) => ({ ...x })),
      ledgers: state.ledgers.map((x) => ({ ...x })),
    }
    const result = await fn(makeTx(draft))
    state = draft
    return result
  })

  const client: SeedLeaveClient = {
    $transaction: <T>(fn: (tx: SeedLeaveTxClient) => Promise<T>): Promise<T> =>
      transactionSpy(fn) as Promise<T>,
  }

  return {
    client,
    transactionSpy,
    getState: () => state,
  }
}

const VALID_DEV_ENV: Record<string, string | undefined> = {
  NODE_ENV: 'development',
  ALLOW_DEMO_SEED: 'true',
  SEED_ROLE_ACCOUNTS: 'true',
  DATABASE_URL: 'postgresql://unihr:secret-must-not-leak@127.0.0.1:5433/unihr_test?schema=public',
}

describe('scripts/seed-role-accounts production guard & leave ledger safety', () => {
  describe('production environment & database allowlist guards (fail-closed)', () => {
    it('refuses NODE_ENV=production, unset NODE_ENV, staging, and APP_ENV/VERCEL_ENV=production', () => {
      expect(() =>
        assertRoleSeedEnvironment({
          NODE_ENV: 'production',
          ALLOW_DEMO_SEED: 'true',
          SEED_ROLE_ACCOUNTS: 'true',
        })
      ).toThrow(/FATAL: refusing to seed role accounts/)

      expect(() =>
        assertRoleSeedEnvironment({
          ALLOW_DEMO_SEED: 'true',
          SEED_ROLE_ACCOUNTS: 'true',
        })
      ).toThrow(/NODE_ENV=unset/)

      expect(() =>
        assertRoleSeedEnvironment({
          NODE_ENV: 'staging',
          ALLOW_DEMO_SEED: 'true',
          SEED_ROLE_ACCOUNTS: 'true',
        })
      ).toThrow(/NODE_ENV=staging/)

      expect(() =>
        assertRoleSeedEnvironment({
          ...VALID_DEV_ENV,
          APP_ENV: 'production',
        })
      ).toThrow(/in production/)

      expect(() =>
        assertRoleSeedEnvironment({
          ...VALID_DEV_ENV,
          VERCEL_ENV: 'production',
        })
      ).toThrow(/in production/)
    })

    it('refuses when ALLOW_DEMO_SEED or SEED_ROLE_ACCOUNTS is not "true"', () => {
      expect(() =>
        assertRoleSeedEnvironment({
          NODE_ENV: 'development',
          SEED_ROLE_ACCOUNTS: 'true',
        })
      ).toThrow(/ALLOW_DEMO_SEED=true/)

      expect(() =>
        assertRoleSeedEnvironment({
          NODE_ENV: 'development',
          ALLOW_DEMO_SEED: 'true',
        })
      ).toThrow(/SEED_ROLE_ACCOUNTS=true/)

      expect(() =>
        assertRoleSeedEnvironment({
          NODE_ENV: 'test',
          ALLOW_DEMO_SEED: 'true',
          SEED_ROLE_ACCOUNTS: 'true',
        })
      ).not.toThrow()
    })

    it('rejects bare "unihr" (operational/prod DB) and unknown DBs; allows only test/demo/ui DBs', () => {
      expect(() => assertRoleSeedDatabaseName('unihr')).toThrow(/not allowlisted/)
      expect(() => assertRoleSeedDatabaseName('unihr_prod')).toThrow(/not allowlisted/)
      expect(() => assertRoleSeedDatabaseName('')).toThrow(/not allowlisted/)

      expect(() => assertRoleSeedDatabaseName('unihr_test')).not.toThrow()
      expect(() => assertRoleSeedDatabaseName('unihr_demo')).not.toThrow()
      expect(() => assertRoleSeedDatabaseName('unihr_ui')).not.toThrow()
      expect(() => assertRoleSeedDatabaseName('qa_demo')).not.toThrow()
    })

    it('rejects non-allowlisted DATABASE_URL host, port, user, database, or missing/invalid URL without leaking credentials', () => {
      const secret = 'super-secret-pw-999'

      expect(() => assertRoleSeedDatabaseUrl(undefined)).toThrow(/DATABASE_URL is required/)
      expect(() => assertRoleSeedDatabaseUrl('not-a-url')).toThrow(/not a valid URL/)
      expect(() =>
        assertRoleSeedDatabaseUrl(`mysql://unihr:${secret}@127.0.0.1:5432/unihr_test`)
      ).toThrow(/protocol/)

      try {
        assertRoleSeedDatabaseUrl(`postgresql://unihr:${secret}@db:5432/unihr_demo`)
        expect.unreachable('expected host rejection')
      } catch (err) {
        const msg = (err as Error).message
        expect(msg).toMatch(/host "db"/)
        expect(msg).not.toContain(secret)
      }

      try {
        assertRoleSeedDatabaseUrl(`postgresql://unihr:${secret}@localhost:5434/unihr_demo`)
        expect.unreachable('expected port rejection')
      } catch (err) {
        const msg = (err as Error).message
        expect(msg).toMatch(/port "5434"/)
        expect(msg).not.toContain(secret)
      }

      try {
        assertRoleSeedDatabaseUrl(`postgresql://prod_admin:${secret}@localhost:5432/unihr_demo`)
        expect.unreachable('expected user rejection')
      } catch (err) {
        const msg = (err as Error).message
        expect(msg).toMatch(/user "prod_admin"/)
        expect(msg).not.toContain(secret)
      }

      try {
        assertRoleSeedDatabaseUrl(`postgresql://unihr:${secret}@localhost:5432/unihr`)
        expect.unreachable('expected database rejection')
      } catch (err) {
        const msg = (err as Error).message
        expect(msg).toMatch(/database "unihr" is not allowlisted/)
        expect(msg).not.toContain(secret)
      }

      expect(
        assertRoleSeedTarget({
          ...VALID_DEV_ENV,
          DATABASE_URL: `postgresql://unihr_tester:${secret}@localhost:5432/unihr_demo`,
        })
      ).toEqual({
        host: 'localhost',
        port: '5432',
        database: 'unihr_demo',
        user: 'unihr_tester',
      })
      expect(() => assertRoleSeedUser('postgres')).toThrow(/not allowlisted/)
      expect(() => assertRoleSeedUser('unihr')).not.toThrow()
      expect(() => assertRoleSeedUser('unihr_tester')).not.toThrow()

      expect(() =>
        assertRoleSeedConnectedTarget(
          { dbName: 'unihr_test', dbUser: 'postgres' },
          { database: 'unihr_test', user: 'unihr_tester' }
        )
      ).toThrow(/not allowlisted/)

      expect(() =>
        assertRoleSeedConnectedTarget(
          { dbName: 'unihr_test', dbUser: 'unihr' },
          { database: 'unihr_test', user: 'unihr_tester' }
        )
      ).toThrow(/does not match DATABASE_URL user/)

      expect(() =>
        assertRoleSeedConnectedTarget(
          { dbName: 'unihr', dbUser: 'unihr' },
          { database: 'unihr_test', user: 'unihr' }
        )
      ).toThrow(/not allowlisted/)

      expect(() =>
        assertRoleSeedConnectedTarget(
          { dbName: 'unihr_test', dbUser: 'unihr_tester' },
          { database: 'unihr_test', user: 'unihr_tester' }
        )
      ).not.toThrow()
    })

    it('seedRoleLeaveBalances fails closed in production or on unverified DATABASE_URL before opening a transaction', async () => {
      const { client, transactionSpy } = createMockSeedClient()
      await expect(
        seedRoleLeaveBalances({
          client,
          assignments: [{ companyId: 'comp_1', employeeId: 'emp_1' }],
          year: 2026,
          env: {
            NODE_ENV: 'production',
            ALLOW_DEMO_SEED: 'true',
            SEED_ROLE_ACCOUNTS: 'true',
            DATABASE_URL: VALID_DEV_ENV.DATABASE_URL,
          },
        })
      ).rejects.toThrow(/FATAL: refusing to seed role accounts/)

      await expect(
        seedRoleLeaveBalances({
          client,
          assignments: [{ companyId: 'comp_1', employeeId: 'emp_1' }],
          year: 2026,
          env: {
            NODE_ENV: 'development',
            ALLOW_DEMO_SEED: 'true',
            SEED_ROLE_ACCOUNTS: 'true',
            DATABASE_URL: 'postgresql://unihr:secret@db:5432/unihr',
          },
        })
      ).rejects.toThrow(/host "db" is not in the non-production allowlist/)

      await expect(
        seedRoleLeaveBalances({
          client,
          assignments: [{ companyId: 'comp_1', employeeId: 'emp_1' }],
          year: 2026,
          env: {
            NODE_ENV: 'development',
            ALLOW_DEMO_SEED: 'true',
            SEED_ROLE_ACCOUNTS: 'true',
          },
        })
      ).rejects.toThrow(/DATABASE_URL is required/)

      expect(transactionSpy).not.toHaveBeenCalled()
    })
  })

  describe('non-production atomic seeding, idempotency, and no-overwrite behavior', () => {
    it('creates LeaveBalance and matching OPENING_LEGACY entries atomically for paid leave types', async () => {
      const { client, getState } = createMockSeedClient()

      const res = await seedRoleLeaveBalances({
        client,
        assignments: [{ companyId: 'comp_1', employeeId: 'emp_1' }],
        year: 2026,
        env: VALID_DEV_ENV,
      })

      expect(res).toEqual({
        createdBalances: 3,
        createdOpeningEntries: 3,
        preservedBalances: 0,
      })

      const state = getState()
      expect(state.leaveTypes).toHaveLength(4)
      expect(state.balances).toHaveLength(3)
      expect(state.ledgers).toHaveLength(3)

      for (const bal of state.balances) {
        const matching = state.ledgers.filter((l) => l.leaveTypeId === bal.leaveTypeId)
        expect(matching).toHaveLength(1)
        expect(matching[0].entryType).toBe(LEAVE_ACCRUAL_ENTRY_TYPE.OPENING_LEGACY)
        expect(matching[0].month).toBe(0)
        expect(matching[0].deltaDays.equals(bal.credited)).toBe(true)
      }
    })

    it('defaults leave balance year to the April-March leave year across Jan-Mar and Apr boundaries', async () => {
      vi.useFakeTimers()
      try {
        vi.setSystemTime(new Date('2027-01-01T00:00:00.000Z'))
        const janRun = createMockSeedClient()
        await seedRoleLeaveBalances({
          client: janRun.client,
          assignments: [{ companyId: 'comp_1', employeeId: 'emp_1' }],
          env: VALID_DEV_ENV,
        })
        expect(janRun.getState().balances.map((b) => b.year)).toEqual([2026, 2026, 2026])
        expect(janRun.getState().ledgers.map((l) => l.year)).toEqual([2026, 2026, 2026])

        vi.setSystemTime(new Date('2027-03-31T23:59:59.000Z'))
        const marRun = createMockSeedClient()
        await seedRoleLeaveBalances({
          client: marRun.client,
          assignments: [{ companyId: 'comp_1', employeeId: 'emp_1' }],
          env: VALID_DEV_ENV,
        })
        expect(marRun.getState().balances.map((b) => b.year)).toEqual([2026, 2026, 2026])

        vi.setSystemTime(new Date('2027-04-01T00:00:00.000Z'))
        const aprRun = createMockSeedClient()
        await seedRoleLeaveBalances({
          client: aprRun.client,
          assignments: [{ companyId: 'comp_1', employeeId: 'emp_1' }],
          env: VALID_DEV_ENV,
        })
        expect(aprRun.getState().balances.map((b) => b.year)).toEqual([2027, 2027, 2027])
      } finally {
        vi.useRealTimers()
      }
    })

    it('rolls back LeaveBalance creation if OPENING_LEGACY write fails', async () => {
      const { client, getState } = createMockSeedClient({ failOnLedgerCreate: true })

      await expect(
        seedRoleLeaveBalances({
          client,
          assignments: [{ companyId: 'comp_1', employeeId: 'emp_1' }],
          year: 2026,
          env: VALID_DEV_ENV,
        })
      ).rejects.toThrow('simulated ledger write failure')

      expect(getState().balances).toHaveLength(0)
      expect(getState().ledgers).toHaveLength(0)
    })

    it('is idempotent on re-run and never overwrites existing LeaveBalance.credited', async () => {
      const { client, getState } = createMockSeedClient()

      await seedRoleLeaveBalances({
        client,
        assignments: [{ companyId: 'comp_1', employeeId: 'emp_1' }],
        year: 2026,
        env: VALID_DEV_ENV,
      })

      // Re-run on already-seeded data
      const second = await seedRoleLeaveBalances({
        client,
        assignments: [{ companyId: 'comp_1', employeeId: 'emp_1' }],
        year: 2026,
        env: VALID_DEV_ENV,
      })

      expect(second).toEqual({
        createdBalances: 0,
        createdOpeningEntries: 0,
        preservedBalances: 3,
      })
      expect(getState().balances).toHaveLength(3)
      expect(getState().ledgers).toHaveLength(3)

      // Custom existing balance (5.00 instead of 12.00) with matching OPENING_LEGACY + ACCRUAL
      const custom = createMockSeedClient({
        leaveTypes: [
          { id: 'lt_cl', companyId: 'comp_1', name: 'Casual Leave', daysPerYear: 12, isUnpaid: false },
        ],
        balances: [
          {
            id: 'lb_custom',
            employeeId: 'emp_1',
            leaveTypeId: 'lt_cl',
            year: 2026,
            credited: new Prisma.Decimal('6.50'),
            carriedForward: new Prisma.Decimal('0.00'),
            used: new Prisma.Decimal('0.00'),
            lapsed: new Prisma.Decimal('0.00'),
            lastAccruedMonth: 4,
          },
        ],
        ledgers: [
          {
            id: 'led_open',
            companyId: 'comp_1',
            employeeId: 'emp_1',
            leaveTypeId: 'lt_cl',
            year: 2026,
            month: 0,
            entryType: LEAVE_ACCRUAL_ENTRY_TYPE.OPENING_LEGACY,
            deltaDays: new Prisma.Decimal('5.00'),
            reason: 'Snapshot',
            runId: null,
            actorUserId: null,
          },
          {
            id: 'led_acc',
            companyId: 'comp_1',
            employeeId: 'emp_1',
            leaveTypeId: 'lt_cl',
            year: 2026,
            month: 4,
            entryType: LEAVE_ACCRUAL_ENTRY_TYPE.ACCRUAL,
            deltaDays: new Prisma.Decimal('1.50'),
            reason: 'Monthly accrual',
            runId: 'run_1',
            actorUserId: null,
          },
        ],
      })

      const customRes = await seedRoleLeaveBalances({
        client: custom.client,
        assignments: [{ companyId: 'comp_1', employeeId: 'emp_1' }],
        year: 2026,
        env: VALID_DEV_ENV,
      })

      expect(customRes).toEqual({
        createdBalances: 2,
        createdOpeningEntries: 2,
        preservedBalances: 1,
      })
      const clBalance = custom.getState().balances.find((b) => b.leaveTypeId === 'lt_cl')
      expect(clBalance?.credited.toFixed(2)).toBe('6.50')
      expect(custom.getState().ledgers.filter((l) => l.leaveTypeId === 'lt_cl')).toHaveLength(2)
    })

    it('fails with a clear message instead of silently snapshotting ambiguous or mismatched existing rows', async () => {
      // 1. Existing non-zero LeaveBalance without OPENING_LEGACY entry
      const noLedger = createMockSeedClient({
        leaveTypes: [
          { id: 'lt_cl', companyId: 'comp_1', name: 'Casual Leave', daysPerYear: 12, isUnpaid: false },
        ],
        balances: [
          {
            id: 'lb_1',
            employeeId: 'emp_1',
            leaveTypeId: 'lt_cl',
            year: 2026,
            credited: new Prisma.Decimal('12.00'),
            carriedForward: new Prisma.Decimal('0.00'),
            used: new Prisma.Decimal('0.00'),
            lapsed: new Prisma.Decimal('0.00'),
            lastAccruedMonth: null,
          },
        ],
      })

      await expect(
        seedRoleLeaveBalances({
          client: noLedger.client,
          assignments: [{ companyId: 'comp_1', employeeId: 'emp_1' }],
          year: 2026,
          env: VALID_DEV_ENV,
        })
      ).rejects.toThrow(/refusing to silently snapshot/)
      expect(noLedger.getState().ledgers).toHaveLength(0)

      // 2. Existing LeaveBalance whose credited != ledger sum
      const mismatched = createMockSeedClient({
        leaveTypes: [
          { id: 'lt_cl', companyId: 'comp_1', name: 'Casual Leave', daysPerYear: 12, isUnpaid: false },
        ],
        balances: [
          {
            id: 'lb_1',
            employeeId: 'emp_1',
            leaveTypeId: 'lt_cl',
            year: 2026,
            credited: new Prisma.Decimal('12.00'),
            carriedForward: new Prisma.Decimal('0.00'),
            used: new Prisma.Decimal('0.00'),
            lapsed: new Prisma.Decimal('0.00'),
            lastAccruedMonth: null,
          },
        ],
        ledgers: [
          {
            id: 'led_1',
            companyId: 'comp_1',
            employeeId: 'emp_1',
            leaveTypeId: 'lt_cl',
            year: 2026,
            month: 0,
            entryType: LEAVE_ACCRUAL_ENTRY_TYPE.OPENING_LEGACY,
            deltaDays: new Prisma.Decimal('10.00'),
            reason: 'Old',
            runId: null,
            actorUserId: null,
          },
        ],
      })

      await expect(
        seedRoleLeaveBalances({
          client: mismatched.client,
          assignments: [{ companyId: 'comp_1', employeeId: 'emp_1' }],
          year: 2026,
          env: VALID_DEV_ENV,
        })
      ).rejects.toThrow(/does not match ledger sum/)

      // 3. Multiple OPENING_LEGACY entries (ambiguous)
      const duplicateOpening = createMockSeedClient({
        leaveTypes: [
          { id: 'lt_cl', companyId: 'comp_1', name: 'Casual Leave', daysPerYear: 12, isUnpaid: false },
        ],
        balances: [
          {
            id: 'lb_1',
            employeeId: 'emp_1',
            leaveTypeId: 'lt_cl',
            year: 2026,
            credited: new Prisma.Decimal('12.00'),
            carriedForward: new Prisma.Decimal('0.00'),
            used: new Prisma.Decimal('0.00'),
            lapsed: new Prisma.Decimal('0.00'),
            lastAccruedMonth: null,
          },
        ],
        ledgers: [
          {
            id: 'led_1',
            companyId: 'comp_1',
            employeeId: 'emp_1',
            leaveTypeId: 'lt_cl',
            year: 2026,
            month: 0,
            entryType: LEAVE_ACCRUAL_ENTRY_TYPE.OPENING_LEGACY,
            deltaDays: new Prisma.Decimal('6.00'),
            reason: 'A',
            runId: null,
            actorUserId: null,
          },
          {
            id: 'led_2',
            companyId: 'comp_1',
            employeeId: 'emp_1',
            leaveTypeId: 'lt_cl',
            year: 2026,
            month: 0,
            entryType: LEAVE_ACCRUAL_ENTRY_TYPE.OPENING_LEGACY,
            deltaDays: new Prisma.Decimal('6.00'),
            reason: 'B',
            runId: null,
            actorUserId: null,
          },
        ],
      })

      await expect(
        seedRoleLeaveBalances({
          client: duplicateOpening.client,
          assignments: [{ companyId: 'comp_1', employeeId: 'emp_1' }],
          year: 2026,
          env: VALID_DEV_ENV,
        })
      ).rejects.toThrow(/found 2 OPENING_LEGACY entries/)
    })
  })
})
