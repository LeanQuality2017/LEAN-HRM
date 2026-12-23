import { db } from '@/lib/db'
import { requireAuth, handle, ApiError } from '@/lib/api-auth'
import { AUDIT_ACTIONS, HR_ROLES } from '@/lib/constants'
import { logAudit } from '@/lib/audit'
import { validateBody } from '@/lib/validation'
import { employeeEducationUpdateSchema } from '@/lib/employees/education-experience-policy'
import {
  lockEmployeeEducationExperience,
  resolveEmployeeE04Access,
} from '@/lib/employees/education-experience-service'

// PATCH /api/employees/[id]/education/[recordId]
export async function PATCH(
  req: Request,
  context: { params: Promise<{ id: string; recordId: string }> }
) {
  return handle(async () => {
    const auth = await requireAuth(HR_ROLES)
    const { id, recordId } = await context.params
    const body = validateBody(employeeEducationUpdateSchema, await req.json())

    const changedFields = Object.keys(body).filter(
      (k) => body[k as keyof typeof body] !== undefined
    )
    if (changedFields.length === 0) {
      throw new ApiError(400, 'No fields provided to update')
    }

    const updated = await db.$transaction(async (tx) => {
      await lockEmployeeEducationExperience(tx, id)
      const access = await resolveEmployeeE04Access(auth, id, 'write', tx)

      const existing = await tx.employeeEducation.findFirst({
        where: { id: recordId, employeeId: access.employee.id },
        select: { id: true, isHighest: true },
      })
      if (!existing) {
        throw new ApiError(404, 'Education record not found')
      }

      let clearedPreviousHighest = false
      if (body.isHighest === true && !existing.isHighest) {
        const cleared = await tx.employeeEducation.updateMany({
          where: {
            employeeId: access.employee.id,
            isHighest: true,
            id: { not: recordId },
          },
          data: { isHighest: false },
        })
        clearedPreviousHighest = cleared.count > 0
      }

      const record = await tx.employeeEducation.update({
        where: { id: recordId },
        data: {
          qualification: body.qualification,
          specialization: body.specialization,
          institution: body.institution,
          yearOfPassing: body.yearOfPassing,
          isHighest: body.isHighest,
        },
        select: {
          id: true,
          qualification: true,
          specialization: true,
          institution: true,
          yearOfPassing: true,
          isHighest: true,
          createdAt: true,
          updatedAt: true,
        },
      })

      await logAudit(
        tx,
        auth.userId,
        AUDIT_ACTIONS.EMPLOYEE_EDUCATION_UPDATE,
        'EmployeeEducation',
        record.id,
        {
          employeeId: access.employee.id,
          changedFields,
          isHighest: record.isHighest,
          clearedPreviousHighest,
        }
      )

      return record
    })

    return Response.json({
      ok: true,
      data: {
        ...updated,
        createdAt: updated.createdAt.toISOString(),
        updatedAt: updated.updatedAt.toISOString(),
      },
    })
  })
}

// DELETE /api/employees/[id]/education/[recordId]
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

      const existing = await tx.employeeEducation.findFirst({
        where: { id: recordId, employeeId: access.employee.id },
        select: { id: true, isHighest: true, yearOfPassing: true },
      })
      if (!existing) {
        throw new ApiError(404, 'Education record not found')
      }

      await tx.employeeEducation.delete({ where: { id: recordId } })

      await logAudit(
        tx,
        auth.userId,
        AUDIT_ACTIONS.EMPLOYEE_EDUCATION_DELETE,
        'EmployeeEducation',
        existing.id,
        {
          employeeId: access.employee.id,
          wasHighest: existing.isHighest,
          yearOfPassing: existing.yearOfPassing,
        }
      )
    })

    return Response.json({ ok: true })
  })
}
