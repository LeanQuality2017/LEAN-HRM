import { db } from '@/lib/db'
import {
  requireAuth,
  handle,
  ApiError,
  getScopedCompanyIds,
  assertCompanyInScope,
} from '@/lib/api-auth'
import { HR_ROLES, AUDIT_ACTIONS } from '@/lib/constants'
import { validateBody, leaveAccrualRunSchema } from '@/lib/validation'
import { logAudit } from '@/lib/audit'
import { toZonedParts } from '@/lib/attendance/timezone'
import { runMonthlyAccrual, type MonthlyAccrualResult } from '@/lib/leave/accrual-runner'

class DryRunRollback extends Error {
  readonly result: MonthlyAccrualResult

  constructor(result: MonthlyAccrualResult) {
    super('DRY_RUN_ROLLBACK')
    this.result = result
  }
}

// GET /api/leave/accrual?companyId=&year= - list current LeaveBalance rows for scoped company + year
export async function GET(req: Request) {
  return handle(async () => {
    const auth = await requireAuth(HR_ROLES)
    const scopedIds = await getScopedCompanyIds(auth)
    const { searchParams } = new URL(req.url)

    const companyId = searchParams.get('companyId')?.trim() || ''
    if (!companyId) {
      throw new ApiError(400, 'companyId is required')
    }
    assertCompanyInScope(companyId, scopedIds)

    const company = await db.company.findUnique({
      where: { id: companyId },
      select: { id: true, isActive: true, timezone: true },
    })
    if (!company || !company.isActive) {
      throw new ApiError(404, 'Company not found')
    }

    const tz = company.timezone || 'Asia/Kolkata'
    const currentYear = toZonedParts(new Date().toISOString(), tz).year
    const yearParam = searchParams.get('year')?.trim()
    let year = currentYear
    if (yearParam) {
      const parsed = Number(yearParam)
      if (!Number.isInteger(parsed) || parsed < 2000 || parsed > 2100) {
        throw new ApiError(400, 'year must be an integer between 2000 and 2100')
      }
      year = parsed
    }

    const rows = await db.leaveBalance.findMany({
      where: {
        year,
        leaveType: { companyId },
      },
      select: {
        employeeId: true,
        credited: true,
        used: true,
        carriedForward: true,
        lapsed: true,
        lastAccruedMonth: true,
        employee: {
          select: {
            employeeCode: true,
            user: { select: { name: true } },
          },
        },
        leaveType: {
          select: { name: true },
        },
      },
      orderBy: [
        { employee: { employeeCode: 'asc' } },
        { leaveType: { name: 'asc' } },
      ],
      take: 500,
    })

    const data = rows.map((r) => ({
      employeeId: r.employeeId,
      employeeCode: r.employee.employeeCode,
      employeeName: r.employee.user.name,
      leaveTypeName: r.leaveType.name,
      credited: r.credited.toFixed(2),
      used: r.used.toFixed(2),
      carriedForward: r.carriedForward.toFixed(2),
      lapsed: r.lapsed.toFixed(2),
      lastAccruedMonth: r.lastAccruedMonth,
    }))

    return Response.json({ ok: true, data, year, companyId })
  })
}

// POST /api/leave/accrual - manual, audited, idempotent monthly leave accrual trigger
export async function POST(req: Request) {
  return handle(async () => {
    const auth = await requireAuth(HR_ROLES)
    const raw = await req.json().catch(() => null)
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
      throw new ApiError(400, 'Invalid JSON body')
    }

    const body = validateBody(leaveAccrualRunSchema, raw)
    const scopedIds = await getScopedCompanyIds(auth)
    assertCompanyInScope(body.companyId, scopedIds)

    const company = await db.company.findUnique({
      where: { id: body.companyId },
      select: { id: true, isActive: true, timezone: true },
    })
    if (!company || !company.isActive) {
      throw new ApiError(404, 'Company not found')
    }

    const tz = company.timezone || 'Asia/Kolkata'
    const nowZoned = toZonedParts(new Date().toISOString(), tz)
    if (
      body.year > nowZoned.year ||
      (body.year === nowZoned.year && body.month > nowZoned.month)
    ) {
      throw new ApiError(400, 'Cannot run accrual for a future period')
    }

    const dryRun = body.dryRun === true
    let result: MonthlyAccrualResult

    if (dryRun) {
      try {
        await db.$transaction(async (tx) => {
          const r = await runMonthlyAccrual({
            companyId: body.companyId,
            year: body.year,
            month: body.month,
            tx,
          })
          throw new DryRunRollback(r)
        })
        throw new Error('Unreachable: DryRunRollback was not thrown')
      } catch (err) {
        if (err instanceof DryRunRollback) {
          result = err.result
        } else {
          throw err
        }
      }
    } else {
      result = await runMonthlyAccrual({
        companyId: body.companyId,
        year: body.year,
        month: body.month,
      })
    }

    await logAudit(db, auth.userId, AUDIT_ACTIONS.LEAVE_ACCRUAL_RUN, 'Company', body.companyId, {
      year: body.year,
      month: body.month,
      dryRun,
      ...result,
    })

    return Response.json({ ok: true, data: { ...result, dryRun } })
  })
}
