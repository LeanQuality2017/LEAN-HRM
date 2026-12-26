import { Prisma } from '@prisma/client'
import { isOwnerRole } from '@/lib/employees/owner-eligibility'
import { db } from '@/lib/db'
import {
  requireAuth,
  handle,
  ApiError,
  assertCompanyInScope,
  getScopedCompanyIds,
} from '@/lib/api-auth'
import { AUDIT_ACTIONS, FULL_AND_FINAL_STATUSES, ROLES } from '@/lib/constants'
import { isPayrollEnabled } from '@/lib/feature-gates'
import { logAudit } from '@/lib/audit'
import { parsePaginationParams } from '@/lib/pagination'
import { validateBody, fullAndFinalCaseCreateSchema } from '@/lib/validation'
import { dateKeyToUtcDate, zonedDateKey } from '@/lib/shared/timezone'
import { serializeFullAndFinalCase } from '@/lib/settlement/view'
import { fullAndFinalCaseViewInclude } from '@/lib/settlement/case-access'

// GET /api/payroll/settlement - list settlement cases in scope
export async function GET(req: Request) {
  return handle(async () => {
    const auth = await requireAuth([ROLES.SUPER_ADMIN, ROLES.HR])
    if (!isPayrollEnabled()) {
      throw new ApiError(403, 'Payroll module is not enabled in this environment')
    }
    const url = new URL(req.url)
    const scopedIds = await getScopedCompanyIds(auth)
    const { page, pageSize, skip } = parsePaginationParams(url)

    const companyId = url.searchParams.get('companyId')
    const status = url.searchParams.get('status')

    if (companyId) {
      assertCompanyInScope(companyId, scopedIds)
    }
    if (status && !(FULL_AND_FINAL_STATUSES as readonly string[]).includes(status)) {
      throw new ApiError(400, 'Unknown settlement status filter')
    }

    const where: Prisma.FullAndFinalCaseWhereInput = {}
    if (companyId) {
      where.companyId = companyId
    } else if (scopedIds) {
      where.companyId = { in: scopedIds }
    }
    if (status) {
      where.status = status
    }

    const [total, rows] = await Promise.all([
      db.fullAndFinalCase.count({ where }),
      db.fullAndFinalCase.findMany({
        where,
        skip,
        take: pageSize,
        orderBy: [{ exitDate: 'desc' }, { createdAt: 'desc' }],
        include: fullAndFinalCaseViewInclude,
      }),
    ])

    return Response.json({
      ok: true,
      data: rows.map((row) => serializeFullAndFinalCase(row, auth.role)),
      page,
      pageSize,
      total,
    })
  })
}

// POST /api/payroll/settlement - HR (or SUPER_ADMIN) creates a case for an in-scope employee
export async function POST(req: Request) {
  return handle(async () => {
    const auth = await requireAuth([ROLES.SUPER_ADMIN, ROLES.HR])
    if (!isPayrollEnabled()) {
      throw new ApiError(403, 'Payroll module is not enabled in this environment')
    }
    const body = validateBody(fullAndFinalCaseCreateSchema, await req.json())
    const scopedIds = await getScopedCompanyIds(auth)

    const created = await db.$transaction(async (tx) => {
      const employee = await tx.employee.findUnique({
        where: { id: body.employeeId },
        include: {
          user: { select: { role: true } },
          assignments: { select: { companyId: true } },
        },
      })
      if (!employee) {
        throw new ApiError(404, 'Employee not found')
      }
      if (isOwnerRole(employee.user.role)) {
        throw new ApiError(403, 'Forbidden: business owner accounts are excluded from Full & Final settlements')
      }

      const assignedCompanyIds = employee.assignments.map((a) => a.companyId)
      let companyId = body.companyId

      if (companyId) {
        assertCompanyInScope(companyId, scopedIds)
        if (!assignedCompanyIds.includes(companyId)) {
          throw new ApiError(400, 'Employee is not assigned to the selected company')
        }
      } else {
        const allowed = assignedCompanyIds.filter(
          (id) => scopedIds === null || scopedIds.includes(id)
        )
        if (allowed.length === 0) {
          throw new ApiError(403, 'Employee is out of scope')
        }
        if (allowed.length > 1) {
          throw new ApiError(
            400,
            'companyId is required when the employee is assigned to multiple companies'
          )
        }
        companyId = allowed[0]
      }

      const company = await tx.company.findUnique({
        where: { id: companyId },
        select: { timezone: true },
      })
      if (!company) {
        throw new ApiError(404, 'Company not found')
      }

      const timeZone = company.timezone || 'Asia/Kolkata'
      if (body.exitDate < zonedDateKey(employee.joinedAt, timeZone)) {
        throw new ApiError(400, 'exitDate cannot be before the employee joining date')
      }

      if (employee.exitDate !== null) {
        const recordedExitDate = zonedDateKey(employee.exitDate, timeZone)
        if (recordedExitDate !== body.exitDate) {
          throw new ApiError(
            409,
            `Employee already has a recorded exit date of ${recordedExitDate}. It cannot be overwritten from a settlement case.`
          )
        }
      }

      const exitDate = dateKeyToUtcDate(body.exitDate)
      const duplicate = await tx.fullAndFinalCase.findUnique({
        where: {
          employeeId_companyId_exitDate: {
            employeeId: employee.id,
            companyId,
            exitDate,
          },
        },
        select: { id: true },
      })
      if (duplicate) {
        throw new ApiError(409, 'A settlement case already exists for this employee and exit date')
      }

      const caseRow = await tx.fullAndFinalCase.create({
        data: {
          companyId,
          employeeId: employee.id,
          exitDate,
          status: 'DRAFT',
          createdById: auth.userId,
        },
      })

      // Record the last working date on the employment record so later payroll
      // months exclude this employee. Status and login are deliberately untouched.
      if (employee.exitDate === null) {
        await tx.employee.update({
          where: { id: employee.id },
          data: { exitDate },
        })
        await logAudit(tx, auth.userId, AUDIT_ACTIONS.FULL_AND_FINAL_EXIT_DATE_RECORDED, 'Employee', employee.id, {
          exitDate: body.exitDate,
          companyId,
          caseId: caseRow.id,
        })
      }

      await logAudit(tx, auth.userId, AUDIT_ACTIONS.FULL_AND_FINAL_CASE_CREATE, 'FullAndFinalCase', caseRow.id, {
        companyId,
        employeeId: employee.id,
        exitDate: body.exitDate,
      })

      return tx.fullAndFinalCase.findUniqueOrThrow({
        where: { id: caseRow.id },
        include: fullAndFinalCaseViewInclude,
      })
    })

    return Response.json(
      { ok: true, data: serializeFullAndFinalCase(created, auth.role) },
      { status: 201 }
    )
  })
}
