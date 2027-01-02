import { Prisma } from '@prisma/client'
import { db } from '@/lib/db'
import { requireAuth, handle, ApiError } from '@/lib/api-auth'
import { isInstituteEnabled } from '@/lib/feature-gates'
import { ROLES, AUDIT_ACTIONS } from '@/lib/constants'
import { validateBody, feeCreateSchema, feeUpdateSchema } from '@/lib/validation'
import { parseDiscretePaginationParams } from '@/lib/pagination'
import { getInstituteScope, buildInstituteCompanyFilter, assertRecordInInstituteScope } from '@/lib/institute/scope'
import { assertStudentActive } from '@/lib/institute/student-policy'
import {
  allocateDocumentNumber,
  assertPaidAtNotFuture,
  assertWithinCourseFeeCap,
  getCapExposure,
  getNetConfirmedPaid,
  isUniqueConflict,
  lockCourseRow,
  lockFeeAccountRow,
  lockStudentRow,
  parseFeeAmount,
  parsePaidAt,
  recoverIdempotentPayment,
  resolveMethodFields,
  serializeFeePayment,
  uniqueConflictMessage,
  writeFeeAudit,
} from '@/lib/institute/fee-ledger'
import { computeAccountTotalPayable } from '@/lib/institute/fee-calculations'
import { max, serializeMoney, ZERO } from '@/lib/shared/money'

const feeInclude = {
  student: { select: { name: true, code: true } },
  course: { select: { name: true, code: true, fee: true } },
  receivedBy: { select: { name: true } },
} as const

const FEE_SORT_FIELDS = ['paidAt', 'amount', 'invoiceNo'] as const
type FeeSortField = (typeof FEE_SORT_FIELDS)[number]

function buildFeeOrderBy(
  sortBy: FeeSortField,
  sortDir: 'asc' | 'desc'
): Prisma.FeePaymentOrderByWithRelationInput[] {
  switch (sortBy) {
    case 'amount':
      return [{ amount: sortDir }, { paidAt: 'desc' }, { id: 'asc' }]
    case 'invoiceNo':
      return [{ invoiceNo: sortDir }, { id: 'asc' }]
    case 'paidAt':
    default:
      return [{ paidAt: sortDir }, { invoiceNo: sortDir }, { id: 'asc' }]
  }
}

// GET /api/fees - paginated fee payments or fetch single fee payment (?id=)
export async function GET(req: Request) {
  return handle(async () => {
    const auth = await requireAuth([ROLES.SUPER_ADMIN, ROLES.COMPANY_ADMIN, ROLES.HR])
    if (!isInstituteEnabled()) {
      throw new ApiError(403, 'Institute module is disabled outside approved demo environments')
    }
    const scopeIds = await getInstituteScope(auth)
    const url = new URL(req.url)
    const id = url.searchParams.get('id')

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

    const { page, pageSize, skip } = parseDiscretePaginationParams(url)
    const studentId = url.searchParams.get('studentId')?.trim() || undefined
    const courseId = url.searchParams.get('courseId')?.trim() || undefined
    const status = url.searchParams.get('status')?.trim() || undefined
    const method = url.searchParams.get('method')?.trim() || undefined
    const category = url.searchParams.get('category')?.trim() || undefined
    const q = url.searchParams.get('q')?.trim() || undefined
    const sortByRaw = url.searchParams.get('sortBy')?.trim() || 'paidAt'
    const sortDirRaw = url.searchParams.get('sortDir')?.trim().toLowerCase() || 'desc'

    if (!(FEE_SORT_FIELDS as readonly string[]).includes(sortByRaw)) {
      throw new ApiError(400, `Invalid sortBy; expected ${FEE_SORT_FIELDS.join(', ')}`)
    }
    if (sortDirRaw !== 'asc' && sortDirRaw !== 'desc') {
      throw new ApiError(400, 'Invalid sortDir; expected asc or desc')
    }

    const where: Prisma.FeePaymentWhereInput = {
      ...buildInstituteCompanyFilter(scopeIds),
      ...(studentId ? { studentId } : {}),
      ...(courseId ? { courseId } : {}),
      ...(status ? { status } : {}),
      ...(method ? { method } : {}),
      ...(category ? { category } : {}),
      ...(q
        ? {
            OR: [
              { invoiceNo: { contains: q, mode: 'insensitive' } },
              { referenceDisplay: { contains: q, mode: 'insensitive' } },
              { chequeNo: { contains: q, mode: 'insensitive' } },
              { student: { name: { contains: q, mode: 'insensitive' } } },
              { student: { code: { contains: q, mode: 'insensitive' } } },
            ],
          }
        : {}),
    }

    const [total, payments] = await Promise.all([
      db.feePayment.count({ where }),
      db.feePayment.findMany({
        where,
        orderBy: buildFeeOrderBy(sortByRaw as FeeSortField, sortDirRaw),
        skip,
        take: pageSize,
        include: feeInclude,
      }),
    ])

    return Response.json({
      ok: true,
      data: payments.map((p) =>
        serializeFeePayment({
          ...p,
          course: p.course ? { ...p.course, fee: serializeMoney(p.course.fee) } : p.course,
        })
      ),
      page,
      pageSize,
      total,
    })
  })
}

