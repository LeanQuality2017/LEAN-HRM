import { ApiError } from '@/lib/api-auth'
import type { ExportType } from '@/lib/validation'
import type { ExportResult } from './types'

export const MAX_EXPORT_ROWS = 10000

/** Enforces the shared 10,000-row export ceiling across all CSV domain exporters. */
export function assertExportRowLimit(rowCount: number): void {
  if (rowCount > MAX_EXPORT_ROWS) {
    throw new ApiError(400, 'Export exceeds maximum limit of 10,000 rows. Please select a narrower date range.')
  }
}

/** Builds a UTF-8 BOM CSV download Response with standard security headers. */
export function buildCsvResponse(
  type: ExportType,
  from: string | undefined,
  to: string | undefined,
  result: ExportResult
): Response {
  const csvContent = '\ufeff' + [result.header.join(','), ...result.dataLines].join('\r\n')
  const filename = from && to ? `unihr-${type}-${from}_${to}.csv` : `unihr-${type}-all.csv`

  return new Response(csvContent, {
    status: 200,
    headers: {
      'Content-Type': 'text/csv; charset=utf-8',
      'Content-Disposition': `attachment; filename="${filename}"`,
      'Cache-Control': 'private, no-store',
      'X-Content-Type-Options': 'nosniff',
    },
  })
}
