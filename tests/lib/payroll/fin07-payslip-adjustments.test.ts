import { describe, it, expect } from 'vitest'
import { Prisma } from '@prisma/client'
import {
  mapPayslipData,
  generatePayslipPdf,
  generatePayslipDocx,
} from '@/lib/payroll/payslip-doc'

function baseRecord(breakdown: Record<string, unknown>, overrides?: Partial<Record<string, unknown>>) {
  return {
    id: 'line-fin07-1',
    employeeId: 'emp-fin07-1',
    month: 6,
    year: 2026,
    gross: new Prisma.Decimal('52500.00'),
    deductions: new Prisma.Decimal('3500.00'),
    statutory: new Prisma.Decimal('2000.00'),
    net: new Prisma.Decimal('49000.00'),
    daysPaid: new Prisma.Decimal('30.00'),
    lopDays: new Prisma.Decimal('0.00'),
    status: 'PAID',
    componentBreakdown: JSON.stringify(breakdown),
    employee: {
      id: 'emp-fin07-1',
      employeeCode: 'FIN07-001',
      user: { name: 'Synthetic Krypton', email: 'krypton@example.invalid' },
      assignments: [
        {
          isPrimary: true,
          designation: 'Analyst',
          company: { name: 'Alpha Synthetic Ltd', code: 'ALP' },
        },
      ],
    },
    ...overrides,
  }
}

