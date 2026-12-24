import { Prisma } from '@prisma/client'
import { toZonedParts, DEFAULT_TIMEZONE } from '@/lib/shared/timezone'
import { toDecimal, round, ZERO } from '@/lib/shared/money'

export interface MonthBucket {
  year: number
  month: number // 1-12
  key: string // YYYY-MM
  label: string // e.g. "Dec 26"
}

export interface MonthlyAttendancePoint {
  key: string
  label: string
  present: number
  absent: number
  onLeave: number
  total: number
}

export interface MonthlyPayrollPoint {
  key: string
  label: string
  totalGross: string
  totalNet: string
  runCount: number
}

export const MASKED_CURRENCY_PLACEHOLDER = '••••••'

const SHORT_MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

export function monthKey(year: number, month: number): string {
  return `${year}-${String(month).padStart(2, '0')}`
}

export function monthLabel(year: number, month: number): string {
  const name = SHORT_MONTHS[Math.max(0, Math.min(11, month - 1))] ?? ''
  return `${name} ${String(year).slice(-2)}`
}

/**
 * Returns the trailing `count` calendar months ending at the current month
 * in the specified IANA timezone (chronological order, oldest first).
 */
export function getTrailingMonthBuckets(
  now: Date = new Date(),
  timeZone: string = DEFAULT_TIMEZONE,
  count = 6
): MonthBucket[] {
  const zoned = toZonedParts(now.toISOString(), timeZone)
  const buckets: MonthBucket[] = []

  for (let offset = count - 1; offset >= 0; offset -= 1) {
    let m = zoned.month - offset
    let y = zoned.year
    while (m <= 0) {
      m += 12
      y -= 1
    }
    while (m > 12) {
      m -= 12
      y += 1
    }
    buckets.push({
      year: y,
      month: m,
      key: monthKey(y, m),
      label: monthLabel(y, m),
    })
  }

  return buckets
}

/**
 * Returns inclusive start and exclusive end UTC-midnight Date objects
 * for a calendar month (suitable for Postgres DATE / UTC-midnight date columns).
 */
export function getMonthDateBoundsUtc(year: number, month: number): { start: Date; end: Date } {
  const start = new Date(Date.UTC(year, month - 1, 1, 0, 0, 0, 0))
  const end = new Date(Date.UTC(year, month, 1, 0, 0, 0, 0))
  return { start, end }
}

/**
 * Sums arbitrary monetary values strictly with Prisma.Decimal arithmetic.
 */
export function sumDecimalAmounts(
  values: ReadonlyArray<Prisma.Decimal | string | null | undefined>
): Prisma.Decimal {
  let total = ZERO
  for (const val of values) {
    if (val === null || val === undefined) continue
    total = total.add(toDecimal(val))
  }
  return round(total, 2)
}

/**
 * Formats a Decimal string as INR (en-IN grouping, 2 decimal places)
 * without converting the underlying monetary value through IEEE-754 floats.
 */
export function formatInrDecimal(raw: string | Prisma.Decimal | null | undefined): string {
  if (raw === null || raw === undefined) return '₹0.00'
  const dec = round(toDecimal(raw), 2)
  const isNeg = dec.isNegative()
  const absStr = dec.abs().toFixed(2)
  const [intPart, fracPart] = absStr.split('.')

  // Indian numbering system: last 3 digits, then groups of 2
  let grouped = intPart
  if (intPart.length > 3) {
    const lastThree = intPart.slice(-3)
    const rest = intPart.slice(0, -3).replace(/\B(?=(\d{2})+(?!\d))/g, ',')
    grouped = `${rest},${lastThree}`
  }

  return `${isNeg ? '-' : ''}₹${grouped}.${fracPart}`
}

/**
 * Deduplicates an iterable of employee IDs and returns the distinct count.
 */
export function countDistinctIds(ids: Iterable<string>): number {
  const set = new Set<string>()
  for (const id of ids) {
    if (id) set.add(id)
  }
  return set.size
}

/**
 * Computes rounded attendance percentage or null when active headcount is zero.
 */
export function computeAttendancePercent(present: number, active: number): number | null {
  if (active <= 0) return null
  return Math.round((Math.min(present, active) / active) * 100)
}

/**
 * Builds monthly attendance trend points aligned to the given month buckets.
 */
