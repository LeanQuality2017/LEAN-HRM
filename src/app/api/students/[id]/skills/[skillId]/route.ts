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

// PATCH /api/students/[id]/skills/[skillId] - update one skill entry
export async function PATCH(
  req: Request,
  context: { params: Promise<{ id: string; skillId: string }> }
) {
  return handle(async () => {
    const auth = await requireAuth()
    const scopeIds = await requireStudentManagementScope(auth)
    const { id, skillId } = await context.params
    if (!id || !skillId) throw new ApiError(400, 'Student id and skillId are required')

    const student = await db.student.findUnique({
      where: { id },
      select: { id: true, companyId: true, archivedAt: true },
    })
    assertRecordInInstituteScope(student, scopeIds, 'Student')
    assertStudentActive(student)

    const existing = await db.studentSkill.findUnique({ where: { id: skillId } })
    if (!existing || existing.studentId !== student.id) {
      throw new ApiError(404, 'Skill record not found')
    }
    assertRecordInInstituteScope(existing, scopeIds, 'Skill record')

    const raw = (await req.json()) as Record<string, unknown>
    let validExpectedUpdatedAt: Date | null = null
    if (typeof raw.expectedUpdatedAt === 'string' && raw.expectedUpdatedAt.trim()) {
      const parsedTs = new Date(raw.expectedUpdatedAt)
      if (!Number.isFinite(parsedTs.getTime())) {
        throw new ApiError(400, 'Invalid expectedUpdatedAt timestamp')
      }
      validExpectedUpdatedAt = parsedTs
    }
    if (validExpectedUpdatedAt && validExpectedUpdatedAt.getTime() !== existing.updatedAt.getTime()) {
      throw new ApiError(
        409,
        'This skill was updated by another session. Reload the latest details before saving.',
        { code: 'STALE_STUDENT' }
      )
    }
    const body = validateStudentBody(studentSkillItemSchema, {
      name: raw.name !== undefined ? raw.name : existing.name,
      category: raw.category !== undefined ? raw.category : existing.category,
      proficiencyLevel:
        raw.proficiencyLevel !== undefined ? raw.proficiencyLevel : existing.proficiencyLevel,
      duration: raw.duration !== undefined ? raw.duration : existing.duration,
    })

    const normalizedName = normalizeSkillName(body.name)
    if (normalizedName !== existing.normalizedName) {
      const duplicate = await db.studentSkill.findUnique({
        where: { studentId_normalizedName: { studentId: student.id, normalizedName } },
        select: { id: true },
      })
      if (duplicate && duplicate.id !== existing.id) {
        throw new ApiError(409, `Skill "${body.name}" already exists for this student`, {
          field: 'name',
        })
      }
    }

    try {
      const updated = await db.$transaction(async (tx) => {
        const claim = await tx.studentSkill.updateMany({
          where: {
            id: existing.id,
            studentId: student.id,
            ...(validExpectedUpdatedAt ? { updatedAt: validExpectedUpdatedAt } : {}),
          },
          data: {
            name: body.name,
            normalizedName,
            category: body.category ?? null,
            proficiencyLevel: body.proficiencyLevel ?? null,
            duration: body.duration ?? null,
          },
        })
        if (claim.count === 0) {
          throw new ApiError(
            409,
            'This skill was updated by another session. Reload the latest details before saving.',
            { code: 'STALE_STUDENT' }
          )
        }
        const skill = await tx.studentSkill.findUniqueOrThrow({ where: { id: existing.id } })

        const studentClaim = await tx.student.updateMany({
          where: { id: student.id, archivedAt: null },
          data: { updatedById: auth.userId },
        })
        if (studentClaim.count === 0) {
          throw new ApiError(409, 'Archived students cannot be modified until restored')
        }

        await logAudit(
          tx,
          auth.userId,
          AUDIT_ACTIONS.STUDENT_SKILL_UPDATE,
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

      return Response.json({ ok: true, data: updated })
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

// DELETE /api/students/[id]/skills/[skillId] - delete one skill entry
export async function DELETE(
  _req: Request,
  context: { params: Promise<{ id: string; skillId: string }> }
) {
  return handle(async () => {
    const auth = await requireAuth()
    const scopeIds = await requireStudentManagementScope(auth)
    const { id, skillId } = await context.params
    if (!id || !skillId) throw new ApiError(400, 'Student id and skillId are required')

    const student = await db.student.findUnique({
      where: { id },
      select: { id: true, companyId: true, archivedAt: true },
    })
    assertRecordInInstituteScope(student, scopeIds, 'Student')
    assertStudentActive(student)

    const existing = await db.studentSkill.findUnique({ where: { id: skillId } })
    if (!existing || existing.studentId !== student.id) {
      throw new ApiError(404, 'Skill record not found')
    }
    assertRecordInInstituteScope(existing, scopeIds, 'Skill record')

    await db.$transaction(async (tx) => {
      await tx.studentSkill.delete({ where: { id: existing.id } })
      await tx.student.update({
        where: { id: student.id },
        data: { updatedById: auth.userId },
      })
      await logAudit(
        tx,
        auth.userId,
        AUDIT_ACTIONS.STUDENT_SKILL_DELETE,
        'StudentSkill',
        existing.id,
        {
          companyId: student.companyId,
          studentId: student.id,
          name: existing.name,
        }
      )
    })

    return Response.json({ ok: true })
  })
}
