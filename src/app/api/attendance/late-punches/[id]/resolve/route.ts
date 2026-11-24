import { z } from 'zod'
import { Prisma } from '@prisma/client'
import { db } from '@/lib/db'
import { requireAuth, handle, ApiError, getScopedCompanyIds, assertCompanyInScope } from '@/lib/api-auth'
import { HR_ROLES } from '@/lib/constants'
import { validateBody } from '@/lib/validation'
import { normalizeDateKey, dateKeyToUtcDate, DEFAULT_TIMEZONE } from '@/lib/calendar'

const resolveSchema = z.object({
  action: z.enum(['APPROVE', 'REJECT']),
  reason: z.string().optional(),
  creditDays: z.number().refine((val) => val === 0.5 || val === 1, {
    message: 'creditDays must be 0.5 or 1',
  }).optional(),
  amount: z.any().optional(),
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

    const rawJson = await req.json()
    if (rawJson.amount !== undefined) {
      throw new ApiError(400, 'amount is not accepted; creditDays must be used')
    }

    const body = validateBody(resolveSchema, rawJson)

    if (body.action === 'REJECT') {
      if (!body.reason || body.reason.trim().length === 0) {
        throw new ApiError(400, 'Reason is required to reject a late punch')
      }
      const updated = await db.latePunchQueue.update({
        where: { id },
        data: {
          status: 'REJECTED',
          rejectReason: body.reason,
          resolvedAt: new Date(),
          resolvedById: auth.userId,
        },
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
      const targetDate = (queueItem as any).punchDate || queueItem.punchTime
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

      if (
        att &&
        !att.isLop &&
        att.status !== 'ABSENT' &&
        att.status !== 'LOP'
      ) {
        throw new ApiError(409, 'Date already credited: employee has non-LOP attendance on this date')
      }

      const leave = await tx.leaveRequest.findFirst({
        where: {
          employeeId: queueItem.employeeId,
          status: 'APPROVED',
          startDate: { lte: normalizedDate },
          endDate: { gte: normalizedDate },
          leaveType: { isUnpaid: false },
        },
      })
      if (leave) {
        throw new ApiError(409, 'Date already credited: employee has approved paid leave on this date')
      }

      const holiday = await tx.holiday.findFirst({
        where: {
          companyId: queueItem.companyId,
          date: normalizedDate,
        },
      })
      if (holiday) {
        throw new ApiError(409, 'Date already credited: holiday on this date')
      }

      const override = await tx.calendarOverride.findUnique({
        where: {
          companyId_date: {
            companyId: queueItem.companyId,
            date: normalizedDate,
          },
        },
      })
      if (override && (override.type === 'HOLIDAY' || override.type === 'WEEK_OFF')) {
        throw new ApiError(409, 'Date already credited: calendar override on this date')
      }

      // Mark queue item APPROVED
      const updatedQueue = await tx.latePunchQueue.update({
        where: { id },
        data: {
          status: 'APPROVED',
          resolvedAt: new Date(),
          resolvedById: auth.userId,
        },
      })

      // Target next month
      const targetMonth = (queueItem.targetMonth % 12) + 1
      const targetYear = queueItem.targetMonth === 12 ? queueItem.targetYear + 1 : queueItem.targetYear

      // Create PayrollAdjustment for next run with dynamic rate computation
      const adjustment = await tx.payrollAdjustment.create({
        data: {
          companyId: queueItem.companyId,
          employeeId: queueItem.employeeId,
          sourceLatePunchId: queueItem.id,
          creditDays: new Prisma.Decimal(approvedCreditDays),
          amount: new Prisma.Decimal('0.00'),
          type: 'ADDITION',
          reason: body.reason || `Late punch credit (${approvedCreditDays} day)`,
          status: 'PENDING',
          targetMonth,
          targetYear,
        },
      })

      return { queue: updatedQueue, adjustment }
    })

    return Response.json({
      ok: true,
      message: 'Late punch approved and payroll adjustment queued',
      data: result,
    }, { status: 200 })
  })
}
