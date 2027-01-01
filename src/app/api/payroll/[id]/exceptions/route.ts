import { logAudit } from '@/lib/audit'
import { z } from 'zod'
import { db } from '@/lib/db'
import { requireAuth, handle, ApiError, assertCompanyInScope, getScopedCompanyIds } from '@/lib/api-auth'
import { isPayrollEnabled } from '@/lib/feature-gates'
import { ROLES, PAYROLL_STATUS, AUDIT_ACTIONS } from '@/lib/constants'
import { validateBody } from '@/lib/validation'
import { getUnresolvedAttendanceExceptions } from '@/lib/payroll/exceptions'
import { recalculateDraftEmployeeLine } from '@/lib/payroll/recalculate-draft'
import { normalizeDateKey, dateKeyToUtcDate, DEFAULT_TIMEZONE } from '@/lib/shared/timezone'
import { assertAttendanceNotLocked, lockPayrollRunRow } from '@/lib/attendance/lock'

const exceptionResolveSchema = z.object({
  employeeId: z.string().min(1, 'employeeId is required'),
  date: z.string().min(1, 'date is required'),
  action: z.enum(['MARK_LOP', 'REGULARIZE', 'REGULARIZE_HALF_DAY']),
  reason: z.string().optional(),
})

// GET /api/payroll/[id]/exceptions - list unresolved attendance exceptions for this run (SUPER_ADMIN, COMPANY_ADMIN only)
export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  return handle(async () => {
    const auth = await requireAuth([ROLES.SUPER_ADMIN, ROLES.COMPANY_ADMIN])
    if (!isPayrollEnabled()) {
      throw new ApiError(403, 'Payroll module is not enabled in this environment')
    }
    const { id } = await params

    const run = await db.payrollRun.findUnique({
      where: { id },
      select: { id: true, companyId: true, month: true, year: true, status: true, company: { select: { timezone: true } } },
    })
    if (!run) {
      throw new ApiError(404, 'Payroll run not found')
    }

    const scopedIds = await getScopedCompanyIds(auth)
    assertCompanyInScope(run.companyId, scopedIds)

    const exceptions = await getUnresolvedAttendanceExceptions(run.companyId, run.month, run.year)
    return Response.json({ ok: true, data: exceptions, count: exceptions.length })
  })
}

// POST /api/payroll/[id]/exceptions - resolve an attendance exception (MARK_LOP or REGULARIZE)
export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  return handle(async () => {
    const auth = await requireAuth([ROLES.SUPER_ADMIN, ROLES.COMPANY_ADMIN])
    if (!isPayrollEnabled()) {
      throw new ApiError(403, 'Payroll module is not enabled in this environment')
    }
    const { id } = await params

    const run = await db.payrollRun.findUnique({
      where: { id },
      select: { id: true, companyId: true, month: true, year: true, status: true, company: { select: { timezone: true } } },
    })
    if (!run) {
      throw new ApiError(404, 'Payroll run not found')
    }

    if (run.status === 'PAID') {
      throw new ApiError(400, 'Paid payroll records are immutable')
    }

    const scopedIds = await getScopedCompanyIds(auth)
    assertCompanyInScope(run.companyId, scopedIds)

    const body = validateBody(exceptionResolveSchema, await req.json())

    const companyTz = run.company?.timezone || undefined
    const dateKey = normalizeDateKey(body.date, companyTz || DEFAULT_TIMEZONE)
    const normalizedDate = dateKeyToUtcDate(dateKey)

    const isLop = body.action === 'MARK_LOP'
    const status = body.action === 'MARK_LOP' ? 'ABSENT' : body.action === 'REGULARIZE_HALF_DAY' ? 'HALF_DAY' : 'PRESENT'
    const notes = body.reason || (body.action === 'MARK_LOP' ? 'Marked LOP via payroll exception' : body.action === 'REGULARIZE_HALF_DAY' ? 'Regularized half day via payroll exception' : 'Regularized via payroll exception')

    const { attendance, recalculation } = await db.$transaction(async (tx) => {
      // Lock the PayrollRun row FIRST so concurrent DRAFT -> LOCKED / PROCESSED / PAID transitions
      // serialize strictly and stale pre-transaction status can never authorize draft recalculation.
      const lockedRun = await lockPayrollRunRow(tx, id)
      if (!lockedRun) {
        throw new ApiError(404, 'Payroll run not found')
      }
      assertCompanyInScope(lockedRun.companyId, scopedIds)

      if (lockedRun.status === PAYROLL_STATUS.PAID) {
        throw new ApiError(400, 'Paid payroll records are immutable')
      }

      await assertAttendanceNotLocked(lockedRun.companyId, normalizedDate, tx, companyTz, { allowLockedStatus: true })

      const where = {
        employeeId_companyId_date: {
          employeeId: body.employeeId, companyId: lockedRun.companyId, date: normalizedDate,
        },
      }
      const before = lockedRun.status === PAYROLL_STATUS.LOCKED
        ? await tx.attendance.findUnique({ where, select: { status: true, isLop: true } })
        : null
      const savedAttendance = await tx.attendance.upsert({
        where,
        update: {
          status,
          isLop,
          source: 'MANUAL',
          note: notes,
        },
        create: {
          employeeId: body.employeeId,
          companyId: lockedRun.companyId,
          date: normalizedDate,
          status,
          isLop,
          source: 'MANUAL',
          note: notes,
        },
      })

      if (lockedRun.status === PAYROLL_STATUS.LOCKED) {
        await logAudit(tx, auth.userId, AUDIT_ACTIONS.PAYROLL_EXCEPTION_RESOLVE, 'PayrollRun', lockedRun.id, {
          employeeId: body.employeeId, dateKey, action: body.action, runStatus: lockedRun.status,
          before, after: { status: savedAttendance.status, isLop: savedAttendance.isLop },
        }, { companyId: lockedRun.companyId })
      }

      // Automatically recalculate affected employee ONLY while the locked PayrollRun row is DRAFT.
      // Never mutate LOCKED, PROCESSED, or PAID payroll results.
      const recalc =
        lockedRun.status === PAYROLL_STATUS.DRAFT
          ? await recalculateDraftEmployeeLine(tx, {
              run: lockedRun,
              employeeId: body.employeeId,
              userId: auth.userId,
              trigger: `EXCEPTION_${body.action}`,
            })
          : { recalculated: false, reason: 'NON_DRAFT_RUN' as const }

      return { attendance: savedAttendance, recalculation: recalc }
    })

    return Response.json({
      ok: true,
      message: `Exception resolved as ${body.action}`,
      data: attendance,
      recalculated: recalculation.recalculated,
    })
  })
}
