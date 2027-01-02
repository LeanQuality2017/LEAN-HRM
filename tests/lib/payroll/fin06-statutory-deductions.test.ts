import { describe, it, expect, vi, beforeEach } from 'vitest'
import { Prisma } from '@prisma/client'

const mockDb = vi.hoisted(() => ({
  payroll: {
    findUnique: vi.fn(),
  },
  payrollLine: {
    findUnique: vi.fn(),
  },
}))

vi.mock('@/lib/db', () => ({ db: mockDb }))

import { normalizeLineBreakdownStrings } from '@/lib/payroll/employee-payslips'
import { loadPayslipRecord, mapPayslipData } from '@/lib/payroll/payslip-doc'

function makeV2Line(overrides: {
  id?: string
  gross?: string
  deductions?: string
  statutory?: string
  tds?: string
  net?: string
  componentBreakdown?: string | null
}) {
  return {
    id: overrides.id ?? 'line-fin06-1',
    runId: 'run-fin06-1',
    employeeId: 'emp-fin06-1',
    gross: new Prisma.Decimal(overrides.gross ?? '50000.00'),
    deductions: new Prisma.Decimal(overrides.deductions ?? '2008.33'),
    statutory: new Prisma.Decimal(overrides.statutory ?? '2008.33'),
    tds: new Prisma.Decimal(overrides.tds ?? '0.00'),
    net: new Prisma.Decimal(overrides.net ?? '47991.67'),
    daysPaid: new Prisma.Decimal('30.00'),
    lopDays: new Prisma.Decimal('0.00'),
    componentBreakdown: overrides.componentBreakdown ?? null,
    createdAt: new Date('2026-06-30T10:00:00.000Z'),
    run: {
      id: 'run-fin06-1',
      companyId: 'comp-a',
      month: 6,
      year: 2026,
      status: 'PAID',
      paidAt: new Date('2026-06-30T12:00:00.000Z'),
    },
    employee: {
      id: 'emp-fin06-1',
      userId: 'user-fin06-1',
      employeeCode: 'FIN06-001',
      user: { id: 'user-fin06-1', name: 'Synthetic Argon', email: 'argon@example.invalid' },
      assignments: [
        {
          companyId: 'comp-a',
          isPrimary: true,
          designation: 'Engineer',
          company: {
            id: 'comp-a',
            name: 'Alpha Synthetic Ltd',
            code: 'ALP',
            address: null,
            phone: null,
            email: null,
          },
        },
      ],
    },
  }
}

