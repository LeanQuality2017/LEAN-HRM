import { db } from '@/lib/db'
import { requireAuth, handle } from '@/lib/api-auth'
import { AUDIT_ACTIONS, HR_ROLES } from '@/lib/constants'
import { logAudit } from '@/lib/audit'
import { validateBody } from '@/lib/validation'
import { employeeEducationCreateSchema } from '@/lib/employees/education-experience-policy'
import {
  lockEmployeeEducationExperience,
  resolveEmployeeE04Access,
} from '@/lib/employees/education-experience-service'

// GET /api/employees/[id]/education
export async function GET(
  _req: Request,
  context: { params: Promise<{ id: string }> }
) {
  return handle(async () => {
    const auth = await requireAuth()
    const { id } = await context.params
    const access = await resolveEmployeeE04Access(auth, id, 'read')

    const records = await db.employeeEducation.findMany({
      where: { employeeId: access.employee.id },
      orderBy: [{ isHighest: 'desc' }, { yearOfPassing: 'desc' }, { createdAt: 'desc' }],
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

    return Response.json({
      ok: true,
      data: {
        records: records.map((r) => ({
          ...r,
          createdAt: r.createdAt.toISOString(),
          updatedAt: r.updatedAt.toISOString(),
        })),
        permissions: {
          canEdit: access.canEdit,
        },
      },
    })
  })
}

// POST /api/employees/[id]/education
export async function POST(
  req: Request,
  context: { params: Promise<{ id: string }> }
) {
  return handle(async () => {
    const auth = await requireAuth(HR_ROLES)
    const { id } = await context.params
    const body = validateBody(employeeEducationCreateSchema, await req.json())

    const created = await db.$transaction(async (tx) => {
      await lockEmployeeEducationExperience(tx, id)
      const access = await resolveEmployeeE04Access(auth, id, 'write', tx)

      let clearedPreviousHighest = false
      if (body.isHighest) {
        const cleared = await tx.employeeEducation.updateMany({
          where: { employeeId: access.employee.id, isHighest: true },
          data: { isHighest: false },
        })
        clearedPreviousHighest = cleared.count > 0
      }

      const record = await tx.employeeEducation.create({
        data: {
          employeeId: access.employee.id,
          qualification: body.qualification,
          specialization: body.specialization ?? null,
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
        AUDIT_ACTIONS.EMPLOYEE_EDUCATION_CREATE,
        'EmployeeEducation',
        record.id,
        {
          employeeId: access.employee.id,
          yearOfPassing: record.yearOfPassing,
          isHighest: record.isHighest,
          clearedPreviousHighest,
        }
      )

      return record
    })

    return Response.json(
      {
        ok: true,
        data: {
          ...created,
          createdAt: created.createdAt.toISOString(),
          updatedAt: created.updatedAt.toISOString(),
        },
      },
      { status: 201 }
    )
  })
}
