import { db } from '@/lib/db'
import { requireAuth, handle, ApiError } from '@/lib/api-auth'
import { assertRecordInInstituteScope } from '@/lib/institute/scope'
import { requireStudentManagementScope } from '@/lib/institute/student-policy'
import { checkStudentResumeReadiness } from '@/lib/institute/student-documents'

// GET /api/students/[id]/resume-readiness - reusable resume eligibility check for placement workflow
export async function GET(
  _req: Request,
  context: { params: Promise<{ id: string }> }
) {
  return handle(async () => {
    const auth = await requireAuth()
    const scopeIds = await requireStudentManagementScope(auth)
    const { id } = await context.params
    if (!id) throw new ApiError(400, 'Student id is required')

    const student = await db.student.findUnique({
      where: { id },
      select: { id: true, companyId: true },
    })
    assertRecordInInstituteScope(student, scopeIds, 'Student')

    const readiness = await checkStudentResumeReadiness(id, db)
    return Response.json({ ok: true, data: readiness })
  })
}
