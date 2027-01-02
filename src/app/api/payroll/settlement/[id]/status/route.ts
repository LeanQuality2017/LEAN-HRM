import { db } from '@/lib/db'
import {
  requireAuth,
  handle,
  ApiError,
  verifySuperadminStepUp,
  parseJsonBody,
} from '@/lib/api-auth'
import { AUDIT_ACTIONS, FULL_AND_FINAL_STATUS, ROLES } from '@/lib/constants'
import { isPayrollEnabled } from '@/lib/feature-gates'
import { logAudit } from '@/lib/audit'
import { validateBody, fullAndFinalStatusUpdateSchema } from '@/lib/validation'
import { lockPayrollPeriod } from '@/lib/attendance/lock'
import { lockEmployeeLifecycle } from '@/lib/employees/lifecycle-service'
import { exitMonthPayrollPeriod } from '@/lib/settlement/period'
import { loadFullAndFinalCaseForAuth, fullAndFinalCaseViewInclude } from '@/lib/settlement/case-access'
import {
  lockFullAndFinalCaseRow,
  recalculateCaseTotals,
} from '@/lib/settlement/case-service'
import { assertFullAndFinalTransition } from '@/lib/settlement/state'
import { serializeFullAndFinalCase } from '@/lib/settlement/view'

const TRANSITION_AUDIT: Record<string, string> = {
  [FULL_AND_FINAL_STATUS.PREPARED]: AUDIT_ACTIONS.FULL_AND_FINAL_PREPARE,
  [FULL_AND_FINAL_STATUS.APPROVED]: AUDIT_ACTIONS.FULL_AND_FINAL_APPROVE,
  [FULL_AND_FINAL_STATUS.PAID]: AUDIT_ACTIONS.FULL_AND_FINAL_PAY,
}

