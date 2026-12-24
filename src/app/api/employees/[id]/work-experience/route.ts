import { db } from '@/lib/db'
import { requireAuth, handle, ApiError } from '@/lib/api-auth'
import {
  AUDIT_ACTIONS,
  EMPLOYEE_EXPERIENCE_TYPE,
  HR_ROLES,
} from '@/lib/constants'
import { logAudit } from '@/lib/audit'
import { validateBody } from '@/lib/validation'
import { parseIsoDateStrict, toIsoDateOnly } from '@/lib/employees/employment-policy'
import {
  calculateSingleExperienceDuration,
  calculateWorkExperienceSummary,
  employeeExperienceTypeSchema,
  employeeWorkExperienceCreateSchema,
  validateWorkExperienceDates,
} from '@/lib/employees/education-experience-policy'
import {
  lockEmployeeEducationExperience,
  resolveEmployeeE04Access,
} from '@/lib/employees/education-experience-service'

// GET /api/employees/[id]/work-experience
export async function GET(
  _req: Request,
  context: { params: Promise<{ id: string }> }
) {
  return handle(async () => {
    const auth = await requireAuth()
    const { id } = await context.params
    const access = await resolveEmployeeE04Access(auth, id, 'read')

    const rows = await db.employeeWorkExperience.findMany({
      where: { employeeId: access.employee.id },
      orderBy: [{ lastWorkingDate: 'desc' }, { joiningDate: 'desc' }, { createdAt: 'desc' }],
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

    const records = rows.map((r) => {
      const joiningDate = toIsoDateOnly(r.joiningDate)!
      const lastWorkingDate = toIsoDateOnly(r.lastWorkingDate)!
      return {
        id: r.id,
        companyName: r.companyName,
        designation: r.designation,
        joiningDate,
        lastWorkingDate,
        duration: calculateSingleExperienceDuration(joiningDate, lastWorkingDate),
        createdAt: r.createdAt.toISOString(),
        updatedAt: r.updatedAt.toISOString(),
      }
    })

    const summary = calculateWorkExperienceSummary(records)

    return Response.json({
      ok: true,
      data: {
        experienceType: access.employee.experienceType,
        records,
        summary,
        permissions: {
          canEdit: access.canEdit,
        },
      },
    })
  })
}

// PATCH /api/employees/[id]/work-experience - set Fresher / Experienced
export async function PATCH(
  req: Request,
  context: { params: Promise<{ id: string }> }
) {
  return handle(async () => {
    const auth = await requireAuth(HR_ROLES)
    const { id } = await context.params
    const body = validateBody(employeeExperienceTypeSchema, await req.json())

    const result = await db.$transaction(async (tx) => {
      await lockEmployeeEducationExperience(tx, id)
      const access = await resolveEmployeeE04Access(auth, id, 'write', tx)

      if (body.experienceType === EMPLOYEE_EXPERIENCE_TYPE.FRESHER) {
        const count = await tx.employeeWorkExperience.count({
          where: { employeeId: access.employee.id },
        })
        if (count > 0) {
          throw new ApiError(
            400,
            'Remove existing previous employment records before setting experience type to Fresher'
          )
        }
      }

      const previousType = access.employee.experienceType
      if (previousType !== body.experienceType) {
        await tx.employee.update({
          where: { id: access.employee.id },
          data: { experienceType: body.experienceType },
        })

        await logAudit(
          tx,
          auth.userId,
          AUDIT_ACTIONS.EMPLOYEE_EXPERIENCE_TYPE_UPDATE,
          'Employee',
          access.employee.id,
          {
            employeeId: access.employee.id,
            previousType,
            experienceType: body.experienceType,
          }
        )
      }

      return { experienceType: body.experienceType }
    })

    return Response.json({ ok: true, data: result })
  })
}

// POST /api/employees/[id]/work-experience - add previous employer
export async function POST(
  req: Request,
  context: { params: Promise<{ id: string }> }
) {
  return handle(async () => {
    const auth = await requireAuth(HR_ROLES)
    const { id } = await context.params
    const body = validateBody(employeeWorkExperienceCreateSchema, await req.json())

    const dateError = validateWorkExperienceDates(body.joiningDate, body.lastWorkingDate)
    if (dateError) {
      throw new ApiError(400, dateError)
    }

    const joiningDateObj = parseIsoDateStrict(body.joiningDate)!
    const lastWorkingDateObj = parseIsoDateStrict(body.lastWorkingDate)!

    const created = await db.$transaction(async (tx) => {
      await lockEmployeeEducationExperience(tx, id)
      const access = await resolveEmployeeE04Access(auth, id, 'write', tx)

      if (access.employee.experienceType === EMPLOYEE_EXPERIENCE_TYPE.FRESHER) {
        throw new ApiError(
          400,
          'Cannot add previous employment records while experience type is Fresher'
        )
      }

      if (access.employee.experienceType === null) {
        await tx.employee.update({
          where: { id: access.employee.id },
          data: { experienceType: EMPLOYEE_EXPERIENCE_TYPE.EXPERIENCED },
        })
      }

      const record = await tx.employeeWorkExperience.create({
        data: {
          employeeId: access.employee.id,
          companyName: body.companyName,
          designation: body.designation,
          joiningDate: joiningDateObj,
          lastWorkingDate: lastWorkingDateObj,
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
        AUDIT_ACTIONS.EMPLOYEE_WORK_EXPERIENCE_CREATE,
        'EmployeeWorkExperience',
        record.id,
        {
          employeeId: access.employee.id,
          joiningDate: body.joiningDate,
          lastWorkingDate: body.lastWorkingDate,
        }
      )

      return record
    })

    const joiningDate = toIsoDateOnly(created.joiningDate)!
    const lastWorkingDate = toIsoDateOnly(created.lastWorkingDate)!

    return Response.json(
      {
        ok: true,
        data: {
          id: created.id,
          companyName: created.companyName,
          designation: created.designation,
          joiningDate,
          lastWorkingDate,
          duration: calculateSingleExperienceDuration(joiningDate, lastWorkingDate),
          createdAt: created.createdAt.toISOString(),
          updatedAt: created.updatedAt.toISOString(),
        },
      },
      { status: 201 }
    )
  })
}
