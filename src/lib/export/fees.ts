import { Prisma } from '@prisma/client'
import { db } from '@/lib/db'
import { ApiError } from '@/lib/api-auth'
import { ROLES } from '@/lib/constants'
import { isInstituteEnabled } from '@/lib/feature-gates'
import { formatCsvCell } from '@/lib/validation'
import { getOptionalInstituteScope, buildInstituteCompanyFilter } from '@/lib/institute/scope'
import { serializeMoney } from '@/lib/payroll/money'
import { assertExportRowLimit, MAX_EXPORT_ROWS } from './csv'
import type { DomainExporter } from './types'

const FEES_HEADER = [
  'receiptNo',
  'kind',
  'status',
  'paidAt',
  'studentCode',
  'studentName',
  'amount',
  'method',
  'reference',
  'receivedBy',
  'note',
]

export const feesExporter: DomainExporter = {
  type: 'fees',
  async run(ctx) {
    if (ctx.auth.role === ROLES.HR) {
      throw new ApiError(403, 'Forbidden: HR cannot export fee records')
    }
    if (!isInstituteEnabled()) {
      throw new ApiError(403, 'Forbidden: institute fee export is disabled outside approved demo environments')
    }

    const instituteScope = await getOptionalInstituteScope(ctx.auth)
    if (instituteScope !== null && instituteScope.length === 0) {
      return {
        header: FEES_HEADER,
        dataLines: [],
        rowCount: 0,
      }
    }

    const where: Prisma.FeePaymentWhereInput = {
      ...buildInstituteCompanyFilter(instituteScope),
      paidAt: { gte: ctx.fromDate!, lte: ctx.toDate! },
    }

    const rows = await db.feePayment.findMany({
      where,
      orderBy: { paidAt: 'desc' },
      include: {
        student: { select: { code: true, name: true } },
        receivedBy: { select: { name: true } },
      },
      take: MAX_EXPORT_ROWS + 1,
    })

    assertExportRowLimit(rows.length)

    const dataLines = rows.map((r) => [
      formatCsvCell(r.invoiceNo),
      formatCsvCell(r.kind),
      formatCsvCell(r.status),
      formatCsvCell(r.paidAt.toISOString()),
      formatCsvCell(r.student.code),
      formatCsvCell(r.student.name),
      formatCsvCell(serializeMoney(r.amount)),
      formatCsvCell(r.method),
      formatCsvCell(r.referenceDisplay || r.reference || ''),
      formatCsvCell(r.receivedBy?.name || ''),
      formatCsvCell(r.note || ''),
    ].join(','))

    return {
      header: FEES_HEADER,
      dataLines,
      rowCount: rows.length,
    }
  },
}
