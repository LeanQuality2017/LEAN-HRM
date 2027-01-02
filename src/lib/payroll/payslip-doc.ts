import { db } from '@/lib/db'
import { Prisma } from '@prisma/client'
import { add, parseEarningsBreakdown, round, serializeMoney, sub, toDecimal } from './money'
import { deriveDeductionSplit } from './employee-payslips'
import {
  Document,
  Paragraph,
  TextRun,
  Table,
  TableRow,
  TableCell,
  Packer,
  WidthType,
  AlignmentType,
  BorderStyle,
} from 'docx'
import { PdfDocument } from './pdf-builder'

export interface PayslipItem {
  name: string
  amount: number
  type: 'EARNING' | 'DEDUCTION'
  category?: 'BASIC' | 'ALLOWANCE' | 'STATUTORY' | 'OTHER' | 'ADJUSTMENT'
}

export interface PayslipRenderData {
  id: string
  company: {
    name: string
    code?: string | null
    address?: string | null
    phone?: string | null
    email?: string | null
  }
  employee: {
    id: string
    name: string
    code: string
    designation: string
    email?: string | null
  }
  period: {
    month: number
    monthName: string
    year: number
    periodLabel: string
  }
  attendance: {
    daysPaid: number
    lopDays: number
  }
  items: PayslipItem[]
  gross: number
  statutoryDeductions: number
  totalDeductions: number
  netPay: number
  status: string
  generatedAt?: string | null
  paidAt?: string | null
  systemGeneratedNote: string
}

const MONTH_NAMES = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
]

/**
 * Rounds a monetary value half-up to 2dp in Decimal space, then converts to a JS number
 * for the public render contract. The conversion happens only AFTER rounding, so the
 * printed figure matches the stored Decimal figure.
 */
function moneyNumber(v: Prisma.Decimal | string | number | null | undefined): number {
  return Number(serializeMoney(v))
}

