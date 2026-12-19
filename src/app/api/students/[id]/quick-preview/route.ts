import { db } from '@/lib/db'
import { requireAuth, handle, ApiError } from '@/lib/api-auth'
import { assertRecordInInstituteScope } from '@/lib/institute/scope'
import { requireStudentManagementScope } from '@/lib/institute/student-policy'
import { getStudentQuickPreview } from '@/lib/institute/student-directory'

// GET /api/students/[id]/quick-preview - non-confidential summary for right-side drawer
export async function GET(
  _req: Request,
  context: { params: Promise<{ id: string }> }
) {
  return handle(async () => {
    const auth = await requireAuth()
    const scopeIds = await requireStudentManagementScope(auth)
    const { id } = await context.params
    if (!id) throw new ApiError(400, 'Student id is required')

    const existing = await db.student.findUnique({
      where: { id },
      select: { id: true, companyId: true },
    })
    assertRecordInInstituteScope(existing, scopeIds, 'Student')

    const preview = await getStudentQuickPreview(id, scopeIds)
    if (!preview) {
      throw new ApiError(404, 'Student not found')
    }

    return Response.json(
      { ok: true, data: preview },
      { headers: { 'Cache-Control': 'no-store' } }
    )
  })
}
