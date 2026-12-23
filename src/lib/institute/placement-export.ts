import { canExportPlacement, canViewPlacementSalary, type PlacementActor } from './placement-permissions'

export const PLACEMENT_EXPORT_BASE_COLUMNS = [
    'studentCode',
    'studentName',
    'hiringCompany',
    'roleTitle',
    'status',
    'offerStatus',
    'actualJoiningDate',
] as const

export type PlacementExportColumn = (typeof PLACEMENT_EXPORT_BASE_COLUMNS)[number] | 'annualCtcInr'

export const PLACEMENT_EXPORT_HEADERS: Record<PlacementExportColumn, string> = {
    studentCode: 'Student ID',
    studentName: 'Student Name',
    hiringCompany: 'Hiring Company',
    roleTitle: 'Role',
    status: 'Status',
    offerStatus: 'Offer Status',
    actualJoiningDate: 'Actual Joining Date',
    annualCtcInr: 'Annual CTC (INR)',
}

export type PlacementExportRow = {
    studentCode: string
    studentName: string
    hiringCompany: string
    roleTitle: string
    status: string
    offerStatus: string
    actualJoiningDate: Date | null
    annualCtcInr: string | null
}

// Export is admin/super-admin only; salary columns are included only when the actor may view salary.
export function getAuthorizedPlacementExportColumns(actor: PlacementActor, instituteId: string): PlacementExportColumn[] {
    if (!canExportPlacement(actor, instituteId)) return []
    const columns: PlacementExportColumn[] = [...PLACEMENT_EXPORT_BASE_COLUMNS]
    if (canViewPlacementSalary(actor, instituteId)) columns.push('annualCtcInr')
    return columns
}

export function buildPlacementExportSheet(
    rows: ReadonlyArray<PlacementExportRow>,
    columns: ReadonlyArray<PlacementExportColumn>
): { header: string[]; rows: string[][] } {
    if (columns.length === 0) return { header: [], rows: [] }
    const header = columns.map((column) => PLACEMENT_EXPORT_HEADERS[column])
    const serialized = rows.map((row) => columns.map((column) => {
        switch (column) {
            case 'studentCode': return row.studentCode
            case 'studentName': return row.studentName
            case 'hiringCompany': return row.hiringCompany
            case 'roleTitle': return row.roleTitle
            case 'status': return row.status
            case 'offerStatus': return row.offerStatus
            case 'actualJoiningDate': return row.actualJoiningDate && Number.isFinite(row.actualJoiningDate.getTime())
                ? row.actualJoiningDate.toISOString().slice(0, 10)
                : ''
            case 'annualCtcInr': return row.annualCtcInr ?? ''
            default: return ''
        }
    }))
    return { header, rows: serialized }
}
