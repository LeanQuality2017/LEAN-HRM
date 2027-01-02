import { describe, it, expect, vi, beforeEach } from 'vitest'
import { Prisma } from '@prisma/client'

const mockDb = vi.hoisted(() => ({
  payroll: { findUnique: vi.fn() },
  payrollLine: { findUnique: vi.fn() },
}))

vi.mock('@/lib/db', () => ({ db: mockDb }))

import { parseEarningsBreakdown } from '@/lib/payroll/money'
import { normalizeLineBreakdownStrings } from '@/lib/payroll/employee-payslips'
import {
  loadPayslipRecord,
  mapPayslipData,
  generatePayslipPdf,
  generatePayslipDocx,
} from '@/lib/payroll/payslip-doc'

function makeSharedEmployee(companyAId = 'comp-a', companyBId = 'comp-b') {
  return {
    id: 'emp-shared-1',
    userId: 'user-shared-1',
    employeeCode: 'SHD-001',
    user: { id: 'user-shared-1', name: 'Synthetic Palladium', email: 'pd@example.invalid' },
    assignments: [
      {
        companyId: companyAId,
        isPrimary: true,
        designation: 'Lead A',
        company: { id: companyAId, name: 'Alpha Synthetic Ltd', code: 'ALP' },
      },
      {
        companyId: companyBId,
        isPrimary: false,
        designation: 'Advisor B',
        company: { id: companyBId, name: 'Beta Synthetic Ltd', code: 'BET' },
      },
    ],
  }
}

