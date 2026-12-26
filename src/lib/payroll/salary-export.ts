import { createHash } from 'node:crypto'
import { deflateRawSync } from 'node:zlib'
import { EXCLUDE_OWNER_EMPLOYEE_WHERE, isOwnerRole } from '@/lib/employees/owner-eligibility'
import { Prisma } from '@prisma/client'
import { z } from 'zod'
import { db } from '@/lib/db'
import { ApiError } from '@/lib/api-auth'
import { formatCsvCell } from '@/lib/validation'
import { serializeMoney } from './money'
import {
  deriveSalaryStructureLifecycleState,
  normalizeComponentCode,
} from './salary-structure'
import { getCompanyBusinessDate } from './salary-structure-api'

import {
  ALL_SALARY_EXPORT_COLUMNS,
  DEFAULT_SALARY_EXPORT_COLUMNS,
  SALARY_EXPORT_COLUMN_GROUPS,
  SALARY_EXPORT_FORMATS,
  SALARY_EXPORT_MODES,
  SALARY_EXPORT_SCOPES,
  SALARY_EXPORT_VERSIONS,
  type SalaryExportColumnKey,
  type SalaryExportFormat,
  type SalaryExportMode,
  type SalaryExportScope,
  type SalaryExportVersion,
} from './salary-export-config'

export {
  ALL_SALARY_EXPORT_COLUMNS,
  DEFAULT_SALARY_EXPORT_COLUMNS,
  SALARY_EXPORT_COLUMN_GROUPS,
  SALARY_EXPORT_FORMATS,
  SALARY_EXPORT_MODES,
  SALARY_EXPORT_SCOPES,
  SALARY_EXPORT_VERSIONS,
  type SalaryExportColumnKey,
  type SalaryExportFormat,
  type SalaryExportMode,
  type SalaryExportScope,
  type SalaryExportVersion,
}

const COLUMN_META_MAP = new Map<SalaryExportColumnKey, { label: string; monetary: boolean }>(
  SALARY_EXPORT_COLUMN_GROUPS.flatMap((g) =>
    g.columns.map(
      (c): [SalaryExportColumnKey, { label: string; monetary: boolean }] => [
        c.key,
        { label: c.label, monetary: c.monetary },
      ]
    )
  )
)

const DATE_KEY_REGEX = /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/

export const salaryExportRequestSchema = z
  .object({
    mode: z.enum(SALARY_EXPORT_MODES).default('download'),
    companyId: z.string().trim().min(1, 'companyId is required'),
    format: z.enum(SALARY_EXPORT_FORMATS).default('xlsx'),
    scope: z.enum(SALARY_EXPORT_SCOPES).default('filtered'),
    selectedEmployeeIds: z.array(z.string().trim().min(1)).max(500).optional(),
    version: z.enum(SALARY_EXPORT_VERSIONS).default('ACTIVE'),
    dateFrom: z.string().trim().regex(DATE_KEY_REGEX, 'dateFrom must be YYYY-MM-DD').optional(),
    dateTo: z.string().trim().regex(DATE_KEY_REGEX, 'dateTo must be YYYY-MM-DD').optional(),
    search: z.string().trim().max(120).optional(),
    statusFilter: z
      .enum(['', 'NOT_CONFIGURED', 'DRAFT', 'PENDING_APPROVAL', 'SCHEDULED', 'ACTIVE', 'REJECTED'])
      .optional(),
    columns: z.array(z.string().trim().min(1)).min(1, 'Select at least one column').max(30).optional(),
    reason: z.string().trim().max(300).optional(),
    expectedSnapshotHash: z.string().trim().max(128).optional(),
  })
  .strict()

export type SalaryExportRequest = z.infer<typeof salaryExportRequestSchema>

export function resolveSalaryExportColumns(
  requested?: ReadonlyArray<string> | null
): SalaryExportColumnKey[] {
  if (!requested || requested.length === 0) {
    return [...DEFAULT_SALARY_EXPORT_COLUMNS]
  }
  const allowSet = new Set<string>(ALL_SALARY_EXPORT_COLUMNS)
  for (const col of requested) {
    if (!allowSet.has(col)) {
      throw new ApiError(400, `Column "${col}" is not permitted for salary structure export`)
    }
  }
  const requestedSet = new Set(requested)
  // Preserve canonical deterministic ordering
  const resolved = ALL_SALARY_EXPORT_COLUMNS.filter((c) => requestedSet.has(c))
  if (resolved.length === 0) {
    throw new ApiError(400, 'Select at least one valid column to export')
  }
  return resolved
}

export interface SalaryExportComponentRow {
  employeeCode: string
  employeeName: string
  versionLabel: string
  effectiveFrom: string
  componentName: string
  calculationType: 'FIXED_AMOUNT' | 'PERCENTAGE'
  percentageValue: string | null
  resolvedAmount: Prisma.Decimal
}

export interface SalaryExportRecord {
  structureId: string
  updatedAtIso: string
  employeeId: string
  employeeCode: string
  employeeName: string
  companyCode: string
  companyName: string
  designation: string
  effectiveFrom: string
  effectiveTo: string | null
  versionNumber: number
  salaryVersion: string
  status: 'ACTIVE' | 'SCHEDULED' | 'SUPERSEDED'
  approvedDate: string
  monthlyBasic: Prisma.Decimal
  earningTotal: Prisma.Decimal
  fixedDeductionsTotal: Prisma.Decimal
  monthlyGross: Prisma.Decimal
  annualizedGross: Prisma.Decimal
  preStatutoryBalance: Prisma.Decimal
  earningsSummary: string
  deductionsSummary: string
  earnings: SalaryExportComponentRow[]
  deductions: SalaryExportComponentRow[]
}

