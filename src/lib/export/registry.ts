import { ApiError } from '@/lib/api-auth'
import { EXPORT_TYPES, type ExportType } from '@/lib/validation'
import { attendanceExporter } from './attendance'
import { feesExporter } from './fees'
import { payrollExporter } from './payroll'
import { studentsExporter } from './students'
import type { DomainExporter } from './types'

const EXPORTERS: Record<ExportType, DomainExporter> = {
  attendance: attendanceExporter,
  payroll: payrollExporter,
  students: studentsExporter,
  fees: feesExporter,
}

/** Resolves the registered CSV exporter for `type` or throws 404. */
export function getExporter(type: string): DomainExporter {
  if (!EXPORT_TYPES.includes(type as ExportType)) {
    throw new ApiError(404, `Unknown export type: ${type}`)
  }
  return EXPORTERS[type as ExportType]
}
