import { logAudit } from '@/lib/audit'
import { z } from 'zod'
import { Prisma } from '@prisma/client'
import { db } from '@/lib/db'
import { requireAuth, handle, ApiError, getScopedCompanyIds, assertCompanyInScope, parseJsonBody } from '@/lib/api-auth'
import { AUDIT_ACTIONS, HR_ROLES } from '@/lib/constants'
import { validateBody } from '@/lib/validation'
import { getCompanyDayStatus } from '@/lib/calendar'
import { normalizeDateKey, dateKeyToUtcDate, DEFAULT_TIMEZONE } from '@/lib/shared/timezone'
import { perDayRate } from '@/lib/payroll/rate'
import { resolveCompanyPayRuleForPeriod } from '@/lib/payroll/policy'

const resolveSchema = z
  .object({
    action: z.enum(['APPROVE', 'REJECT']),
    reason: z.string().optional(),
    creditDays: z
      .number()
      .refine((val) => val === 0.5 || val === 1, {
        message: 'creditDays must be 0.5 or 1',
      })
      .optional(),
    amount: z.unknown().optional(),
  })
  .superRefine((data, ctx) => {
    if (data.amount !== undefined) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['amount'],
        message: 'amount is not accepted; creditDays must be used',
      })
    }
  })

// POST /api/attendance/late-punches/[id]/resolve
export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  return handle(async () => {
    const auth = await requireAuth(HR_ROLES)
    const { id } = await params

    const queueItem = await db.latePunchQueue.findUnique({
      where: { id },
      include: { employee: true },
    })
    if (!queueItem) {
      throw new ApiError(404, 'Late punch queue record not found')
    }

    if (queueItem.status !== 'PENDING') {
      throw new ApiError(400, `Late punch record is already ${queueItem.status}`)
    }

    const scopedIds = await getScopedCompanyIds(auth)
    assertCompanyInScope(queueItem.companyId, scopedIds)

    const body = validateBody(resolveSchema, await parseJsonBody(req))

    if (body.action === 'REJECT') {
      if (!body.reason || body.reason.trim().length === 0) {
        throw new ApiError(400, 'Reason is required to reject a late punch')
      }
      const updated = await db.$transaction(async (tx) => {
        const claimed = await tx.latePunchQueue.updateMany({
          where: { id, companyId: queueItem.companyId, employeeId: queueItem.employeeId, status: 'PENDING' },
          data: {
            status: 'REJECTED',
            rejectReason: body.reason,
            resolvedAt: new Date(),
            resolvedById: auth.userId,
          },
        })
        if (claimed.count === 0) {
          throw new ApiError(409, 'Late punch record was already resolved')
        }
        await logAudit(tx, auth.userId, AUDIT_ACTIONS.LATE_PUNCH_REJECT, 'LatePunchQueue', id, {
          employeeId: queueItem.employeeId, before: 'PENDING', after: 'REJECTED',
        }, { companyId: queueItem.companyId })
        return tx.latePunchQueue.findUniqueOrThrow({ where: { id } })
      })
      return Response.json({
        ok: true,
        message: 'Late punch rejected',
        data: { queue: updated, adjustment: null },
      })
    }

    // Action is APPROVE -> creditDays must be in {0.5, 1}
    if (body.creditDays === undefined || (body.creditDays !== 0.5 && body.creditDays !== 1)) {
      throw new ApiError(400, 'creditDays must be 0.5 or 1')
    }
    const approvedCreditDays: number = body.creditDays

    const result = await db.$transaction(async (tx) => {
      // Validate employee was NOT already credit-earning on punchDate
      const targetDate = queueItem.punchDate || queueItem.punchTime
      const dateKey = normalizeDateKey(targetDate, DEFAULT_TIMEZONE)
      const normalizedDate = dateKeyToUtcDate(dateKey)

      const att = await tx.attendance.findUnique({
        where: {
          employeeId_date: {
            employeeId: queueItem.employeeId,
            date: normalizedDate,
          },
        },
      })

      if (att) {
        const isExcluded = att.status === 'ABSENT' || att.status === 'LOP' || att.isLop
        if (!isExcluded) {
          throw new ApiError(409, `Date already credited: employee has non-LOP attendance on this date`)
        }
      }

      const leave = await tx.leaveRequest.findFirst({
        where: {
          employeeId: queueItem.employeeId,
          status: 'APPROVED',
          startDate: { lte: normalizedDate },
          endDate: { gte: normalizedDate },
        },
      })
      if (leave) {
        throw new ApiError(409, 'Date already credited: employee has approved leave on this date')
      }

      const dayStatus = await getCompanyDayStatus(queueItem.companyId, normalizedDate, tx)
      if (dayStatus === 'HOLIDAY' || dayStatus === 'WEEK_OFF') {
        throw new ApiError(409, `Date already credited: ${dayStatus.toLowerCase().replace('_', '-')} on this date`)
      }

      // F3: Calculate amount = creditDays * perDayRate of original punch month at approval time
      const punchMonth = queueItem.targetMonth
      const punchYear = queueItem.targetYear
      const resolvedPayRule = await resolveCompanyPayRuleForPeriod(
        tx,
        queueItem.companyId,
        punchYear,
        punchMonth
      )
      if (!resolvedPayRule) {
        throw new ApiError(400, 'Company pay rule is not configured')
      }
      const payRule = resolvedPayRule.raw

      const empRecord = await tx.employee.findUnique({
        where: { id: queueItem.employeeId },
        include: {
          salaryStructures: {
            include: { components: true },
            orderBy: { effectiveFrom: 'desc' },
          },
          salaryRevisions: {
            orderBy: { effectiveFrom: 'desc' },
          },
        },
      })

      const dailyRate = perDayRate({
        employee: empRecord,
        payRule,
        month: punchMonth,
        year: punchYear,
      })
      const creditAmount = dailyRate.mul(new Prisma.Decimal(approvedCreditDays)).toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP)

      // Atomically claim PENDING queue item inside the transaction before creating PayrollAdjustment
      const claimed = await tx.latePunchQueue.updateMany({
        where: { id, companyId: queueItem.companyId, employeeId: queueItem.employeeId, status: 'PENDING' },
        data: {
          status: 'APPROVED',
          resolvedAt: new Date(),
          resolvedById: auth.userId,
        },
      })
      if (claimed.count === 0) {
        throw new ApiError(409, 'Late punch record was already resolved')
      }
      const updatedQueue = await tx.latePunchQueue.findUniqueOrThrow({ where: { id } })

      // Target next month
      const targetMonth = (queueItem.targetMonth % 12) + 1
      const targetYear = queueItem.targetMonth === 12 ? queueItem.targetYear + 1 : queueItem.targetYear

      // Create PayrollAdjustment for next run with calculated amount stored
      const adjustment = await tx.payrollAdjustment.create({
        data: {
          companyId: queueItem.companyId,
          employeeId: queueItem.employeeId,
          sourceLatePunchId: queueItem.id,
          creditDays: new Prisma.Decimal(approvedCreditDays),
          amount: creditAmount,
          type: 'ADDITION',
          reason: body.reason || `Late punch credit (${approvedCreditDays} day)`,
          status: 'PENDING',
          targetMonth,
          targetYear,
        },
      })

      await logAudit(tx, auth.userId, AUDIT_ACTIONS.LATE_PUNCH_APPROVE, 'LatePunchQueue', id, {
        employeeId: queueItem.employeeId, before: 'PENDING', after: 'APPROVED',
        adjustmentId: adjustment.id, creditDays: approvedCreditDays.toFixed(2), targetMonth, targetYear,
      }, { companyId: queueItem.companyId })
      return { queue: updatedQueue, adjustment }
    })

    return Response.json({
      ok: true,
      message: 'Late punch approved and payroll adjustment queued',
      data: result,
    }, { status: 200 })
  })
}
