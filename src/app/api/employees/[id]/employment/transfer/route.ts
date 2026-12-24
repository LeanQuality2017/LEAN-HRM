import { db } from '@/lib/db'
import { requireAuth, handle, ApiError } from '@/lib/api-auth'
import { AUDIT_ACTIONS, ROLES, todayISO } from '@/lib/constants'
import { logAudit } from '@/lib/audit'
import { validateBody } from '@/lib/validation'
import {
  employmentTransferSchema,
  isFutureEffectiveDate,
  parseIsoDateStrict,
  toIsoDateOnly,
  validateJoiningDates,
  wouldCreateAssignmentCycle,
} from '@/lib/employees/employment-policy'
import {
  applyTransferImmediate,
  loadActiveCompanyManagerEdges,
  lockCompanyHierarchy,
  lockEmployeeEmployment,
} from '@/lib/employees/employment-service'

// POST /api/employees/[id]/employment/transfer
// Owner policy: Company transfers require SUPER_ADMIN approval mandatory.
// Preserves historical assignments and original group joining date.
// Future-dated transfers are stored as scheduled (appliedAt = null) and do NOT mutate live state prematurely.
export async function POST(
  req: Request,
  context: { params: Promise<{ id: string }> }
) {
  return handle(async () => {
    const auth = await requireAuth([ROLES.SUPER_ADMIN])
    const { id } = await context.params
    const body = validateBody(employmentTransferSchema, await req.json())

    const effectiveDateObj = parseIsoDateStrict(body.effectiveDate)
    if (!effectiveDateObj) throw new ApiError(400, 'Invalid effective date')

    const isFuture = isFutureEffectiveDate(body.effectiveDate, todayISO())

    if (!isFuture) {
      const targetAssignment = await db.$transaction(async (tx) => {
        return applyTransferImmediate(tx, {
          employeeId: id,
          targetCompanyId: body.targetCompanyId,
          sourceCompanyId: body.sourceCompanyId ?? null,
          deactivateSource: body.deactivateSource,
          departmentId: body.departmentId,
          designationId: body.designationId,
          designationText: body.designationText,
          managerId: body.managerId,
          companyJoinedAt: body.companyJoinedAt ?? null,
          employmentType: body.employmentType,
          locationId: body.locationId,
          workMode: body.workMode,
          effectiveDateObj,
          reason: body.reason,
          actorUserId: auth.userId,
        })
      })

      return Response.json({
        ok: true,
        data: {
          scheduled: false,
          effectiveDate: body.effectiveDate,
          assignment: targetAssignment,
        },
      })
    }

    // Future-dated transfer: validate upfront and store complete scheduled payload
    // WITHOUT changing current primary company, manager, assignments, or access.
    const scheduled = await db.$transaction(async (tx) => {
      await lockEmployeeEmployment(tx, id)
      await lockCompanyHierarchy(tx, body.targetCompanyId)

      const employee = await tx.employee.findUnique({
        where: { id },
        select: {
          id: true,
          joinedAt: true,
          groupJoinedAt: true,
          assignments: {
            where: { isActive: true },
            select: { companyId: true, isPrimary: true },
          },
        },
      })
      if (!employee) throw new ApiError(404, 'Employee not found')

      const targetCompany = await tx.company.findUnique({
        where: { id: body.targetCompanyId },
        select: { id: true, code: true, name: true, isActive: true },
      })
      if (!targetCompany) throw new ApiError(404, 'Target company not found')
      if (!targetCompany.isActive) {
        throw new ApiError(400, 'Cannot transfer employee to an inactive company')
      }

      const joinErr = validateJoiningDates({
        groupJoinedAt: toIsoDateOnly(employee.groupJoinedAt ?? employee.joinedAt),
        companyJoinedAt: body.companyJoinedAt ?? null,
      })
      if (joinErr) throw new ApiError(400, joinErr)

      if (body.departmentId) {
        const dept = await tx.department.findUnique({
          where: { id: body.departmentId },
          select: { companyId: true, isActive: true },
        })
        if (!dept || dept.companyId !== body.targetCompanyId || !dept.isActive) {
          throw new ApiError(400, 'Invalid or inactive department for target company')
        }
      }

      if (body.designationId) {
        const desig = await tx.designation.findUnique({
          where: { id: body.designationId },
          select: { companyId: true, isActive: true },
        })
        if (!desig || desig.companyId !== body.targetCompanyId || !desig.isActive) {
          throw new ApiError(400, 'Invalid or inactive designation for target company')
        }
      }

      if (body.locationId) {
        const loc = await tx.officeLocation.findUnique({
          where: { id: body.locationId },
          select: { companyId: true, isActive: true },
        })
        if (!loc || loc.companyId !== body.targetCompanyId || !loc.isActive) {
          throw new ApiError(400, 'Invalid or inactive office location for target company')
        }
      }

      if (body.managerId) {
        if (body.managerId === employee.id) {
          throw new ApiError(400, 'An employee cannot report to themselves')
        }
        const mgrExists = await tx.employeeCompanyAssignment.findFirst({
          where: { employeeId: body.managerId, companyId: body.targetCompanyId, isActive: true },
          select: { id: true },
        })
        if (!mgrExists) {
          throw new ApiError(400, 'Reporting manager must be active in target company')
        }
        const edges = await loadActiveCompanyManagerEdges(tx, body.targetCompanyId)
        if (wouldCreateAssignmentCycle(employee.id, body.managerId, edges)) {
          throw new ApiError(400, 'Reporting hierarchy cycle detected in target company')
        }
      }

      const currentPrimary = employee.assignments.find((a) => a.isPrimary)
      const previousCompanyId = currentPrimary?.companyId ?? body.sourceCompanyId ?? null

      const record = await tx.employmentChangeRecord.create({
        data: {
          employeeId: employee.id,
          companyId: body.targetCompanyId,
          assignmentId: null,
          changeType: 'COMPANY_TRANSFER',
          previousValue: {
            primaryCompanyId: previousCompanyId,
          },
          newValue: {
            targetCompanyId: body.targetCompanyId,
            primaryCompanyId: body.targetCompanyId,
            companyCode: targetCompany.code,
            companyName: targetCompany.name,
            sourceCompanyId: body.sourceCompanyId ?? previousCompanyId,
            deactivateSource: body.deactivateSource,
            ...(body.departmentId !== undefined ? { departmentId: body.departmentId } : {}),
            ...(body.designationId !== undefined ? { designationId: body.designationId } : {}),
            ...(body.designationText !== undefined ? { designationText: body.designationText } : {}),
            ...(body.managerId !== undefined ? { managerId: body.managerId } : {}),
            ...(body.companyJoinedAt !== undefined ? { companyJoinedAt: body.companyJoinedAt } : {}),
            ...(body.employmentType !== undefined ? { employmentType: body.employmentType } : {}),
            ...(body.locationId !== undefined ? { locationId: body.locationId } : {}),
            ...(body.workMode !== undefined ? { workMode: body.workMode } : {}),
          },
          effectiveDate: effectiveDateObj,
          appliedAt: null,
          reason: body.reason,
          actorUserId: auth.userId,
        },
        select: { id: true, effectiveDate: true },
      })

      await logAudit(
        tx,
        auth.userId,
        AUDIT_ACTIONS.EMPLOYMENT_TRANSFER,
        'EmploymentChangeRecord',
        record.id,
        {
          employeeId: employee.id,
          fromCompanyId: previousCompanyId,
          toCompanyId: body.targetCompanyId,
          effectiveDate: body.effectiveDate,
          scheduled: true,
        }
      )

      return record
    })

    return Response.json({
      ok: true,
      data: {
        scheduled: true,
        effectiveDate: body.effectiveDate,
        changeId: scheduled.id,
      },
    })
  })
}
