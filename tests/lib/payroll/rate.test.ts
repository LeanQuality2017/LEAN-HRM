import { describe, it, expect, vi } from 'vitest'
import { Prisma } from '@prisma/client'
import { perDayRate, getLopDivisor } from '@/lib/payroll/rate'

describe('H6: Single Source of Truth for Rate Calculation (perDayRate)', () => {
  const baseEmployee = {
    id: 'emp_1',
    employeeCode: 'EMP-001',
    baseSalary: new Prisma.Decimal('62000.00'),
    salaryStructures: [
      {
        effectiveFrom: new Date('2025-01-01'),
        components: [
          { name: 'BASIC', type: 'EARNING', amount: new Prisma.Decimal('31000.00') },
          { name: 'HRA', type: 'EARNING', amount: new Prisma.Decimal('31000.00') },
        ],
      },
    ],
    salaryRevisions: [],
  }

  it('calculates rate with CALENDAR basis (Oct 2026 = 31 days)', () => {
    const payRule = {
      workingDaysBasis: 'CALENDAR',
      lopDeductionMode: 'GROSS',
    }
    const rate = perDayRate({
      employee: baseEmployee,
      payRule,
      month: 10,
      year: 2026,
    })
    // 62000 / 31 = 2000.00
    expect(rate.toString()).toBe('2000')
  })

  it('calculates rate with FIXED_26 basis', () => {
    const payRule = {
      workingDaysBasis: 'FIXED_26',
      lopDeductionMode: 'GROSS',
    }
    const rate = perDayRate({
      employee: {
        ...baseEmployee,
        salaryStructures: [
          {
            effectiveFrom: new Date('2025-01-01'),
            components: [{ name: 'BASIC', type: 'EARNING', amount: new Prisma.Decimal('52000.00') }],
          },
        ],
      },
      payRule,
      month: 10,
      year: 2026,
    })
    // 52000 / 26 = 2000.00
    expect(rate.toString()).toBe('2000')
  })

  it('calculates rate with FIXED_30 basis', () => {
    const payRule = {
      workingDaysBasis: 'FIXED_30',
      lopDeductionMode: 'GROSS',
    }
    const rate = perDayRate({
      employee: {
        ...baseEmployee,
        salaryStructures: [
          {
            effectiveFrom: new Date('2025-01-01'),
            components: [{ name: 'BASIC', type: 'EARNING', amount: new Prisma.Decimal('60000.00') }],
          },
        ],
      },
      payRule,
      month: 10,
      year: 2026,
    })
    // 60000 / 30 = 2000.00
    expect(rate.toString()).toBe('2000')
  })

  it('calculates rate with explicit lopDivisor', () => {
    const payRule = {
      workingDaysBasis: 'CALENDAR',
      lopDivisor: new Prisma.Decimal('25'),
      lopDeductionMode: 'GROSS',
    }
    const rate = perDayRate({
      employee: {
        ...baseEmployee,
        salaryStructures: [
          {
            effectiveFrom: new Date('2025-01-01'),
            components: [{ name: 'BASIC', type: 'EARNING', amount: new Prisma.Decimal('50000.00') }],
          },
        ],
      },
      payRule,
      month: 10,
      year: 2026,
    })
    // 50000 / 25 = 2000.00
    expect(rate.toString()).toBe('2000')
  })

  it('supports lopDeductionMode: BASIC when basic component exists', () => {
    const payRule = {
      workingDaysBasis: 'FIXED_30',
      lopDeductionMode: 'BASIC',
    }
    const rate = perDayRate({
      employee: baseEmployee, // basic = 31000
      payRule,
      month: 10,
      year: 2026,
    })
    // 31000 / 30 = 1033.33
    expect(rate.toString()).toBe('1033.33')
  })

  it('falls back to GROSS and logs warning when lopDeductionMode is BASIC but BASIC is missing', () => {
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const empNoBasic = {
      id: 'emp_no_basic',
      employeeCode: 'EMP-NO-BASIC',
      baseSalary: new Prisma.Decimal('60000.00'),
      salaryStructures: [
        {
          effectiveFrom: new Date('2025-01-01'),
          components: [
            { name: 'STIPEND', type: 'EARNING', amount: new Prisma.Decimal('60000.00') },
          ],
        },
      ],
      salaryRevisions: [],
    }

    const payRule = {
      workingDaysBasis: 'FIXED_30',
      lopDeductionMode: 'BASIC',
    }

    const rate = perDayRate({
      employee: empNoBasic,
      payRule,
      month: 10,
      year: 2026,
    })

    // Fallback to gross 60000 / 30 = 2000.00
    expect(rate.toString()).toBe('2000')
    expect(warnSpy).toHaveBeenCalledTimes(1)
    const logged = String(warnSpy.mock.calls[0]?.[0] ?? '')
    expect(logged).toContain('lopDeductionMode is BASIC but employee emp_no_basic has no BASIC')
    expect(logged).not.toContain('EMP-NO-BASIC')
    warnSpy.mockRestore()
  })
})
