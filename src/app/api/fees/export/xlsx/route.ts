import { db } from '@/lib/db'
import { ApiError, handle, requireAuth } from '@/lib/api-auth'
import { logAudit } from '@/lib/audit'
import { AUDIT_ACTIONS, ROLES } from '@/lib/constants'
import { isInstituteEnabled } from '@/lib/feature-gates'
import { buildFeeTransactionsWhere } from '@/lib/institute/fee-dashboard'
import { generateFeesXlsx } from '@/lib/institute/fee-export-xlsx'
import { getInstituteScope } from '@/lib/institute/scope'
import { serializeMoney } from '@/lib/shared/money'

const MAX_EXPORT_ROWS = 10000

// GET /api/fees/export/xlsx - ADMIN_ROLES only (HR blocked) filtered Excel export
export async function GET(req: Request) {
  return handle(async () => {
    const auth = await requireAuth([ROLES.SUPER_ADMIN, ROLES.COMPANY_ADMIN])
    if (!isInstituteEnabled()) {
      throw new ApiError(403, 'Institute module is disabled outside approved demo environments')
    }
    const scopeIds = await getInstituteScope(auth)
    const sp = new URL(req.url).searchParams

    const dateFrom = sp.get('dateFrom') || undefined
    const dateTo = sp.get('dateTo') || undefined
    if (dateFrom && !/^\d{4}-\d{2}-\d{2}$/.test(dateFrom)) {
      throw new ApiError(400, 'dateFrom must be YYYY-MM-DD')
    }
    if (dateTo && !/^\d{4}-\d{2}-\d{2}$/.test(dateTo)) {
      throw new ApiError(400, 'dateTo must be YYYY-MM-DD')
    }

    const where = await buildFeeTransactionsWhere(scopeIds, {
      dateFrom,
      dateTo,
      courseId: sp.get('courseId') || undefined,
      batchId: sp.get('batchId') || undefined,
      studentId: sp.get('studentId') || undefined,
      method: sp.get('method') || undefined,
      status: sp.get('status') || undefined,
      category: sp.get('category') || undefined,
      search: sp.get('search') || undefined,
    })

    const rows = await db.feePayment.findMany({
      where,
      orderBy: [{ paidAt: 'desc' }, { invoiceNo: 'desc' }],
      include: {
        student: { select: { code: true, name: true } },
        course: { select: { code: true, name: true } },
        receivedBy: { select: { name: true } },
      },
      take: MAX_EXPORT_ROWS + 1,
    })

    if (rows.length > MAX_EXPORT_ROWS) {
      throw new ApiError(400, 'Export exceeds 10,000 rows; narrow your filters')
    }

    const exportRows = rows.map((r) => ({
      invoiceNo: r.invoiceNo,
      paidAt: r.paidAt.toISOString().slice(0, 10),
      studentCode: r.student.code,
      studentName: r.student.name,
      courseCode: r.course?.code ?? '',
      courseName: r.course?.name ?? '',
      category: r.category,
      kind: r.kind,
      status: r.status,
      method: r.method,
      amount: serializeMoney(r.amount),
      reference: r.method === 'CHEQUE' && r.chequeNo ? `Cheque #${r.chequeNo}` : r.referenceDisplay ?? '',
      receivedBy: r.receivedBy?.name ?? '',
      note: r.note ?? '',
    }))

    const xlsxBuffer = generateFeesXlsx(exportRows)

    await logAudit(db, auth.userId, AUDIT_ACTIONS.EXPORT, 'FeeExport', null, {
      format: 'xlsx',
      rowCount: exportRows.length,
      dateFrom: dateFrom ?? null,
      dateTo: dateTo ?? null,
    })

    return new Response(new Uint8Array(xlsxBuffer), {
      status: 200,
      headers: {
        'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        'Content-Disposition': `attachment; filename="lean-cube-fees-${new Date().toISOString().slice(0, 10)}.xlsx"`,
        'Cache-Control': 'private, no-store',
        'X-Content-Type-Options': 'nosniff',
      },
    })
  })
}