export interface SalaryExportDataset {
  company: {
    id: string
    code: string
    name: string
    timezone: string
  }
  version: SalaryExportVersion
  businessDateKey: string
  generatedAtIso: string
  columns: SalaryExportColumnKey[]
  records: SalaryExportRecord[]
  employeeCount: number
  recordCount: number
  snapshotHash: string
  appliedFilters: {
    scope: SalaryExportScope
    version: SalaryExportVersion
    search: string | null
    statusFilter: string | null
    dateFrom: string | null
    dateTo: string | null
    selectedCount: number | null
  }
}

export function buildSalaryExportFilename(
  companyCode: string,
  version: SalaryExportVersion,
  format: SalaryExportFormat,
  dateKey: string
): string {
  const safeCode = companyCode.replace(/[^A-Za-z0-9_-]/g, '') || 'COMPANY'
  const versionLabel =
    version === 'SCHEDULED'
      ? 'Scheduled'
      : version === 'HISTORICAL'
        ? 'Historical'
        : 'Active'
  const safeDate = DATE_KEY_REGEX.test(dateKey) ? dateKey : new Date().toISOString().slice(0, 10)
  return `LEAN-CUBE_Salary_${safeCode}_${versionLabel}_${safeDate}.${format}`
}

/**
 * Loads strictly authorized, approved, company-owned salary structures for export.
 * - Never includes draft, pending, or rejected proposals.
 * - Never includes ambiguous legacy structures (companyId = null).
 * - Validates every requested selectedEmployeeId against company assignments.
 */
