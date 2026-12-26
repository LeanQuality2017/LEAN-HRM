import { db } from '@/lib/db'
import {
  requireAuth,
  handle,
  ApiError,
  getAdministeredCompanyIds,
  assertCompanyInScope,
  parseJsonBody,
} from '@/lib/api-auth'
import { HR_ROLES, ROLES } from '@/lib/constants'
import { validateBody } from '@/lib/validation'
import { canAdminFullyScopeEmployee } from '@/lib/employees/profile-policy'
import {
  employmentAssignmentUpdateSchema,
  toIsoDateOnly,
} from '@/lib/employees/employment-policy'
import { updateEmploymentAssignment } from '@/lib/employees/employment-service'

// GET /api/employees/[id]/employment
export async function GET(
  _req: Request,
  context: { params: Promise<{ id: string }> }
) {
  return handle(async () => {
    const auth = await requireAuth()
    const { id } = await context.params

    const employee = await db.employee.findUnique({
      where: { id },
      select: {
        id: true,
        userId: true,
        employeeCode: true,
        designation: true,
        status: true,
        joinedAt: true,
        groupJoinedAt: true,
        exitDate: true,
        managerId: true,
        probationStatus: true,
        probationStartDate: true,
        probationEndDate: true,
        probationConfirmedAt: true,
        probationNotes: true,
        user: { select: { name: true, email: true } },
        assignments: {
          orderBy: [{ isActive: 'desc' }, { isPrimary: 'desc' }],
          select: {
            id: true,
            companyId: true,
            isPrimary: true,
            isActive: true,
            designation: true,
            departmentId: true,
            designationId: true,
            managerId: true,
            joinedAt: true,
            employmentType: true,
            locationId: true,
            workMode: true,
            endedAt: true,
            company: { select: { id: true, code: true, name: true, type: true } },
            department: { select: { id: true, name: true, code: true, isActive: true } },
            designationMaster: { select: { id: true, name: true, code: true, isActive: true } },
            location: {
              select: { id: true, name: true, code: true, city: true, state: true, country: true, isActive: true },
            },
            manager: {
              select: {
                id: true,
                employeeCode: true,
                designation: true,
                user: { select: { name: true } },
              },
            },
          },
        },
        shiftAssignments: {
          where: { effectiveTo: null },
          orderBy: { effectiveFrom: 'desc' },
          select: {
            id: true,
            shiftId: true,
            effectiveFrom: true,
            shift: {
              select: { id: true, companyId: true, name: true, startTime: true, endTime: true },
            },
          },
        },
      },
    })

    if (!employee) throw new ApiError(404, 'Employee not found')

    const isSelf = auth.userId === employee.userId || auth.employeeId === employee.id
    let administeredIds: string[] | null = null
    if (!isSelf) {
      if (!HR_ROLES.includes(auth.role)) {
        throw new ApiError(403, 'Forbidden')
      }
      administeredIds = await getAdministeredCompanyIds(auth)
      const activeEmpCompanyIds = employee.assignments
        .filter((a) => a.isActive)
        .map((a) => a.companyId)
      const inScope =
        administeredIds === null ||
        activeEmpCompanyIds.some((cid) => administeredIds!.includes(cid))
      if (!inScope) {
        throw new ApiError(403, 'Forbidden: employee outside administered companies')
      }
    }

    const visibleAssignments =
      isSelf || administeredIds === null
        ? employee.assignments
        : employee.assignments.filter((a) => administeredIds!.includes(a.companyId))

    const activeVisibleCompanyIds = visibleAssignments
      .filter((a) => a.isActive)
      .map((a) => a.companyId)

    // Direct reports strictly within active visible company assignments (never grants admin perms)
    const directReports =
      activeVisibleCompanyIds.length > 0
        ? await db.employeeCompanyAssignment.findMany({
            where: {
              managerId: employee.id,
              companyId: { in: activeVisibleCompanyIds },
              isActive: true,
            },
            select: {
              companyId: true,
              designation: true,
              company: { select: { code: true, name: true } },
              employee: {
                select: {
                  id: true,
                  employeeCode: true,
                  designation: true,
                  user: { select: { name: true } },
                },
              },
            },
          })
        : []

    // Employment change history scoped to visible active companies (null companyId only for self / full-scope)
    const coversAll =
      isSelf ||
      administeredIds === null ||
      canAdminFullyScopeEmployee(
        administeredIds,
        employee.assignments.filter((a) => a.isActive).map((a) => a.companyId)
      )

    const changeHistory = await db.employmentChangeRecord.findMany({
      where: {
        employeeId: employee.id,
        ...(coversAll
          ? {}
          : {
              OR: [
                { companyId: { in: activeVisibleCompanyIds } },
                { companyId: null },
              ],
            }),
      },
      orderBy: [{ effectiveDate: 'desc' }, { createdAt: 'desc' }],
      take: 100,
      select: {
        id: true,
        companyId: true,
        assignmentId: true,
        changeType: true,
        previousValue: true,
        newValue: true,
        effectiveDate: true,
        appliedAt: true,
        reason: true,
        createdAt: true,
        actor: { select: { name: true, role: true } },
      },
    })

    const probationHistory = await db.employeeProbationHistory.findMany({
      where: { employeeId: employee.id },
      orderBy: [{ effectiveDate: 'desc' }, { createdAt: 'desc' }],
      take: 50,
      select: {
        id: true,
        action: true,
        previousStatus: true,
        newStatus: true,
        previousStartDate: true,
        newStartDate: true,
        previousEndDate: true,
        newEndDate: true,
        effectiveDate: true,
        reason: true,
        createdAt: true,
        actor: { select: { name: true, role: true } },
      },
    })

    const shiftByCompany = new Map<
      string,
      { id: string; shiftId: string; name: string; startTime: string; endTime: string; effectiveFrom: string }
    >()
    for (const sa of employee.shiftAssignments) {
      if (!shiftByCompany.has(sa.shift.companyId)) {
        shiftByCompany.set(sa.shift.companyId, {
          id: sa.id,
          shiftId: sa.shift.id,
          name: sa.shift.name,
          startTime: sa.shift.startTime,
          endTime: sa.shift.endTime,
          effectiveFrom: toIsoDateOnly(sa.effectiveFrom) ?? '',
        })
      }
    }

    const canManageAny =
      !isSelf && HR_ROLES.includes(auth.role) && visibleAssignments.length > 0

    return Response.json({
      ok: true,
      data: {
        employee: {
          id: employee.id,
          employeeCode: employee.employeeCode,
          name: employee.user.name,
          email: employee.user.email,
          status: employee.status,
          designation: employee.designation,
          groupJoinedAt: toIsoDateOnly(employee.groupJoinedAt ?? employee.joinedAt),
          legacyJoinedAt: toIsoDateOnly(employee.joinedAt),
          exitDate: toIsoDateOnly(employee.exitDate),
          probationStatus: employee.probationStatus,
          probationStartDate: toIsoDateOnly(employee.probationStartDate),
          probationEndDate: toIsoDateOnly(employee.probationEndDate),
          probationConfirmedAt: toIsoDateOnly(employee.probationConfirmedAt),
          probationNotes: employee.probationNotes,
        },
        assignments: visibleAssignments.map((a) => ({
          id: a.id,
          companyId: a.companyId,
          company: a.company,
          isPrimary: a.isPrimary,
          isActive: a.isActive,
          designation: a.designation,
          department: a.department,
          designationMaster: a.designationMaster,
          location: a.location,
          manager: a.manager
            ? {
                id: a.manager.id,
                employeeCode: a.manager.employeeCode,
                name: a.manager.user.name,
                designation: a.manager.designation,
              }
            : null,
          joinedAt: toIsoDateOnly(a.joinedAt),
          employmentType: a.employmentType,
          workMode: a.workMode,
          endedAt: toIsoDateOnly(a.endedAt),
          activeShift: shiftByCompany.get(a.companyId) ?? null,
        })),
        directReports: directReports.map((dr) => ({
          companyId: dr.companyId,
          companyCode: dr.company.code,
          companyName: dr.company.name,
          id: dr.employee.id,
          employeeCode: dr.employee.employeeCode,
          name: dr.employee.user.name,
          designation: dr.designation ?? dr.employee.designation,
        })),
        changeHistory: changeHistory.map((h) => ({
          id: h.id,
          companyId: h.companyId,
          assignmentId: h.assignmentId,
          changeType: h.changeType,
          previousValue: h.previousValue,
          newValue: h.newValue,
          effectiveDate: toIsoDateOnly(h.effectiveDate),
          appliedAt: h.appliedAt ? h.appliedAt.toISOString() : null,
          reason: h.reason,
          createdAt: h.createdAt.toISOString(),
          actorName: h.actor.name,
          actorRole: h.actor.role,
        })),
        probationHistory: probationHistory.map((p) => ({
          id: p.id,
          action: p.action,
          previousStatus: p.previousStatus,
          newStatus: p.newStatus,
          previousStartDate: toIsoDateOnly(p.previousStartDate),
          newStartDate: toIsoDateOnly(p.newStartDate),
          previousEndDate: toIsoDateOnly(p.previousEndDate),
          newEndDate: toIsoDateOnly(p.newEndDate),
          effectiveDate: toIsoDateOnly(p.effectiveDate),
          reason: p.reason,
          createdAt: p.createdAt.toISOString(),
          actorName: p.actor.name,
          actorRole: p.actor.role,
        })),
        permissions: {
          canEditAssignments: canManageAny,
          canEditProbation: canManageAny && (auth.role === ROLES.SUPER_ADMIN || coversAll),
          canTransferCompany: !isSelf && auth.role === ROLES.SUPER_ADMIN,
        },
      },
    })
  })
}

// PATCH /api/employees/[id]/employment - update company-specific employment assignment
export async function PATCH(
  req: Request,
  context: { params: Promise<{ id: string }> }
) {
  return handle(async () => {
    const auth = await requireAuth(HR_ROLES)
    const { id } = await context.params
    const body = validateBody(employmentAssignmentUpdateSchema, await parseJsonBody(req))

    const administeredIds = await getAdministeredCompanyIds(auth)
    assertCompanyInScope(body.companyId, administeredIds)

    const result = await updateEmploymentAssignment({
      auth,
      employeeId: id,
      body,
      administeredIds,
    })

    return Response.json({ ok: true, data: result })
  })
}
