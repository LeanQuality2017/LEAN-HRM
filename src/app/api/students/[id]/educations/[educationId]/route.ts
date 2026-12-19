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

// PATCH /api/students/[id]/educations/[educationId] - update one qualification entry without replacing others
export async function PATCH(
  req: Request,
  context: { params: Promise<{ id: string; educationId: string }> }
) {
  return handle(async () => {
    const auth = await requireAuth()
    const scopeIds = await requireStudentManagementScope(auth)
    const { id, educationId } = await context.params
    if (!id || !educationId) throw new ApiError(400, 'Student id and educationId are required')

    const student = await db.student.findUnique({
      where: { id },
      select: { id: true, companyId: true, archivedAt: true },
    })
    assertRecordInInstituteScope(student, scopeIds, 'Student')
    assertStudentActive(student)

    const existing = await db.studentEducation.findUnique({ where: { id: educationId } })
    if (!existing || existing.studentId !== student.id) {
      throw new ApiError(404, 'Education record not found')
    }
    assertRecordInInstituteScope(existing, scopeIds, 'Education record')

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
        'This qualification was updated by another session. Reload the latest details before saving.',
        { code: 'STALE_STUDENT' }
      )
    }
    const mergedForValidation = {
      level: raw.level !== undefined ? raw.level : existing.level,
      degreeName: raw.degreeName !== undefined ? raw.degreeName : existing.degreeName,
      specialization:
        raw.specialization !== undefined ? raw.specialization : existing.specialization,
      institution: raw.institution !== undefined ? raw.institution : existing.institution,
      boardOrUniversity:
        raw.boardOrUniversity !== undefined ? raw.boardOrUniversity : existing.boardOrUniversity,
      startYear: raw.startYear !== undefined ? raw.startYear : existing.startYear,
      passingYear: raw.passingYear !== undefined ? raw.passingYear : existing.passingYear,
      academicStatus:
        raw.academicStatus !== undefined ? raw.academicStatus : existing.academicStatus,
      gradingSystem: raw.gradingSystem !== undefined ? raw.gradingSystem : existing.gradingSystem,
      scoreValue:
        raw.scoreValue !== undefined
          ? raw.scoreValue
          : existing.scoreValue?.toString() ?? null,
      maxScale:
        raw.maxScale !== undefined ? raw.maxScale : existing.maxScale?.toString() ?? null,
      activeBacklogs:
        raw.activeBacklogs !== undefined ? raw.activeBacklogs : existing.activeBacklogs,
      remarks: raw.remarks !== undefined ? raw.remarks : existing.remarks,
      sortOrder: raw.sortOrder !== undefined ? raw.sortOrder : existing.sortOrder,
    }

    const body = validateStudentBody(studentEducationItemSchema, mergedForValidation)

    const updated = await db.$transaction(async (tx) => {
      const claim = await tx.studentEducation.updateMany({
        where: {
          id: existing.id,
          studentId: student.id,
          ...(validExpectedUpdatedAt ? { updatedAt: validExpectedUpdatedAt } : {}),
        },
        data: {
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
          sortOrder: body.sortOrder ?? existing.sortOrder,
        },
      })
      if (claim.count === 0) {
        throw new ApiError(
          409,
          'This qualification was updated by another session. Reload the latest details before saving.',
          { code: 'STALE_STUDENT' }
        )
      }
      const edu = await tx.studentEducation.findUniqueOrThrow({ where: { id: existing.id } })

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
        AUDIT_ACTIONS.STUDENT_EDUCATION_UPDATE,
        'StudentEducation',
        edu.id,
        {
          companyId: student.companyId,
          studentId: student.id,
          level: edu.level,
        }
      )

      return edu
    })

    return Response.json({ ok: true, data: serializeEducation(updated) })
  })
}

// DELETE /api/students/[id]/educations/[educationId] - delete one qualification entry without touching siblings
export async function DELETE(
  _req: Request,
  context: { params: Promise<{ id: string; educationId: string }> }
) {
  return handle(async () => {
    const auth = await requireAuth()
    const scopeIds = await requireStudentManagementScope(auth)
    const { id, educationId } = await context.params
    if (!id || !educationId) throw new ApiError(400, 'Student id and educationId are required')

    const student = await db.student.findUnique({
      where: { id },
      select: { id: true, companyId: true, archivedAt: true },
    })
    assertRecordInInstituteScope(student, scopeIds, 'Student')
    assertStudentActive(student)

    const existing = await db.studentEducation.findUnique({ where: { id: educationId } })
    if (!existing || existing.studentId !== student.id) {
      throw new ApiError(404, 'Education record not found')
    }
    assertRecordInInstituteScope(existing, scopeIds, 'Education record')

    await db.$transaction(async (tx) => {
      await tx.studentEducation.delete({ where: { id: existing.id } })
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
        AUDIT_ACTIONS.STUDENT_EDUCATION_DELETE,
        'StudentEducation',
        existing.id,
        {
          companyId: student.companyId,
          studentId: student.id,
          level: existing.level,
        }
      )
    })

    return Response.json({ ok: true })
  })
}