export async function loadSalaryExportDataset(
  params: SalaryExportRequest,
  callerRole: string
): Promise<SalaryExportDataset> {
  if (params.version === 'HISTORICAL' && callerRole !== 'SUPER_ADMIN') {
    throw new ApiError(403, 'Forbidden: Only Super Admin can export historical salary structures')
  }

  if (params.dateFrom && params.dateTo && params.dateFrom > params.dateTo) {
    throw new ApiError(400, 'dateFrom cannot be after dateTo')
  }

  const columns = resolveSalaryExportColumns(params.columns)

  const company = await db.company.findUnique({
    where: { id: params.companyId },
    select: { id: true, code: true, name: true, timezone: true },
  })
  if (!company) {
    throw new ApiError(404, 'Company not found')
  }

  const { timeZone, businessDate, businessDateKey } = await getCompanyBusinessDate(db, company.id)

  let selectedIds: string[] | null = null
  if (params.scope === 'selected') {
    const rawIds = params.selectedEmployeeIds ?? []
    const uniqueIds = Array.from(new Set(rawIds.map((s) => s.trim()).filter(Boolean)))
    if (uniqueIds.length === 0) {
      throw new ApiError(400, 'Select at least one employee to export')
    }
    if (uniqueIds.length > 500) {
      throw new ApiError(400, 'Too many selected employees in a single export (maximum 500)')
    }

    // Strict validation: reject missing, cross-company, or non-historical owner accounts
    const [existingEmployees, companyAssignments] = await Promise.all([
      db.employee.findMany({
        where: { id: { in: uniqueIds } },
        select: { id: true, user: { select: { role: true } } },
      }),
      db.employeeCompanyAssignment.findMany({
        where: { companyId: company.id, employeeId: { in: uniqueIds } },
        select: { employeeId: true },
      }),
    ])

    const existingMap = new Map(existingEmployees.map((e) => [e.id, e]))
    const assignedSet = new Set(companyAssignments.map((a) => a.employeeId))

    for (const empId of uniqueIds) {
      const emp = existingMap.get(empId)
      if (!emp) {
        throw new ApiError(404, 'One or more selected employees were not found')
      }
      if (!assignedSet.has(empId)) {
        throw new ApiError(
          403,
          'Forbidden: One or more selected employees do not belong to the selected company'
        )
      }
      if (params.version !== 'HISTORICAL' && isOwnerRole(emp.user.role)) {
        throw new ApiError(
          403,
          'Forbidden: business owner accounts are excluded from active and scheduled salary exports'
        )
      }
    }

    selectedIds = uniqueIds
  }

  // Filter statusFilter mismatch safely when exporting approved versions only
  if (
    params.statusFilter &&
    (params.statusFilter === 'DRAFT' ||
      params.statusFilter === 'PENDING_APPROVAL' ||
      params.statusFilter === 'REJECTED' ||
      params.statusFilter === 'NOT_CONFIGURED')
  ) {
    throw new ApiError(
      400,
      'Unapproved draft, pending, rejected, or unconfigured statuses cannot be exported. Only approved salary structures are exportable.'
    )
  }

  const trimmedSearch = params.search?.trim() || ''

  const where: Prisma.SalaryStructureWhereInput = {
    companyId: company.id, // Strictly company-owned approved structures only (never NULL legacy)
    employee: {
      assignments: { some: { companyId: company.id } },
      // Exclude SUPER_ADMIN owners from active/scheduled exports; preserve legitimate historical records
      ...(params.version !== 'HISTORICAL' ? EXCLUDE_OWNER_EMPLOYEE_WHERE : {}),
      ...(selectedIds ? { id: { in: selectedIds } } : {}),
      ...(trimmedSearch
        ? {
            OR: [
              { employeeCode: { contains: trimmedSearch, mode: 'insensitive' } },
              { user: { name: { contains: trimmedSearch, mode: 'insensitive' } } },
            ],
          }
        : {}),
    },
  }

  if (params.version === 'ACTIVE') {
    where.effectiveFrom = { lte: businessDate }
    where.OR = [{ effectiveTo: null }, { effectiveTo: { gte: businessDate } }]
  } else if (params.version === 'SCHEDULED') {
    where.effectiveFrom = { gt: businessDate }
  } else {
    // HISTORICAL: superseded approved versions only
    where.effectiveTo = { lt: businessDate }
    if (params.dateFrom || params.dateTo) {
      where.effectiveFrom = {
        ...(params.dateFrom ? { gte: new Date(`${params.dateFrom}T00:00:00.000Z`) } : {}),
        ...(params.dateTo ? { lte: new Date(`${params.dateTo}T23:59:59.999Z`) } : {}),
      }
    }
  }

  const structures = await db.salaryStructure.findMany({
    where,
    orderBy: [
      { employee: { employeeCode: 'asc' } },
      { effectiveFrom: 'desc' },
      { versionNumber: 'desc' },
      { id: 'asc' },
    ],
    select: {
      id: true,
      companyId: true,
      effectiveFrom: true,
      effectiveTo: true,
      approvedAt: true,
      versionNumber: true,
      updatedAt: true,
      employee: {
        select: {
          id: true,
          employeeCode: true,
          designation: true,
          user: { select: { name: true } },
        },
      },
      components: {
        orderBy: [{ type: 'asc' }, { name: 'asc' }],
        select: {
          code: true,
          name: true,
          displayName: true,
          type: true,
          calculationType: true,
          percentageValue: true,
          amount: true,
        },
      },
    },
    take: 5001,
  })

  if (structures.length > 5000) {
    throw new ApiError(
      400,
      'Export exceeds the maximum limit of 5,000 salary records. Narrow your filters or select fewer employees.'
    )
  }

  // For ACTIVE, keep at most the single authoritative active structure per employee
  const selectedStructures =
    params.version === 'ACTIVE'
      ? (() => {
          const seen = new Set<string>()
          const out: typeof structures = []
          for (const s of structures) {
            if (seen.has(s.employee.id)) continue
            seen.add(s.employee.id)
            out.push(s)
          }
          return out
        })()
      : structures

  const TWELVE = new Prisma.Decimal('12')

  const records: SalaryExportRecord[] = selectedStructures.map((s) => {
    const lifecycleState = deriveSalaryStructureLifecycleState(s, businessDate)
    const effectiveFromKey = s.effectiveFrom.toISOString().slice(0, 10)
    const effectiveToKey = s.effectiveTo ? s.effectiveTo.toISOString().slice(0, 10) : null
    const approvedDateKey = s.approvedAt ? s.approvedAt.toISOString().slice(0, 10) : ''
    const versionLabel = `v${s.versionNumber} (${effectiveFromKey})`

    let monthlyBasic = new Prisma.Decimal('0.00')
    let monthlyGross = new Prisma.Decimal('0.00')
    let fixedDeductionsTotal = new Prisma.Decimal('0.00')

    const earnings: SalaryExportComponentRow[] = []
    const deductions: SalaryExportComponentRow[] = []

    for (const c of s.components) {
      const code = normalizeComponentCode(c.code || c.name)
      const displayName = (c.displayName || c.name).trim()
      const calcType: 'FIXED_AMOUNT' | 'PERCENTAGE' =
        c.calculationType === 'PERCENTAGE' ? 'PERCENTAGE' : 'FIXED_AMOUNT'
      const pctStr = c.percentageValue ? c.percentageValue.toFixed(2) : null

      if (c.type.toUpperCase() === 'DEDUCTION') {
        fixedDeductionsTotal = fixedDeductionsTotal.add(c.amount)
        deductions.push({
          employeeCode: s.employee.employeeCode,
          employeeName: s.employee.user.name,
          versionLabel,
          effectiveFrom: effectiveFromKey,
          componentName: displayName,
          calculationType: calcType,
          percentageValue: pctStr,
          resolvedAmount: c.amount,
        })
      } else {
        monthlyGross = monthlyGross.add(c.amount)
        if (code === 'BASIC') monthlyBasic = monthlyBasic.add(c.amount)
        earnings.push({
          employeeCode: s.employee.employeeCode,
          employeeName: s.employee.user.name,
          versionLabel,
          effectiveFrom: effectiveFromKey,
          componentName: displayName,
          calculationType: calcType,
          percentageValue: pctStr,
          resolvedAmount: c.amount,
        })
      }
    }

    const annualizedGross = monthlyGross.mul(TWELVE).toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP)
    const preStatutoryBalance = monthlyGross
      .sub(fixedDeductionsTotal)
      .toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP)

    const earningsSummary = earnings
      .map((e) => `${e.componentName}: ${serializeMoney(e.resolvedAmount)}`)
      .join('; ')
    const deductionsSummary = deductions
      .map((d) => `${d.componentName}: ${serializeMoney(d.resolvedAmount)}`)
      .join('; ')

    return {
      structureId: s.id,
      updatedAtIso: s.updatedAt.toISOString(),
      employeeId: s.employee.id,
      employeeCode: s.employee.employeeCode,
      employeeName: s.employee.user.name,
      companyCode: company.code,
      companyName: company.name,
      designation: s.employee.designation,
      effectiveFrom: effectiveFromKey,
      effectiveTo: effectiveToKey,
      versionNumber: s.versionNumber,
      salaryVersion: versionLabel,
      status: lifecycleState,
      approvedDate: approvedDateKey,
      monthlyBasic: monthlyBasic.toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP),
      earningTotal: monthlyGross.toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP),
      fixedDeductionsTotal: fixedDeductionsTotal.toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP),
      monthlyGross: monthlyGross.toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP),
      annualizedGross,
      preStatutoryBalance,
      earningsSummary,
      deductionsSummary,
      earnings,
      deductions,
    }
  })

  const employeeCount = new Set(records.map((r) => r.employeeId)).size
  const snapshotPayload = JSON.stringify({
    companyId: company.id,
    version: params.version,
    columns,
    rows: records.map((r) => [r.structureId, r.updatedAtIso]),
  })
  const snapshotHash = createHash('sha256').update(snapshotPayload).digest('hex').slice(0, 24)

  return {
    company: {
      id: company.id,
      code: company.code,
      name: company.name,
      timezone: timeZone,
    },
    version: params.version,
    businessDateKey,
    generatedAtIso: new Date().toISOString(),
    columns,
    records,
    employeeCount,
    recordCount: records.length,
    snapshotHash,
    appliedFilters: {
      scope: params.scope,
      version: params.version,
      search: trimmedSearch || null,
      statusFilter: params.statusFilter || null,
      dateFrom: params.dateFrom || null,
      dateTo: params.dateTo || null,
      selectedCount: selectedIds ? selectedIds.length : null,
    },
  }
}

