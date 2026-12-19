import { db } from '@/lib/db'
import { ApiError, handle, requireAuth } from '@/lib/api-auth'
import { assertRecordInInstituteScope } from '@/lib/institute/scope'
import { requireStudentFeeScope } from '@/lib/institute/student-policy'
import { buildStudentFeesResponse } from '@/lib/institute/student-fees-view'

// GET /api/students/[id]/fees - read-only student fee ledger & summary
export async function GET(
  _req: Request,
  context: { params: Promise<{ id: string }> }
) {
  return handle(async () => {
    const auth = await requireAuth()
    const scopeIds = await requireStudentFeeScope(auth)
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

    const [payments, enrollments] = await Promise.all([
      db.feePayment.findMany({
        where: { studentId: student.id, companyId: student.companyId },
        orderBy: [{ paidAt: 'desc' }, { invoiceNo: 'desc' }],
        select: {
          id: true,
          courseId: true,
          kind: true,
          status: true,
          amount: true,
          method: true,
          invoiceNo: true,
          referenceDisplay: true,
          chequeNo: true,
          chequeBank: true,
          chequeDate: true,
          refundOfId: true,
          reason: true,
          note: true,
          paidAt: true,
          clearedAt: true,
          bouncedAt: true,
          voidedAt: true,
          voidReason: true,
          course: {
            select: {
              id: true,
              code: true,
              name: true,
              fee: true,
            },
          },
          receivedBy: {
            select: { name: true },
          },
        },
      }),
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
              course: {
                select: {
                  id: true,
                  code: true,
                  name: true,
                  fee: true,
                },
              },
            },
          },
        },
      }),
    ])

    const data = buildStudentFeesResponse({
      studentId: student.id,
      timeZone: student.company?.timezone ?? 'Asia/Kolkata',
      payments,
      enrollments,
    })

    return Response.json({ ok: true, data })
  })
}
