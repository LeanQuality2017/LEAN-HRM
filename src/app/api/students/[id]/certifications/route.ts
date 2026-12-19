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

// POST /api/students/[id]/certifications - add a certification entry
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

    const body = validateStudentBody(studentCertificationItemSchema, await req.json())

    const created = await db.$transaction(async (tx) => {
      const cert = await tx.studentCertification.create({
        data: {
          companyId: student.companyId,
          studentId: student.id,
          name: body.name,
          provider: body.provider ?? null,
          completionDate: body.completionDate ? parseCalendarDate(body.completionDate) : null,
          credentialId: body.credentialId ?? null,
          remarks: body.remarks ?? null,
        },
      })

      await tx.student.update({
        where: { id: student.id },
        data: { updatedById: auth.userId },
      })

      await logAudit(
        tx,
        auth.userId,
        AUDIT_ACTIONS.STUDENT_CERTIFICATION_CREATE,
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

    return Response.json(
      {
        ok: true,
        data: {
          ...created,
          completionDate: formatCalendarDate(created.completionDate),
        },
      },
      { status: 201 }
    )
  })
}