function getColumnHeader(key: SalaryExportColumnKey): string {
  return COLUMN_META_MAP.get(key)?.label ?? key
}

function getCsvValue(record: SalaryExportRecord, key: SalaryExportColumnKey): string {
  switch (key) {
    case 'employeeCode':
      return record.employeeCode
    case 'employeeName':
      return record.employeeName
    case 'company':
      return `${record.companyCode} - ${record.companyName}`
    case 'designation':
      return record.designation
    case 'monthlyBasic':
      return serializeMoney(record.monthlyBasic)
    case 'earningComponents':
      return record.earningsSummary
    case 'fixedDeductions':
      return record.deductionsSummary
    case 'monthlyGross':
      return serializeMoney(record.monthlyGross)
    case 'annualizedGross':
      return serializeMoney(record.annualizedGross)
    case 'preStatutoryBalance':
      return serializeMoney(record.preStatutoryBalance)
    case 'effectiveFrom':
      return record.effectiveFrom
    case 'salaryVersion':
      return record.salaryVersion
    case 'status':
      return record.status
    case 'approvedDate':
      return record.approvedDate
  }
}

export function generateSalaryExportCsv(dataset: SalaryExportDataset): Buffer {
  const headerLine = dataset.columns.map((c) => formatCsvCell(getColumnHeader(c))).join(',')
  const bodyLines = dataset.records.map((rec) =>
    dataset.columns.map((c) => formatCsvCell(getCsvValue(rec, c))).join(',')
  )
  const content = `\ufeff${[headerLine, ...bodyLines].join('\r\n')}`
  return Buffer.from(content, 'utf8')
}

// ---------- Multi-worksheet OOXML XLSX writer (zero external dependencies) ----------

const CRC_TABLE = (() => {
  const table = new Uint32Array(256)
  for (let i = 0; i < 256; i++) {
    let c = i
    for (let k = 0; k < 8; k++) {
      c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
    }
    table[i] = c >>> 0
  }
  return table
})()

function crc32(buf: Buffer): number {
  let c = 0xffffffff
  for (let i = 0; i < buf.length; i++) {
    c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8)
  }
  return (c ^ 0xffffffff) >>> 0
}

function escapeXml(value: string): string {
  const sanitized = value.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]/g, '')
  return sanitized
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;')
}

