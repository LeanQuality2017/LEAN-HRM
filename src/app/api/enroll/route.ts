import { db } from '@/lib/db'
import { requireAuth, handle, ApiError } from '@/lib/api-auth'
import { isInstituteEnabled } from '@/lib/feature-gates'
import { ROLES } from '@/lib/constants'
import { validateBody, enrollCreateSchema } from '@/lib/validation'
import { getInstituteScope, assertRecordInInstituteScope } from '@/lib/institute/scope'
import { enrollStudentInBatchTx } from '@/lib/institute/student-training'

// POST /api/enroll - legacy batch enrollment endpoint aligned with Batch 1A/2A rules
export async function POST(req: Request) {
  return handle(async () => {
    const auth = await requireAuth([ROLES.SUPER_ADMIN, ROLES.COMPANY_ADMIN, ROLES.HR])
    if (!isInstituteEnabled()) {
      throw new ApiError(403, 'Institute module is disabled outside approved demo environments')
    }
    const scopeIds = await getInstituteScope(auth)
    const body = validateBody(enrollCreateSchema, await req.json())

    const student = await db.student.findUnique({
      where: { id: body.studentId },
      select: { id: true, companyId: true },
    })
    assertRecordInInstituteScope(student, scopeIds, 'Student')

    const enrollment = await db.$transaction((tx) =>
      enrollStudentInBatchTx(tx, {
        studentId: student.id,
        batchId: body.batchId,
        actorUserId: auth.userId,
      })
    )

    return Response.json({ ok: true, data: enrollment }, { status: 201 })
  })
}
