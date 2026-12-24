import { db } from '@/lib/db'
import { ApiError, handle, requireAuth } from '@/lib/api-auth'
import { AUDIT_ACTIONS, ROLES } from '@/lib/constants'
import { logAudit } from '@/lib/audit'
import { isInstituteEnabled } from '@/lib/feature-gates'
import { computeAccountTotalPayable, computeFeeBreakdown } from '@/lib/institute/fee-calculations'
import { getCapExposure, lockCourseRow, lockStudentRow } from '@/lib/institute/fee-ledger'
import { assertRecordInInstituteScope, assertSameInstituteCompany, getInstituteScope } from '@/lib/institute/scope'
import { assertStudentActive } from '@/lib/institute/student-policy'
import { serializeMoney } from '@/lib/shared/money'
import { feeAccountConfigureSchema, validateBody } from '@/lib/validation'

// POST /api/students/[id]/fee-accounts - configure or update individual agreed fee per student per course
export async function POST(
  req: Request,
  context: { params: Promise<{ id: string }> }
) {
  return handle(async () => {
    const auth = await requireAuth([ROLES.SUPER_ADMIN, ROLES.COMPANY_ADMIN])
    if (!isInstituteEnabled()) {
      throw new ApiError(403, 'Institute module is disabled outside approved demo environments')
    }
    const scopeIds = await getInstituteScope(auth)
    const { id: studentId } = await context.params
    if (!studentId) throw new ApiError(400, 'Student id is required')

    const student = await db.student.findUnique({ where: { id: studentId } })
    assertRecordInInstituteScope(student, scopeIds, 'Student')
    assertStudentActive(student)

    const body = validateBody(feeAccountConfigureSchema, await req.json())
    const course = await db.course.findUnique({ where: { id: body.courseId } })
    if (!course) throw new ApiError(404, 'Course not found')
    assertSameInstituteCompany(student.companyId, course.companyId, 'Student and Course')

    let breakdown
    try {
      breakdown = computeFeeBreakdown({
        baseFee: body.baseFee,
        discountType: body.discountType ?? null,
        discountValue: body.discountValue ?? '0',
        gstMode: body.gstMode,
        gstRate: body.gstRate ?? '0',
      })
    } catch (err) {
      throw new ApiError(400, err instanceof Error ? err.message : 'Invalid fee breakdown')
    }

    const account = await db.$transaction(async (tx) => {
      await lockStudentRow(tx, student.id)
      await lockCourseRow(tx, course.id)

      const existing = await tx.studentFeeAccount.findUnique({
        where: { studentId_courseId: { studentId: student.id, courseId: course.id } },
        include: { charges: { where: { isVoided: false }, select: { totalAmount: true, isVoided: true } } },
      })

      if (existing && existing.status === 'SETTLED') {
        throw new ApiError(409, 'Settled fee accounts cannot be reconfigured')
      }

      const nextTotalPayable = computeAccountTotalPayable(breakdown.netAgreedFee, existing?.charges ?? [])
      const currentExposure = await getCapExposure(tx, student.id, course.id)
      if (nextTotalPayable.lt(currentExposure)) {
        throw new ApiError(
          409,
          `Agreed fee total (${serializeMoney(nextTotalPayable)}) cannot be less than already collected/pending payments (${serializeMoney(currentExposure)})`
        )
      }

      const saved = await tx.studentFeeAccount.upsert({
        where: { studentId_courseId: { studentId: student.id, courseId: course.id } },
        create: {
          companyId: student.companyId,
          studentId: student.id,
          courseId: course.id,
          baseFee: breakdown.baseFee,
          discountType: breakdown.discountType,
          discountValue: breakdown.discountValue,
          discountAmount: breakdown.discountAmount,
          discountReason: body.discountReason ?? null,
          taxableAmount: breakdown.taxableAmount,
          gstMode: breakdown.gstMode,
          gstRate: breakdown.gstRate,
          gstAmount: breakdown.gstAmount,
          netAgreedFee: breakdown.netAgreedFee,
          paymentPlan: body.paymentPlan,
          remarks: body.remarks ?? null,
          createdById: auth.userId,
          updatedById: auth.userId,
        },
        update: {
          baseFee: breakdown.baseFee,
          discountType: breakdown.discountType,
          discountValue: breakdown.discountValue,
          discountAmount: breakdown.discountAmount,
          discountReason: body.discountReason ?? null,
          taxableAmount: breakdown.taxableAmount,
          gstMode: breakdown.gstMode,
          gstRate: breakdown.gstRate,
          gstAmount: breakdown.gstAmount,
          netAgreedFee: breakdown.netAgreedFee,
          paymentPlan: body.paymentPlan,
          remarks: body.remarks ?? null,
          updatedById: auth.userId,
        },
      })

      // Link any prior unlinked legacy payments for this student+course to this account ONLY when requested?
      // Do NOT retroactively rewrite legacy payments without owner request; keep them visible by studentId+courseId.
      await logAudit(tx, auth.userId, AUDIT_ACTIONS.FEE_ACCOUNT_CONFIGURE, 'StudentFeeAccount', saved.id, {
        companyId: student.companyId,
        studentId: student.id,
        courseId: course.id,
        baseFee: serializeMoney(breakdown.baseFee),
        discountAmount: serializeMoney(breakdown.discountAmount),
        gstMode: breakdown.gstMode,
        gstRate: serializeMoney(breakdown.gstRate),
        gstAmount: serializeMoney(breakdown.gstAmount),
        netAgreedFee: serializeMoney(breakdown.netAgreedFee),
        paymentPlan: body.paymentPlan,
      })

      return saved
    })

    return Response.json(
      {
        ok: true,
        data: {
          ...account,
          baseFee: serializeMoney(account.baseFee),
          discountValue: serializeMoney(account.discountValue),
          discountAmount: serializeMoney(account.discountAmount),
          taxableAmount: serializeMoney(account.taxableAmount),
          gstRate: serializeMoney(account.gstRate),
          gstAmount: serializeMoney(account.gstAmount),
          netAgreedFee: serializeMoney(account.netAgreedFee),
        },
      },
      { status: 200 }
    )
  })
}