function neutralizeXlsxText(raw: string): string {
  const trimmed = raw.trimStart()
  if (!trimmed) return raw
  if (/^[=+\-@\t\r]/.test(raw) || /^[=+\-@\t\r]/.test(trimmed) || /^[\s"']+[=+\-@]/.test(raw)) {
    return `'${raw}`
  }
  return raw
}

function columnLetters(colIndex: number): string {
  let n = colIndex + 1
  let result = ''
  while (n > 0) {
    const rem = (n - 1) % 26
    result = String.fromCharCode(65 + rem) + result
    n = Math.floor((n - 1) / 26)
  }
  return result
}

function createZipBuffer(entries: Array<{ name: string; content: string }>): Buffer {
  const localParts: Buffer[] = []
  const centralParts: Buffer[] = []
  let offset = 0

  for (const entry of entries) {
    const nameBuf = Buffer.from(entry.name, 'utf8')
    const rawBuf = Buffer.from(entry.content, 'utf8')
    const compressedBuf = deflateRawSync(rawBuf)
    const crc = crc32(rawBuf)

    const localHeader = Buffer.alloc(30)
    localHeader.writeUInt32LE(0x04034b50, 0)
    localHeader.writeUInt16LE(20, 4)
    localHeader.writeUInt16LE(0x0800, 6)
    localHeader.writeUInt16LE(8, 8)
    localHeader.writeUInt16LE(0, 10)
    localHeader.writeUInt16LE(0x5421, 12)
    localHeader.writeUInt32LE(crc, 14)
    localHeader.writeUInt32LE(compressedBuf.length, 18)
    localHeader.writeUInt32LE(rawBuf.length, 22)
    localHeader.writeUInt16LE(nameBuf.length, 26)
    localHeader.writeUInt16LE(0, 28)

    localParts.push(localHeader, nameBuf, compressedBuf)

    const centralHeader = Buffer.alloc(46)
    centralHeader.writeUInt32LE(0x02014b50, 0)
    centralHeader.writeUInt16LE(20, 4)
    centralHeader.writeUInt16LE(20, 6)
    centralHeader.writeUInt16LE(0x0800, 8)
    centralHeader.writeUInt16LE(8, 10)
    centralHeader.writeUInt16LE(0, 12)
    centralHeader.writeUInt16LE(0x5421, 14)
    centralHeader.writeUInt32LE(crc, 16)
    centralHeader.writeUInt32LE(compressedBuf.length, 20)
    centralHeader.writeUInt32LE(rawBuf.length, 24)
    centralHeader.writeUInt16LE(nameBuf.length, 28)
    centralHeader.writeUInt16LE(0, 30)
    centralHeader.writeUInt16LE(0, 32)
    centralHeader.writeUInt16LE(0, 34)
    centralHeader.writeUInt16LE(0, 36)
    centralHeader.writeUInt32LE(0, 38)
    centralHeader.writeUInt32LE(offset, 42)

    centralParts.push(centralHeader, nameBuf)
    offset += localHeader.length + nameBuf.length + compressedBuf.length
  }

  const centralDir = Buffer.concat(centralParts)
  const eocd = Buffer.alloc(22)
  eocd.writeUInt32LE(0x06054b50, 0)
  eocd.writeUInt16LE(0, 4)
  eocd.writeUInt16LE(0, 6)
  eocd.writeUInt16LE(entries.length, 8)
  eocd.writeUInt16LE(entries.length, 10)
  eocd.writeUInt32LE(centralDir.length, 12)
  eocd.writeUInt32LE(offset, 16)
  eocd.writeUInt16LE(0, 20)

  return Buffer.concat([...localParts, centralDir, eocd])
}

// Style indices matching stylesXml below:
// 0 = default
// 1 = table header (bold, ivory/dark fill #18181B, white text)
// 2 = text cell (explicit text format @ to preserve leading zeros)
// 3 = numeric currency cell (#,##0.00, right aligned)
// 4 = title banner (bold 14pt, amber bottom border)
// 5 = summary label (bold muted dark zinc, ivory fill #FBF9F5)
// 6 = integer count cell (#,##0, right aligned)
// 7 = notice/muted text
const STYLE = {
  DEFAULT: 0,
  HEADER: 1,
  TEXT: 2,
  MONEY: 3,
  TITLE: 4,
  SUMMARY_LABEL: 5,
  INTEGER: 6,
  MUTED: 7,
} as const

interface XlsxCell {
  value: string | Prisma.Decimal | number | null
  kind: 'text' | 'money' | 'integer'
  style?: number
}

function renderCell(ref: string, cell: XlsxCell): string {
  const s = cell.style ?? (cell.kind === 'money' ? STYLE.MONEY : cell.kind === 'integer' ? STYLE.INTEGER : STYLE.TEXT)
  if (cell.value === null || cell.value === undefined || cell.value === '') {
    return `<c r="${ref}" t="inlineStr" s="${s}"><is><t></t></is></c>`
  }
  if (cell.kind === 'money' && cell.value instanceof Prisma.Decimal) {
    return `<c r="${ref}" s="${s}"><v>${cell.value.toFixed(2)}</v></c>`
  }
  if (cell.kind === 'integer' && typeof cell.value === 'number' && Number.isFinite(cell.value)) {
    return `<c r="${ref}" s="${s}"><v>${Math.trunc(cell.value)}</v></c>`
  }
  const str = neutralizeXlsxText(String(cell.value))
  return `<c r="${ref}" t="inlineStr" s="${s}"><is><t xml:space="preserve">${escapeXml(str)}</t></is></c>`
}

function buildTableWorksheetXml(
  headers: string[],
  rows: XlsxCell[][],
  colWidths: number[]
): string {
  const colsXml = colWidths
    .map((w, i) => `<col min="${i + 1}" max="${i + 1}" width="${w}" customWidth="1"/>`)
    .join('')

  const headerCells = headers
    .map((h, i) => renderCell(`${columnLetters(i)}1`, { value: h, kind: 'text', style: STYLE.HEADER }))
    .join('')

  const dataRows = rows
    .map((row, rIdx) => {
      const rNum = rIdx + 2
      const cells = row.map((cell, cIdx) => renderCell(`${columnLetters(cIdx)}${rNum}`, cell)).join('')
      return `<row r="${rNum}" ht="19" customHeight="1">${cells}</row>`
    })
    .join('')

  const lastCol = columnLetters(Math.max(0, headers.length - 1))
  const lastRow = Math.max(1, rows.length + 1)

  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
  <sheetViews>
    <sheetView workbookViewId="0">
      <pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/>
    </sheetView>
  </sheetViews>
  <sheetFormatPr defaultRowHeight="19"/>
  <cols>${colsXml}</cols>
  <sheetData>
    <row r="1" ht="24" customHeight="1">${headerCells}</row>
    ${dataRows}
  </sheetData>
  <autoFilter ref="A1:${lastCol}${lastRow}"/>
  <pageSetup orientation="landscape" fitToWidth="1" fitToHeight="0"/>
</worksheet>`
}

function buildSummaryWorksheetXml(dataset: SalaryExportDataset): string {
  const colSet = new Set(dataset.columns)
  const versionLabel =
    dataset.version === 'SCHEDULED'
      ? 'Scheduled (Approved Future Versions)'
      : dataset.version === 'HISTORICAL'
        ? 'Historical (Superseded Approved Versions)'
        : 'Currently Active (Approved Effective Versions)'

  const rows: Array<{ cells: XlsxCell[]; height?: number }> = [
    {
      height: 28,
      cells: [
        { value: 'LEAN CUBE — Salary Structure Export', kind: 'text', style: STYLE.TITLE },
        { value: '', kind: 'text', style: STYLE.TITLE },
      ],
    },
    { cells: [{ value: '', kind: 'text' }, { value: '', kind: 'text' }] },
    {
      cells: [
        { value: 'Company', kind: 'text', style: STYLE.SUMMARY_LABEL },
        { value: `${dataset.company.code} — ${dataset.company.name}`, kind: 'text' },
      ],
    },
    {
      cells: [
        { value: 'Generated At (UTC)', kind: 'text', style: STYLE.SUMMARY_LABEL },
        { value: dataset.generatedAtIso, kind: 'text' },
      ],
    },
    {
      cells: [
        { value: 'Business Date', kind: 'text', style: STYLE.SUMMARY_LABEL },
        { value: `${dataset.businessDateKey} (${dataset.company.timezone})`, kind: 'text' },
      ],
    },
    {
      cells: [
        { value: 'Salary Version Scope', kind: 'text', style: STYLE.SUMMARY_LABEL },
        { value: versionLabel, kind: 'text' },
      ],
    },
    {
      cells: [
        { value: 'Export Scope', kind: 'text', style: STYLE.SUMMARY_LABEL },
        {
          value:
            dataset.appliedFilters.scope === 'selected'
              ? `Selected employees (${dataset.appliedFilters.selectedCount ?? dataset.employeeCount})`
              : 'All filtered approved records',
          kind: 'text',
        },
      ],
    },
    {
      cells: [
        { value: 'Employee Count', kind: 'text', style: STYLE.SUMMARY_LABEL },
        { value: dataset.employeeCount, kind: 'integer' },
      ],
    },
    {
      cells: [
        { value: 'Salary Version Record Count', kind: 'text', style: STYLE.SUMMARY_LABEL },
        { value: dataset.recordCount, kind: 'integer' },
      ],
    },
  ]

  // Only show financial totals for ACTIVE / SCHEDULED AND only for selected monetary columns.
  // Never aggregate multi-version HISTORICAL salaries into misleading current monthly totals.
  if (dataset.version !== 'HISTORICAL') {
    const sumDecimal = (fn: (r: SalaryExportRecord) => Prisma.Decimal) =>
      dataset.records.reduce((acc, r) => acc.add(fn(r)), new Prisma.Decimal('0.00'))

    const hasAnyMoneyTotal =
      colSet.has('monthlyBasic') ||
      colSet.has('monthlyGross') ||
      colSet.has('fixedDeductions') ||
      colSet.has('annualizedGross') ||
      colSet.has('preStatutoryBalance')

    if (hasAnyMoneyTotal) {
      rows.push({ cells: [{ value: '', kind: 'text' }, { value: '', kind: 'text' }] })
      rows.push({
        cells: [
          {
            value:
              dataset.version === 'SCHEDULED'
                ? 'Selected Totals (Scheduled Versions — Not Current Payroll)'
                : 'Selected Totals (Currently Active Approved Versions)',
            kind: 'text',
            style: STYLE.HEADER,
          },
          { value: 'Amount (INR)', kind: 'text', style: STYLE.HEADER },
        ],
      })
      if (colSet.has('monthlyBasic')) {
        rows.push({
          cells: [
            { value: 'Total Monthly Basic', kind: 'text', style: STYLE.SUMMARY_LABEL },
            { value: sumDecimal((r) => r.monthlyBasic), kind: 'money' },
          ],
        })
      }
      if (colSet.has('monthlyGross')) {
        rows.push({
          cells: [
            { value: 'Total Monthly Gross', kind: 'text', style: STYLE.SUMMARY_LABEL },
            { value: sumDecimal((r) => r.monthlyGross), kind: 'money' },
          ],
        })
      }
      if (colSet.has('fixedDeductions')) {
        rows.push({
          cells: [
            { value: 'Total Fixed Deductions', kind: 'text', style: STYLE.SUMMARY_LABEL },
            { value: sumDecimal((r) => r.fixedDeductionsTotal), kind: 'money' },
          ],
        })
      }
      if (colSet.has('annualizedGross')) {
        rows.push({
          cells: [
            { value: 'Total Annualized Gross', kind: 'text', style: STYLE.SUMMARY_LABEL },
            { value: sumDecimal((r) => r.annualizedGross), kind: 'money' },
          ],
        })
      }
      if (colSet.has('preStatutoryBalance')) {
        rows.push({
          cells: [
            { value: 'Total Pre-Statutory Balance', kind: 'text', style: STYLE.SUMMARY_LABEL },
            { value: sumDecimal((r) => r.preStatutoryBalance), kind: 'money' },
          ],
        })
      }
    }
  } else {
    rows.push({ cells: [{ value: '', kind: 'text' }, { value: '', kind: 'text' }] })
    rows.push({
      cells: [
        { value: 'Historical Totals Notice', kind: 'text', style: STYLE.SUMMARY_LABEL },
        {
          value:
            'Totals across multiple superseded salary versions are intentionally omitted so historical records are never misread as current monthly payroll.',
          kind: 'text',
          style: STYLE.MUTED,
        },
      ],
    })
  }

  rows.push({ cells: [{ value: '', kind: 'text' }, { value: '', kind: 'text' }] })
  rows.push({
    cells: [
      { value: 'Confidentiality Notice', kind: 'text', style: STYLE.SUMMARY_LABEL },
      {
        value:
          'CONFIDENTIAL — Contains authorized employee compensation data. Distribute solely to authorized personnel. Branding uses text header (SVG logo not embedded by zero-dependency OOXML writer).',
        kind: 'text',
        style: STYLE.MUTED,
      },
    ],
  })

  const sheetData = rows
    .map((r, idx) => {
      const rNum = idx + 1
      const ht = r.height ?? 20
      const cells = r.cells
        .map((cell, cIdx) => renderCell(`${columnLetters(cIdx)}${rNum}`, cell))
        .join('')
      return `<row r="${rNum}" ht="${ht}" customHeight="1">${cells}</row>`
    })
    .join('')

  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
  <sheetFormatPr defaultRowHeight="20"/>
  <cols>
    <col min="1" max="1" width="38" customWidth="1"/>
    <col min="2" max="2" width="68" customWidth="1"/>
  </cols>
  <sheetData>${sheetData}</sheetData>
  <pageSetup orientation="portrait" fitToWidth="1" fitToHeight="0"/>
</worksheet>`
}

export function generateSalaryExportXlsx(dataset: SalaryExportDataset): Buffer {
  const colSet = new Set(dataset.columns)
  const sheets: Array<{ name: string; xml: string }> = []

  // Sheet 01: Summary
  sheets.push({ name: 'Summary', xml: buildSummaryWorksheetXml(dataset) })

  // Sheet 02: Salary Structures
  const structHeaders = dataset.columns.map(getColumnHeader)
  const structRows: XlsxCell[][] = dataset.records.map((rec) =>
    dataset.columns.map((key): XlsxCell => {
      switch (key) {
        case 'employeeCode':
          return { value: rec.employeeCode, kind: 'text' }
        case 'employeeName':
          return { value: rec.employeeName, kind: 'text' }
        case 'company':
          return { value: `${rec.companyCode} - ${rec.companyName}`, kind: 'text' }
        case 'designation':
          return { value: rec.designation, kind: 'text' }
        case 'monthlyBasic':
          return { value: rec.monthlyBasic, kind: 'money' }
        case 'earningComponents':
          return { value: rec.earningTotal, kind: 'money' }
        case 'fixedDeductions':
          return { value: rec.fixedDeductionsTotal, kind: 'money' }
        case 'monthlyGross':
          return { value: rec.monthlyGross, kind: 'money' }
        case 'annualizedGross':
          return { value: rec.annualizedGross, kind: 'money' }
        case 'preStatutoryBalance':
          return { value: rec.preStatutoryBalance, kind: 'money' }
        case 'effectiveFrom':
          return { value: rec.effectiveFrom, kind: 'text' }
        case 'salaryVersion':
          return { value: rec.salaryVersion, kind: 'text' }
        case 'status':
          return { value: rec.status, kind: 'text' }
        case 'approvedDate':
          return { value: rec.approvedDate, kind: 'text' }
      }
    })
  )
  const structWidths = dataset.columns.map((key) => {
    if (key === 'employeeName' || key === 'company') return 26
    if (key === 'designation' || key === 'salaryVersion') return 22
    if (key === 'employeeCode') return 16
    return 18
  })
  sheets.push({
    name: 'Salary Structures',
    xml: buildTableWorksheetXml(structHeaders, structRows, structWidths),
  })

  // Sheet 03: Earnings (only when earningComponents column is selected)
  if (colSet.has('earningComponents')) {
    const includeName = colSet.has('employeeName')
    const earnHeaders = [
      'Employee ID',
      ...(includeName ? ['Employee Name'] : []),
      'Version',
      'Effective Date',
      'Component Name',
      'Calculation Type',
      'Percentage (%)',
      'Monthly Earning',
    ]
    const earnRows: XlsxCell[][] = []
    for (const rec of dataset.records) {
      for (const e of rec.earnings) {
        earnRows.push([
          { value: e.employeeCode, kind: 'text' },
          ...(includeName ? [{ value: e.employeeName, kind: 'text' as const }] : []),
          { value: e.versionLabel, kind: 'text' },
          { value: e.effectiveFrom, kind: 'text' },
          { value: e.componentName, kind: 'text' },
          { value: e.calculationType === 'PERCENTAGE' ? 'Percentage' : 'Fixed Amount', kind: 'text' },
          { value: e.percentageValue ?? '', kind: 'text' },
          { value: e.resolvedAmount, kind: 'money' },
        ])
      }
    }
    const earnWidths = [16, ...(includeName ? [24] : []), 20, 14, 24, 16, 14, 18]
    sheets.push({
      name: 'Earnings',
      xml: buildTableWorksheetXml(earnHeaders, earnRows, earnWidths),
    })
  }

  // Sheet 04: Deductions (only when fixedDeductions column is selected)
  if (colSet.has('fixedDeductions')) {
    const dedHeaders = [
      'Employee ID',
      'Version',
      'Effective Date',
      'Deduction Name',
      'Calculation Type',
      'Monthly Deduction',
    ]
    const dedRows: XlsxCell[][] = []
    for (const rec of dataset.records) {
      for (const d of rec.deductions) {
        dedRows.push([
          { value: d.employeeCode, kind: 'text' },
          { value: d.versionLabel, kind: 'text' },
          { value: d.effectiveFrom, kind: 'text' },
          { value: d.componentName, kind: 'text' },
          { value: d.calculationType === 'PERCENTAGE' ? 'Percentage' : 'Fixed Amount', kind: 'text' },
          { value: d.resolvedAmount, kind: 'money' },
        ])
      }
    }
    sheets.push({
      name: 'Deductions',
      xml: buildTableWorksheetXml(dedHeaders, dedRows, [16, 20, 14, 24, 16, 18]),
    })
  }

  const stylesXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
  <numFmts count="2">
    <numFmt numFmtId="164" formatCode="#,##0.00"/>
    <numFmt numFmtId="165" formatCode="#,##0"/>
  </numFmts>
  <fonts count="5">
    <font><sz val="10"/><color rgb="FF18181B"/><name val="Calibri"/></font>
    <font><b/><sz val="10"/><color rgb="FFFFFFFF"/><name val="Calibri"/></font>
    <font><b/><sz val="14"/><color rgb="FF18181B"/><name val="Calibri"/></font>
    <font><b/><sz val="10"/><color rgb="FF18181B"/><name val="Calibri"/></font>
    <font><sz val="10"/><color rgb="FF52525B"/><name val="Calibri"/></font>
  </fonts>
  <fills count="4">
    <fill><patternFill patternType="none"/></fill>
    <fill><patternFill patternType="solid"><fgColor rgb="FF18181B"/></patternFill></fill>
    <fill><patternFill patternType="solid"><fgColor rgb="FFFBF9F5"/></patternFill></fill>
    <fill><patternFill patternType="solid"><fgColor rgb="FFFFFFFF"/></patternFill></fill>
  </fills>
  <borders count="3">
    <border><left/><right/><top/><bottom/><diagonal/></border>
    <border>
      <left style="thin"><color rgb="FFE4E4E7"/></left>
      <right style="thin"><color rgb="FFE4E4E7"/></right>
      <top style="thin"><color rgb="FFE4E4E7"/></top>
      <bottom style="thin"><color rgb="FFE4E4E7"/></bottom>
      <diagonal/>
    </border>
    <border>
      <left/><right/><top/>
      <bottom style="medium"><color rgb="FFB77900"/></bottom>
      <diagonal/>
    </border>
  </borders>
  <cellStyleXfs count="1">
    <xf numFmtId="0" fontId="0" fillId="0" borderId="0"/>
  </cellStyleXfs>
  <cellXfs count="8">
    <xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>
    <xf numFmtId="49" fontId="1" fillId="1" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyNumberFormat="1"><alignment vertical="center"/></xf>
    <xf numFmtId="49" fontId="0" fillId="3" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyNumberFormat="1"><alignment vertical="center" wrapText="1"/></xf>
    <xf numFmtId="164" fontId="0" fillId="3" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyNumberFormat="1"><alignment horizontal="right" vertical="center"/></xf>
    <xf numFmtId="49" fontId="2" fillId="2" borderId="2" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyNumberFormat="1"><alignment vertical="center"/></xf>
    <xf numFmtId="49" fontId="3" fillId="2" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyNumberFormat="1"><alignment vertical="center"/></xf>
    <xf numFmtId="165" fontId="0" fillId="3" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyNumberFormat="1"><alignment horizontal="right" vertical="center"/></xf>
    <xf numFmtId="49" fontId="4" fillId="3" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyNumberFormat="1"><alignment vertical="center" wrapText="1"/></xf>
  </cellXfs>
</styleSheet>`

  const contentTypesOverrides = sheets
    .map(
      (_, i) =>
        `  <Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`
    )
    .join('\n')

  const contentTypesXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>
${contentTypesOverrides}
  <Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>
</Types>`

  const rootRelsXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>
</Relationships>`

  const workbookSheetsXml = sheets
    .map(
      (s, i) =>
        `    <sheet name="${escapeXml(s.name.slice(0, 31))}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`
    )
    .join('\n')

  const workbookXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
  <sheets>
${workbookSheetsXml}
  </sheets>
</workbook>`

  const workbookRelsEntries = sheets
    .map(
      (_, i) =>
        `  <Relationship Id="rId${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`
    )
    .join('\n')

  const workbookRelsXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
${workbookRelsEntries}
  <Relationship Id="rId${sheets.length + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>
</Relationships>`

  const zipEntries: Array<{ name: string; content: string }> = [
    { name: '[Content_Types].xml', content: contentTypesXml },
    { name: '_rels/.rels', content: rootRelsXml },
    { name: 'xl/workbook.xml', content: workbookXml },
    { name: 'xl/_rels/workbook.xml.rels', content: workbookRelsXml },
    { name: 'xl/styles.xml', content: stylesXml },
    ...sheets.map((s, i) => ({ name: `xl/worksheets/sheet${i + 1}.xml`, content: s.xml })),
  ]

  return createZipBuffer(zipEntries)
}
