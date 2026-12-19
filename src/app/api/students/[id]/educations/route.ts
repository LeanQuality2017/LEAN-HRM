import { Prisma } from '@prisma/client'
import { db } from '@/lib/db'
import { requireAuth, handle, ApiError } from '@/lib/api-auth'
import { logAudit } from '@/lib/audit'
import { AUDIT_ACTIONS } from '@/lib/constants'
import { assertRecordInInstituteScope } from '@/lib/institute/scope'
import {
  assertStudentActive,
  requireStudentManagementScope,
} from '@/lib/institute/student-policy'
import {
  studentEducationItemSchema,
  validateStudentBody,
} from '@/lib/institute/student-validation'

function serializeEducation(row: Prisma.StudentEducationGetPayload<Record<string, never>>) {
  return {
    ...row,
    scoreValue:
      row.scoreValue != null
        ? row.scoreValue.toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP).toFixed(2)
        : null,
    maxScale:
      row.maxScale != null
        ? row.maxScale.toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP).toFixed(2)
        : null,
  }
}

// POST /api/students/[id]/educations - add an individual educational qualification entry
export async function POST(
  req: Request,
  context: { params: Promise<{ id: string }> }
) {
  return handle(async () => {
    const auth = await requireAuth()
    const scopeIds = await requireStudentManagementScope(auth)
    const { id } = await context.params
    if (!id) throw new ApiError(400, 'Student id is required')

    const student = await db.student.findUnique({
      where: { id },
      select: { id: true, companyId: true, archivedAt: true },
    })
    assertRecordInInstituteScope(student, scopeIds, 'Student')
    assertStudentActive(student)

    const body = validateStudentBody(studentEducationItemSchema, await req.json())

    const created = await db.$transaction(async (tx) => {
      const edu = await tx.studentEducation.create({
        data: {
          companyId: student.companyId,
          studentId: student.id,
          level: body.level,
          degreeName: body.degreeName ?? null,
          specialization: body.specialization ?? null,
          institution: body.institution ?? null,
          boardOrUniversity: body.boardOrUniversity ?? null,
          startYear: body.startYear ?? null,
          passingYear: body.passingYear ?? null,
          academicStatus: body.academicStatus ?? null,
          gradingSystem: body.gradingSystem ?? null,
          scoreValue: body.scoreValue != null ? new Prisma.Decimal(body.scoreValue) : null,
          maxScale: body.maxScale != null ? new Prisma.Decimal(body.maxScale) : null,
          activeBacklogs: body.activeBacklogs ?? null,
          remarks: body.remarks ?? null,
          sortOrder: body.sortOrder ?? 0,
        },
      })

      await tx.student.update({
        where: { id: student.id },
        data: { updatedById: auth.userId },
      })

      await logAudit(
        tx,
        auth.userId,
        AUDIT_ACTIONS.STUDENT_EDUCATION_CREATE,
        'StudentEducation',
        edu.id,
        {
          companyId: student.companyId,
          studentId: student.id,
          level: edu.level,
          degreeName: edu.degreeName,
        }
      )

      return edu
    })

    return Response.json({ ok: true, data: serializeEducation(created) }, { status: 201 })
  })
}
