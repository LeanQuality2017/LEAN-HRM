import { db } from '@/lib/db'
import { requireAuth, handle, ApiError } from '@/lib/api-auth'
import { isInstituteEnabled } from '@/lib/feature-gates'
import { ROLES, AUDIT_ACTIONS } from '@/lib/constants'
import { logAudit } from '@/lib/audit'
import { validateBody, feeCreateSchema, feeUpdateSchema } from '@/lib/validation'
import {
  getInstituteScope,
  buildInstituteCompanyFilter,
  assertRecordInInstituteScope,
  resolveCreateCompanyId,
} from '@/lib/institute/scope'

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
        include: { student: { select: { name: true, code: true } }, receivedBy: { select: { name: true } } },
      })
      assertRecordInInstituteScope(payment, scopeIds, 'FeePayment')
      return Response.json({ ok: true, data: { ...payment, amount: Number(payment.amount) } })
    }

    const payments = await db.feePayment.findMany({
      where: buildInstituteCompanyFilter(scopeIds),
      orderBy: { paidAt: 'desc' },
      include: { student: { select: { name: true, code: true } }, receivedBy: { select: { name: true } } },
    })
    return Response.json({
      ok: true,
      data: payments.map((p) => ({ ...p, amount: Number(p.amount) })),
    })
  })
}

// POST /api/fees - record fee payment with auto invoice number
export async function POST(req: Request) {
  return handle(async () => {
    const auth = await requireAuth([ROLES.SUPER_ADMIN, ROLES.COMPANY_ADMIN, ROLES.HR])
    if (!isInstituteEnabled()) {
      throw new ApiError(403, 'Institute module is disabled outside approved demo environments')
    }
    const scopeIds = await getInstituteScope(auth)

    const body = validateBody(feeCreateSchema, await req.json())
    const amount = Number(body.amount)
    const method = body.method ?? 'CASH'

    const student = await db.student.findUnique({ where: { id: body.studentId } })
    if (!student) throw new ApiError(404, 'Student not found')

    const companyId = await resolveCreateCompanyId(scopeIds, {
      requestedCompanyId: body.companyId,
      parentCompanyId: student.companyId,
      parentLabel: 'Student',
    })

    let invoiceNo = body.invoiceNo?.trim()
    if (!invoiceNo) {
      const seq = (await db.feePayment.count()) + 1
      invoiceNo = `INV-${new Date().getFullYear()}-${String(seq).padStart(4, '0')}-${Math.floor(100 + Math.random() * 900)}`
    } else {
      const existing = await db.feePayment.findUnique({ where: { invoiceNo } })
      if (existing) throw new ApiError(409, `Invoice number ${invoiceNo} already exists`)
    }

    const payment = await db.$transaction(async (tx) => {
      const p = await tx.feePayment.create({
        data: {
          companyId,
          studentId: body.studentId,
          amount,
          method,
          invoiceNo,
          note: body.note ?? null,
          receivedById: auth.userId,
        },
      })

      if (student.userId) {
        await tx.notification.create({
          data: {
            userId: student.userId,
            title: 'Fee payment received',
            message: `₹${amount} received (${invoiceNo}). Thank you.`,
            link: '/profile',
          },
        })
      }

      await logAudit(tx, auth.userId, AUDIT_ACTIONS.FEE_CREATE, 'FeePayment', p.id, {
        companyId,
        studentId: body.studentId,
        amount,
        method,
        invoiceNo,
      })

      return p
    })

    return Response.json({ ok: true, data: { ...payment, amount: Number(payment.amount) } }, { status: 201 })
  })
}

// PATCH /api/fees?id= - update fee payment metadata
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
        method: body.method ?? undefined,
        note: body.note !== undefined ? body.note : undefined,
      },
    })
    return Response.json({ ok: true, data: { ...payment, amount: Number(payment.amount) } })
  })
}

// DELETE /api/fees?id= - delete fee payment
export async function DELETE(req: Request) {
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

    await db.feePayment.delete({ where: { id } })
    return Response.json({ ok: true })
  })
}
