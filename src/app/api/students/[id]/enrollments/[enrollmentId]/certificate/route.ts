import { db } from '@/lib/db'
import { ApiError, handle, requireAuth } from '@/lib/api-auth'
import { fmtDate } from '@/lib/constants'
import { generateCourseCompletionCertificatePdf } from '@/lib/institute/student-certificate'
import { assertRecordInInstituteScope } from '@/lib/institute/scope'
import { requireStudentManagementScope } from '@/lib/institute/student-policy'

function sanitizeFilenameSegment(raw: string): string {
  return raw.replace(/[^A-Za-z0-9_-]+/g, '_').replace(/^_+|_+$/g, '') || 'file'
}

// GET /api/students/[id]/enrollments/[enrollmentId]/certificate
// Optional PDF course completion certificate for manually completed enrollments (no fee clearance required).
export async function GET(
  _req: Request,
  context: { params: Promise<{ id: string; enrollmentId: string }> }
) {
  return handle(async () => {
    const auth = await requireAuth()
    const scopeIds = await requireStudentManagementScope(auth)
    const { id, enrollmentId } = await context.params

    if (!id || !enrollmentId) {
      throw new ApiError(400, 'Student id and enrollmentId are required')
    }

    const student = await db.student.findUnique({
      where: { id },
      select: {
        id: true,
        companyId: true,
        code: true,
        name: true,
        company: { select: { name: true, timezone: true } },
      },
    })
    assertRecordInInstituteScope(student, scopeIds, 'Student')

    const enrollment = await db.studentEnrollment.findUnique({
      where: { id: enrollmentId },
      select: {
        id: true,
        studentId: true,
        companyId: true,
        status: true,
        completedAt: true,
        enrolledAt: true,
        batch: {
          select: {
            name: true,
            course: { select: { code: true, name: true } },
          },
        },
      },
    })

    if (!enrollment || enrollment.studentId !== student.id || enrollment.companyId !== student.companyId) {
      throw new ApiError(404, 'Enrollment not found')
    }

    if (enrollment.status !== 'COMPLETED') {
      throw new ApiError(409, 'Course completion certificate is only available for completed enrollments')
    }

    const timeZone = student.company?.timezone ?? 'Asia/Kolkata'
    const completionDate = enrollment.completedAt
    const pdfBuffer = generateCourseCompletionCertificatePdf({
      instituteName: student.company?.name ?? 'Ybroworlld Placement Institute',
      studentName: student.name,
      studentCode: student.code,
      courseName: enrollment.batch.course.name,
      courseCode: enrollment.batch.course.code,
      batchName: enrollment.batch.name,
      completionDateLabel: completionDate ? fmtDate(completionDate, timeZone) : 'Not recorded',
      certificateRef: `CERT-${student.code}-${enrollment.batch.course.code}-${enrollment.id.slice(-6).toUpperCase()}`,
    })

    const fileName = `certificate-${sanitizeFilenameSegment(student.code)}-${sanitizeFilenameSegment(enrollment.batch.course.code)}.pdf`

    return new Response(new Uint8Array(pdfBuffer), {
      status: 200,
      headers: {
        'Content-Type': 'application/pdf',
        'Content-Disposition': `attachment; filename="${fileName}"`,
        'Cache-Control': 'private, no-store',
        'X-Content-Type-Options': 'nosniff',
      },
    })
  })
}
