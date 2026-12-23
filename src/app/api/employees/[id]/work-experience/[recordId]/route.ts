import { db } from '@/lib/db'
import { requireAuth, handle, ApiError } from '@/lib/api-auth'
import { AUDIT_ACTIONS, HR_ROLES } from '@/lib/constants'
import { logAudit } from '@/lib/audit'
import { validateBody } from '@/lib/validation'
import { parseIsoDateStrict, toIsoDateOnly } from '@/lib/employees/employment-policy'
import {
  calculateSingleExperienceDuration,
  employeeWorkExperienceUpdateSchema,
  validateWorkExperienceDates,
} from '@/lib/employees/education-experience-policy'
import {
  lockEmployeeEducationExperience,
  resolveEmployeeE04Access,
} from '@/lib/employees/education-experience-service'

// PATCH /api/employees/[id]/work-experience/[recordId]
export async function PATCH(
  req: Request,
  context: { params: Promise<{ id: string; recordId: string }> }
) {
  return handle(async () => {
    const auth = await requireAuth(HR_ROLES)
    const { id, recordId } = await context.params
    const body = validateBody(employeeWorkExperienceUpdateSchema, await req.json())

    const changedFields = Object.keys(body).filter(
      (k) => body[k as keyof typeof body] !== undefined
    )
    if (changedFields.length === 0) {
      throw new ApiError(400, 'No fields provided to update')
    }

    const updated = await db.$transaction(async (tx) => {
      await lockEmployeeEducationExperience(tx, id)
      const access = await resolveEmployeeE04Access(auth, id, 'write', tx)

      const existing = await tx.employeeWorkExperience.findFirst({
        where: { id: recordId, employeeId: access.employee.id },
        select: {
          id: true,
          joiningDate: true,
          lastWorkingDate: true,
        },
      })
      if (!existing) {
        throw new ApiError(404, 'Work experience record not found')
      }

      const nextJoining = body.joiningDate ?? toIsoDateOnly(existing.joiningDate)!
      const nextLast = body.lastWorkingDate ?? toIsoDateOnly(existing.lastWorkingDate)!
      const dateError = validateWorkExperienceDates(nextJoining, nextLast)
      if (dateError) {
        throw new ApiError(400, dateError)
      }

      const record = await tx.employeeWorkExperience.update({
        where: { id: recordId },
        data: {
          companyName: body.companyName,
          designation: body.designation,
          joiningDate: body.joiningDate ? parseIsoDateStrict(body.joiningDate)! : undefined,
          lastWorkingDate: body.lastWorkingDate
            ? parseIsoDateStrict(body.lastWorkingDate)!
            : undefined,
        },
        select: {
          id: true,
          companyName: true,
          designation: true,
          joiningDate: true,
          lastWorkingDate: true,
          createdAt: true,
          updatedAt: true,
        },
      })

      await logAudit(
        tx,
        auth.userId,
        AUDIT_ACTIONS.EMPLOYEE_WORK_EXPERIENCE_UPDATE,
        'EmployeeWorkExperience',
        record.id,
        {
          employeeId: access.employee.id,
          changedFields,
          joiningDate: nextJoining,
          lastWorkingDate: nextLast,
        }
      )

      return record
    })

    const joiningDate = toIsoDateOnly(updated.joiningDate)!
    const lastWorkingDate = toIsoDateOnly(updated.lastWorkingDate)!

    return Response.json({
      ok: true,
      data: {
        id: updated.id,
        companyName: updated.companyName,
        designation: updated.designation,
        joiningDate,
        lastWorkingDate,
        duration: calculateSingleExperienceDuration(joiningDate, lastWorkingDate),
        createdAt: updated.createdAt.toISOString(),
        updatedAt: updated.updatedAt.toISOString(),
      },
    })
  })
}

// DELETE /api/employees/[id]/work-experience/[recordId]
export async function DELETE(
  _req: Request,
  context: { params: Promise<{ id: string; recordId: string }> }
) {
  return handle(async () => {
    const auth = await requireAuth(HR_ROLES)
    const { id, recordId } = await context.params

    await db.$transaction(async (tx) => {
      await lockEmployeeEducationExperience(tx, id)
      const access = await resolveEmployeeE04Access(auth, id, 'write', tx)

      const existing = await tx.employeeWorkExperience.findFirst({
        where: { id: recordId, employeeId: access.employee.id },
        select: { id: true, joiningDate: true, lastWorkingDate: true },
      })
      if (!existing) {
        throw new ApiError(404, 'Work experience record not found')
      }

      await tx.employeeWorkExperience.delete({ where: { id: recordId } })

      await logAudit(
        tx,
        auth.userId,
        AUDIT_ACTIONS.EMPLOYEE_WORK_EXPERIENCE_DELETE,
        'EmployeeWorkExperience',
        existing.id,
        {
          employeeId: access.employee.id,
          joiningDate: toIsoDateOnly(existing.joiningDate),
          lastWorkingDate: toIsoDateOnly(existing.lastWorkingDate),
        }
      )
    })

    return Response.json({ ok: true })
  })
}
