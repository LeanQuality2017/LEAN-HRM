import { db } from '@/lib/db'
import { requireAuth, handle, ApiError } from '@/lib/api-auth'
import { isInstituteEnabled } from '@/lib/feature-gates'
import { ROLES, AUDIT_ACTIONS } from '@/lib/constants'
import { validateBody, feeCreateSchema, feeUpdateSchema } from '@/lib/validation'
import { getInstituteScope, buildInstituteCompanyFilter, assertRecordInInstituteScope } from '@/lib/institute/scope'
import {
  allocateDocumentNumber,
  assertPaidAtNotFuture,
  assertWithinCourseFeeCap,
  isUniqueConflict,
  lockCourseRow,
  lockStudentRow,
  parseFeeAmount,
  parsePaidAt,
  recoverIdempotentPayment,
  resolveMethodFields,
  serializeFeePayment,
  uniqueConflictMessage,
  writeFeeAudit,
} from '@/lib/institute/fee-ledger'
import { serializeMoney } from '@/lib/payroll/money'

const feeInclude = {
  student: { select: { name: true, code: true } },
  course: { select: { name: true, code: true, fee: true } },
  receivedBy: { select: { name: true } },
} as const

// GET /api/fees - list fee payments or fetch single fee payment (?id=)
export async function GET(req: Request) {
  return handle(async () => {
    const auth = await requireAuth([ROLES.SUPER_ADMIN, ROLES.COMPANY_ADMIN, ROLES.HR])
    if (!isInstituteEnabled()) {
      throw new ApiError(403, 'Institute module is disabled outside approved demo environments')
    }
    const scopeIds = await getInstituteScope(auth)
    const id = new URL(req.url).searchParams.get('id')

    if (id) {
      const payment = await db.feePayment.findUnique({
        where: { id },
        include: feeInclude,
      })
      assertRecordInInstituteScope(payment, scopeIds, 'FeePayment')
      return Response.json({
        ok: true,
        data: serializeFeePayment({
          ...payment,
          course: payment.course
            ? { ...payment.course, fee: serializeMoney(payment.course.fee) }
            : payment.course,
        }),
      })
    }

    const payments = await db.feePayment.findMany({
      where: buildInstituteCompanyFilter(scopeIds),
      orderBy: { paidAt: 'desc' },
      include: feeInclude,
    })
    return Response.json({
      ok: true,
      data: payments.map((p) =>
        serializeFeePayment({
          ...p,
          course: p.course ? { ...p.course, fee: serializeMoney(p.course.fee) } : p.course,
        })
      ),
    })
  })
}

