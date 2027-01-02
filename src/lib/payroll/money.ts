import { Prisma } from '@prisma/client'
import { serializeMoney } from '@/lib/shared/money'

export * from '@/lib/shared/money'

function parseStrictMoneyDecimal(raw: unknown): Prisma.Decimal | null {
  if (raw === null || raw === undefined || raw === '') return null
  try {
    const d = raw instanceof Prisma.Decimal ? raw : new Prisma.Decimal(String(raw).trim())
    if (d.isNaN() || !d.isFinite()) return null
    return d.toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP)
  } catch {
    return null
  }
}

/**
 * Derives basic and allowances from the real PayrollLine.componentBreakdown JSON snapshot.
 * For manual edits (`isManual`), trusts only validated `manualBasic`/`manualAllowances`
 * and never falls back to stale pre-edit `earnings`.
 * Never fabricates numbers. If breakdown is missing, malformed, or inconsistent, returns null for both.
 */
export function parseEarningsBreakdown(
  componentBreakdown: string | null | undefined,
  options?: {
    isManual?: boolean | null
    gross?: Prisma.Decimal | string | number | null
  }
): {
  basic: string | null
  allowances: string | null
} {
  if (!componentBreakdown || typeof componentBreakdown !== 'string' || componentBreakdown.trim() === '') {
    return { basic: null, allowances: null }
  }
  try {
    const parsed = JSON.parse(componentBreakdown) as Record<string, unknown>
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return { basic: null, allowances: null }
    }

    const expectedGross =
      options?.gross !== null && options?.gross !== undefined && options?.gross !== ''
        ? parseStrictMoneyDecimal(options.gross)
        : null

    if (options?.isManual === true || parsed.isManual === true) {
      const mBasic = parseStrictMoneyDecimal(parsed.manualBasic)
      const mAllow = parseStrictMoneyDecimal(parsed.manualAllowances)
      if (mBasic === null || mAllow === null) {
        return { basic: null, allowances: null }
      }
      if (expectedGross !== null && !mBasic.add(mAllow).equals(expectedGross)) {
        return { basic: null, allowances: null }
      }
      return {
        basic: serializeMoney(mBasic),
        allowances: serializeMoney(mAllow),
      }
    }

    if (!Array.isArray(parsed.earnings)) {
      return { basic: null, allowances: null }
    }
    let basicDec: Prisma.Decimal | null = null
    let allowancesDec = new Prisma.Decimal('0.00')
    let hasAllowances = false
    let earningsSum = new Prisma.Decimal('0.00')

    for (const comp of parsed.earnings) {
      if (!comp || typeof comp !== 'object' || Array.isArray(comp)) {
        return { basic: null, allowances: null }
      }
      const record = comp as { name?: unknown; type?: unknown; amount?: unknown }
      const name = String(record.name || '').toUpperCase()
      const type = String(record.type || '').toUpperCase()
      const amt = record.amount != null ? parseStrictMoneyDecimal(record.amount) : new Prisma.Decimal('0.00')
      if (amt === null) {
        return { basic: null, allowances: null }
      }
      earningsSum = earningsSum.add(amt)

      if (name === 'BASIC' || type === 'BASIC') {
        basicDec = (basicDec ?? new Prisma.Decimal('0.00')).add(amt)
      } else {
        allowancesDec = allowancesDec.add(amt)
        hasAllowances = true
      }
    }

    if (expectedGross !== null) {
      let additionsSum = new Prisma.Decimal('0.00')
      if (Array.isArray(parsed.adjustments)) {
        const seen = new Set<string>()
        for (const adj of parsed.adjustments) {
          if (!adj || typeof adj !== 'object') continue
          const a = adj as { id?: unknown; type?: unknown; amount?: unknown }
          const rawId = typeof a.id === 'string' ? a.id.trim() : ''
          if (rawId) {
            if (seen.has(rawId)) continue
            seen.add(rawId)
          }
          if (typeof a.type === 'string' && a.type.trim().toUpperCase() === 'ADDITION') {
            const amt = parseStrictMoneyDecimal(a.amount)
            if (amt !== null && !amt.isZero()) {
              additionsSum = additionsSum.add(amt)
            }
          }
        }
      }
      if (!earningsSum.add(additionsSum).equals(expectedGross)) {
        return { basic: null, allowances: null }
      }
    }

    return {
      basic: basicDec !== null ? serializeMoney(basicDec) : null,
      allowances: (basicDec !== null || hasAllowances) ? serializeMoney(allowancesDec) : null,
    }
  } catch {
    return { basic: null, allowances: null }
  }
}
