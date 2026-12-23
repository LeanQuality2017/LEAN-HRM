import { db } from '@/lib/db'
import {
  requireAuth,
  handle,
  ApiError,
  getAdministeredCompanyIds,
  assertCompanyInScope,
} from '@/lib/api-auth'
import { AUDIT_ACTIONS, HR_ROLES, ROLES, todayISO } from '@/lib/constants'
import { logAudit } from '@/lib/audit'
import { validateBody } from '@/lib/validation'
import { canAdminFullyScopeEmployee } from '@/lib/employees/profile-policy'
import {
  employmentAssignmentUpdateSchema,
  isFutureEffectiveDate,
  parseIsoDateStrict,
  toIsoDateOnly,
  validateJoiningDates,
  wouldCreateAssignmentCycle,
} from '@/lib/employees/employment-policy'
import {
  loadActiveCompanyManagerEdges,
  lockCompanyHierarchy,
  lockEmployeeEmployment,
  syncLegacyPrimaryFields,
} from '@/lib/employees/employment-service'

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
    const body = validateBody(employmentAssignmentUpdateSchema, await req.json())

    const administeredIds = await getAdministeredCompanyIds(auth)
    assertCompanyInScope(body.companyId, administeredIds)

    const today = todayISO()
    const isFuture = isFutureEffectiveDate(body.effectiveDate, today)
    const effectiveDateObj = parseIsoDateStrict(body.effectiveDate)
    if (!effectiveDateObj) throw new ApiError(400, 'Invalid effective date')

    const result = await db.$transaction(async (tx) => {
      await lockEmployeeEmployment(tx, id)
      await lockCompanyHierarchy(tx, body.companyId)

      const employee = await tx.employee.findUnique({
        where: { id },
        select: {
          id: true,
          userId: true,
          designation: true,
          joinedAt: true,
          groupJoinedAt: true,
          managerId: true,
          assignments: {
            select: {
              id: true,
              companyId: true,
              isPrimary: true,
              isActive: true,
              departmentId: true,
              designationId: true,
              designation: true,
              managerId: true,
              joinedAt: true,
              employmentType: true,
              locationId: true,
              workMode: true,
            },
          },
        },
      })
      if (!employee) throw new ApiError(404, 'Employee not found')

      if (auth.userId === employee.userId || auth.employeeId === employee.id) {
        throw new ApiError(403, 'Forbidden: cannot modify your own employment record')
      }

      const assignment = employee.assignments.find((a) => a.companyId === body.companyId)
      if (!assignment) {
        throw new ApiError(404, 'Employee is not assigned to the specified company')
      }
      if (!assignment.isActive) {
        throw new ApiError(400, 'Cannot edit an inactive company assignment')
      }

      // Check joining date consistency
      const nextGroupJoined = body.groupJoinedAt ?? toIsoDateOnly(employee.groupJoinedAt ?? employee.joinedAt)
      const nextCompanyJoined = body.companyJoinedAt !== undefined ? body.companyJoinedAt : toIsoDateOnly(assignment.joinedAt)
      const joinErr = validateJoiningDates({
        groupJoinedAt: nextGroupJoined,
        companyJoinedAt: nextCompanyJoined,
      })
      if (joinErr) throw new ApiError(400, joinErr)

      // Validate department belongs to company and is active (unless keeping existing value)
      let nextDeptLabel: string | null | undefined = undefined
      if (body.departmentId !== undefined && body.departmentId !== null && body.departmentId !== assignment.departmentId) {
        const dept = await tx.department.findUnique({
          where: { id: body.departmentId },
          select: { id: true, companyId: true, isActive: true, name: true },
        })
        if (!dept || dept.companyId !== body.companyId) {
          throw new ApiError(400, 'Selected department does not belong to this company')
        }
        if (!dept.isActive) {
          throw new ApiError(400, 'Cannot assign an inactive department')
        }
        nextDeptLabel = dept.name
      }

      // Validate designation belongs to company and is active (unless keeping existing value)
      let nextDesigName: string | null | undefined = undefined
      if (body.designationId !== undefined && body.designationId !== null && body.designationId !== assignment.designationId) {
        const desig = await tx.designation.findUnique({
          where: { id: body.designationId },
          select: { id: true, companyId: true, isActive: true, name: true },
        })
        if (!desig || desig.companyId !== body.companyId) {
          throw new ApiError(400, 'Selected designation does not belong to this company')
        }
        if (!desig.isActive) {
          throw new ApiError(400, 'Cannot assign an inactive designation')
        }
        nextDesigName = desig.name
      }

      // Validate office location belongs to company and is active (unless keeping existing value)
      let nextLocationLabel: string | null | undefined = undefined
      if (body.locationId !== undefined && body.locationId !== null && body.locationId !== assignment.locationId) {
        const loc = await tx.officeLocation.findUnique({
          where: { id: body.locationId },
          select: { id: true, companyId: true, isActive: true, name: true, city: true },
        })
        if (!loc || loc.companyId !== body.companyId) {
          throw new ApiError(400, 'Selected office location does not belong to this company')
        }
        if (!loc.isActive) {
          throw new ApiError(400, 'Cannot assign an inactive office location')
        }
        nextLocationLabel = `${loc.name} (${loc.city})`
      }

      // Validate single reporting manager (company-scoped, no self, no cycle)
      if (body.managerId !== undefined && body.managerId !== null) {
        if (body.managerId === employee.id) {
          throw new ApiError(400, 'An employee cannot report to themselves')
        }
        const mgrAssignment = await tx.employeeCompanyAssignment.findFirst({
          where: {
            employeeId: body.managerId,
            companyId: body.companyId,
            isActive: true,
          },
          select: { id: true },
        })
        if (!mgrAssignment) {
          throw new ApiError(400, 'Selected reporting manager must be an active employee of this company')
        }
        const companyEdges = await loadActiveCompanyManagerEdges(tx, body.companyId)
        if (wouldCreateAssignmentCycle(employee.id, body.managerId, companyEdges)) {
          throw new ApiError(400, 'Reporting hierarchy cycle detected: cannot assign this manager')
        }
      }

      // Validate shift belongs to company if supplied
      let nextShiftName: string | null = null
      let currentShiftId: string | null = null
      if (body.shiftId !== undefined) {
        const currentShift = await tx.employeeShiftAssignment.findFirst({
          where: { employeeId: employee.id, effectiveTo: null, shift: { companyId: body.companyId } },
          orderBy: { effectiveFrom: 'desc' },
          select: { id: true, shiftId: true, shift: { select: { name: true } } },
        })
        currentShiftId = currentShift?.shiftId ?? null
        if (body.shiftId !== null) {
          const shift = await tx.shift.findUnique({
            where: { id: body.shiftId },
            select: { id: true, companyId: true, name: true },
          })
          if (!shift || shift.companyId !== body.companyId) {
            throw new ApiError(400, 'Selected shift does not belong to this company')
          }
          nextShiftName = shift.name
        }
      }

      const changes: Array<{
        changeType: string
        previousValue: Record<string, unknown>
        newValue: Record<string, unknown>
      }> = []

      const effectiveAssignmentManagerId =
        assignment.managerId ?? (assignment.isPrimary ? employee.managerId : null)
      const effectiveAssignmentDesignation =
        assignment.designation ?? (assignment.isPrimary ? employee.designation : null)

      if (body.departmentId !== undefined && body.departmentId !== assignment.departmentId) {
        changes.push({
          changeType: 'DEPARTMENT_CHANGE',
          previousValue: { departmentId: assignment.departmentId },
          newValue: { departmentId: body.departmentId, name: nextDeptLabel ?? null },
        })
      }

      const resolvedDesigText =
        nextDesigName ??
        (body.designationText !== undefined ? body.designationText : undefined)

      if (
        (body.designationId !== undefined && body.designationId !== assignment.designationId) ||
        (resolvedDesigText !== undefined && resolvedDesigText !== effectiveAssignmentDesignation)
      ) {
        changes.push({
          changeType: body.isPromotion ? 'PROMOTION' : 'DESIGNATION_CHANGE',
          previousValue: {
            designationId: assignment.designationId,
            designation: effectiveAssignmentDesignation,
          },
          newValue: {
            designationId: body.designationId !== undefined ? body.designationId : assignment.designationId,
            designation: resolvedDesigText ?? effectiveAssignmentDesignation,
          },
        })
      }

      if (body.managerId !== undefined && body.managerId !== effectiveAssignmentManagerId) {
        changes.push({
          changeType: 'MANAGER_CHANGE',
          previousValue: { managerId: effectiveAssignmentManagerId },
          newValue: { managerId: body.managerId },
        })
      }

      if (body.locationId !== undefined && body.locationId !== assignment.locationId) {
        changes.push({
          changeType: 'LOCATION_CHANGE',
          previousValue: { locationId: assignment.locationId },
          newValue: { locationId: body.locationId, label: nextLocationLabel ?? null },
        })
      }

      if (body.workMode !== undefined && body.workMode !== assignment.workMode) {
        changes.push({
          changeType: 'WORK_MODE_CHANGE',
          previousValue: { workMode: assignment.workMode },
          newValue: { workMode: body.workMode },
        })
      }

      if (body.employmentType !== undefined && body.employmentType !== assignment.employmentType) {
        changes.push({
          changeType: 'EMPLOYMENT_TYPE_CHANGE',
          previousValue: { employmentType: assignment.employmentType },
          newValue: { employmentType: body.employmentType },
        })
      }

      if (body.companyJoinedAt !== undefined && body.companyJoinedAt !== toIsoDateOnly(assignment.joinedAt)) {
        changes.push({
          changeType: 'JOINING_DATE_CHANGE',
          previousValue: { companyJoinedAt: toIsoDateOnly(assignment.joinedAt) },
          newValue: { companyJoinedAt: body.companyJoinedAt },
        })
      }

      if (body.shiftId !== undefined && body.shiftId !== currentShiftId) {
        changes.push({
          changeType: 'SHIFT_CHANGE',
          previousValue: { shiftId: currentShiftId },
          newValue: { shiftId: body.shiftId, shiftName: nextShiftName },
        })
      }

      if (body.groupJoinedAt !== undefined) {
        const currentGroupJoined = toIsoDateOnly(employee.groupJoinedAt ?? employee.joinedAt)
        if (body.groupJoinedAt !== currentGroupJoined) {
          const coversAll =
            auth.role === ROLES.SUPER_ADMIN ||
            canAdminFullyScopeEmployee(
              administeredIds,
              employee.assignments.filter((a) => a.isActive).map((a) => a.companyId)
            )
          if (!coversAll) {
            throw new ApiError(403, 'Forbidden: cannot modify group joining date of a shared employee with partial scope')
          }
          changes.push({
            changeType: 'JOINING_DATE_CHANGE',
            previousValue: { groupJoinedAt: currentGroupJoined },
            newValue: { groupJoinedAt: body.groupJoinedAt },
          })
        }
      }

      if (changes.length === 0) {
        throw new ApiError(400, 'No employment changes detected')
      }

      const appliedAt = isFuture ? null : new Date()

      // Record effective-dated history rows (always persisted, even when future-dated)
      for (const ch of changes) {
        const isGroupJoin = ch.changeType === 'JOINING_DATE_CHANGE' && 'groupJoinedAt' in ch.newValue
        await tx.employmentChangeRecord.create({
          data: {
            employeeId: employee.id,
            companyId: isGroupJoin ? null : body.companyId,
            assignmentId: isGroupJoin ? null : assignment.id,
            changeType: ch.changeType,
            previousValue: ch.previousValue as object,
            newValue: ch.newValue as object,
            effectiveDate: effectiveDateObj,
            appliedAt,
            reason: body.reason,
            actorUserId: auth.userId,
          },
        })
      }

      // Only mutate live assignment state when effectiveDate <= today (do not apply future-dated changes prematurely!)
      let updatedAssignment = assignment
      if (!isFuture) {
        const nextDesig =
          body.designationId === null && body.designationText === undefined
            ? effectiveAssignmentDesignation
            : resolvedDesigText ?? effectiveAssignmentDesignation

        updatedAssignment = await tx.employeeCompanyAssignment.update({
          where: { id: assignment.id },
          data: {
            departmentId: body.departmentId !== undefined ? body.departmentId : undefined,
            designationId: body.designationId !== undefined ? body.designationId : undefined,
            designation: nextDesig ?? undefined,
            managerId: body.managerId !== undefined ? body.managerId : undefined,
            joinedAt:
              body.companyJoinedAt !== undefined
                ? body.companyJoinedAt
                  ? parseIsoDateStrict(body.companyJoinedAt)
                  : null
                : undefined,
            employmentType: body.employmentType !== undefined ? body.employmentType : undefined,
            locationId: body.locationId !== undefined ? body.locationId : undefined,
            workMode: body.workMode !== undefined ? body.workMode : undefined,
          },
          select: {
            id: true,
            companyId: true,
            isPrimary: true,
            isActive: true,
            departmentId: true,
            designationId: true,
            designation: true,
            managerId: true,
            joinedAt: true,
            employmentType: true,
            locationId: true,
            workMode: true,
          },
        })

        // Keep legacy Employee.managerId/designation and groupJoinedAt aligned with the active primary assignment
        if (assignment.isPrimary) {
          await syncLegacyPrimaryFields(tx, employee.id)
        }
        if (body.groupJoinedAt !== undefined) {
          await tx.employee.update({
            where: { id: employee.id },
            data: { groupJoinedAt: body.groupJoinedAt ? parseIsoDateStrict(body.groupJoinedAt) : null },
          })
        }

        // Reuse existing EmployeeShiftAssignment infrastructure (close prior open row, insert new)
        if (body.shiftId !== undefined && body.shiftId !== currentShiftId) {
          const dayBefore = new Date(effectiveDateObj.getTime() - 24 * 60 * 60 * 1000)
          await tx.employeeShiftAssignment.updateMany({
            where: {
              employeeId: employee.id,
              effectiveTo: null,
              shift: { companyId: body.companyId },
            },
            data: { effectiveTo: dayBefore },
          })
          if (body.shiftId) {
            await tx.employeeShiftAssignment.create({
              data: {
                employeeId: employee.id,
                shiftId: body.shiftId,
                effectiveFrom: effectiveDateObj,
                effectiveTo: null,
              },
            })
          }
        }
      }

      await logAudit(
        tx,
        auth.userId,
        AUDIT_ACTIONS.EMPLOYMENT_ASSIGNMENT_UPDATE,
        'EmployeeCompanyAssignment',
        assignment.id,
        {
          employeeId: employee.id,
          companyId: body.companyId,
          effectiveDate: body.effectiveDate,
          scheduled: isFuture,
          changeTypes: changes.map((c) => c.changeType),
        }
      )

      return {
        scheduled: isFuture,
        changeCount: changes.length,
        assignment: updatedAssignment,
      }
    })

    return Response.json({ ok: true, data: result })
  })
}
