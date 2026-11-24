import { z } from 'zod'
import { Prisma } from '@prisma/client'
import { db } from '@/lib/db'
import { requireAuth, handle, ApiError, getScopedCompanyIds, assertCompanyInScope } from '@/lib/api-auth'
import { HR_ROLES } from '@/lib/constants'
import { validateBody } from '@/lib/validation'
import { toDecimal } from '@/lib/payroll/money'

const resolveSchema = z.object({
  action: z.enum(['APPROVE', 'REJECT']),
  reason: z.string().optional(),
  amount: z.union([z.number(), z.string()]).optional(),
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

    const body = validateBody(resolveSchema, await req.json())

    if (body.action === 'REJECT' && (!body.reason || body.reason.trim().length === 0)) {
      throw new ApiError(400, 'Reason is required to reject a late punch')
    }

    const result = await db.$transaction(async (tx) => {
      if (body.action === 'REJECT') {
        const updated = await tx.latePunchQueue.update({
          where: { id },
          data: {
            status: 'REJECTED',
            rejectReason: body.reason,
            resolvedAt: new Date(),
            resolvedById: auth.userId,
          },
        })
        return { queue: updated, adjustment: null }
      }

      // Action is APPROVE -> mark queue item APPLIED and create PayrollAdjustment for next run
      const updatedQueue = await tx.latePunchQueue.update({
        where: { id },
        data: {
          status: 'APPLIED',
          resolvedAt: new Date(),
          resolvedById: auth.userId,
        },
      })

      // Calculate adjustment amount (1 day salary or provided amount)
      let adjustmentAmount: Prisma.Decimal
      if (body.amount !== undefined) {
        adjustmentAmount = toDecimal(body.amount)
      } else {
        const baseSalary = toDecimal(queueItem.employee.baseSalary ?? 0)
        adjustmentAmount = baseSalary.isZero()
          ? new Prisma.Decimal('2000.00')
          : baseSalary.div(new Prisma.Decimal('25.00')).toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP)
      }

      // Target next month
      const targetMonth = (queueItem.targetMonth % 12) + 1
      const targetYear = queueItem.targetMonth === 12 ? queueItem.targetYear + 1 : queueItem.targetYear

      const adjustment = await tx.payrollAdjustment.create({
        data: {
          companyId: queueItem.companyId,
          employeeId: queueItem.employeeId,
          amount: adjustmentAmount,
          type: 'ADDITION',
          reason: body.reason || `Credit for late biometric punch on ${queueItem.punchTime.toISOString().split('T')[0]}`,
          status: 'PENDING',
          targetMonth,
          targetYear,
        },
      })

      return { queue: updatedQueue, adjustment }
    })

    return Response.json({
      ok: true,
      message: `Late punch ${body.action === 'APPROVE' ? 'approved and payroll adjustment queued' : 'rejected'}`,
      data: result,
    })
  })
}