describe('OPT-04E.1: Atomic breakdown parsing, manual edits, reconciliation & shared-employee company isolation (unit)', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mockDb.payroll.findUnique.mockResolvedValue(null)
  })

  it('1. Manual edit with stale componentBreakdown: displays manualBasic/manualAllowances/manualDeductions, never stale components', () => {
    const staleBreakdown = JSON.stringify({
      month: 6,
      year: 2026,
      isManual: true,
      manualBasic: '40000.00',
      manualAllowances: '15000.00',
      manualDeductions: '4000.00',
      manualNet: '51000.00',
      // Stale pre-edit snapshot left behind by transitionLegacyPayroll:
      earnings: [
        { name: 'BASIC', amount: '20000.00' },
        { name: 'HRA', amount: '10000.00' },
      ],
      deductions: [{ name: 'STALE_CANTEEN', amount: '500.00' }],
      statutory: {
        pf: { employee: '1800.00' },
        esi: { employee: '0.00' },
        professionalTax: '200.00',
        tds: '0.00',
      },
      adjustments: [{ id: 'stale-adj', type: 'ADDITION', reason: 'Stale Bonus', amount: '9999.00' }],
      attendance: { paidDays: '30.00', lopDays: '0.00' },
    })

    const mapped = mapPayslipData({
      id: 'line-manual-1',
      month: 6,
      year: 2026,
      isManual: true,
      gross: new Prisma.Decimal('55000.00'),
      deductions: new Prisma.Decimal('4000.00'),
      statutory: new Prisma.Decimal('2000.00'),
      net: new Prisma.Decimal('51000.00'),
      status: 'PAID',
      componentBreakdown: staleBreakdown,
      employee: makeSharedEmployee(),
    })

    expect(mapped.gross).toBe(55000)
    expect(mapped.totalDeductions).toBe(4000)
    expect(mapped.statutoryDeductions).toBe(0)
    expect(mapped.netPay).toBe(51000)
    const names = mapped.items.map((i) => i.name)
    expect(names).toEqual(['Basic Salary', 'Allowances', 'Deductions'])
    expect(names).not.toContain('BASIC')
    expect(names).not.toContain('STALE_CANTEEN')
    expect(names).not.toContain('Stale Bonus')
    expect(names).not.toContain('Provident Fund (EPF)')

    const earningsSplit = parseEarningsBreakdown(staleBreakdown)
    expect(earningsSplit).toEqual({ basic: '40000.00', allowances: '15000.00' })

    const tableRow = normalizeLineBreakdownStrings({
      isManual: true,
      gross: new Prisma.Decimal('55000.00'),
      deductions: new Prisma.Decimal('4000.00'),
      statutory: new Prisma.Decimal('2000.00'),
      net: new Prisma.Decimal('51000.00'),
      componentBreakdown: staleBreakdown,
    })
    expect(tableRow).toEqual({
      basic: '40000.00',
      allowances: '15000.00',
      deductions: '4000.00',
      netPay: '51000.00',
    })
  })

  it('2. Manual line with inconsistent manualBasic/manualAllowances vs persisted gross: uses safe aggregate without stale earnings', () => {
    const badManual = JSON.stringify({
      isManual: true,
      manualBasic: '20000.00',
      manualAllowances: '5000.00', // sums to 25000, persisted gross is 60000
      earnings: [{ name: 'STALE_BASIC', amount: '30000.00' }],
    })

    const mapped = mapPayslipData({
      id: 'line-manual-inconsistent',
      month: 6,
      year: 2026,
      isManual: true,
      gross: new Prisma.Decimal('60000.00'),
      deductions: new Prisma.Decimal('3000.00'),
      statutory: new Prisma.Decimal('1800.00'),
      net: new Prisma.Decimal('57000.00'),
      status: 'DRAFT',
      componentBreakdown: badManual,
      employee: makeSharedEmployee(),
    })

    expect(mapped.gross).toBe(60000)
    expect(mapped.totalDeductions).toBe(3000)
    expect(mapped.netPay).toBe(57000)
    expect(mapped.items).toEqual([
      { name: 'Gross Earnings', amount: 60000, type: 'EARNING', category: 'OTHER' },
      { name: 'Deductions', amount: 3000, type: 'DEDUCTION', category: 'OTHER' },
    ])
    expect(parseEarningsBreakdown(badManual, { isManual: true, gross: '60000.00' })).toEqual({
      basic: null,
      allowances: null,
    })
  })

  it('3. Partial/malformed breakdown (error thrown mid-parse after earnings pushed): discards ALL partial items atomically', () => {
    const partialBad = JSON.stringify({
      earnings: [
        { name: 'BASIC', amount: '30000.00' },
        { name: 'HRA', amount: '20000.00' },
      ],
      deductions: [{ name: 'CORRUPT_DED', amount: 'not-a-decimal' }],
      statutory: { pf: { employee: '1800.00' } },
      attendance: { paidDays: '12.00', lopDays: '18.00' },
    })

    const mapped = mapPayslipData({
      id: 'line-partial-bad',
      month: 6,
      year: 2026,
      gross: new Prisma.Decimal('50000.00'),
      deductions: new Prisma.Decimal('3000.00'),
      statutory: new Prisma.Decimal('1800.00'),
      net: new Prisma.Decimal('47000.00'),
      daysPaid: new Prisma.Decimal('30.00'),
      lopDays: new Prisma.Decimal('0.00'),
      status: 'PAID',
      componentBreakdown: partialBad,
      employee: makeSharedEmployee(),
    })

    expect(mapped.gross).toBe(50000)
    expect(mapped.totalDeductions).toBe(3000)
    expect(mapped.statutoryDeductions).toBe(1800)
    expect(mapped.netPay).toBe(47000)
    expect(mapped.attendance).toEqual({ daysPaid: 30, lopDays: 0 })
    // Must NOT retain partially parsed BASIC/HRA or CORRUPT_DED
    expect(mapped.items).toEqual([
      { name: 'Gross Earnings', amount: 50000, type: 'EARNING', category: 'OTHER' },
      { name: 'Statutory Deductions', amount: 1800, type: 'DEDUCTION', category: 'STATUTORY' },
      { name: 'Other Deductions', amount: 1200, type: 'DEDUCTION', category: 'OTHER' },
    ])
  })

  it('4. Breakdown with valid JSON whose totals disagree with persisted gross/deductions: falls back atomically to authoritative stored totals', async () => {
    const mismatched = JSON.stringify({
      earnings: [
        { name: 'BASIC', amount: '30000.00' },
        { name: 'HRA', amount: '15000.00' }, // 45000 != stored 50000
      ],
      deductions: [{ name: 'CANTEEN', amount: '500.00' }],
      statutory: { pf: { employee: '1800.00' }, professionalTax: '200.00', esi: { employee: '0.00' }, tds: '0.00' }, // 2500 != stored 3500
    })

    const mapped = mapPayslipData({
      id: 'line-mismatch-1',
      month: 6,
      year: 2026,
      gross: new Prisma.Decimal('50000.00'),
      deductions: new Prisma.Decimal('3500.00'),
      statutory: new Prisma.Decimal('2000.00'),
      net: new Prisma.Decimal('46500.00'),
      status: 'PAID',
      componentBreakdown: mismatched,
      employee: makeSharedEmployee(),
    })

    expect(mapped.gross).toBe(50000)
    expect(mapped.totalDeductions).toBe(3500)
    expect(mapped.statutoryDeductions).toBe(2000)
    expect(mapped.netPay).toBe(46500)
    expect(mapped.items).toEqual([
      { name: 'Gross Earnings', amount: 50000, type: 'EARNING', category: 'OTHER' },
      { name: 'Statutory Deductions', amount: 2000, type: 'DEDUCTION', category: 'STATUTORY' },
      { name: 'Other Deductions', amount: 1500, type: 'DEDUCTION', category: 'OTHER' },
    ])

    const pdf = generatePayslipPdf(mapped).toString('utf-8')
    expect(pdf).toContain('INR 50000.00')
    expect(pdf).toContain('INR 3500.00')
    expect(pdf).toContain('INR 46500.00')
    expect(pdf).not.toContain('45000.00')

    const docx = await generatePayslipDocx(mapped)
    expect(docx[0]).toBe(0x50)
    expect(docx[1]).toBe(0x4b)
  })

  it('5. V2 line missing componentBreakdown: renders aggregate Gross Earnings (no fabricated Basic Salary = 0.00)', () => {
    const mapped = mapPayslipData({
      id: 'line-missing-cb',
      month: 6,
      year: 2026,
      basic: null,
      allowances: null,
      gross: new Prisma.Decimal('30000.00'),
      deductions: new Prisma.Decimal('1800.00'),
      statutory: new Prisma.Decimal('1800.00'),
      net: new Prisma.Decimal('28200.00'),
      status: 'PAID',
      componentBreakdown: null,
      employee: makeSharedEmployee(),
    })

    expect(mapped.gross).toBe(30000)
    expect(mapped.totalDeductions).toBe(1800)
    expect(mapped.statutoryDeductions).toBe(1800)
    expect(mapped.netPay).toBe(28200)
    expect(mapped.items).toEqual([
      { name: 'Gross Earnings', amount: 30000, type: 'EARNING', category: 'OTHER' },
      { name: 'Statutory Deductions', amount: 1800, type: 'DEDUCTION', category: 'STATUTORY' },
    ])
  })

  it('6. loadPayslipRecord passes isManual and run.companyId; mapPayslipData picks issuing run company for shared employee', async () => {
    mockDb.payrollLine.findUnique.mockResolvedValueOnce({
      id: 'line-shared-b',
      runId: 'run-b',
      employeeId: 'emp-shared-1',
      isManual: true,
      gross: new Prisma.Decimal('40000.00'),
      deductions: new Prisma.Decimal('2000.00'),
      statutory: new Prisma.Decimal('0.00'),
      tds: new Prisma.Decimal('0.00'),
      net: new Prisma.Decimal('38000.00'),
      daysPaid: new Prisma.Decimal('30.00'),
      lopDays: new Prisma.Decimal('0.00'),
      componentBreakdown: JSON.stringify({
        earnings: [{ name: 'STALE_EARN', amount: '10000.00' }],
      }),
      createdAt: new Date('2026-06-30T10:00:00.000Z'),
      run: {
        id: 'run-b',
        companyId: 'comp-b',
        month: 6,
        year: 2026,
        status: 'PAID',
        paidAt: new Date('2026-06-30T12:00:00.000Z'),
      },
      employee: makeSharedEmployee('comp-a', 'comp-b'),
    })

    const loaded = await loadPayslipRecord('line-shared-b')
    expect(loaded).not.toBeNull()
    expect('isManual' in loaded! && loaded.isManual).toBe(true)
    expect('run' in loaded! && loaded.run?.companyId).toBe('comp-b')

    const mapped = mapPayslipData(loaded)
    expect(mapped.company.name).toBe('Beta Synthetic Ltd')
    expect(mapped.company.code).toBe('BET')
    expect(mapped.employee.designation).toBe('Advisor B')
    expect(mapped.items).toEqual([
      { name: 'Gross Earnings', amount: 40000, type: 'EARNING', category: 'OTHER' },
      { name: 'Deductions', amount: 2000, type: 'DEDUCTION', category: 'OTHER' },
    ])
  })

  it('7. Preserves legitimate one-paise stored net difference when earnings/deductions match stored gross/deductions', () => {
    const mapped = mapPayslipData({
      id: 'line-one-paise',
      month: 6,
      year: 2026,
      gross: new Prisma.Decimal('1000.00'),
      deductions: new Prisma.Decimal('0.00'),
      statutory: new Prisma.Decimal('0.00'),
      net: new Prisma.Decimal('1000.01'), // legitimate 1-paise rounding snapshot
      status: 'PAID',
      componentBreakdown: JSON.stringify({
        earnings: [{ name: 'BASIC', amount: '1000.00' }],
        deductions: [],
        statutory: { pf: { employee: '0.00' }, esi: { employee: '0.00' }, professionalTax: '0.00', tds: '0.00' },
      }),
      employee: makeSharedEmployee(),
    })

    expect(mapped.gross).toBe(1000)
    expect(mapped.totalDeductions).toBe(0)
    expect(mapped.netPay).toBe(1000.01)
    expect(mapped.items).toEqual([{ name: 'BASIC', amount: 1000, type: 'EARNING', category: 'BASIC' }])
  })
})
