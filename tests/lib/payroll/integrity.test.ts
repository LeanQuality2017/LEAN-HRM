import { describe, it, expect } from 'vitest'
import { comparePayrollComponentBreakdown } from '@/lib/payroll/integrity'

const baseSnapshot = {
  month: 3,
  year: 2026,
  earnings: [
    { name: 'BASIC', amount: '18000.00' },
    { name: 'HRA', amount: '12000.00' },
  ],
  deductions: [{ name: 'CANTEEN', amount: '500.00' }],
  statutory: {
    pf: { employee: '1800.00', employerEpf: '550.00', employerEps: '1250.00' },
    esi: { employee: '0.00', employer: '0.00' },
    professionalTax: '200.00',
    tds: '0.00',
  },
  attendance: {
    totalMonthDays: '30',
    paidDays: '30',
    lopDays: '0',
    lopDivisor: '30',
    lopDeductionMode: 'BASIC',
    employmentProrationFactor: '1',
    unworkedEmploymentDays: '0',
    attendanceLopDays: '0',
    basicBeforeLop: '18000.00',
    lopDeduction: '0.00',
    otHours: '0',
    otAmount: '0.00',
  },
  adjustments: [{ id: 'adj_1', type: 'ADDITION', reason: 'Bonus', amount: '1000.00' }],
}

describe('comparePayrollComponentBreakdown', () => {
  it('returns empty array when snapshots match despite formatting, array order, and timestamp metadata', () => {
    const prev = JSON.stringify({
      ...baseSnapshot,
      updatedAt: '2026-04-01T00:00:00.000Z',
      earnings: [
        { name: 'BASIC', amount: '18000' },
        { name: 'HRA', amount: 12000 },
      ],
    })
    const next = JSON.stringify({
      ...baseSnapshot,
      updatedAt: '2026-04-02T12:34:56.000Z',
      generatedAt: '2026-04-02T12:34:56.000Z',
      earnings: [
        { name: 'HRA', amount: '12000.00' },
        { name: 'BASIC', amount: '18000.00' },
      ],
    })
    expect(comparePayrollComponentBreakdown(prev, next)).toEqual([])
  })

  it('detects Basic vs HRA reallocation even when aggregate gross/net totals are identical', () => {
    const prev = JSON.stringify(baseSnapshot)
    const next = JSON.stringify({
      ...baseSnapshot,
      earnings: [
        { name: 'BASIC', amount: '15000.00' },
        { name: 'HRA', amount: '15000.00' },
      ],
    })
    const drifted = comparePayrollComponentBreakdown(prev, next)
    expect(drifted).toContain('componentBreakdown.earnings.BASIC')
    expect(drifted).toContain('componentBreakdown.earnings.HRA')
  })

  it('detects material allowance rename/addition/removal with identical total', () => {
    const prev = JSON.stringify(baseSnapshot)
    const next = JSON.stringify({
      ...baseSnapshot,
      earnings: [
        { name: 'BASIC', amount: '18000.00' },
        { name: 'SPECIAL_ALLOWANCE', amount: '12000.00' },
      ],
    })
    const drifted = comparePayrollComponentBreakdown(prev, next)
    expect(drifted).toContain('componentBreakdown.earnings.HRA')
    expect(drifted).toContain('componentBreakdown.earnings.SPECIAL_ALLOWANCE')
  })

  it('detects LOP deduction mode and divisor changes even with zero LOP days', () => {
    const prev = JSON.stringify(baseSnapshot)
    const next = JSON.stringify({
      ...baseSnapshot,
      attendance: {
        ...baseSnapshot.attendance,
        lopDeductionMode: 'GROSS',
        lopDivisor: '31',
      },
    })
    const drifted = comparePayrollComponentBreakdown(prev, next)
    expect(drifted).toContain('componentBreakdown.attendance.lopDeductionMode')
    expect(drifted).toContain('componentBreakdown.attendance.lopDivisor')
  })

  it('detects employer statutory breakdown drift with identical employee net', () => {
    const prev = JSON.stringify(baseSnapshot)
    const next = JSON.stringify({
      ...baseSnapshot,
      statutory: {
        ...baseSnapshot.statutory,
        pf: { employee: '1800.00', employerEpf: '1800.00', employerEps: '0.00' },
      },
    })
    const drifted = comparePayrollComponentBreakdown(prev, next)
    expect(drifted).toContain('componentBreakdown.statutory.pf.employerEpf')
    expect(drifted).toContain('componentBreakdown.statutory.pf.employerEps')
  })

  it('detects adjustment composition changes even when sum is identical', () => {
    const prev = JSON.stringify(baseSnapshot)
    const next = JSON.stringify({
      ...baseSnapshot,
      adjustments: [
        { id: 'adj_1', type: 'ADDITION', reason: 'Bonus', amount: '500.00' },
        { id: 'adj_2', type: 'ADDITION', reason: 'Split', amount: '500.00' },
      ],
    })
    expect(comparePayrollComponentBreakdown(prev, next)).toContain('componentBreakdown.adjustments')
  })

  it('skips deep comparison when previous snapshot is null/empty (legacy rows) and flags corrupted JSON', () => {
    expect(comparePayrollComponentBreakdown(null, JSON.stringify(baseSnapshot))).toEqual([])
    expect(comparePayrollComponentBreakdown('', JSON.stringify(baseSnapshot))).toEqual([])
    expect(comparePayrollComponentBreakdown('{bad json', JSON.stringify(baseSnapshot))).toEqual(['componentBreakdown'])
  })
})
