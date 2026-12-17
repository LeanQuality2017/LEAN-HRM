import { Prisma } from '@prisma/client'
import { serializeMoney } from '@/lib/shared/money'

export * from '@/lib/shared/money'

/**
 * Derives basic and allowances from the real PayrollLine.componentBreakdown JSON snapshot.
 * Never fabricates numbers. If breakdown is missing or unparseable, returns null for both.
 */
export function parseEarningsBreakdown(componentBreakdown: string | null | undefined): {
  basic: string | null
  allowances: string | null
} {
  if (!componentBreakdown || typeof componentBreakdown !== 'string' || componentBreakdown.trim() === '') {
    return { basic: null, allowances: null }
  }
  try {
    const parsed = JSON.parse(componentBreakdown)
    if (!parsed || typeof parsed !== 'object' || !Array.isArray(parsed.earnings)) {
      return { basic: null, allowances: null }
    }
    let basicDec: Prisma.Decimal | null = null
    let allowancesDec = new Prisma.Decimal('0.00')
    let hasAllowances = false

    for (const comp of parsed.earnings) {
      if (!comp || typeof comp !== 'object') continue
      const name = String(comp.name || '').toUpperCase()
      const type = String(comp.type || '').toUpperCase()
      const amt = comp.amount != null ? new Prisma.Decimal(comp.amount.toString()) : new Prisma.Decimal('0.00')

      if (name === 'BASIC' || type === 'BASIC') {
        basicDec = amt
      } else {
        allowancesDec = allowancesDec.add(amt)
        hasAllowances = true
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