// POST /api/fees - record fee payment with allocated receipt number
export async function POST(req: Request) {
  return handle(async () => {
    const auth = await requireAuth([ROLES.SUPER_ADMIN, ROLES.COMPANY_ADMIN, ROLES.HR])
    if (!isInstituteEnabled()) {
      throw new ApiError(403, 'Institute module is disabled outside approved demo environments')
    }
    const scopeIds = await getInstituteScope(auth)
    const body = validateBody(feeCreateSchema, await req.json())
    const amount = parseFeeAmount(body.amount)
    const paidAt = parsePaidAt(body.paidAt)
    assertPaidAtNotFuture(paidAt)

    const student = await db.student.findUnique({ where: { id: body.studentId } })
    if (!student) throw new ApiError(404, 'Student not found')
    if (scopeIds !== null && !scopeIds.includes(student.companyId)) {
      throw new ApiError(400, 'Student does not belong to an authorized institute company')
    }

    const course = await db.course.findUnique({ where: { id: body.courseId } })
    if (!course) throw new ApiError(404, 'Course not found')
    if (course.companyId !== student.companyId) {
      throw new ApiError(400, 'Course must belong to the same institute company as the student')
    }
    if (scopeIds !== null && !scopeIds.includes(course.companyId)) {
      throw new ApiError(400, 'Course does not belong to an authorized institute company')
    }

    const companyId = student.companyId
    const methodFields = resolveMethodFields({
      method: body.method,
      reference: body.reference,
      chequeNo: body.chequeNo,
      chequeBank: body.chequeBank,
      chequeDate: body.chequeDate,
      kind: 'PAYMENT',
    })

    if (body.idempotencyKey) {
      const replay = await recoverIdempotentPayment(db, companyId, body.idempotencyKey)
      if (replay) {
        return Response.json({ ok: true, data: serializeFeePayment(replay) })
      }
    }

    try {
      let replayed = false
      const payment = await db.$transaction(async (tx) => {
        await lockStudentRow(tx, student.id)
        await lockCourseRow(tx, course.id)
        await assertWithinCourseFeeCap(tx, student.id, course.id, course.fee, amount)

        if (body.idempotencyKey) {
          const replay = await recoverIdempotentPayment(tx, companyId, body.idempotencyKey)
          if (replay) {
            replayed = true
            return replay
          }
        }

        const company = await tx.company.findUnique({
          where: { id: companyId },
          select: { code: true, type: true, isActive: true },
        })
        if (!company || company.type !== 'INSTITUTE' || !company.isActive) {
          throw new ApiError(400, 'Target company is not an active institute company')
        }

        const invoiceNo = await allocateDocumentNumber(tx, companyId, company.code, 'PAYMENT', paidAt)

        const created = await tx.feePayment.create({
          data: {
            companyId,
            studentId: student.id,
            courseId: course.id,
            kind: 'PAYMENT',
            status: methodFields.status,
            amount,
            method: methodFields.method,
            invoiceNo,
            reference: methodFields.reference,
            referenceDisplay: methodFields.referenceDisplay,
            chequeNo: methodFields.chequeNo,
            chequeBank: methodFields.chequeBank,
            chequeDate: methodFields.chequeDate,
            idempotencyKey: body.idempotencyKey ?? null,
            note: body.note ?? null,
            paidAt,
            receivedById: auth.userId,
          },
        })

        if (student.userId) {
          await tx.notification.create({
            data: {
              userId: student.userId,
              title: 'Fee payment received',
              message: `₹${serializeMoney(amount)} received (${invoiceNo}). Thank you.`,
              link: '/profile',
            },
          })
        }

        await writeFeeAudit(tx, auth.userId, AUDIT_ACTIONS.FEE_CREATE, created.id, {
          companyId,
          studentId: student.id,
          courseId: course.id,
          amount: serializeMoney(amount),
          method: methodFields.method,
          invoiceNo,
          status: created.status,
        })

        return created
      })

      return Response.json({ ok: true, data: serializeFeePayment(payment) }, { status: replayed ? 200 : 201 })
    } catch (err) {
      if (isUniqueConflict(err) && body.idempotencyKey) {
        const existing = await recoverIdempotentPayment(db, companyId, body.idempotencyKey)
        if (existing) {
          return Response.json({ ok: true, data: serializeFeePayment(existing) })
        }
      }
      if (isUniqueConflict(err)) {
        throw new ApiError(409, uniqueConflictMessage(err))
      }
      throw err
    }
  })
}

// PATCH /api/fees?id= - update fee payment notes only
export async function PATCH(req: Request) {
  return handle(async () => {
    const auth = await requireAuth([ROLES.SUPER_ADMIN, ROLES.COMPANY_ADMIN, ROLES.HR])
    if (!isInstituteEnabled()) {
      throw new ApiError(403, 'Institute module is disabled outside approved demo environments')
    }
    const scopeIds = await getInstituteScope(auth)

    const id = new URL(req.url).searchParams.get('id')
    if (!id) throw new ApiError(400, 'id required')

    const existing = await db.feePayment.findUnique({ where: { id } })
    assertRecordInInstituteScope(existing, scopeIds, 'FeePayment')

    const body = validateBody(feeUpdateSchema, await req.json())
    const payment = await db.feePayment.update({
      where: { id },
      data: {
        note: body.note !== undefined ? body.note : undefined,
      },
    })
    return Response.json({ ok: true, data: serializeFeePayment(payment) })
  })
}

// DELETE /api/fees — authenticate first; every authenticated role receives 405
export async function DELETE(_req: Request) {
  return handle(async () => {
    await requireAuth()
    if (!isInstituteEnabled()) {
      throw new ApiError(403, 'Institute module is disabled outside approved demo environments')
    }
    throw new ApiError(405, 'Fee payments cannot be deleted')
  })
}
