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
  formatCalendarDate,
  parseCalendarDate,
  studentCertificationItemSchema,
  validateStudentBody,
} from '@/lib/institute/student-validation'

// PATCH /api/students/[id]/certifications/[certificationId] - update one certification entry
export async function PATCH(
  req: Request,
  context: { params: Promise<{ id: string; certificationId: string }> }
) {
  return handle(async () => {
    const auth = await requireAuth()
    const scopeIds = await requireStudentManagementScope(auth)
    const { id, certificationId } = await context.params
    if (!id || !certificationId) {
      throw new ApiError(400, 'Student id and certificationId are required')
    }

    const student = await db.student.findUnique({
      where: { id },
      select: { id: true, companyId: true, archivedAt: true },
    })
    assertRecordInInstituteScope(student, scopeIds, 'Student')
    assertStudentActive(student)

    const existing = await db.studentCertification.findUnique({
      where: { id: certificationId },
    })
    if (!existing || existing.studentId !== student.id) {
      throw new ApiError(404, 'Certification record not found')
    }
    assertRecordInInstituteScope(existing, scopeIds, 'Certification record')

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
        'This certification was updated by another session. Reload the latest details before saving.',
        { code: 'STALE_STUDENT' }
      )
    }
    const body = validateStudentBody(studentCertificationItemSchema, {
      name: raw.name !== undefined ? raw.name : existing.name,
      provider: raw.provider !== undefined ? raw.provider : existing.provider,
      completionDate:
        raw.completionDate !== undefined
          ? raw.completionDate
          : formatCalendarDate(existing.completionDate),
      credentialId: raw.credentialId !== undefined ? raw.credentialId : existing.credentialId,
      remarks: raw.remarks !== undefined ? raw.remarks : existing.remarks,
    })

    const updated = await db.$transaction(async (tx) => {
      const claim = await tx.studentCertification.updateMany({
        where: {
          id: existing.id,
          studentId: student.id,
          ...(validExpectedUpdatedAt ? { updatedAt: validExpectedUpdatedAt } : {}),
        },
        data: {
          name: body.name,
          provider: body.provider ?? null,
          completionDate: body.completionDate ? parseCalendarDate(body.completionDate) : null,
          credentialId: body.credentialId ?? null,
          remarks: body.remarks ?? null,
        },
      })
      if (claim.count === 0) {
        throw new ApiError(
          409,
          'This certification was updated by another session. Reload the latest details before saving.',
          { code: 'STALE_STUDENT' }
        )
      }
      const cert = await tx.studentCertification.findUniqueOrThrow({
        where: { id: existing.id },
      })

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
        AUDIT_ACTIONS.STUDENT_CERTIFICATION_UPDATE,
        'StudentCertification',
        cert.id,
        {
          companyId: student.companyId,
          studentId: student.id,
          name: cert.name,
        }
      )

      return cert
    })

    return Response.json({
      ok: true,
      data: {
        ...updated,
        completionDate: formatCalendarDate(updated.completionDate),
      },
    })
  })
}

// DELETE /api/students/[id]/certifications/[certificationId] - delete one certification entry
export async function DELETE(
  _req: Request,
  context: { params: Promise<{ id: string; certificationId: string }> }
) {
  return handle(async () => {
    const auth = await requireAuth()
    const scopeIds = await requireStudentManagementScope(auth)
    const { id, certificationId } = await context.params
    if (!id || !certificationId) {
      throw new ApiError(400, 'Student id and certificationId are required')
    }

    const student = await db.student.findUnique({
      where: { id },
      select: { id: true, companyId: true, archivedAt: true },
    })
    assertRecordInInstituteScope(student, scopeIds, 'Student')
    assertStudentActive(student)

    const existing = await db.studentCertification.findUnique({
      where: { id: certificationId },
    })
    if (!existing || existing.studentId !== student.id) {
      throw new ApiError(404, 'Certification record not found')
    }
    assertRecordInInstituteScope(existing, scopeIds, 'Certification record')

    await db.$transaction(async (tx) => {
      await tx.studentCertification.delete({ where: { id: existing.id } })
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
        AUDIT_ACTIONS.STUDENT_CERTIFICATION_DELETE,
        'StudentCertification',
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