function sanitizeAdjustmentDescription(
  rawReason: unknown,
  direction: 'ADDITION' | 'DEDUCTION'
): string {
  const fallback = direction === 'ADDITION' ? 'Payroll Addition' : 'Payroll Deduction'
  if (typeof rawReason !== 'string') return fallback
  const cleaned = rawReason
    .replace(/[\x00-\x1F\x7F]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
  if (!cleaned) return fallback
  return cleaned.length > 80 ? `${cleaned.slice(0, 77).trimEnd()}...` : cleaned
}

function parseAdjustmentDecimal(rawAmount: unknown): Prisma.Decimal | null {
  if (rawAmount === null || rawAmount === undefined || rawAmount === '') return null
  try {
    const dec =
      rawAmount instanceof Prisma.Decimal ? rawAmount : new Prisma.Decimal(String(rawAmount).trim())
    if (dec.isNaN() || !dec.isFinite()) return null
    return round(dec, 2)
  } catch {
    return null
  }
}

function wrapPdfLabel(text: string, maxChars = 62): string[] {
  if (text.length <= maxChars) return [text]
  const words = text.split(/\s+/)
  const lines: string[] = []
  let current = ''
  for (const word of words) {
    if (!current) {
      current = word.length > maxChars ? word.slice(0, maxChars - 3) + '...' : word
    } else if (current.length + 1 + word.length <= maxChars) {
      current = `${current} ${word}`
    } else {
      lines.push(current)
      current = word.length > maxChars ? word.slice(0, maxChars - 3) + '...' : word
      if (lines.length >= 2) break
    }
  }
  if (lines.length < 2 && current) lines.push(current)
  return lines.slice(0, 2)
}

function isProvided(v: unknown): boolean {
  return v !== null && v !== undefined && v !== ''
}

function parseStrictDecimal(raw: unknown): Prisma.Decimal | null {
  if (raw === null || raw === undefined || raw === '') return null
  try {
    const dec =
      raw instanceof Prisma.Decimal ? raw : new Prisma.Decimal(String(raw).trim())
    if (dec.isNaN() || !dec.isFinite()) return null
    return round(dec, 2)
  } catch {
    return null
  }
}

function parseBreakdownObject(raw: unknown): Record<string, unknown> | null {
  if (!raw) return null
  try {
    const parsed = typeof raw === 'string' ? JSON.parse(raw) : raw
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null
    return parsed as Record<string, unknown>
  } catch {
    return null
  }
}

/**
 * Pure data-mapping function:
 * Converts raw database records (Payroll or PayrollLine) into a normalized PayslipRenderData contract.
 * Pure, side-effect free, testable without DB access.
 *
 * Financial guarantees:
 * - Manual overrides (`isManual`) never display stale pre-edit breakdown items.
 * - Breakdowns are parsed atomically into staged values and validated against authoritative
 *   persisted `gross`, `deductions`, and `statutory` values independently.
 * - Partial, malformed, or inconsistent snapshots fall back completely to safe aggregate
 *   presentation from authoritative stored values (never fabricating `Basic Salary = 0.00`).
 * - Stored `net` / `netPay` is preserved verbatim (including legitimate 1-paise rounding differences).
 */
export function mapPayslipData(record: any): PayslipRenderData {
  if (!record) {
    throw new Error('Record is required for payslip mapping')
  }

  // 1. Company details (prefer issuing run.companyId for shared employees)
  const runCompanyId =
    typeof record.run?.companyId === 'string' ? record.run.companyId : null
  const issuingAssignment =
    (runCompanyId
      ? record.employee?.assignments?.find(
          (a: { companyId?: string | null }) => a.companyId === runCompanyId
        )
      : null) ||
    record.employee?.assignments?.find((a: any) => a.isPrimary) ||
    record.employee?.assignments?.[0]
  const companyObj = issuingAssignment?.company || {}

  const company = {
    name: companyObj.name || 'UniHR Corporation',
    code: companyObj.code || null,
    address: companyObj.address || null,
    phone: companyObj.phone || null,
    email: companyObj.email || null,
  }

  // 2. Employee details
  const employee = {
    id: record.employee?.id || record.employeeId || 'unknown',
    name: record.employee?.user?.name || 'Staff Member',
    code: record.employee?.employeeCode || 'EMP-000',
    designation: issuingAssignment?.designation || 'Staff',
    email: record.employee?.user?.email || null,
  }

  const parsedBreakdown = parseBreakdownObject(record.componentBreakdown)

  // 3. Period details
  let month = Number(record.month || record.run?.month || 0)
  let year = Number(record.year || record.run?.year || 0)

  if ((!month || !year) && parsedBreakdown) {
    if (parsedBreakdown.month) month = Number(parsedBreakdown.month)
    if (parsedBreakdown.year) year = Number(parsedBreakdown.year)
  }

  if (!month) month = 1
  if (!year) year = new Date().getFullYear()
  const monthName = MONTH_NAMES[month - 1] || 'January'

  // 4. Authoritative persisted values & atomic breakdown mapping
  const storedGrossProvided = isProvided(record.gross)
  const storedDedProvided = isProvided(record.deductions)
  const storedStatProvided = isProvided(record.statutory)
  const storedNetRaw = record.net ?? record.netPay
  const storedNetProvided = isProvided(storedNetRaw)

  const storedGrossDec = storedGrossProvided ? round(toDecimal(record.gross), 2) : null
  const storedDedDec = storedDedProvided ? round(toDecimal(record.deductions), 2) : null
  const storedStatDec = storedStatProvided ? round(toDecimal(record.statutory), 2) : null
  const storedNetDec = storedNetProvided ? toDecimal(storedNetRaw) : null

  const isManual = record.isManual === true || parsedBreakdown?.isManual === true
  const isV2Record = storedGrossProvided || storedStatProvided || isManual

  let items: PayslipItem[] = []
  let daysPaid = toDecimal(record.daysPaid ?? 30)
  let lopDays = toDecimal(record.lopDays ?? 0)
  let gross = toDecimal(0)
  let statutoryDeductions = toDecimal(0)
  let totalDeductions = toDecimal(0)
  let netPay = toDecimal(0)
  let committed = false

  if (isManual) {
    // Never render stale earnings/deductions/statutory/adjustments for manual overrides.
    const mBasic = parsedBreakdown ? parseStrictDecimal(parsedBreakdown.manualBasic) : null
    const mAllow = parsedBreakdown ? parseStrictDecimal(parsedBreakdown.manualAllowances) : null
    const mDed = parsedBreakdown ? parseStrictDecimal(parsedBreakdown.manualDeductions) : null

    const authoritativeGross =
      storedGrossDec !== null
        ? storedGrossDec
        : mBasic !== null && mAllow !== null
          ? add(mBasic, mAllow)
          : toDecimal(0)
    const authoritativeDed =
      storedDedDec !== null ? storedDedDec : mDed !== null ? mDed : toDecimal(0)

    const earningsConsistent =
      mBasic !== null &&
      mAllow !== null &&
      add(mBasic, mAllow).equals(authoritativeGross)
    const dedConsistent = mDed === null || mDed.equals(authoritativeDed)

    if (earningsConsistent && dedConsistent) {
      items = [
        { name: 'Basic Salary', amount: moneyNumber(mBasic), type: 'EARNING', category: 'BASIC' },
        { name: 'Allowances', amount: moneyNumber(mAllow), type: 'EARNING', category: 'ALLOWANCE' },
        { name: 'Deductions', amount: moneyNumber(authoritativeDed), type: 'DEDUCTION', category: 'OTHER' },
      ]
    } else {
      items = [
        { name: 'Gross Earnings', amount: moneyNumber(authoritativeGross), type: 'EARNING', category: 'OTHER' },
        { name: 'Deductions', amount: moneyNumber(authoritativeDed), type: 'DEDUCTION', category: 'OTHER' },
      ]
    }

    gross = authoritativeGross
    statutoryDeductions = toDecimal(0)
    totalDeductions = authoritativeDed
    netPay = storedNetDec !== null ? storedNetDec : sub(gross, totalDeductions)
    committed = true
  } else if (parsedBreakdown) {
    // Stage everything locally; commit ONLY if all entries are valid and reconcile with stored totals.
    let valid = true
    const stagedItems: PayslipItem[] = []
    let stagedGross = toDecimal(0)
    let stagedStatutory = toDecimal(0)
    let stagedOtherDed = toDecimal(0)
    let stagedAdjDed = toDecimal(0)
    let stagedDaysPaid = daysPaid
    let stagedLopDays = lopDays

    try {
      if (parsedBreakdown.attendance !== undefined && parsedBreakdown.attendance !== null) {
        if (typeof parsedBreakdown.attendance !== 'object' || Array.isArray(parsedBreakdown.attendance)) {
          valid = false
        } else {
          const att = parsedBreakdown.attendance as { paidDays?: unknown; lopDays?: unknown }
          if (att.paidDays !== undefined && att.paidDays !== null && att.paidDays !== '') {
            const p = parseStrictDecimal(att.paidDays)
            if (p === null) valid = false
            else stagedDaysPaid = p
          }
          if (att.lopDays !== undefined && att.lopDays !== null && att.lopDays !== '') {
            const l = parseStrictDecimal(att.lopDays)
            if (l === null) valid = false
            else stagedLopDays = l
          }
        }
      }

      if (valid && parsedBreakdown.earnings !== undefined && parsedBreakdown.earnings !== null) {
        if (!Array.isArray(parsedBreakdown.earnings)) {
          valid = false
        } else {
          for (const e of parsedBreakdown.earnings) {
            if (!e || typeof e !== 'object' || Array.isArray(e)) {
              valid = false
              break
            }
            const entry = e as { name?: unknown; amount?: unknown }
            const name = typeof entry.name === 'string' ? entry.name.trim() : ''
            if (!name) {
              valid = false
              break
            }
            const amt =
              entry.amount !== undefined && entry.amount !== null && entry.amount !== ''
                ? parseStrictDecimal(entry.amount)
                : toDecimal(0)
            if (amt === null) {
              valid = false
              break
            }
            stagedItems.push({
              name,
              amount: moneyNumber(amt),
              type: 'EARNING',
              category: name === 'BASIC' ? 'BASIC' : 'ALLOWANCE',
            })
            stagedGross = add(stagedGross, amt)
          }
        }
      }

      if (valid && parsedBreakdown.statutory !== undefined && parsedBreakdown.statutory !== null) {
        if (typeof parsedBreakdown.statutory !== 'object' || Array.isArray(parsedBreakdown.statutory)) {
          valid = false
        } else {
          const s = parsedBreakdown.statutory as {
            pf?: { employee?: unknown } | null
            esi?: { employee?: unknown } | null
            professionalTax?: unknown
            tds?: unknown
          }
          const checkStatField = (raw: unknown): Prisma.Decimal | null => {
            if (raw === undefined || raw === null || raw === '') return toDecimal(0)
            const d = parseStrictDecimal(raw)
            if (d === null || d.isNegative()) return null
            return d
          }

          const pfEmployee = checkStatField(s.pf?.employee)
          const esiEmployee = checkStatField(s.esi?.employee)
          const professionalTax = checkStatField(s.professionalTax)
          const statutoryTds = checkStatField(s.tds)

          if (
            pfEmployee === null ||
            esiEmployee === null ||
            professionalTax === null ||
            statutoryTds === null
          ) {
            valid = false
          } else {
            if (pfEmployee.greaterThan(0)) {
              stagedItems.push({
                name: 'Provident Fund (EPF)',
                amount: moneyNumber(pfEmployee),
                type: 'DEDUCTION',
                category: 'STATUTORY',
              })
              stagedStatutory = add(stagedStatutory, pfEmployee)
            }
            if (esiEmployee.greaterThan(0)) {
              stagedItems.push({
                name: 'Employee State Insurance (ESI)',
                amount: moneyNumber(esiEmployee),
                type: 'DEDUCTION',
                category: 'STATUTORY',
              })
              stagedStatutory = add(stagedStatutory, esiEmployee)
            }
            if (professionalTax.greaterThan(0)) {
              stagedItems.push({
                name: 'Professional Tax (PT)',
                amount: moneyNumber(professionalTax),
                type: 'DEDUCTION',
                category: 'STATUTORY',
              })
              stagedStatutory = add(stagedStatutory, professionalTax)
            }
            if (statutoryTds.greaterThan(0)) {
              stagedItems.push({
                name: 'Income Tax (TDS)',
                amount: moneyNumber(statutoryTds),
                type: 'DEDUCTION',
                category: 'STATUTORY',
              })
              stagedStatutory = add(stagedStatutory, statutoryTds)
            } else if (isProvided(record.tds)) {
              const recordTds = parseStrictDecimal(record.tds)
              if (recordTds !== null && recordTds.greaterThan(0)) {
                stagedItems.push({
                  name: 'Income Tax (TDS)',
                  amount: moneyNumber(recordTds),
                  type: 'DEDUCTION',
                  category: 'STATUTORY',
                })
                stagedStatutory = add(stagedStatutory, recordTds)
              }
            }
          }
        }
      }

      if (valid && parsedBreakdown.deductions !== undefined && parsedBreakdown.deductions !== null) {
        if (!Array.isArray(parsedBreakdown.deductions)) {
          valid = false
        } else {
          for (const d of parsedBreakdown.deductions) {
            if (!d || typeof d !== 'object' || Array.isArray(d)) {
              valid = false
              break
            }
            const entry = d as { name?: unknown; amount?: unknown }
            const name = typeof entry.name === 'string' ? entry.name.trim() : ''
            if (!name) {
              valid = false
              break
            }
            const amt =
              entry.amount !== undefined && entry.amount !== null && entry.amount !== ''
                ? parseStrictDecimal(entry.amount)
                : toDecimal(0)
            if (amt === null) {
              valid = false
              break
            }
            stagedItems.push({
              name,
              amount: moneyNumber(amt),
              type: 'DEDUCTION',
              category: 'OTHER',
            })
            stagedOtherDed = add(stagedOtherDed, amt)
          }
        }
      }

      if (valid && Array.isArray(parsedBreakdown.adjustments)) {
        const seenAdjIds = new Set<string>()
        for (const adj of parsedBreakdown.adjustments) {
          if (!adj || typeof adj !== 'object') continue
          const a = adj as { id?: unknown; type?: unknown; reason?: unknown; amount?: unknown }
          const rawId = typeof a.id === 'string' ? a.id.trim() : ''
          if (rawId) {
            if (seenAdjIds.has(rawId)) continue
            seenAdjIds.add(rawId)
          }
          const rawType = typeof a.type === 'string' ? a.type.trim().toUpperCase() : ''
          if (rawType !== 'ADDITION' && rawType !== 'DEDUCTION') continue
          const amt = parseAdjustmentDecimal(a.amount)
          if (!amt || amt.isZero()) continue

          const label = sanitizeAdjustmentDescription(a.reason, rawType)
          if (rawType === 'ADDITION') {
            stagedItems.push({
              name: label,
              amount: moneyNumber(amt),
              type: 'EARNING',
              category: 'ADJUSTMENT',
            })
            stagedGross = add(stagedGross, amt)
          } else {
            stagedItems.push({
              name: label,
              amount: moneyNumber(amt),
              type: 'DEDUCTION',
              category: 'ADJUSTMENT',
            })
            stagedAdjDed = add(stagedAdjDed, amt)
          }
        }
      }

      const stagedTotalDed = add(add(stagedOtherDed, stagedAdjDed), stagedStatutory)

      // Independent reconciliation against authoritative persisted totals
      if (valid && stagedItems.length === 0) valid = false
      if (valid && storedGrossDec !== null && !stagedGross.equals(storedGrossDec)) valid = false
      if (valid && storedDedDec !== null && !stagedTotalDed.equals(storedDedDec)) valid = false
      if (valid && storedStatDec !== null && !stagedStatutory.equals(storedStatDec)) valid = false

      if (valid) {
        items = stagedItems
        gross = stagedGross
        statutoryDeductions = stagedStatutory
        totalDeductions = stagedTotalDed
        netPay = storedNetDec !== null ? storedNetDec : sub(gross, totalDeductions)
        daysPaid = stagedDaysPaid
        lopDays = stagedLopDays
        committed = true
      }
    } catch {
      committed = false
    }
  }

  // Safe aggregate / legacy fallback (runs atomically if breakdown absent, malformed, or inconsistent)
  if (!committed) {
    const dedSplit = deriveDeductionSplit(record.deductions, record.statutory)
    const hasLegacyComponents =
      !isV2Record || isProvided(record.basic) || isProvided(record.allowances)

    if (hasLegacyComponents && (!isV2Record || (isProvided(record.basic) && isProvided(record.allowances)))) {
      const basic = round(toDecimal(record.basic), 2)
      const allowances = round(toDecimal(record.allowances), 2)
      gross = storedGrossDec !== null ? storedGrossDec : add(basic, allowances)
      items = [
        { name: 'Basic Salary', amount: moneyNumber(basic), type: 'EARNING', category: 'BASIC' },
        { name: 'Allowances', amount: moneyNumber(allowances), type: 'EARNING', category: 'ALLOWANCE' },
      ]
    } else {
      gross = storedGrossDec !== null ? storedGrossDec : toDecimal(0)
      items = [
        { name: 'Gross Earnings', amount: moneyNumber(gross), type: 'EARNING', category: 'OTHER' },
      ]
    }

    totalDeductions = dedSplit.totalDeductions
    statutoryDeductions = dedSplit.statutoryDeductions
    netPay = storedNetDec !== null ? storedNetDec : sub(gross, totalDeductions)

    if (!dedSplit.isAmbiguous && dedSplit.statutoryDeductions.greaterThan(0)) {
      items.push({
        name: 'Statutory Deductions',
        amount: moneyNumber(dedSplit.statutoryDeductions),
        type: 'DEDUCTION',
        category: 'STATUTORY',
      })
      if (dedSplit.otherDeductions.greaterThan(0)) {
        items.push({
          name: 'Other Deductions',
          amount: moneyNumber(dedSplit.otherDeductions),
          type: 'DEDUCTION',
          category: 'OTHER',
        })
      }
    } else {
      items.push({ name: 'Deductions', amount: moneyNumber(totalDeductions), type: 'DEDUCTION', category: 'OTHER' })
    }

    daysPaid = toDecimal(record.daysPaid ?? 30)
    lopDays = toDecimal(record.lopDays ?? 0)
  }

  return {
    id: record.id || 'N/A',
    company,
    employee,
    period: {
      month,
      monthName,
      year,
      periodLabel: `${monthName} ${year}`,
    },
    attendance: {
      daysPaid: moneyNumber(daysPaid),
      lopDays: moneyNumber(lopDays),
    },
    items,
    gross: moneyNumber(gross),
    statutoryDeductions: moneyNumber(statutoryDeductions),
    totalDeductions: moneyNumber(totalDeductions),
    netPay: moneyNumber(netPay),
    status: record.status || record.run?.status || 'DRAFT',
    generatedAt: record.createdAt ? new Date(record.createdAt).toISOString() : null,
    paidAt: record.paidAt ? new Date(record.paidAt).toISOString() : null,
    systemGeneratedNote: 'This is a computer-generated payslip and requires no physical signature.',
  }
}

/**
 * Reusable server-side data loader for a payslip record.
 * Reuses the existing payslip page data path to avoid duplicate queries.
 */
export async function loadPayslipRecord(id: string) {
  // Query primary payroll record with relations
  const payslip = await db.payroll.findUnique({
    where: { id },
    include: {
      employee: {
        include: {
          user: { select: { id: true, name: true, email: true } },
          assignments: {
            include: { company: true },
          },
        },
      },
      generatedBy: { select: { name: true, email: true } },
    },
  })

  if (payslip) {
    return payslip
  }

  // If not found in legacy table, query PayrollLine v2
  const line = await db.payrollLine.findUnique({
    where: { id },
    include: {
      run: true,
      employee: {
        include: {
          user: { select: { id: true, name: true, email: true } },
          assignments: {
            include: { company: true },
          },
        },
      },
    },
  })

  if (line) {
    const parsed = parseEarningsBreakdown(line.componentBreakdown, {
      isManual: line.isManual,
      gross: line.gross,
    })

    return {
      id: line.id,
      employeeId: line.employeeId,
      month: line.run.month,
      year: line.run.year,
      basic: parsed.basic,
      allowances: parsed.allowances,
      // PayrollLine.deductions already includes statutory deductions (engine.ts); do not add line.statutory again.
      deductions: serializeMoney(line.deductions),
      statutory: serializeMoney(line.statutory),
      netPay: line.net,
      gross: line.gross,
      isManual: line.isManual,
      status: line.run.status,
      paidAt: line.run.paidAt,
      createdAt: line.createdAt,
      componentBreakdown: line.componentBreakdown,
      daysPaid: line.daysPaid,
      lopDays: line.lopDays,
      tds: line.tds,
      run: {
        id: line.run.id,
        companyId: line.run.companyId,
        month: line.run.month,
        year: line.run.year,
        status: line.run.status,
      },
      employee: line.employee,
      generatedBy: null,
    }
  }

  return null
}

/**
 * Generates a server-side PDF payslip buffer using pure PdfDocument.
 */
export function generatePayslipPdf(data: PayslipRenderData): Buffer {
  const doc = new PdfDocument()

  // 1. Top Header Accent
  doc.setFillColor(0.05, 0.45, 0.45).drawRect(40, 790, 515.28, 4)

  // 2. Company Information (Left)
  doc.drawText(data.company.name, 40, 765, {
    font: 'Helvetica-Bold',
    size: 16,
    color: [0.1, 0.1, 0.1],
  })

  let contactY = 748
  if (data.company.code) {
    doc.drawText(`Company Code: ${data.company.code}`, 40, contactY, {
      font: 'Helvetica',
      size: 8,
      color: [0.4, 0.4, 0.4],
    })
    contactY -= 12
  }
  if (data.company.address) {
    doc.drawText(data.company.address, 40, contactY, {
      font: 'Helvetica',
      size: 8,
      color: [0.4, 0.4, 0.4],
    })
    contactY -= 12
  }
  if (data.company.email || data.company.phone) {
    const contactStr = [
      data.company.phone ? `Phone: ${data.company.phone}` : null,
      data.company.email ? `Email: ${data.company.email}` : null,
    ]
      .filter(Boolean)
      .join(' | ')
    doc.drawText(contactStr, 40, contactY, {
      font: 'Helvetica',
      size: 8,
      color: [0.4, 0.4, 0.4],
    })
  }

  // 3. Payslip Title & Period Badge (Right)
  doc.setFillColor(0.94, 0.96, 0.98).drawRect(420, 735, 135.28, 45, true, false)
  doc.drawText('PAYSLIP', 430, 762, {
    font: 'Helvetica-Bold',
    size: 11,
    color: [0.1, 0.35, 0.35],
  })
  doc.drawText(data.period.periodLabel, 430, 747, {
    font: 'Helvetica-Bold',
    size: 10,
    color: [0.2, 0.2, 0.2],
  })
  doc.drawText(`Status: ${data.status}`, 430, 735, {
    font: 'Helvetica',
    size: 8,
    color: data.status === 'PAID' ? [0.1, 0.6, 0.2] : [0.5, 0.5, 0.5],
  })

  // 4. Employee Information Box
  const empBoxY = 660
  doc.setFillColor(0.96, 0.97, 0.98).drawRect(40, empBoxY, 515.28, 55, true, false)
  doc.setStrokeColor(0.85, 0.88, 0.9).setLineWidth(0.5).drawRect(40, empBoxY, 515.28, 55, false, true)

  // Column 1
  doc.drawText('Employee Name:', 50, empBoxY + 38, { font: 'Helvetica', size: 8, color: [0.4, 0.4, 0.4] })
  doc.drawText(data.employee.name, 50, empBoxY + 25, { font: 'Helvetica-Bold', size: 10 })
  doc.drawText('Designation:', 50, empBoxY + 12, { font: 'Helvetica', size: 8, color: [0.4, 0.4, 0.4] })
  doc.drawText(data.employee.designation, 110, empBoxY + 12, { font: 'Helvetica', size: 9 })

  // Column 2
  doc.drawText('Employee Code:', 220, empBoxY + 38, { font: 'Helvetica', size: 8, color: [0.4, 0.4, 0.4] })
  doc.drawText(data.employee.code, 220, empBoxY + 25, { font: 'Helvetica-Bold', size: 10 })
  doc.drawText('Company:', 220, empBoxY + 12, { font: 'Helvetica', size: 8, color: [0.4, 0.4, 0.4] })
  const compactCompanyName =
    data.company.name.length > 26 ? `${data.company.name.slice(0, 23).trimEnd()}...` : data.company.name
  doc.drawText(compactCompanyName, 265, empBoxY + 12, { font: 'Helvetica', size: 8.5 })

  // Column 3 (Attendance)
  doc.drawText('Days Paid:', 410, empBoxY + 38, { font: 'Helvetica', size: 8, color: [0.4, 0.4, 0.4] })
  doc.drawText(`${data.attendance.daysPaid} Days`, 410, empBoxY + 25, { font: 'Helvetica-Bold', size: 10 })
  doc.drawText('Loss of Pay (LOP):', 410, empBoxY + 12, { font: 'Helvetica', size: 8, color: [0.4, 0.4, 0.4] })
  doc.drawText(`${data.attendance.lopDays} Days`, 495, empBoxY + 12, { font: 'Helvetica-Bold', size: 9, color: [0.7, 0.2, 0.2] })

  const drawFooter = () => {
    doc.setStrokeColor(0.85, 0.85, 0.85).setLineWidth(0.5).drawLine(40, 70, 555.28, 70)
    doc.drawText(data.systemGeneratedNote, 40, 56, {
      font: 'Helvetica',
      size: 7.5,
      color: [0.5, 0.5, 0.5],
    })
    doc.drawText(
      `Record ID: ${data.id} | Generated: ${data.period.periodLabel} | Page ${doc.getPageCount()}`,
      40,
      44,
      {
        font: 'Helvetica',
        size: 7,
        color: [0.5, 0.5, 0.5],
      }
    )
  }

  let tableY = 635
  const drawTableHeader = (continued: boolean) => {
    doc.setFillColor(0.12, 0.16, 0.2).drawRect(40, tableY - 18, 515.28, 20, true, false)
    doc.drawText(
      continued
        ? 'EARNINGS & DEDUCTIONS BREAKDOWN (CONTINUED)'
        : 'EARNINGS & DEDUCTIONS BREAKDOWN',
      50,
      tableY - 12,
      {
        font: 'Helvetica-Bold',
        size: 9,
        color: [1, 1, 1],
      }
    )
    doc.drawText('AMOUNT (INR)', 465, tableY - 12, {
      font: 'Helvetica-Bold',
      size: 9,
      color: [1, 1, 1],
    })
    tableY -= 25
  }

  const ensureSpace = (needed: number) => {
    if (tableY - needed >= 88) return
    drawFooter()
    doc.addPage()
    doc.setFillColor(0.05, 0.45, 0.45).drawRect(40, 810, 515.28, 3)
    doc.drawText(`${data.company.name} — PAYSLIP (${data.period.periodLabel})`, 40, 792, {
      font: 'Helvetica-Bold',
      size: 10,
      color: [0.1, 0.1, 0.1],
    })
    doc.drawText(`${data.employee.name} (${data.employee.code})`, 40, 779, {
      font: 'Helvetica',
      size: 8,
      color: [0.4, 0.4, 0.4],
    })
    tableY = 765
    drawTableHeader(true)
  }

  const drawItemRow = (item: PayslipItem, isDeduction: boolean) => {
    const labelText =
      item.category === 'ADJUSTMENT'
        ? `${item.name} (Adjustment - ${isDeduction ? 'Deduction' : 'Addition'})`
        : item.name
    const lines = wrapPdfLabel(labelText, 62)
    const rowHeight = lines.length > 1 ? 26 : 16
    ensureSpace(rowHeight + 6)

    for (let i = 0; i < lines.length; i++) {
      doc.drawText(lines[i], 60, tableY - i * 10, {
        font: 'Helvetica',
        size: i === 0 ? 9 : 8,
        color: i === 0 ? [0, 0, 0] : [0.3, 0.3, 0.3],
      })
    }
    doc.drawText(`INR ${serializeMoney(item.amount)}`, 440, tableY, {
      font: 'Helvetica',
      size: 9,
      align: 'right',
      width: 105,
      color: isDeduction ? [0.6, 0.1, 0.1] : [0, 0, 0],
    })
    const dividerY = tableY - (lines.length > 1 ? 14 : 4)
    doc.setStrokeColor(0.92, 0.92, 0.92).setLineWidth(0.5).drawLine(40, dividerY, 555.28, dividerY)
    tableY -= rowHeight
  }

  // 5. Component Breakdown Table
  drawTableHeader(false)

  // List Earnings
  ensureSpace(40)
  doc.setFillColor(0.97, 0.98, 0.98).drawRect(40, tableY - 14, 515.28, 16, true, false)
  doc.drawText('EARNINGS', 50, tableY - 10, { font: 'Helvetica-Bold', size: 8, color: [0.1, 0.5, 0.3] })
  tableY -= 26

  const earnings = data.items.filter((i) => i.type === 'EARNING')
  for (const earn of earnings) {
    drawItemRow(earn, false)
  }

  // Gross Earnings Subtotal
  ensureSpace(28)
  doc.setFillColor(0.95, 0.97, 0.96).drawRect(40, tableY - 14, 515.28, 18, true, false)
  doc.drawText('Gross Earnings', 50, tableY - 10, { font: 'Helvetica-Bold', size: 9 })
  doc.drawText(`INR ${serializeMoney(data.gross)}`, 440, tableY - 10, {
    font: 'Helvetica-Bold',
    size: 9,
    align: 'right',
    width: 105,
    color: [0.05, 0.45, 0.25],
  })
  tableY -= 24

  // List Deductions
  ensureSpace(40)
  doc.setFillColor(0.98, 0.96, 0.96).drawRect(40, tableY - 14, 515.28, 16, true, false)
  doc.drawText('DEDUCTIONS', 50, tableY - 10, { font: 'Helvetica-Bold', size: 8, color: [0.7, 0.2, 0.2] })
  tableY -= 26

  const deductions = data.items.filter((i) => i.type === 'DEDUCTION')
  for (const ded of deductions) {
    drawItemRow(ded, true)
  }

  // Deductions Subtotal
  ensureSpace(30)
  doc.setFillColor(0.98, 0.95, 0.95).drawRect(40, tableY - 14, 515.28, 18, true, false)
  doc.drawText('Total Deductions', 50, tableY - 10, { font: 'Helvetica-Bold', size: 9 })
  doc.drawText(`INR ${serializeMoney(data.totalDeductions)}`, 440, tableY - 10, {
    font: 'Helvetica-Bold',
    size: 9,
    align: 'right',
    width: 105,
    color: [0.7, 0.2, 0.2],
  })
  tableY -= 28

  // 6. Net Pay Callout Box
  ensureSpace(32)
  doc.setFillColor(0.9, 0.95, 0.95).drawRect(40, tableY - 20, 515.28, 28, true, false)
  doc.setStrokeColor(0.1, 0.5, 0.4).setLineWidth(1).drawRect(40, tableY - 20, 515.28, 28, false, true)
  doc.drawText('NET TAKE-HOME SALARY', 55, tableY - 12, {
    font: 'Helvetica-Bold',
    size: 11,
    color: [0.05, 0.35, 0.35],
  })
  doc.drawText(`INR ${serializeMoney(data.netPay)}`, 420, tableY - 12, {
    font: 'Helvetica-Bold',
    size: 13,
    align: 'right',
    width: 125,
    color: [0.05, 0.45, 0.35],
  })

  // 7. Footer & System Generated Note
  drawFooter()

  return doc.build()
}

/**
 * Generates a server-side Word (.docx) payslip buffer reusing the existing docx library.
 */
export async function generatePayslipDocx(data: PayslipRenderData): Promise<Buffer> {
  const doc = new Document({
    sections: [
      {
        properties: {},
        children: [
          new Paragraph({
            text: data.company.name,
            heading: 'Heading1',
            alignment: AlignmentType.CENTER,
          }),
          new Paragraph({
            text: `Payslip for ${data.period.periodLabel}`,
            alignment: AlignmentType.CENTER,
          }),
          new Paragraph({ text: '' }),
          new Table({
            width: { size: 100, type: WidthType.PERCENTAGE },
            rows: [
              new TableRow({
                children: [
                  new TableCell({ children: [new Paragraph(`Employee: ${data.employee.name}`)] }),
                  new TableCell({ children: [new Paragraph(`Code: ${data.employee.code}`)] }),
                ],
              }),
              new TableRow({
                children: [
                  new TableCell({ children: [new Paragraph(`Designation: ${data.employee.designation}`)] }),
                  new TableCell({ children: [new Paragraph(`Days Paid: ${data.attendance.daysPaid} / LOP: ${data.attendance.lopDays}`)] }),
                ],
              }),
            ],
          }),
          new Paragraph({ text: '' }),
          new Table({
            width: { size: 100, type: WidthType.PERCENTAGE },
            rows: [
              new TableRow({
                children: [
                  new TableCell({ children: [new Paragraph({ text: 'Description', children: [new TextRun({ bold: true, text: 'Description' })] })] }),
                  new TableCell({ children: [new Paragraph({ text: 'Amount', children: [new TextRun({ bold: true, text: 'Amount (INR)' })] })] }),
                ],
              }),
              ...data.items.map(
                (item) =>
                  new TableRow({
                    children: [
                      new TableCell({
                        children: [
                          new Paragraph(
                            item.category === 'ADJUSTMENT'
                              ? `${item.name} (Adjustment — ${item.type === 'EARNING' ? 'Addition' : 'Deduction'})`
                              : item.name
                          ),
                        ],
                      }),
                      new TableCell({ children: [new Paragraph(`INR ${serializeMoney(item.amount)}`)] }),
                    ],
                  })
              ),
              new TableRow({
                children: [
                  new TableCell({ children: [new Paragraph({ children: [new TextRun({ bold: true, text: 'Net Pay' })] })] }),
                  new TableCell({ children: [new Paragraph({ children: [new TextRun({ bold: true, text: `INR ${serializeMoney(data.netPay)}` })] })] }),
                ],
              }),
            ],
          }),
          new Paragraph({ text: '' }),
          new Paragraph({
            text: data.systemGeneratedNote,
            alignment: AlignmentType.CENTER,
          }),
        ],
      },
    ],
  })

  return await Packer.toBuffer(doc)
}
