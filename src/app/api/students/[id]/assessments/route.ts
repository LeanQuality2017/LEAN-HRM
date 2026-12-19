import { db } from '@/lib/db'
import { ApiError, handle, requireAuth } from '@/lib/api-auth'
import { assertRecordInInstituteScope } from '@/lib/institute/scope'
import { requireStudentAssessmentScope } from '@/lib/institute/student-policy'
import { buildStudentAssessmentsResponse } from '@/lib/institute/student-assessments-view'

// GET /api/students/[id]/assessments - read-only student assessments & results
export async function GET(
  _req: Request,
  context: { params: Promise<{ id: string }> }
) {
  return handle(async () => {
    const auth = await requireAuth()
    const scopeIds = await requireStudentAssessmentScope(auth)
    const { id } = await context.params
    if (!id) throw new ApiError(400, 'Student id is required')

    const student = await db.student.findUnique({
      where: { id },
      select: {
        id: true,
        companyId: true,
        company: { select: { timezone: true } },
      },
    })
    assertRecordInInstituteScope(student, scopeIds, 'Student')

    const [enrollments, results] = await Promise.all([
      db.studentEnrollment.findMany({
        where: { studentId: student.id, companyId: student.companyId },
        orderBy: { enrolledAt: 'desc' },
        select: {
          id: true,
          status: true,
          batch: {
            select: {
              id: true,
              name: true,
              status: true,
              course: {
                select: { id: true, code: true, name: true },
              },
              assessments: {
                orderBy: { date: 'desc' },
                select: {
                  id: true,
                  title: true,
                  date: true,
                  maxScore: true,
                },
              },
            },
          },
        },
      }),
      db.assessmentResult.findMany({
        where: { studentId: student.id, companyId: student.companyId },
        select: {
          id: true,
          assessmentId: true,
          score: true,
          remarks: true,
          assessment: {
            select: {
              id: true,
              title: true,
              date: true,
              maxScore: true,
              batch: {
                select: {
                  id: true,
                  name: true,
                  status: true,
                  course: {
                    select: { id: true, code: true, name: true },
                  },
                },
              },
            },
          },
        },
      }),
    ])

    const data = buildStudentAssessmentsResponse({
      studentId: student.id,
      timeZone: student.company?.timezone ?? 'Asia/Kolkata',
      enrollments,
      results,
    })

    return Response.json({ ok: true, data })
  })
}
