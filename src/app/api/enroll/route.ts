import { db } from '@/lib/db'
import { requireAuth, handle, ApiError } from '@/lib/api-auth'
import { isInstituteEnabled } from '@/lib/feature-gates'
import { ROLES, STUDENT_STATUS } from '@/lib/constants'
import { validateBody, enrollCreateSchema } from '@/lib/validation'
import { getInstituteScope, assertSameInstituteCompany } from '@/lib/institute/scope'
import { assertStudentActive } from '@/lib/institute/student-policy'

// POST /api/enroll - enroll a student into a batch
export async function POST(req: Request) {
  return handle(async () => {
    const auth = await requireAuth([ROLES.SUPER_ADMIN, ROLES.COMPANY_ADMIN, ROLES.HR])
    if (!isInstituteEnabled()) {
      throw new ApiError(403, 'Institute module is disabled outside approved demo environments')
    }
    const scopeIds = await getInstituteScope(auth)
    const body = validateBody(enrollCreateSchema, await req.json())

    const batch = await db.batch.findUnique({ where: { id: body.batchId } })
    if (!batch) throw new ApiError(404, 'Batch not found')

    const student = await db.student.findUnique({ where: { id: body.studentId } })
    if (!student) throw new ApiError(404, 'Student not found')
    assertStudentActive(student)

    if (scopeIds !== null && (!scopeIds.includes(batch.companyId) || !scopeIds.includes(student.companyId))) {
      throw new ApiError(400, 'Student or batch does not belong to an authorized institute company')
    }
    assertSameInstituteCompany(student.companyId, batch.companyId, 'Student and Batch')

    // Duplicate enrollment check
    const existing = await db.studentEnrollment.findUnique({
      where: { studentId_batchId: { studentId: body.studentId, batchId: body.batchId } },
    })
    if (existing) {
      throw new ApiError(400, 'Student is already enrolled in this batch')
    }

    // Active enrollments vs batch capacity
    const activeCount = await db.studentEnrollment.count({
      where: { batchId: body.batchId, status: 'ACTIVE' },
    })
    if (activeCount >= batch.capacity) {
      throw new ApiError(400, `Batch is full (capacity: ${batch.capacity})`)
    }

    await db.$transaction(async (tx) => {
      await tx.studentEnrollment.create({
        data: {
          companyId: batch.companyId,
          studentId: body.studentId,
          batchId: body.batchId,
          status: 'ACTIVE',
        },
      })
      if (student.status === STUDENT_STATUS.ENQUIRY) {
        await tx.student.update({ where: { id: student.id }, data: { status: STUDENT_STATUS.ENROLLED } })
      }
    })

    return Response.json({ ok: true }, { status: 201 })
  })
}
