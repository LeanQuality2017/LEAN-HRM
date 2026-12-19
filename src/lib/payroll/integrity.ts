import { Prisma } from '@prisma/client'

type NamedAmountItem = { name?: unknown; amount?: unknown }
type AdjustmentItem = { id?: unknown; type?: unknown; reason?: unknown; amount?: unknown }

interface ParsedBreakdown {
  earnings?: unknown
  deductions?: unknown
  statutory?: {
    pf?: {
      employee?: unknown
      employerEpf?: unknown
      employerEps?: unknown
    }
    esi?: {
      employee?: unknown
      employer?: unknown
    }
    professionalTax?: unknown
    tds?: unknown
  }
  attendance?: {
    totalMonthDays?: unknown
    paidDays?: unknown
    lopDays?: unknown
    lopDivisor?: unknown
    lopDeductionMode?: unknown
    employmentProrationFactor?: unknown
    unworkedEmploymentDays?: unknown
    attendanceLopDays?: unknown
    basicBeforeLop?: unknown
    lopDeduction?: unknown
    otHours?: unknown
    otAmount?: unknown
  }
  adjustments?: unknown
}

function toDecOrNull(val: unknown): Prisma.Decimal | null {
  if (val === null || val === undefined || val === '') return null
  if (val instanceof Prisma.Decimal) return val
  if (typeof val === 'number' || typeof val === 'string') {
    try {
      return new Prisma.Decimal(val.toString())
    } catch {
      return null
    }
  }
  return null
}

function decimalsEqual(a: unknown, b: unknown): boolean {
  const da = toDecOrNull(a)
  const db = toDecOrNull(b)
  if (da === null && db === null) return true
  if (da === null || db === null) return false
  return da.equals(db)
}

function normalizeString(val: unknown): string | null {
  if (val === null || val === undefined) return null
  return String(val).trim().toUpperCase()
}

function isObjectRecord(val: unknown): val is Record<string, unknown> {
  return typeof val === 'object' && val !== null && !Array.isArray(val)
}

function parseJsonObject(raw: string | null | undefined): { ok: true; value: ParsedBreakdown } | { ok: false } {
  if (raw == null || raw.trim() === '') return { ok: false }
  try {
    const parsed: unknown = JSON.parse(raw)
    if (!isObjectRecord(parsed)) return { ok: false }
    return { ok: true, value: parsed as ParsedBreakdown }
  } catch {
    return { ok: false }
  }
}

function compareNamedAmountList(
  prefix: string,
  prevRaw: unknown,
  nextRaw: unknown,
  fields: string[]
): void {
  const prevArr = Array.isArray(prevRaw) ? (prevRaw as NamedAmountItem[]) : []
  const nextArr = Array.isArray(nextRaw) ? (nextRaw as NamedAmountItem[]) : []

  if (!Array.isArray(prevRaw) && !Array.isArray(nextRaw)) return
  if (Array.isArray(prevRaw) !== Array.isArray(nextRaw)) {
    fields.push(prefix)
    return
  }

  const aggregate = (items: NamedAmountItem[]): Map<string, Prisma.Decimal> | null => {
    const map = new Map<string, Prisma.Decimal>()
    for (const item of items) {
      const name = normalizeString(item?.name)
      const amt = toDecOrNull(item?.amount)
      if (!name || amt === null) return null
      map.set(name, (map.get(name) ?? new Prisma.Decimal('0.00')).add(amt))
    }
    return map
  }

  const prevMap = aggregate(prevArr)
  const nextMap = aggregate(nextArr)
  if (!prevMap || !nextMap) {
    fields.push(prefix)
    return
  }

  const keys = Array.from(new Set([...prevMap.keys(), ...nextMap.keys()])).sort()
  for (const key of keys) {
    const hasPrev = prevMap.has(key)
    const hasNext = nextMap.has(key)
    if (hasPrev !== hasNext) {
      fields.push(`${prefix}.${key}`)
      continue
    }
    const pv = prevMap.get(key)!
    const nv = nextMap.get(key)!
    if (!pv.equals(nv)) {
      fields.push(`${prefix}.${key}`)
    }
  }
}

function compareAdjustments(prevRaw: unknown, nextRaw: unknown, fields: string[]): void {
  const prevArr = Array.isArray(prevRaw) ? (prevRaw as AdjustmentItem[]) : []
  const nextArr = Array.isArray(nextRaw) ? (nextRaw as AdjustmentItem[]) : []

  if (prevArr.length === 0 && nextArr.length === 0) return
  if (prevArr.length !== nextArr.length) {
    fields.push('componentBreakdown.adjustments')
    return
  }

  const keyFor = (item: AdjustmentItem): string => {
    const id = item?.id != null ? String(item.id) : ''
    const type = normalizeString(item?.type) ?? ''
    return `${id}|${type}`
  }

  const sortItems = (items: AdjustmentItem[]) =>
    [...items].sort((a, b) => keyFor(a).localeCompare(keyFor(b)))

  const pSorted = sortItems(prevArr)
  const nSorted = sortItems(nextArr)

  for (let i = 0; i < pSorted.length; i++) {
    const p = pSorted[i]
    const n = nSorted[i]
    const sameId = String(p?.id ?? '') === String(n?.id ?? '')
    const sameType = normalizeString(p?.type) === normalizeString(n?.type)
    const sameAmount = decimalsEqual(p?.amount, n?.amount)
    if (!sameId || !sameType || !sameAmount) {
      fields.push('componentBreakdown.adjustments')
      return
    }
  }
}