describe('FIN-07: Payslip adjustments transparency & reconciliation (unit)', () => {
  it('renders both ADDITION and DEDUCTION adjustments individually and reconciles totals', () => {
    const record = baseRecord({
      month: 6,
      year: 2026,
      earnings: [
        { name: 'BASIC', amount: '30000.00' },
        { name: 'HRA', amount: '20000.00' },
      ],
      deductions: [{ name: 'CANTEEN', amount: '1000.00' }],
      statutory: {
        pf: { employee: '1800.00' },
        esi: { employee: '0.00' },
        professionalTax: '200.00',
        tds: '0.00',
      },
      adjustments: [
        { id: 'adj-add-1', type: 'ADDITION', reason: 'Spot Bonus', amount: '2500.00' },
        { id: 'adj-ded-1', type: 'DEDUCTION', reason: 'Advance Recovery', amount: '500.00' },
      ],
      attendance: { paidDays: '30.00', lopDays: '0.00' },
    })

    const mapped = mapPayslipData(record)
    expect(mapped.gross).toBe(52500)
    expect(mapped.statutoryDeductions).toBe(2000)
    expect(mapped.totalDeductions).toBe(3500)
    expect(mapped.netPay).toBe(49000)

    const addItem = mapped.items.find((i) => i.name === 'Spot Bonus')
    expect(addItem).toEqual({
      name: 'Spot Bonus',
      amount: 2500,
      type: 'EARNING',
      category: 'ADJUSTMENT',
    })

    const dedItem = mapped.items.find((i) => i.name === 'Advance Recovery')
    expect(dedItem).toEqual({
      name: 'Advance Recovery',
      amount: 500,
      type: 'DEDUCTION',
      category: 'ADJUSTMENT',
    })

    const pdf = generatePayslipPdf(mapped).toString('utf-8')
    expect(pdf).toContain('Spot Bonus')
    expect(pdf).toContain('Adjustment')
    expect(pdf).toContain('INR 2500.00')
    expect(pdf).toContain('Advance Recovery')
    expect(pdf).toContain('INR 500.00')
    expect(pdf).toContain('INR 52500.00')
    expect(pdf).toContain('INR 3500.00')
    expect(pdf).toContain('INR 49000.00')
  })

  it('deduplicates repeated adjustment IDs but preserves distinct adjustments with identical reason/amount', () => {
    const record = baseRecord(
      {
        earnings: [{ name: 'BASIC', amount: '10000.00' }],
        deductions: [],
        statutory: { pf: { employee: '0.00' }, esi: { employee: '0.00' }, professionalTax: '0.00', tds: '0.00' },
        adjustments: [
          { id: 'dup-id', type: 'ADDITION', reason: 'Shift Allowance', amount: '300.00' },
          { id: 'dup-id', type: 'ADDITION', reason: 'Shift Allowance', amount: '300.00' },
          { id: 'distinct-id-2', type: 'ADDITION', reason: 'Shift Allowance', amount: '300.00' },
        ],
      },
      {
        gross: new Prisma.Decimal('10600.00'),
        deductions: new Prisma.Decimal('0.00'),
        statutory: new Prisma.Decimal('0.00'),
        net: new Prisma.Decimal('10600.00'),
      }
    )

    const mapped = mapPayslipData(record)
    const adjItems = mapped.items.filter((i) => i.category === 'ADJUSTMENT')
    expect(adjItems).toHaveLength(2)
    expect(mapped.gross).toBe(10600)
    expect(mapped.netPay).toBe(10600)
  })

  it('skips zero-amount and malformed adjustments and applies half-up Decimal rounding', () => {
    const record = baseRecord(
      {
        earnings: [{ name: 'BASIC', amount: '1000.00' }],
        deductions: [],
        statutory: { pf: { employee: '0.00' }, esi: { employee: '0.00' }, professionalTax: '0.00', tds: '0.00' },
        adjustments: [
          { id: 'a1', type: 'ADDITION', reason: 'Rounding A', amount: '0.145' },
          { id: 'a2', type: 'ADDITION', reason: 'Rounding B', amount: '0.145' },
          { id: 'a3', type: 'DEDUCTION', reason: 'Zero Ded', amount: '0.00' },
          { id: 'a4', type: 'INVALID', reason: 'Bad Direction', amount: '50.00' },
          { id: 'a5', type: 'DEDUCTION', reason: 'Bad Amount', amount: 'not-a-number' },
          { id: 'a6', type: 'DEDUCTION', reason: '   ', amount: '0.005' },
        ],
      },
      {
        gross: new Prisma.Decimal('1000.30'),
        deductions: new Prisma.Decimal('0.01'),
        statutory: new Prisma.Decimal('0.00'),
        net: new Prisma.Decimal('1000.29'),
      }
    )

    const mapped = mapPayslipData(record)
    const adjItems = mapped.items.filter((i) => i.category === 'ADJUSTMENT')
    expect(adjItems).toEqual([
      { name: 'Rounding A', amount: 0.15, type: 'EARNING', category: 'ADJUSTMENT' },
      { name: 'Rounding B', amount: 0.15, type: 'EARNING', category: 'ADJUSTMENT' },
      { name: 'Payroll Deduction', amount: 0.01, type: 'DEDUCTION', category: 'ADJUSTMENT' },
    ])
    expect(mapped.gross).toBe(1000.3)
    expect(mapped.totalDeductions).toBe(0.01)
    expect(mapped.netPay).toBe(1000.29)
  })

  it('never leaks internal remarks, approval metadata, or raw adjustment IDs in mapped data, PDF, or DOCX', async () => {
    const record = baseRecord(
      {
        earnings: [{ name: 'BASIC', amount: '20000.00' }],
        deductions: [],
        statutory: { pf: { employee: '0.00' }, esi: { employee: '0.00' }, professionalTax: '0.00', tds: '0.00' },
        adjustments: [
          {
            id: 'secret-adj-id-999',
            type: 'ADDITION',
            reason: 'Project Milestone Bonus',
            amount: '1500.00',
            internalNote: 'CONFIDENTIAL_MGMT_NOTE_XYZ',
            internalRemarks: 'DO_NOT_DISCLOSE_ABC',
            approvedById: 'admin-user-secret-123',
            approvedAt: '2026-06-25T10:00:00Z',
            sourceLatePunchId: 'lp-internal-777',
            status: 'APPLIED',
          },
        ],
      },
      {
        gross: new Prisma.Decimal('21500.00'),
        deductions: new Prisma.Decimal('0.00'),
        statutory: new Prisma.Decimal('0.00'),
        net: new Prisma.Decimal('21500.00'),
      }
    )

    const mapped = mapPayslipData(record)
    const serialized = JSON.stringify(mapped)
    for (const secret of [
      'secret-adj-id-999',
      'CONFIDENTIAL_MGMT_NOTE_XYZ',
      'DO_NOT_DISCLOSE_ABC',
      'admin-user-secret-123',
      'lp-internal-777',
    ]) {
      expect(serialized).not.toContain(secret)
    }

    const pdf = generatePayslipPdf(mapped).toString('utf-8')
    expect(pdf).toContain('Project Milestone Bonus')
    expect(pdf).not.toContain('secret-adj-id-999')
    expect(pdf).not.toContain('CONFIDENTIAL_MGMT_NOTE_XYZ')
    expect(pdf).not.toContain('DO_NOT_DISCLOSE_ABC')
    expect(pdf).not.toContain('admin-user-secret-123')
    expect(pdf).not.toContain('lp-internal-777')

    const docx = await generatePayslipDocx(mapped)
    expect(docx[0]).toBe(0x50)
    expect(docx[1]).toBe(0x4b)
  })

  it('paginates multi-page PDF cleanly when many adjustments exceed one page', () => {
    const manyAdjustments = Array.from({ length: 32 }, (_, idx) => ({
      id: `adj-many-${idx}`,
      type: idx % 2 === 0 ? 'ADDITION' : 'DEDUCTION',
      reason: `Synthetic Adjustment Item ${idx + 1} with extended description for wrapping safety`,
      amount: '100.00',
    }))

    const record = baseRecord(
      {
        earnings: [
          { name: 'BASIC', amount: '30000.00' },
          { name: 'HRA', amount: '15000.00' },
        ],
        deductions: [{ name: 'CANTEEN', amount: '500.00' }],
        statutory: {
          pf: { employee: '1800.00' },
          esi: { employee: '0.00' },
          professionalTax: '200.00',
          tds: '0.00',
        },
        adjustments: manyAdjustments,
      },
      {
        gross: new Prisma.Decimal('46600.00'),
        deductions: new Prisma.Decimal('4100.00'),
        statutory: new Prisma.Decimal('2000.00'),
        net: new Prisma.Decimal('42500.00'),
      }
    )

    const mapped = mapPayslipData(record)
    const pdf = generatePayslipPdf(mapped).toString('utf-8')
    expect(pdf.startsWith('%PDF-1.4')).toBe(true)
    expect(pdf.endsWith('%%EOF')).toBe(true)
    // Must allocate at least 2 pages so rows never collide with the page 1 footer
    expect(pdf).toMatch(/\/Count\s+[2-9]/)
    expect(pdf).toContain('NET TAKE-HOME SALARY')
    expect(pdf).toContain('INR 42500.00')
    expect(pdf).toContain('Synthetic Adjustment Item 32')
  })

  it('handles records with missing adjustments array identically (zero regressions)', () => {
    const record = baseRecord(
      {
        earnings: [{ name: 'BASIC', amount: '25000.00' }],
        deductions: [],
        statutory: { pf: { employee: '1800.00' }, esi: { employee: '0.00' }, professionalTax: '200.00', tds: '0.00' },
      },
      {
        gross: new Prisma.Decimal('25000.00'),
        deductions: new Prisma.Decimal('2000.00'),
        statutory: new Prisma.Decimal('2000.00'),
        net: new Prisma.Decimal('23000.00'),
      }
    )

    const mapped = mapPayslipData(record)
    expect(mapped.items.some((i) => i.category === 'ADJUSTMENT')).toBe(false)
    expect(mapped.gross).toBe(25000)
    expect(mapped.totalDeductions).toBe(2000)
    expect(mapped.netPay).toBe(23000)
  })
})
