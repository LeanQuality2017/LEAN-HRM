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
  normalizeSkillName,
  studentSkillItemSchema,
  validateStudentBody,
} from '@/lib/institute/student-validation'
import { isUniqueConstraintError } from '@/lib/institute/student-service'

// POST /api/students/[id]/skills - add a normalized technical skill to student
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

    const body = validateStudentBody(studentSkillItemSchema, await req.json())
    const normalizedName = normalizeSkillName(body.name)

    const duplicate = await db.studentSkill.findUnique({
      where: { studentId_normalizedName: { studentId: student.id, normalizedName } },
      select: { id: true },
    })
    if (duplicate) {
      throw new ApiError(409, `Skill "${body.name}" already exists for this student`, {
        field: 'name',
      })
    }

    try {
      const created = await db.$transaction(async (tx) => {
        const skill = await tx.studentSkill.create({
          data: {
            companyId: student.companyId,
            studentId: student.id,
            name: body.name,
            normalizedName,
            category: body.category ?? null,
            proficiencyLevel: body.proficiencyLevel ?? null,
            duration: body.duration ?? null,
          },
        })

        await tx.student.update({
          where: { id: student.id },
          data: { updatedById: auth.userId },
        })

        await logAudit(
          tx,
          auth.userId,
          AUDIT_ACTIONS.STUDENT_SKILL_CREATE,
          'StudentSkill',
          skill.id,
          {
            companyId: student.companyId,
            studentId: student.id,
            name: skill.name,
          }
        )

        return skill
      })

      return Response.json({ ok: true, data: created }, { status: 201 })
    } catch (err) {
      if (isUniqueConstraintError(err)) {
        throw new ApiError(409, `Skill "${body.name}" already exists for this student`, {
          field: 'name',
        })
      }
      throw err
    }
  })
}
