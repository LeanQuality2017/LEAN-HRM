import { db } from '@/lib/db'
import { ApiError, handle, requireAuth } from '@/lib/api-auth'
import { fmtDate, ROLES } from '@/lib/constants'
import { isInstituteEnabled } from '@/lib/feature-gates'
import { generateFeeReceiptPdf } from '@/lib/institute/fee-receipt-pdf'
import { assertRecordInInstituteScope, getInstituteScope } from '@/lib/institute/scope'
import { serializeMoney } from '@/lib/shared/money'

function sanitizeSegment(raw: string): string {
  return raw.replace(/[^A-Za-z0-9_-]+/g, '_').replace(/^_+|_+$/g, '') || 'receipt'
}

// GET /api/fees/[id]/receipt - branded PDF receipt download (COMPANY_ADMIN & SUPER_ADMIN only; HR blocked)
export async function GET(
  _req: Request,
  context: { params: Promise<{ id: string }> }
) {
  return handle(async () => {
    const auth = await requireAuth([ROLES.SUPER_ADMIN, ROLES.COMPANY_ADMIN])
    if (!isInstituteEnabled()) {
      throw new ApiError(403, 'Institute module is disabled outside approved demo environments')
    }
    const scopeIds = await getInstituteScope(auth)
    const { id } = await context.params
    if (!id) throw new ApiError(400, 'Receipt id is required')

    const payment = await db.feePayment.findUnique({
      where: { id },
      include: {
        company: { select: { name: true, code: true, timezone: true } },
        student: { select: { name: true, code: true } },
        course: { select: { name: true, code: true } },
        receivedBy: { select: { name: true } },
      },
    })
    assertRecordInInstituteScope(payment, scopeIds, 'FeePayment')

    const timeZone = payment.company?.timezone ?? 'Asia/Kolkata'
    const snap =
      payment.receiptSnapshot && typeof payment.receiptSnapshot === 'object' && !Array.isArray(payment.receiptSnapshot)
        ? (payment.receiptSnapshot as Record<string, string | null | undefined>)
        : null

    const pdf = generateFeeReceiptPdf({
      receiptNo: payment.invoiceNo,
      kind: payment.kind,
      status: payment.status,
      paidAtLabel: fmtDate(payment.paidAt, timeZone),
      instituteName: snap?.instituteName ?? payment.company?.name ?? 'Ybroworlld Placement Institute',
      instituteCode: payment.company?.code ?? null,
      studentName: snap?.studentName ?? payment.student.name,
      studentCode: snap?.studentCode ?? payment.student.code,
      courseName: snap?.courseName ?? payment.course?.name ?? null,
      courseCode: snap?.courseCode ?? payment.course?.code ?? null,
      category: snap?.category ?? payment.category,
      method: payment.method,
      referenceDisplay: payment.referenceDisplay,
      chequeNo: payment.chequeNo,
      chequeBank: payment.chequeBank,
      chequeDateLabel: payment.chequeDate ? fmtDate(payment.chequeDate, timeZone) : null,
      amountPaid: serializeMoney(payment.amount),
      receivedByName: payment.receivedBy?.name ?? null,
      note: payment.note,
      voidReason: payment.voidReason,
      breakdownAvailable: Boolean(snap),
      baseFee: snap?.baseFee ?? null,
      discountAmount: snap?.discountAmount ?? null,
      gstMode: snap?.gstMode ?? null,
      gstRate: snap?.gstRate ?? null,
      gstAmount: snap?.gstAmount ?? null,
      agreedTotal: snap?.agreedTotal ?? null,
      paidToDateAfter: snap?.paidToDateAfter ?? null,
      outstandingAfter: snap?.outstandingAfter ?? null,
    })

    return new Response(new Uint8Array(pdf), {
      status: 200,
      headers: {
        'Content-Type': 'application/pdf',
        'Content-Disposition': `attachment; filename="receipt-${sanitizeSegment(payment.invoiceNo)}.pdf"`,
        'Cache-Control': 'private, no-store',
        'X-Content-Type-Options': 'nosniff',
      },
    })
  })
}