/**
 * Deeply compares authoritative financial snapshots inside PayrollLine.componentBreakdown
 * while ignoring non-financial metadata and timestamps (e.g. updatedAt, generatedAt, notes).
 *
 * Returns drifted field identifiers (empty array when snapshots match).
 * Gracefully skips deep comparison when the previous snapshot is absent (legacy rows).
 */
export function comparePayrollComponentBreakdown(
  prevRaw: string | null | undefined,
  nextRaw: string | null | undefined
): string[] {
  if (prevRaw == null || prevRaw.trim() === '') return []

  const prevParsed = parseJsonObject(prevRaw)
  const nextParsed = parseJsonObject(nextRaw)

  if (!prevParsed.ok && !nextParsed.ok) return []
  if (!prevParsed.ok || !nextParsed.ok) {
    return ['componentBreakdown']
  }

  const prev = prevParsed.value
  const next = nextParsed.value
  const fields: string[] = []

  // Earnings & non-statutory deductions (order-independent, Decimal-exact)
  compareNamedAmountList('componentBreakdown.earnings', prev.earnings, next.earnings, fields)
  compareNamedAmountList('componentBreakdown.deductions', prev.deductions, next.deductions, fields)

  // Statutory breakdown (includes employer PF/EPS/ESI contributions)
  if (isObjectRecord(prev.statutory) && isObjectRecord(next.statutory)) {
    const pPf = isObjectRecord(prev.statutory.pf) ? prev.statutory.pf : null
    const nPf = isObjectRecord(next.statutory.pf) ? next.statutory.pf : null
    if (pPf || nPf) {
      if (!decimalsEqual(pPf?.employee, nPf?.employee)) fields.push('componentBreakdown.statutory.pf.employee')
      if (!decimalsEqual(pPf?.employerEpf, nPf?.employerEpf)) fields.push('componentBreakdown.statutory.pf.employerEpf')
      if (!decimalsEqual(pPf?.employerEps, nPf?.employerEps)) fields.push('componentBreakdown.statutory.pf.employerEps')
    }

    const pEsi = isObjectRecord(prev.statutory.esi) ? prev.statutory.esi : null
    const nEsi = isObjectRecord(next.statutory.esi) ? next.statutory.esi : null
    if (pEsi || nEsi) {
      if (!decimalsEqual(pEsi?.employee, nEsi?.employee)) fields.push('componentBreakdown.statutory.esi.employee')
      if (!decimalsEqual(pEsi?.employer, nEsi?.employer)) fields.push('componentBreakdown.statutory.esi.employer')
    }

    if (!decimalsEqual(prev.statutory.professionalTax, next.statutory.professionalTax)) {
      fields.push('componentBreakdown.statutory.professionalTax')
    }
    if (!decimalsEqual(prev.statutory.tds, next.statutory.tds)) {
      fields.push('componentBreakdown.statutory.tds')
    }
  } else if (Boolean(prev.statutory) !== Boolean(next.statutory)) {
    fields.push('componentBreakdown.statutory')
  }

  // Attendance & LOP basis breakdown (catches basis/divisor/mode changes even with identical net)
  if (isObjectRecord(prev.attendance) && isObjectRecord(next.attendance)) {
    const pAtt = prev.attendance
    const nAtt = next.attendance

    const decimalAttendanceKeys: Array<keyof NonNullable<ParsedBreakdown['attendance']>> = [
      'totalMonthDays',
      'paidDays',
      'lopDays',
      'lopDivisor',
      'employmentProrationFactor',
      'unworkedEmploymentDays',
      'attendanceLopDays',
      'basicBeforeLop',
      'lopDeduction',
      'otHours',
      'otAmount',
    ]

    for (const key of decimalAttendanceKeys) {
      // Only flag when at least one side carries the field and values disagree
      const pHas = pAtt[key] !== undefined
      const nHas = nAtt[key] !== undefined
      if (!pHas && !nHas) continue
      if (pHas !== nHas) {
        fields.push(`componentBreakdown.attendance.${key}`)
        continue
      }
      if (!decimalsEqual(pAtt[key], nAtt[key])) {
        fields.push(`componentBreakdown.attendance.${key}`)
      }
    }

    const pMode = normalizeString(pAtt.lopDeductionMode)
    const nMode = normalizeString(nAtt.lopDeductionMode)
    if (pMode !== null && nMode !== null && pMode !== nMode) {
      fields.push('componentBreakdown.attendance.lopDeductionMode')
    } else if (pMode !== nMode && (pAtt.lopDeductionMode !== undefined || nAtt.lopDeductionMode !== undefined)) {
      // Flag when one side explicitly declares a mode and the other doesn't
      if (pMode !== null && nMode === null) {
        fields.push('componentBreakdown.attendance.lopDeductionMode')
      } else if (pMode === null && nMode !== null && nMode !== 'GROSS') {
        fields.push('componentBreakdown.attendance.lopDeductionMode')
      }
    }
  } else if (Boolean(prev.attendance) !== Boolean(next.attendance)) {
    fields.push('componentBreakdown.attendance')
  }

  // Manual adjustments snapshot (order-independent, ID + type + amount exact)
  compareAdjustments(prev.adjustments, next.adjustments, fields)

  return fields
}
