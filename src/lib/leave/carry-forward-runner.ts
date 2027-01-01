import { pendingEncashments } from '@/lib/leave/reservations-runner'
import { EXCLUDE_OWNER_EMPLOYEE_WHERE } from '@/lib/employees/owner-eligibility'
import { Prisma } from '@prisma/client'
import { db } from '@/lib/db'
import { AUDIT_ACTIONS, LEAVE_ACCRUAL_ENTRY_TYPE, LEAVE_STATUS } from '@/lib/constants'
import { logAudit, logAuditSafe } from '@/lib/audit'
import { getLeaveYear, getLeaveYearBoundaries, toDecimal } from './accrual'
import {
  applyCarryForwardAllocation,
  computeEligibleUnusedForCarryForward,
  computeMonthlyCarryForward,
} from './carry-forward'

export interface RunCarryForwardParams {
  companyId: string
  year: number
  month: number
  dryRun?: boolean
  actorUserId?: string | null
}

export interface CarryForwardRunResult {
  companyId: string
  year: number
  month: number
  leaveYear: number
  dryRun: boolean
  totalPairs: number
  creditedRecords: number
  skippedRecords: number
  totalDaysCredited: string
}

/**
 * Manual, idempotent monthly carry-forward runner (L04).
 * Credits up to 1.00 eligible unused day/month, capped at 6.00 days/year,
 * only for leave types marked `isCarryForwardEligible = true` and `isUnpaid = false`.
 */
