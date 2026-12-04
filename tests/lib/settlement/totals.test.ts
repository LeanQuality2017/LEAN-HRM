import { describe, it, expect } from 'vitest'
import { Prisma } from '@prisma/client'
import { computeFullAndFinalTotals } from '@/lib/settlement/totals'

describe('Full and Final settlement totals', () => {
  it('returns the final salary net as the only addition when there are no manual lines', () => {
    const totals = computeFullAndFinalTotals('45000.50', [])
    expect(totals.totalAdditions.toFixed(2)).toBe('45000.50')
    expect(totals.totalDeductions.toFixed(2)).toBe('0.00')
    expect(totals.netPayable.toFixed(2)).toBe('45000.50')
    expect(totals.recoverableBalance.toFixed(2)).toBe('0.00')
  })

  it('adds manual additions and deducts manual deductions with Decimal precision', () => {
    const totals = computeFullAndFinalTotals(new Prisma.Decimal('10000.00'), [
      { type: 'ADDITION', amount: '1250.75' },
      { type: 'ADDITION', amount: new Prisma.Decimal('99.25') },
      { type: 'DEDUCTION', amount: '500.10' },
    ])
    expect(totals.totalAdditions.toFixed(2)).toBe('11350.00')
    expect(totals.totalDeductions.toFixed(2)).toBe('500.10')
    expect(totals.netPayable.toFixed(2)).toBe('10849.90')
    expect(totals.recoverableBalance.toFixed(2)).toBe('0.00')
  })

  it('never returns a negative net and surfaces the excess as recoverable balance', () => {
    const totals = computeFullAndFinalTotals('1000.00', [
      { type: 'DEDUCTION', amount: '1500.00' },
    ])
    expect(totals.totalAdditions.toFixed(2)).toBe('1000.00')
    expect(totals.totalDeductions.toFixed(2)).toBe('1500.00')
    expect(totals.netPayable.toFixed(2)).toBe('0.00')
    expect(totals.recoverableBalance.toFixed(2)).toBe('500.00')
  })

  it('rounds half up at two decimal places', () => {
    const totals = computeFullAndFinalTotals('100.005', [{ type: 'ADDITION', amount: '0.005' }])
    expect(totals.totalAdditions.toFixed(2)).toBe('100.02')
    expect(totals.netPayable.toFixed(2)).toBe('100.02')
  })

  it('rejects zero or negative line amounts', () => {
    expect(() => computeFullAndFinalTotals('0.00', [{ type: 'ADDITION', amount: '0' }])).toThrow(
      'amount must be greater than 0'
    )
    expect(() =>
      computeFullAndFinalTotals('0.00', [{ type: 'DEDUCTION', amount: '-5.00' }])
    ).toThrow('amount must be greater than 0')
  })

  it('rejects unknown line item types', () => {
    expect(() => computeFullAndFinalTotals('0.00', [{ type: 'REFUND', amount: '10.00' }])).toThrow(
      'Unknown full and final line item type: REFUND'
    )
  })
})
