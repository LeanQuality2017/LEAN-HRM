import { Prisma } from '@prisma/client'
import { isOwnerRole } from '@/lib/employees/owner-eligibility'
import { db } from '@/lib/db'
import {
  requireAuth,
  handle,
  ApiError,
  assertCompanyInScope,
  getScopedCompanyIds,
  parseJsonBody,
} from '@/lib/api-auth'
import {
  AUDIT_ACTIONS,
  EXIT_STATUS,
  FULL_AND_FINAL_STATUSES,
  ROLES,
} from '@/lib/constants'
import { isPayrollEnabled } from '@/lib/feature-gates'
import { logAudit } from '@/lib/audit'
import { parsePaginationParams } from '@/lib/pagination'
import { validateBody, fullAndFinalCaseCreateSchema } from '@/lib/validation'
import { dateKeyToUtcDate, zonedDateKey } from '@/lib/shared/timezone'
import { serializeFullAndFinalCase } from '@/lib/settlement/view'
import { fullAndFinalCaseViewInclude } from '@/lib/settlement/case-access'
import { ACTIVE_SETTLEMENT_STATUSES } from '@/lib/settlement/case-service'
import { resolveCompanySettlementExitPolicy } from '@/lib/settlement/case-options'
import { lockPayrollPeriod } from '@/lib/attendance/lock'
import { exitMonthPayrollPeriod } from '@/lib/settlement/period'
import {
  lockEmployeeLifecycle,
  resolveLatestExitDate,
} from '@/lib/employees/lifecycle-service'
import { handleBackdatedExitPayrollImpact } from '@/lib/payroll/backdated-exit'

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
    const body = validateBody(fullAndFinalCaseCreateSchema, await parseJsonBody(req))
    const scopedIds = await getScopedCompanyIds(auth)

    const created = await db.$transaction(async (tx) => {
      await lockEmployeeLifecycle(tx, body.employeeId)

      const employee = await tx.employee.findUnique({
        where: { id: body.employeeId },
        include: {
          user: { select: { role: true } },
          assignments: {
            select: {
              id: true,
              companyId: true,
              isActive: true,
              isPrimary: true,
              joinedAt: true,
              endedAt: true,
            },
          },
          exitRecords: {
            where: { status: EXIT_STATUS.COMPLETED },
            select: { companyIds: true },
          },
        },
      })
      if (!employee) {
        throw new ApiError(404, 'Employee not found')
      }
      if (isOwnerRole(employee.user.role)) {
        throw new ApiError(403, 'Forbidden: business owner accounts are excluded from Full & Final settlements')
      }
      // FIN-22: HR cannot create a settlement case for themselves (including shared-company assignments).
      if (
        auth.role === ROLES.HR &&
        (auth.userId === employee.userId || auth.employeeId === employee.id)
      ) {
        throw new ApiError(403, 'Forbidden: HR cannot create a settlement case for themselves')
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

      const targetAssignment = employee.assignments.find((a) => a.companyId === companyId)!
      const otherActiveUnended = employee.assignments.filter(
        (a) => a.companyId !== companyId && a.isActive && a.endedAt === null
      )

      const timeZone = company.timezone || 'Asia/Kolkata'
      const effectiveJoinedAt = targetAssignment.joinedAt ?? employee.joinedAt
      if (body.exitDate < zonedDateKey(effectiveJoinedAt, timeZone)) {
        throw new ApiError(400, 'exitDate cannot be before the employee joining date')
      }

      const exitPolicy = resolveCompanySettlementExitPolicy({
        companyId,
        employeeStatus: employee.status,
        globalExitDate: employee.exitDate,
        assignments: employee.assignments,
        timeZone,
        completedExitRecords: employee.exitRecords,
      })

      if (exitPolicy.kind === 'LOCKED_ASSIGNMENT' && exitPolicy.recordedExitDate !== body.exitDate) {
        throw new ApiError(
          409,
          `Employee already has a recorded exit date of ${exitPolicy.recordedExitDate} for this company. It cannot be overwritten from a settlement case.`
        )
      }
      if (
        exitPolicy.kind === 'LOCKED_GLOBAL_LEGACY' &&
        exitPolicy.recordedExitDate !== body.exitDate
      ) {
        throw new ApiError(
          409,
          `Employee already has a recorded exit date of ${exitPolicy.recordedExitDate}. It cannot be overwritten from a settlement case.`
        )
      }
      if (exitPolicy.kind === 'CONFLICT_REQUIRES_REVIEW') {
        throw new ApiError(409, exitPolicy.conflictMessage)
      }

      // FIN-20: At most one active settlement case (DRAFT/PREPARED/APPROVED) per (employeeId, companyId)
      const activeExisting = await tx.fullAndFinalCase.findFirst({
        where: {
          employeeId: employee.id,
          companyId,
          status: { in: [...ACTIVE_SETTLEMENT_STATUSES] },
        },
        select: { id: true, status: true },
      })
      if (activeExisting) {
        throw new ApiError(
          409,
          `An active settlement case (${activeExisting.status}) already exists for this employee in this company`
        )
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

      // Record the company-specific last working date on the assignment without touching
      // isActive/isPrimary. Derive global Employee.exitDate as the latest endedAt across all
      // employment periods only when no other active, un-ended assignment remains and global
      // Employee.exitDate is not already established. Status and login remain untouched.
      const shouldWriteAssignmentEnd = targetAssignment.endedAt === null
      const shouldWriteGlobalExit =
        otherActiveUnended.length === 0 && employee.exitDate === null
      const derivedGlobalExitDate = shouldWriteGlobalExit
        ? (resolveLatestExitDate(
            employee.assignments.map((a) => (a.id === targetAssignment.id ? exitDate : a.endedAt))
          ) ?? exitDate)
        : null

      if (shouldWriteAssignmentEnd || shouldWriteGlobalExit) {
        const exitPeriod = exitMonthPayrollPeriod(exitDate, timeZone)
        await lockPayrollPeriod(tx, companyId, exitPeriod.year, exitPeriod.month)
      }
      if (shouldWriteAssignmentEnd) {
        await tx.employeeCompanyAssignment.update({
          where: { id: targetAssignment.id },
          data: { endedAt: exitDate },
        })
      }
      if (shouldWriteGlobalExit && derivedGlobalExitDate) {
        await tx.employee.update({
          where: { id: employee.id },
          data: { exitDate: derivedGlobalExitDate },
        })
      }
      if (shouldWriteAssignmentEnd || shouldWriteGlobalExit) {
        await handleBackdatedExitPayrollImpact(tx, {
          employeeId: employee.id,
          companyIds: [companyId],
          exitDate,
          actorUserId: auth.userId,
          trigger: 'SETTLEMENT_CASE_CREATE',
        })
        await logAudit(
          tx,
          auth.userId,
          AUDIT_ACTIONS.FULL_AND_FINAL_EXIT_DATE_RECORDED,
          'Employee',
          employee.id,
          {
            exitDate: body.exitDate,
            companyId,
            caseId: caseRow.id,
            scope: shouldWriteGlobalExit ? 'EMPLOYEE_AND_ASSIGNMENT' : 'COMPANY_ASSIGNMENT',
            ...(derivedGlobalExitDate
              ? { globalExitDate: zonedDateKey(derivedGlobalExitDate, timeZone) }
              : {}),
          }
        )
      }

      await logAudit(
        tx,
        auth.userId,
        AUDIT_ACTIONS.FULL_AND_FINAL_CASE_CREATE,
        'FullAndFinalCase',
        caseRow.id,
        {
          companyId,
          employeeId: employee.id,
          exitDate: body.exitDate,
        },
        { companyId }
      )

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