describe('FIN-06: Statutory deduction double-counting prevention (unit)', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mockDb.payroll.findUnique.mockResolvedValue(null)
  })

  describe('normalizeLineBreakdownStrings (management /payroll table)', () => {
    it('statutory-only: uses line.deductions directly without adding line.statutory', () => {
      const breakdown = JSON.stringify({
        earnings: [
          { name: 'BASIC', amount: '30000.00' },
          { name: 'HRA', amount: '20000.00' },
        ],
        deductions: [],
        statutory: {
          pf: { employee: '1800.00' },
          esi: { employee: '0.00' },
          professionalTax: '208.33',
          tds: '0.00',
        },
      })

      const res = normalizeLineBreakdownStrings({
        gross: new Prisma.Decimal('50000.00'),
        deductions: new Prisma.Decimal('2008.33'),
        statutory: new Prisma.Decimal('2008.33'),
        net: new Prisma.Decimal('47991.67'),
        componentBreakdown: breakdown,
      })

      expect(res.basic).toBe('30000.00')
      expect(res.allowances).toBe('20000.00')
      expect(res.deductions).toBe('2008.33') // NOT 4016.66
      expect(res.netPay).toBe('47991.67')
    })

    it('mixed deductions (statutory + fixed): returns exact total without double-counting statutory', () => {
      const res = normalizeLineBreakdownStrings({
        gross: new Prisma.Decimal('50000.00'),
        deductions: new Prisma.Decimal('3508.33'), // 2008.33 statutory + 1500.00 canteen
        statutory: new Prisma.Decimal('2008.33'),
        net: new Prisma.Decimal('46491.67'),
        componentBreakdown: null,
      })

      expect(res.deductions).toBe('3508.33') // NOT 5516.66
      expect(res.netPay).toBe('46491.67')
    })

    it('zero deductions: returns 0.00', () => {
      const res = normalizeLineBreakdownStrings({
        gross: new Prisma.Decimal('30000.00'),
        deductions: new Prisma.Decimal('0.00'),
        statutory: new Prisma.Decimal('0.00'),
        net: new Prisma.Decimal('30000.00'),
        componentBreakdown: null,
      })

      expect(res.deductions).toBe('0.00')
      expect(res.netPay).toBe('30000.00')
    })

    it('decimal half-up rounding: rounds line.deductions to 2dp once', () => {
      const res = normalizeLineBreakdownStrings({
        gross: new Prisma.Decimal('10000.00'),
        deductions: new Prisma.Decimal('1800.005'),
        statutory: new Prisma.Decimal('1800.005'),
        net: new Prisma.Decimal('8199.995'),
        componentBreakdown: null,
      })

      expect(res.deductions).toBe('1800.01') // NOT 3600.01
      expect(res.netPay).toBe('8200.00')
    })
  })

  describe('loadPayslipRecord + mapPayslipData (HTML, print, PDF)', () => {
    it('statutory-only with missing breakdown: does not double-count statutory and splits cleanly', async () => {
      mockDb.payrollLine.findUnique.mockResolvedValueOnce(
        makeV2Line({
          gross: '50000.00',
          deductions: '2008.33',
          statutory: '2008.33',
          net: '47991.67',
          componentBreakdown: null,
        })
      )

      const loaded = await loadPayslipRecord('line-fin06-1')
      expect(loaded).not.toBeNull()
      expect(loaded!.deductions).toBe('2008.33') // NOT 4016.66

      const mapped = mapPayslipData(loaded)
      expect(mapped.totalDeductions).toBe(2008.33) // NOT 4016.66
      expect(mapped.statutoryDeductions).toBe(2008.33)
      expect(mapped.netPay).toBe(47991.67)
    })

    it('mixed deductions with missing breakdown: derives other deductions = deductions - statutory', async () => {
      mockDb.payrollLine.findUnique.mockResolvedValueOnce(
        makeV2Line({
          gross: '50000.00',
          deductions: '3508.33',
          statutory: '2008.33',
          net: '46491.67',
          componentBreakdown: '{corrupted-json',
        })
      )

      const loaded = await loadPayslipRecord('line-fin06-1')
      expect(loaded!.deductions).toBe('3508.33')

      const mapped = mapPayslipData(loaded)
      expect(mapped.totalDeductions).toBe(3508.33)
      expect(mapped.statutoryDeductions).toBe(2008.33)
      const dedItems = mapped.items.filter((i) => i.type === 'DEDUCTION')
      expect(dedItems).toEqual([
        { name: 'Statutory Deductions', amount: 2008.33, type: 'DEDUCTION', category: 'STATUTORY' },
        { name: 'Other Deductions', amount: 1500, type: 'DEDUCTION', category: 'OTHER' },
      ])
    })

    it('zero deductions with missing breakdown: reports 0.00 total and 0.00 statutory', async () => {
      mockDb.payrollLine.findUnique.mockResolvedValueOnce(
        makeV2Line({
          gross: '30000.00',
          deductions: '0.00',
          statutory: '0.00',
          net: '30000.00',
          componentBreakdown: null,
        })
      )

      const loaded = await loadPayslipRecord('line-fin06-1')
      expect(loaded!.deductions).toBe('0.00')

      const mapped = mapPayslipData(loaded)
      expect(mapped.totalDeductions).toBe(0)
      expect(mapped.statutoryDeductions).toBe(0)
      expect(mapped.netPay).toBe(30000)
    })

    it('decimal rounding with missing breakdown: reconciles statutory + other = totalDeductions', async () => {
      mockDb.payrollLine.findUnique.mockResolvedValueOnce(
        makeV2Line({
          gross: '20000.00',
          deductions: '2500.01',
          statutory: '1800.005', // rounds to 1800.01
          net: '17499.99',
          componentBreakdown: null,
        })
      )

      const loaded = await loadPayslipRecord('line-fin06-1')
      expect(loaded!.deductions).toBe('2500.01')

      const mapped = mapPayslipData(loaded)
      expect(mapped.totalDeductions).toBe(2500.01)
      expect(mapped.statutoryDeductions).toBe(1800.01)
      const other = mapped.items.find((i) => i.name === 'Other Deductions')
      expect(other?.amount).toBe(700)
    })

    it('ambiguous historical record (statutory > deductions): does not fabricate negative other deductions', async () => {
      mockDb.payrollLine.findUnique.mockResolvedValueOnce(
        makeV2Line({
          gross: '20000.00',
          deductions: '1000.00',
          statutory: '1800.00',
          net: '19000.00',
          componentBreakdown: null,
        })
      )

      const loaded = await loadPayslipRecord('line-fin06-1')
      expect(loaded!.deductions).toBe('1000.00')

      const mapped = mapPayslipData(loaded)
      expect(mapped.totalDeductions).toBe(1000)
      expect(mapped.statutoryDeductions).toBe(0)
      const dedItems = mapped.items.filter((i) => i.type === 'DEDUCTION')
      expect(dedItems).toEqual([
        { name: 'Deductions', amount: 1000, type: 'DEDUCTION', category: 'OTHER' },
      ])
    })

    it('legacy Payroll record without statutory column: preserves existing behavior', async () => {
      mockDb.payroll.findUnique.mockResolvedValueOnce({
        id: 'pay-legacy-fin06',
        employeeId: 'emp-fin06-1',
        month: 5,
        year: 2026,
        basic: new Prisma.Decimal('20000.00'),
        allowances: new Prisma.Decimal('10000.00'),
        deductions: new Prisma.Decimal('2500.00'),
        netPay: new Prisma.Decimal('27500.00'),
        status: 'PAID',
        paidAt: new Date('2026-05-31T10:00:00.000Z'),
        createdAt: new Date('2026-05-25T10:00:00.000Z'),
        employee: {
          id: 'emp-fin06-1',
          userId: 'user-fin06-1',
          employeeCode: 'FIN06-001',
          user: { id: 'user-fin06-1', name: 'Synthetic Argon', email: 'argon@example.invalid' },
          assignments: [
            {
              companyId: 'comp-a',
              isPrimary: true,
              designation: 'Engineer',
              company: { id: 'comp-a', name: 'Alpha Synthetic Ltd', code: 'ALP' },
            },
          ],
        },
        generatedBy: null,
      })

      const loaded = await loadPayslipRecord('pay-legacy-fin06')
      const mapped = mapPayslipData(loaded)
      expect(mapped.gross).toBe(30000)
      expect(mapped.statutoryDeductions).toBe(0)
      expect(mapped.totalDeductions).toBe(2500)
      expect(mapped.netPay).toBe(27500)
      expect(mapped.items.filter((i) => i.type === 'DEDUCTION')).toEqual([
        { name: 'Deductions', amount: 2500, type: 'DEDUCTION', category: 'OTHER' },
      ])
    })
  })
})