// PATCH /api/payroll/settlement/[id]/status - HR may PREPARE; SUPER_ADMIN approves and pays
export async function PATCH(req: Request, props: { params: Promise<{ id: string }> }) {
  return handle(async () => {
    const auth = await requireAuth([ROLES.SUPER_ADMIN, ROLES.HR])
    if (!isPayrollEnabled()) {
      throw new ApiError(403, 'Payroll module is not enabled in this environment')
    }
    const { id } = await props.params
    const body = validateBody(fullAndFinalStatusUpdateSchema, await parseJsonBody(req))

    if (auth.role === ROLES.HR && body.status !== FULL_AND_FINAL_STATUS.PREPARED) {
      throw new ApiError(403, 'HR can only mark a settlement case as PREPARED')
    }

    // Marking PAID certifies an externally completed payment; require the same
    // step-up credential proof used for payroll payment.
    if (body.status === FULL_AND_FINAL_STATUS.PAID) {
      if (auth.role !== ROLES.SUPER_ADMIN) {
        throw new ApiError(403, 'Forbidden: only Super Admin can mark a settlement as PAID')
      }
      const target = await db.fullAndFinalCase.findUnique({ where: { id }, select: { companyId: true } })
      if (!body.email || !body.password) {
        await logAudit(db, auth.userId, AUDIT_ACTIONS.STEP_UP_FAILURE, 'FullAndFinalCase', id, {
          companyId: target?.companyId,
          reason: 'Missing step-up credentials in request body',
        }).catch(() => {})
        throw new ApiError(
          403,
          'Forbidden: step-up authentication required (email and password must be provided in request body)'
        )
      }
      try {
        await verifySuperadminStepUp(auth, body.email, body.password, req, target?.companyId)
      } catch (err) {
        if (err instanceof ApiError && err.status === 401) {
          throw new ApiError(403, err.message)
        }
        throw err
      }
    }

    const scoped = await loadFullAndFinalCaseForAuth(auth, id)

    const updated = await db.$transaction(async (tx) => {
      // Global lock order: lockEmployeeLifecycle(employeeId) -> FullAndFinalCase FOR UPDATE
      await lockEmployeeLifecycle(tx, scoped.employeeId)
      const locked = await lockFullAndFinalCaseRow(tx, scoped.id)
      if (!locked) {
        throw new ApiError(404, 'Settlement case not found')
      }
      if (locked.companyId !== scoped.companyId || locked.employeeId !== scoped.employeeId) {
        throw new ApiError(409, 'Settlement case ownership changed concurrently. Refresh and try again.')
      }

      const row = await tx.fullAndFinalCase.findUniqueOrThrow({
        where: { id: locked.id },
        include: {
          company: { select: { timezone: true } },
          employee: { select: { id: true, userId: true } },
        },
      })

      // FIN-22: HR cannot prepare their own settlement case, even via idempotent repeat or cross-actor creation.
      if (
        auth.role === ROLES.HR &&
        (auth.userId === row.employee.userId || auth.employeeId === row.employeeId)
      ) {
        throw new ApiError(403, 'Forbidden: HR cannot prepare their own settlement case')
      }

      // Global lock order: lockEmployeeLifecycle -> FullAndFinalCase FOR UPDATE -> lockPayrollPeriod(companyId, year, month)
      const period = exitMonthPayrollPeriod(row.exitDate, row.company.timezone || 'Asia/Kolkata')
      await lockPayrollPeriod(tx, row.companyId, period.year, period.month)

      if (row.status === FULL_AND_FINAL_STATUS.PAID) {
        throw new ApiError(400, 'Paid full and final cases are fully immutable')
      }

      if (row.status === body.status) {
        return tx.fullAndFinalCase.findUniqueOrThrow({
          where: { id: row.id },
          include: fullAndFinalCaseViewInclude,
        })
      }

      // Pre-validate state adjacency, salary computation, and block reason BEFORE writing totals
      assertFullAndFinalTransition(row.status, body.status, {
        salaryComputed: row.salaryComputedAt !== null,
        overlapReviewRequired: false,
        overlapReviewedAt: null,
        blockReason: row.blockReason,
      })

      const totals = await recalculateCaseTotals(
        tx,
        {
          id: row.id,
          companyId: row.companyId,
          employeeId: row.employeeId,
          exitDate: row.exitDate,
          overlapPayrollRunId: row.overlapPayrollRunId,
          overlapReviewNote: row.overlapReviewNote,
          overlapReviewedAt: row.overlapReviewedAt,
          overlapReviewedById: row.overlapReviewedById,
          company: row.company,
          finalNet: row.finalNet,
          salaryComputedAt: row.salaryComputedAt,
          status: row.status,
          finalSalaryIncluded: row.finalSalaryIncluded,
        },
        { allowedStatuses: [row.status] }
      )

      assertFullAndFinalTransition(row.status, body.status, {
        salaryComputed: row.salaryComputedAt !== null,
        overlapReviewRequired: totals.overlapReviewRequired,
        overlapReviewedAt: totals.overlapReviewedAt,
        blockReason: row.blockReason,
      })

      const now = new Date()
      let data: {
        status: string
        preparedAt?: Date
        preparedById?: string
        approvedAt?: Date
        approvedById?: string
        paidAt?: Date
        paidById?: string
        paymentNote?: string | null
      }
      if (body.status === FULL_AND_FINAL_STATUS.PREPARED) {
        data = { status: body.status, preparedAt: now, preparedById: auth.userId }
      } else if (body.status === FULL_AND_FINAL_STATUS.APPROVED) {
        data = { status: body.status, approvedAt: now, approvedById: auth.userId }
      } else {
        data = {
          status: body.status,
          paidAt: now,
          paidById: auth.userId,
          paymentNote: body.paymentNote ? body.paymentNote : null,
        }
      }

      const claimed = await tx.fullAndFinalCase.updateMany({
        where: { id: row.id, status: row.status },
        data,
      })
      if (claimed.count === 0) {
        throw new ApiError(409, 'Settlement case status changed concurrently. Refresh and try again.')
      }

      await logAudit(
        tx,
        auth.userId,
        TRANSITION_AUDIT[body.status] ?? AUDIT_ACTIONS.FULL_AND_FINAL_PREPARE,
        'FullAndFinalCase',
        row.id,
        {
          companyId: row.companyId,
          employeeId: row.employeeId,
          from: row.status,
          to: body.status,
          totalAdditions: totals.totalAdditions.toString(),
          totalDeductions: totals.totalDeductions.toString(),
          netPayable: totals.netPayable.toString(),
          recoverableBalance: totals.recoverableBalance.toString(),
          overlapReviewRequired: totals.overlapReviewRequired,
          ...(body.status === FULL_AND_FINAL_STATUS.PAID ? { paymentNote: body.paymentNote ?? null } : {}),
        },
        { companyId: row.companyId }
      )

      return tx.fullAndFinalCase.findUniqueOrThrow({
        where: { id: row.id },
        include: fullAndFinalCaseViewInclude,
      })
    })

    return Response.json({ ok: true, data: serializeFullAndFinalCase(updated, auth.role) })
  })
}