export function buildMonthlyAttendanceSeries(
  buckets: MonthBucket[],
  records: ReadonlyArray<{ date: Date; status: string; checkIn: Date | null }>
): MonthlyAttendancePoint[] {
  const map = new Map<string, { present: number; absent: number; onLeave: number }>()
  for (const b of buckets) {
    map.set(b.key, { present: 0, absent: 0, onLeave: 0 })
  }

  const PRESENT_STATUSES = new Set(['PRESENT', 'LATE', 'HALF_DAY', 'WFH'])

  for (const rec of records) {
    const key = monthKey(rec.date.getUTCFullYear(), rec.date.getUTCMonth() + 1)
    const bucket = map.get(key)
    if (!bucket) continue

    if (rec.status === 'LEAVE') {
      bucket.onLeave += 1
    } else if (rec.status === 'ABSENT') {
      bucket.absent += 1
    } else if (rec.checkIn !== null || PRESENT_STATUSES.has(rec.status)) {
      bucket.present += 1
    }
  }

  return buckets.map((b) => {
    const row = map.get(b.key) ?? { present: 0, absent: 0, onLeave: 0 }
    return {
      key: b.key,
      label: b.label,
      present: row.present,
      absent: row.absent,
      onLeave: row.onLeave,
      total: row.present + row.absent + row.onLeave,
    }
  })
}

/**
 * Builds monthly payroll expense trend points strictly with Prisma.Decimal arithmetic.
 */
export function buildMonthlyPayrollSeries(
  buckets: MonthBucket[],
  runs: ReadonlyArray<{
    year: number
    month: number
    totalGross: Prisma.Decimal | string
    totalNet: Prisma.Decimal | string
  }>
): MonthlyPayrollPoint[] {
  const map = new Map<string, { gross: Prisma.Decimal; net: Prisma.Decimal; count: number }>()
  for (const b of buckets) {
    map.set(b.key, { gross: ZERO, net: ZERO, count: 0 })
  }

  for (const run of runs) {
    const key = monthKey(run.year, run.month)
    const entry = map.get(key)
    if (!entry) continue
    entry.gross = entry.gross.add(toDecimal(run.totalGross))
    entry.net = entry.net.add(toDecimal(run.totalNet))
    entry.count += 1
  }

  return buckets.map((b) => {
    const entry = map.get(b.key) ?? { gross: ZERO, net: ZERO, count: 0 }
    return {
      key: b.key,
      label: b.label,
      totalGross: round(entry.gross, 2).toFixed(2),
      totalNet: round(entry.net, 2).toFixed(2),
      runCount: entry.count,
    }
  })
}

/**
 * Computes net confirmed institute fee collections (PAYMENT - REFUND)
 * and total outstanding dues across active fee accounts (floored at 0.00 per account).
 */
export function computeInstituteFeeTotals(params: {
  periodPayments: ReadonlyArray<{ kind: string; status: string; amount: Prisma.Decimal | string }>
  accounts: ReadonlyArray<{
    id: string
    status: string
    netAgreedFee: Prisma.Decimal | string
    charges: ReadonlyArray<{ isVoided: boolean; totalAmount: Prisma.Decimal | string }>
    payments: ReadonlyArray<{ kind: string; status: string; amount: Prisma.Decimal | string }>
  }>
}): { periodCollected: string; totalOutstanding: string } {
  let collected = ZERO
  for (const p of params.periodPayments) {
    if (p.status !== 'CONFIRMED') continue
    const amt = toDecimal(p.amount)
    if (p.kind === 'PAYMENT') collected = collected.add(amt)
    else if (p.kind === 'REFUND') collected = collected.sub(amt)
  }

  let outstanding = ZERO
  for (const acct of params.accounts) {
    if (acct.status !== 'ACTIVE') continue
    let payable = toDecimal(acct.netAgreedFee)
    for (const ch of acct.charges) {
      if (!ch.isVoided) payable = payable.add(toDecimal(ch.totalAmount))
    }
    let paid = ZERO
    for (const p of acct.payments) {
      if (p.status !== 'CONFIRMED') continue
      const amt = toDecimal(p.amount)
      if (p.kind === 'PAYMENT') paid = paid.add(amt)
      else if (p.kind === 'REFUND') paid = paid.sub(amt)
    }
    const due = payable.sub(paid)
    if (due.greaterThan(ZERO)) {
      outstanding = outstanding.add(due)
    }
  }

  return {
    periodCollected: round(collected, 2).toFixed(2),
    totalOutstanding: round(outstanding, 2).toFixed(2),
  }
}

/**
 * Returns a concise, sanitized description for audit activity rows so
 * sensitive salary/token/password details never appear in the owner feed.
 */
export function sanitizeActivityMeta(action: string, entity: string): string {
  const friendlyAction = action
    .replace(/_/g, ' ')
    .toLowerCase()
    .replace(/^\w/, (c) => c.toUpperCase())
  return `${friendlyAction} · ${entity}`
}
