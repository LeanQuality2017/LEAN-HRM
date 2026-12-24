import { db } from '@/lib/db'
import {
  requireAuth,
  handle,
  ApiError,
  getAdministeredCompanyIds,
} from '@/lib/api-auth'
import { AUDIT_ACTIONS, HR_ROLES, PROBATION_STATUS, ROLES, todayISO } from '@/lib/constants'
import { logAudit } from '@/lib/audit'
import { validateBody } from '@/lib/validation'
import { canAdminFullyScopeEmployee } from '@/lib/employees/profile-policy'
import {
  employmentProbationUpdateSchema,
  isFutureEffectiveDate,
  parseIsoDateStrict,
  toIsoDateOnly,
  validateProbationDates,
} from '@/lib/employees/employment-policy'
import {
  applyProbationImmediate,
  lockEmployeeEmployment,
} from '@/lib/employees/employment-service'

// PATCH /api/employees/[id]/employment/probation
// Owner final decision: manual & flexible probation. NO fixed 3/6 month default.
// NO automatic confirmation from elapsed dates.
// Future-dated changes are stored as scheduled (appliedAt = null) and do NOT mutate current probation state early.
export async function PATCH(
  req: Request,
  context: { params: Promise<{ id: string }> }
) {
  return handle(async () => {
    const auth = await requireAuth(HR_ROLES)
    const { id } = await context.params
    const body = validateBody(employmentProbationUpdateSchema, await req.json())

    const validationError = validateProbationDates({
      status: body.probationStatus,
      startDate: body.probationStartDate,
      endDate: body.probationEndDate,
      confirmedAt: body.probationConfirmedAt,
    })
    if (validationError) throw new ApiError(400, validationError)

    // E07.1 safeguard: NO role (including SUPER_ADMIN) may confirm probation
    // directly outside the Company Admin recommendation -> Super Admin approval workflow.
    if (body.probationStatus === PROBATION_STATUS.CONFIRMED) {
      throw new ApiError(
        403,
        'Forbidden: probation confirmation requires Company Admin recommendation and Super Admin approval via the Lifecycle workflow'
      )
    }

    const effectiveDateObj = parseIsoDateStrict(body.effectiveDate)
    if (!effectiveDateObj) throw new ApiError(400, 'Invalid effective date')

    const isFuture = isFutureEffectiveDate(body.effectiveDate, todayISO())
    const administeredIds = await getAdministeredCompanyIds(auth)

    const outcome = await db.$transaction(async (tx) => {
      await lockEmployeeEmployment(tx, id)

      const employee = await tx.employee.findUnique({
        where: { id },
        select: {
          id: true,
          userId: true,
          probationStatus: true,
          probationStartDate: true,
          probationEndDate: true,
          probationConfirmedAt: true,
          assignments: { where: { isActive: true }, select: { companyId: true } },
        },
      })
      if (!employee) throw new ApiError(404, 'Employee not found')

      if (auth.userId === employee.userId || auth.employeeId === employee.id) {
        throw new ApiError(403, 'Forbidden: cannot modify your own probation status')
      }

      const empCompanyIds = employee.assignments.map((a) => a.companyId)
      const coversAll =
        auth.role === ROLES.SUPER_ADMIN ||
        canAdminFullyScopeEmployee(administeredIds, empCompanyIds)
      if (!coversAll) {
        throw new ApiError(
          403,
          'Forbidden: full administrative scope over all active employee companies is required to update probation'
        )
      }

      if (isFuture) {
        const changeType =
          body.probationStatus === PROBATION_STATUS.CONFIRMED
            ? 'PROBATION_CONFIRMATION'
            : body.probationStatus === PROBATION_STATUS.EXTENDED
              ? 'PROBATION_EXTENSION'
              : 'PROBATION_UPDATE'

        const record = await tx.employmentChangeRecord.create({
          data: {
            employeeId: employee.id,
            companyId: null,
            assignmentId: null,
            changeType,
            previousValue: {
              probationStatus: employee.probationStatus,
              probationStartDate: toIsoDateOnly(employee.probationStartDate),
              probationEndDate: toIsoDateOnly(employee.probationEndDate),
              probationConfirmedAt: toIsoDateOnly(employee.probationConfirmedAt),
            },
            newValue: {
              probationStatus: body.probationStatus,
              probationStartDate: body.probationStartDate ?? null,
              probationEndDate: body.probationEndDate ?? null,
              probationConfirmedAt: body.probationConfirmedAt ?? null,
              probationNotes: body.probationNotes ?? null,
            },
            effectiveDate: effectiveDateObj,
            appliedAt: null,
            reason: body.reason,
            actorUserId: auth.userId,
          },
          select: { id: true },
        })

        await logAudit(
          tx,
          auth.userId,
          AUDIT_ACTIONS.EMPLOYMENT_PROBATION_UPDATE,
          'EmploymentChangeRecord',
          record.id,
          {
            employeeId: employee.id,
            newStatus: body.probationStatus,
            effectiveDate: body.effectiveDate,
            scheduled: true,
          }
        )

        return { scheduled: true as const, changeId: record.id }
      }

      const updated = await applyProbationImmediate(tx, {
        employeeId: employee.id,
        probationStatus: body.probationStatus,
        probationStartDate: body.probationStartDate ?? null,
        probationEndDate: body.probationEndDate ?? null,
        probationConfirmedAt: body.probationConfirmedAt ?? null,
        probationNotes: body.probationNotes ?? null,
        effectiveDateObj,
        reason: body.reason,
        actorUserId: auth.userId,
      })

      return { scheduled: false as const, emp: updated }
    })

    if (outcome.scheduled) {
      return Response.json({
        ok: true,
        data: {
          scheduled: true,
          effectiveDate: body.effectiveDate,
          changeId: outcome.changeId,
        },
      })
    }

    return Response.json({
      ok: true,
      data: {
        scheduled: false,
        id: outcome.emp.id,
        probationStatus: outcome.emp.probationStatus,
        probationStartDate: toIsoDateOnly(outcome.emp.probationStartDate),
        probationEndDate: toIsoDateOnly(outcome.emp.probationEndDate),
        probationConfirmedAt: toIsoDateOnly(outcome.emp.probationConfirmedAt),
        probationNotes: outcome.emp.probationNotes,
      },
    })
  })
}