// POST /api/fees - record fee payment with allocated receipt number
export async function POST(req: Request) {
  return handle(async () => {
    const auth = await requireAuth([ROLES.SUPER_ADMIN, ROLES.COMPANY_ADMIN])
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
    assertStudentActive(student)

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

        // Resolve configured StudentFeeAccount if present; preserve legacy fallback when absent
        const accountKey = { studentId_courseId: { studentId: student.id, courseId: course.id } }
        const account = await tx.studentFeeAccount.findUnique({
          where: accountKey, select: { id: true },
        })
        // Settlement takes this same lock. Read status and charges only after it releases.
        if (account) await lockFeeAccountRow(tx, account.id)
        const feeAccount = account
          ? await tx.studentFeeAccount.findUniqueOrThrow({
              where: { id: account.id },
              include: { charges: { where: { isVoided: false }, select: { totalAmount: true, isVoided: true } } },
            })
          : null

        if (feeAccount && feeAccount.status === 'SETTLED') {
          throw new ApiError(409, 'This fee account has already been settled and cannot accept new payments')
        }

        const effectiveCap = feeAccount
          ? computeAccountTotalPayable(feeAccount.netAgreedFee, feeAccount.charges)
          : course.fee

        await assertWithinCourseFeeCap(tx, student.id, course.id, effectiveCap, amount)

        if (body.idempotencyKey) {
          const replay = await recoverIdempotentPayment(tx, companyId, body.idempotencyKey)
          if (replay) {
            replayed = true
            return replay
          }
        }

        const company = await tx.company.findUnique({
          where: { id: companyId },
          select: { code: true, name: true, type: true, isActive: true },
        })
        if (!company || company.type !== 'INSTITUTE' || !company.isActive) {
          throw new ApiError(400, 'Target company is not an active institute company')
        }

        const invoiceNo = await allocateDocumentNumber(tx, companyId, company.code, 'PAYMENT', paidAt)

        // Capture immutable historical receipt snapshot at issuance
        let receiptSnapshot: Record<string, string | null> | undefined
        if (feeAccount) {
          const prevConfirmed = await getNetConfirmedPaid(tx, student.id, course.id)
          const paidToDateAfter =
            methodFields.status === 'CONFIRMED' ? prevConfirmed.add(amount) : prevConfirmed
          const totalExposureAfter = (await getCapExposure(tx, student.id, course.id)).add(amount)
          const outstandingAfter = max(ZERO, effectiveCap.sub(paidToDateAfter))
          receiptSnapshot = {
            instituteName: company.name ?? company.code,
            studentCode: student.code,
            studentName: student.name,
            courseCode: course.code,
            courseName: course.name,
            category: body.category ?? 'COURSE',
            baseFee: serializeMoney(feeAccount.baseFee),
            discountAmount: serializeMoney(feeAccount.discountAmount),
            gstMode: feeAccount.gstMode,
            gstRate: serializeMoney(feeAccount.gstRate),
            gstAmount: serializeMoney(feeAccount.gstAmount),
            agreedTotal: serializeMoney(effectiveCap),
            paidToDateAfter: serializeMoney(paidToDateAfter),
            exposureAfter: serializeMoney(totalExposureAfter),
            outstandingAfter: serializeMoney(outstandingAfter),
          }
        }

        const created = await tx.feePayment.create({
          data: {
            companyId,
            studentId: student.id,
            courseId: course.id,
            ...(feeAccount ? { feeAccountId: feeAccount.id } : {}),
            ...(body.category && body.category !== 'COURSE' ? { category: body.category } : {}),
            ...(receiptSnapshot ? { receiptSnapshot } : {}),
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

        await writeFeeAudit(tx, auth.userId, AUDIT_ACTIONS.FEE_CREATE, created.id, {
          companyId,
          studentId: student.id,
          courseId: course.id,
          category: body.category ?? 'COURSE',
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

// PATCH /api/fees?id= - update fee payment notes only (COMPANY_ADMIN / SUPER_ADMIN; HR read-only)
export async function PATCH(req: Request) {
  return handle(async () => {
    const auth = await requireAuth([ROLES.SUPER_ADMIN, ROLES.COMPANY_ADMIN])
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
