import { describe, it, expect } from 'vitest'
import { mapPayslipData } from '@/lib/payroll/payslip-doc'

/**
 * Payslip display/consistency guarantees.
 *
 * The payslip mapper must round in Decimal space (ROUND_HALF_UP, 2dp) exactly like
 * the rest of the payroll engine, so the figure PRINTED on a payslip can never differ
 * from the figure STORED.
 */
describe('mapPayslipData - Decimal half-up rounding', () => {
  it('rounds a BASIC component of 1.005 to 1.01 (not JS float 1)', () => {
    const record = {
      id: 'round-basic-1005',
      month: 6,
      year: 2026,
      componentBreakdown: JSON.stringify({
        earnings: [{ name: 'BASIC', amount: '1.005' }],
      }),
    }

    const result = mapPayslipData(record)

    // Decimal: 1.005 -> ROUND_HALF_UP 2dp -> 1.01. JS float Math.round(1.005*100)/100 -> 1.
    expect(result.gross).toBe(1.01)
    expect(result.gross).not.toBe(1)
    expect(result.items[0].amount).toBe(1.01)
  })

  it('sums 0.145 + 0.145 in Decimal and renders 0.29', () => {
    const record = {
      id: 'round-sum-0145',
      month: 6,
      year: 2026,
      componentBreakdown: JSON.stringify({
        earnings: [
          { name: 'ALLOWANCE_A', amount: '0.145' },
          { name: 'ALLOWANCE_B', amount: '0.145' },
        ],
      }),
    }

    const result = mapPayslipData(record)

    // By hand: 0.145 + 0.145 = 0.290, half-up to 2dp = 0.29.
    // (Verified in Node: the JS float expression 0.145 + 0.145 also yields 0.29,
    // so this case pins the Decimal-correct value rather than exposing drift.)
    expect(result.gross).toBe(0.29)
    // Each component is independently rounded half-up: 0.145 -> 0.15.
    expect(result.items.map((i) => i.amount)).toEqual([0.15, 0.15])
  })

  it('renders a stored net of 1000.005 as 1000.01', () => {
    const record = {
      id: 'round-net-1000005',
      month: 6,
      year: 2026,
      net: '1000.005',
      componentBreakdown: JSON.stringify({
        earnings: [{ name: 'BASIC', amount: '1000.00' }],
      }),
    }

    const result = mapPayslipData(record)

    // Decimal: 1000.005 -> ROUND_HALF_UP 2dp -> 1000.01.
    expect(result.netPay).toBe(1000.01)
    expect(result.netPay).not.toBe(1000)
  })

  it('returns every item amount as a 2-decimal value', () => {
    const record = {
      id: 'round-items-2dp',
      month: 6,
      year: 2026,
      componentBreakdown: JSON.stringify({
        earnings: [
          { name: 'BASIC', amount: '1.005' },
          { name: 'HRA', amount: '8.165' },
        ],
        deductions: [{ name: 'ADJUSTMENT', amount: '-10.555' }],
      }),
    }

    const result = mapPayslipData(record)

    expect(result.items.length).toBe(3)
    for (const item of result.items) {
      // The numeric value carries no fraction beyond paise.
      expect(Number.isInteger(Math.round(item.amount * 100))).toBe(true)
      // The shortest string form of the number has at most 2 decimal places.
      expect(item.amount.toString()).toMatch(/^-?\d+(\.\d{1,2})?$/)
    }

    const byName = Object.fromEntries(result.items.map((i) => [i.name, i.amount]))
    expect(byName.BASIC).toBe(1.01)
    expect(byName.HRA).toBe(8.17)
    expect(byName.ADJUSTMENT).toBe(-10.56)
  })

  it('keeps the final 1 paise when gross exceeds deductions by exactly 0.01', () => {
    const record = {
      id: 'round-paise-001',
      month: 6,
      year: 2026,
      componentBreakdown: JSON.stringify({
        earnings: [{ name: 'BASIC', amount: '100.01' }],
        deductions: [{ name: 'MISC', amount: '100.00' }],
      }),
    }

    const result = mapPayslipData(record)

    // No stored net is present, so netPay is derived as gross - deductions.
    expect(result.gross).toBe(100.01)
    expect(result.totalDeductions).toBe(100)
    expect(result.netPay).toBe(0.01)
  })

  it('rounds a negative adjustment deduction -10.555 to -10.56 (never -10.55)', () => {
    const record = {
      id: 'round-negative-adjustment',
      month: 6,
      year: 2026,
      componentBreakdown: JSON.stringify({
        earnings: [{ name: 'BASIC', amount: '100.00' }],
        deductions: [{ name: 'ADJUSTMENT', amount: '-10.555' }],
      }),
    }

    const result = mapPayslipData(record)

    const adjustment = result.items.find((i) => i.name === 'ADJUSTMENT')
    // Decimal ROUND_HALF_UP rounds away from zero: -10.555 -> -10.56.
    expect(adjustment?.amount).toBe(-10.56)
    expect(adjustment?.amount).not.toBe(-10.55)
    expect(result.totalDeductions).toBe(-10.56)
  })
})
