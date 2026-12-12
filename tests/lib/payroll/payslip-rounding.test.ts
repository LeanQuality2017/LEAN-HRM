import { describe, it, expect } from 'vitest'
import { mapPayslipData, type PayslipRenderData } from '@/lib/payroll/payslip-doc'

function toPaise(n: number): number {
  return Math.round(n * 100)
}

/**
 * Verifies that printed payslip line items reconcile exactly with printed totals.
 * Uses integer paise arithmetic to avoid JS float drift in the test assertion itself.
 */
function assertPayslipReconciles(result: PayslipRenderData, options: { hasStoredNet: boolean }) {
  const earningsPaise = result.items
    .filter((i) => i.type === 'EARNING')
    .reduce((sum, i) => sum + toPaise(i.amount), 0)
  const deductionsPaise = result.items
    .filter((i) => i.type === 'DEDUCTION')
    .reduce((sum, i) => sum + toPaise(i.amount), 0)

  expect(earningsPaise).toBe(toPaise(result.gross))
  expect(deductionsPaise).toBe(toPaise(result.totalDeductions))

  if (!options.hasStoredNet) {
    expect(earningsPaise - deductionsPaise).toBe(toPaise(result.netPay))
  }
}

/**
 * Payslip display/consistency guarantees.
 *
 * The payslip mapper must round each line item half-up to 2dp in Decimal space
 * BEFORE accumulating totals, so the printed line items always sum exactly to
 * the printed totals.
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

    expect(result.gross).toBe(1.01)
    expect(result.gross).not.toBe(1)
    expect(result.items[0].amount).toBe(1.01)
    assertPayslipReconciles(result, { hasStoredNet: false })
  })

  it('rounds 0.145 and 0.145 to [0.15, 0.15] and sums printed lines to gross === 0.3', () => {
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

    expect(result.items.map((i) => i.amount)).toEqual([0.15, 0.15])
    expect(result.gross).toBe(0.3)
    assertPayslipReconciles(result, { hasStoredNet: false })
  })

  it('rounds three earnings of 0.005 to [0.01, 0.01, 0.01] and sums to gross === 0.03', () => {
    const record = {
      id: 'round-sum-0005-x3',
      month: 6,
      year: 2026,
      componentBreakdown: JSON.stringify({
        earnings: [
          { name: 'ALLOWANCE_A', amount: '0.005' },
          { name: 'ALLOWANCE_B', amount: '0.005' },
          { name: 'ALLOWANCE_C', amount: '0.005' },
        ],
      }),
    }

    const result = mapPayslipData(record)

    expect(result.items.map((i) => i.amount)).toEqual([0.01, 0.01, 0.01])
    expect(result.gross).toBe(0.03)
    assertPayslipReconciles(result, { hasStoredNet: false })
  })

  it('renders a stored net of 1000.005 as 1000.01 (stored wins over computed 1000.00)', () => {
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

    expect(result.netPay).toBe(1000.01)
    expect(result.netPay).not.toBe(1000)
    assertPayslipReconciles(result, { hasStoredNet: true })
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
      expect(Number.isInteger(Math.round(item.amount * 100))).toBe(true)
      expect(item.amount.toString()).toMatch(/^-?\d+(\.\d{1,2})?$/)
    }

    const byName = Object.fromEntries(result.items.map((i) => [i.name, i.amount]))
    expect(byName.BASIC).toBe(1.01)
    expect(byName.HRA).toBe(8.17)
    expect(byName.ADJUSTMENT).toBe(-10.56)
    assertPayslipReconciles(result, { hasStoredNet: false })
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

    expect(result.gross).toBe(100.01)
    expect(result.totalDeductions).toBe(100)
    expect(result.netPay).toBe(0.01)
    assertPayslipReconciles(result, { hasStoredNet: false })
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
    expect(adjustment?.amount).toBe(-10.56)
    expect(adjustment?.amount).not.toBe(-10.55)
    expect(result.totalDeductions).toBe(-10.56)
    assertPayslipReconciles(result, { hasStoredNet: false })
  })

  it('reconciles legacy fallback path after rounding basic, allowances, and deductions', () => {
    const record = {
      id: 'round-legacy-fallback',
      month: 6,
      year: 2026,
      basic: '0.145',
      allowances: '0.145',
      deductions: '0.005',
    }

    const result = mapPayslipData(record)

    expect(result.items.map((i) => i.amount)).toEqual([0.15, 0.15, 0.01])
    expect(result.gross).toBe(0.3)
    expect(result.totalDeductions).toBe(0.01)
    expect(result.netPay).toBe(0.29)
    assertPayslipReconciles(result, { hasStoredNet: false })
  })
})