export async function runMonthlyCarryForward(
  params: RunCarryForwardParams
): Promise<CarryForwardRunResult> {
  const { companyId, year, month, dryRun = false, actorUserId = null } = params
  const leaveYear = getLeaveYear(new Date(Date.UTC(year, month - 1, 1)))
  const { yearStart, yearEnd } = getLeaveYearBoundaries(leaveYear)

  const [employees, leaveTypes] = await Promise.all([
    db.employee.findMany({
      where: {
        status: 'ACTIVE',
        assignments: { some: { companyId, isActive: true } },
        ...EXCLUDE_OWNER_EMPLOYEE_WHERE,
      },
      select: { id: true },
    }),
    db.leaveType.findMany({
      where: {
        companyId,
        isActive: true,
        isUnpaid: false,
        isCarryForwardEligible: true,
      },
      select: { id: true, name: true },
    }),
  ])

  let creditedRecords = 0
  let skippedRecords = 0
  let totalDaysCredited = new Prisma.Decimal('0.00')

  for (const emp of employees) {
    for (const lt of leaveTypes) {
      const outcome = await db.$transaction(async (tx) => {
        if (typeof tx.$queryRaw === 'function') {
          const lockKey = `leave_emp_${emp.id}_${companyId}`
          await tx.$queryRaw`SELECT 1 FROM (SELECT pg_advisory_xact_lock(hashtext(${lockKey}))) AS _lock`
        }

        const existingPeriod = await tx.leaveAccrualLedger.findFirst({
          where: {
            employeeId: emp.id,
            leaveTypeId: lt.id,
            year,
            month,
            entryType: LEAVE_ACCRUAL_ENTRY_TYPE.CARRY_FORWARD,
          },
          select: { id: true },
        })
        if (existingPeriod) {
          return { credited: false, amount: new Prisma.Decimal('0.00') }
        }

        if (typeof tx.$queryRaw === 'function') {
          await tx.$queryRaw`
            SELECT id FROM "LeaveBalance"
            WHERE "employeeId" = ${emp.id} AND "leaveTypeId" = ${lt.id} AND "year" = ${leaveYear}
            FOR UPDATE
          `
        }

        const [balance, pendingReqs, reservations, carryLedgerRows] = await Promise.all([
          tx.leaveBalance.findUnique({
            where: {
              employeeId_leaveTypeId_year: {
                employeeId: emp.id,
                leaveTypeId: lt.id,
                year: leaveYear,
              },
            },
          }),
          tx.leaveRequest.findMany({
            where: {
              employeeId: emp.id,
              leaveTypeId: lt.id,
              status: LEAVE_STATUS.PENDING,
              startDate: { gte: yearStart, lte: yearEnd },
            },
            select: { deductibleDays: true },
          }),
          pendingEncashments(tx, emp.id, leaveYear, { companyId, leaveTypeId: lt.id }),
          tx.leaveAccrualLedger.findMany({
            where: {
              employeeId: emp.id,
              leaveTypeId: lt.id,
              entryType: LEAVE_ACCRUAL_ENTRY_TYPE.CARRY_FORWARD,
              OR: [
                { year: leaveYear, month: { gte: 4 } },
                { year: leaveYear + 1, month: { lte: 3 } },
              ],
            },
            select: { deltaDays: true },
          }),
        ])

        if (!balance) {
          return { credited: false, amount: new Prisma.Decimal('0.00') }
        }

        const pendingDays = pendingReqs.reduce(
          (sum, r) => sum.add(toDecimal(r.deductibleDays)),
          new Prisma.Decimal('0.00')
        )

        // Annual cap counts only L04 allocations for this leave year (not legitimate
        // prior-year carriedForward opening balances). Existing ledger rows are
        // preserved as written, so use magnitude for both legacy positive and signed negative rows.
        const alreadyCarried = carryLedgerRows.reduce(
          (sum, row) => sum.add(toDecimal(row.deltaDays).abs()),
          new Prisma.Decimal('0.00')
        )

        // Prior L04 allocations already moved days out of `credited` into
        // `carriedForward`; subtract debits only to avoid double-counting those allocations.
        const eligibleUnused = computeEligibleUnusedForCarryForward({
          credited: balance.credited,
          used: balance.used,
          encashed: balance.encashed,
          lapsed: balance.lapsed,
          pending: pendingDays.add(reservations.get(lt.id) ?? 0),
          alreadyCarriedForwardThisYear: 0,
        })

        const { credit } = computeMonthlyCarryForward({
          eligibleUnused,
          alreadyCarriedForwardThisYear: alreadyCarried,
        })

        if (credit.lessThanOrEqualTo(0)) {
          return { credited: false, amount: new Prisma.Decimal('0.00') }
        }

        const allocation = applyCarryForwardAllocation({
          credited: balance.credited,
          carriedForward: balance.carriedForward,
          credit,
        })

        if (allocation.applied.lessThanOrEqualTo(0)) {
          return { credited: false, amount: new Prisma.Decimal('0.00') }
        }

        if (!dryRun) {
          const entry = await tx.leaveAccrualLedger.create({
            data: {
              companyId,
              employeeId: emp.id,
              leaveTypeId: lt.id,
              year,
              month,
              entryType: LEAVE_ACCRUAL_ENTRY_TYPE.CARRY_FORWARD,
              // Reclassification out of credited (total entitlement is unchanged).
              deltaDays: allocation.applied.neg(),
              ruleSnapshot: JSON.stringify({
                monthlyCap: '1.00',
                yearlyCap: '6.00',
                leaveYear,
                reclassifiedFrom: 'credited',
              }),
              reason: `Monthly carry-forward (${year}-${String(month).padStart(2, '0')})`,
              actorUserId,
            },
          })

          await tx.leaveBalance.update({
            where: { id: balance.id },
            data: {
              credited: allocation.credited,
              carriedForward: allocation.carriedForward,
            },
          })
          await logAudit(tx, actorUserId ?? '', AUDIT_ACTIONS.LEAVE_CARRY_FORWARD_CREDIT,
            'LeaveAccrualLedger', entry.id, {
              employeeId: emp.id, leaveTypeId: lt.id, year, month, leaveYear,
              days: allocation.applied.toFixed(2),
              before: { credited: balance.credited.toFixed(2), carriedForward: balance.carriedForward.toFixed(2) },
              after: { credited: allocation.credited.toFixed(2), carriedForward: allocation.carriedForward.toFixed(2) },
            }, { companyId })
        }

        return { credited: true, amount: allocation.applied }
      })

      if (outcome.credited) {
        creditedRecords += 1
        totalDaysCredited = totalDaysCredited.add(outcome.amount)
      } else {
        skippedRecords += 1
      }
    }
  }

  if (!dryRun && actorUserId) {
    // Summary only. Each committed ledger entry already has its own transactional audit.
    await logAuditSafe(db, actorUserId, AUDIT_ACTIONS.LEAVE_CARRY_FORWARD_RUN, 'Company', companyId, {
      companyId,
      year,
      month,
      leaveYear,
      creditedRecords,
      skippedRecords,
      totalDaysCredited: totalDaysCredited.toFixed(2),
    })
  }

  return {
    companyId,
    year,
    month,
    leaveYear,
    dryRun,
    totalPairs: employees.length * leaveTypes.length,
    creditedRecords,
    skippedRecords,
    totalDaysCredited: totalDaysCredited.toFixed(2),
  }
}
