import type { AuthContext } from '@/lib/api-auth'
import type { ExportType } from '@/lib/validation'

export interface ExportContext {
  auth: AuthContext
  scopedIds: string[] | null
  from?: string
  to?: string
  fromDate?: Date
  toDate?: Date
  searchParams: URLSearchParams
}

export interface ExportResult {
  header: string[]
  dataLines: string[]
  rowCount: number
}

export interface DomainExporter {
  readonly type: ExportType
  run(ctx: ExportContext): Promise<ExportResult>
}
