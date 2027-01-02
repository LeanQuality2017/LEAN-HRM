import { lockPayrollPeriod } from '@/lib/attendance/lock'
import { Prisma } from '@prisma/client'
import { db } from '@/lib/db'
import { requireAuth, handle, ApiError, getScopedCompanyIds, assertCompanyInScope } from '@/lib/api-auth'
import { isPayrollEnabled } from '@/lib/feature-gates'
import { ROLES, AUDIT_ACTIONS, PAYROLL_STATUS } from '@/lib/constants'
import { logAudit } from '@/lib/audit'
import { validateBody, payrollAdjustmentCreateSchema } from '@/lib/validation'
import { parsePaginationParams } from '@/lib/pagination'
import { serializeMoney } from '@/lib/payroll/money'
import { toZonedParts, DEFAULT_TIMEZONE } from '@/lib/shared/timezone'

// GET /api/payroll/adjustments - list scoped payroll adjustments (SUPER_ADMIN, COMPANY_ADMIN only)
export async function GET(req: Request) {
  return handle(async () => {
    const auth = await requireAuth([ROLES.SUPER_ADMIN, ROLES.COMPANY_ADMIN])
    if (!isPayrollEnabled()) {
      return Response.json({ ok: true, data: [], page: 1, pageSize: 25, total: 0 })
    }

    const url = new URL(req.url)
    const companyId = url.searchParams.get('companyId') || undefined
    const status = url.searchParams.get('status') || undefined
    const employeeId = url.searchParams.get('employeeId') || undefined

    const scopedIds = await getScopedCompanyIds(auth)
    if (companyId) {
      assertCompanyInScope(companyId, scopedIds)
    }

    const where: Prisma.PayrollAdjustmentWhereInput = {}
    if (companyId) {
      where.companyId = companyId
    } else if (scopedIds !== null) {
      where.companyId = { in: scopedIds }
    }
    if (status) where.status = status
    if (employeeId) where.employeeId = employeeId

    const { page, pageSize, skip } = parsePaginationParams(url)

    const [total, rows] = await Promise.all([
      db.payrollAdjustment.count({ where }),
      db.payrollAdjustment.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip,
        take: pageSize,
        include: {
          company: { select: { id: true, name: true, code: true } },
          employee: {
            select: {
              id: true,
              employeeCode: true,
              user: { select: { name: true } },
            },
          },
          appliedRun: {
            select: { id: true, month: true, year: true, status: true },
          },
        },
      }),
    ])

    const data = rows.map((r) => ({
      ...r,
      amount: serializeMoney(r.amount),
      creditDays: r.creditDays != null ? r.creditDays.toString() : null,
    }))

    return Response.json({ ok: true, data, page, pageSize, total })
  })
}

// POST /api/payroll/adjustments - create a manual PENDING payroll adjustment (SUPER_ADMIN, COMPANY_ADMIN only)
export async function POST(req: Request) {
  return handle(async () => {
    const auth = await requireAuth([ROLES.SUPER_ADMIN, ROLES.COMPANY_ADMIN])
    if (!isPayrollEnabled()) {
      throw new ApiError(403, 'Payroll module is not enabled')
    }

    const body = validateBody(payrollAdjustmentCreateSchema, await req.json())
    const scopedIds = await getScopedCompanyIds(auth)
    assertCompanyInScope(body.companyId, scopedIds)

    const company = await db.company.findUnique({
      where: { id: body.companyId },
      select: { id: true, timezone: true },
    })
    if (!company) {
      throw new ApiError(404, 'Company not found')
    }

    const employee = await db.employee.findUnique({
      where: { id: body.employeeId },
      select: {
        id: true,
        assignments: {
          where: { companyId: body.companyId },
          select: { companyId: true },
        },
      },
    })
    if (!employee) {
      throw new ApiError(404, 'Employee not found')
    }
    if (employee.assignments.length === 0) {
      throw new ApiError(403, 'Forbidden: employee is not assigned to the specified company')
    }

    const tz = company.timezone || DEFAULT_TIMEZONE
    const nowParts = toZonedParts(new Date().toISOString(), tz)
    const amountDec = new Prisma.Decimal(body.amount)

    const created = await db.$transaction(async (tx) => {
      let targetMonth = nowParts.month
      let targetYear = nowParts.year
      // Lock in calendar order, including months without a run yet.
      for (;;) {
        await lockPayrollPeriod(tx, body.companyId, targetYear, targetMonth)
        const run = await tx.payrollRun.findUnique({
          where: {
            companyId_month_year: { companyId: body.companyId, month: targetMonth, year: targetYear },
          },
          select: { status: true },
        })
        if (!run || run.status === PAYROLL_STATUS.DRAFT) break
        targetMonth = (targetMonth % 12) + 1
        if (targetMonth === 1) targetYear += 1
      }

      const adj = await tx.payrollAdjustment.create({
        data: {
          companyId: body.companyId,
          employeeId: body.employeeId,
          type: body.type,
          amount: amountDec,
          reason: body.reason,
          status: 'PENDING',
          targetMonth,
          targetYear,
        },
        include: {
          company: { select: { id: true, name: true, code: true } },
          employee: {
            select: {
              id: true,
              employeeCode: true,
              user: { select: { name: true } },
            },
          },
        },
      })

      await logAudit(tx, auth.userId, AUDIT_ACTIONS.ADJUSTMENT_CREATE, 'PayrollAdjustment', adj.id, {
        companyId: body.companyId,
        employeeId: body.employeeId,
        type: body.type,
        amount: serializeMoney(amountDec),
        reason: body.reason,
        targetMonth,
        targetYear,
      })

      return adj
    })

    return Response.json(
      {
        ok: true,
        data: {
          ...created,
          amount: serializeMoney(created.amount),
          creditDays: created.creditDays != null ? created.creditDays.toString() : null,
        },
      },
      { status: 201 }
    )
  })
}
