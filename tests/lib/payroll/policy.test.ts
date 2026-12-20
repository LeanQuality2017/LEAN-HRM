import { describe, it, expect } from 'vitest'
import { Prisma } from '@prisma/client'
import {
  schedulePayrollPolicySchema,
  isFuturePayrollMonth,
  getNextPayrollMonth,
  resolveEffectivePayRuleFromVersions,
  diffPolicyFields,
  formatCutoffDayLabel,
  type PolicyVersionRecord,
  type LegacyPayRuleRecord,
} from '@/lib/payroll/policy'
import { getCompanyPayrollCycle } from '@/lib/payroll/cycle'

const BASE_INPUT = {
  companyId: 'comp_lqs',
  workingDaysBasis: 'FIXED_30' as const,
  lopDeductionMode: 'BASIC' as const,
  lopDivisor: null,
  otMultiplier: '0.00',
  payrollCutoffDay: 31,
  regularisationWindowDays: 30,
  currency: 'INR' as const,
  timezone: 'Asia/Kolkata',
  effectiveMonth: '2027-01',
  changeReason: 'Approved organization payroll policy configuration',
}

describe('payroll policy validation & resolution (Phase 08B.4C)', () => {
  it('accepts valid FIXED_30 + BASIC + 0.00 OT with month-end cutoff (31)', () => {
    const parsed = schedulePayrollPolicySchema.safeParse(BASE_INPUT)
    expect(parsed.success).toBe(true)
  })

  it('rejects conflicting custom lopDivisor when workingDaysBasis is FIXED_30', () => {
    const parsed = schedulePayrollPolicySchema.safeParse({
      ...BASE_INPUT,
      lopDivisor: '26',
    })
    expect(parsed.success).toBe(false)
    if (!parsed.success) {
      expect(parsed.error.issues.some((i) => i.path.includes('lopDivisor'))).toBe(true)
    }
  })

  it('rejects ambiguous cutoff days 28, 29, 30 and accepts 1..27 or 31 (month-end)', () => {
    for (const badDay of [0, 28, 29, 30, 32]) {
      const parsed = schedulePayrollPolicySchema.safeParse({ ...BASE_INPUT, payrollCutoffDay: badDay })
      expect(parsed.success).toBe(false)
    }
    for (const goodDay of [1, 15, 25, 27, 31]) {
      const parsed = schedulePayrollPolicySchema.safeParse({ ...BASE_INPUT, payrollCutoffDay: goodDay })
      expect(parsed.success).toBe(true)
    }
    expect(formatCutoffDayLabel(31)).toBe('Month-end (28/29/30/31)')
  })

  it('validates month-end cycle behavior across Feb, leap year Feb, 30-day and 31-day months', () => {
    expect(getCompanyPayrollCycle({ payrollCutoffDay: 31 }, 2027, 2).totalDays).toBe(28)
    expect(getCompanyPayrollCycle({ payrollCutoffDay: 31 }, 2028, 2).totalDays).toBe(29)
    expect(getCompanyPayrollCycle({ payrollCutoffDay: 31 }, 2027, 4).totalDays).toBe(30)
    expect(getCompanyPayrollCycle({ payrollCutoffDay: 31 }, 2027, 1).totalDays).toBe(31)
  })

  it('rejects change reason shorter than 10 characters and negative OT multiplier', () => {
    expect(schedulePayrollPolicySchema.safeParse({ ...BASE_INPUT, changeReason: 'short' }).success).toBe(false)
    expect(schedulePayrollPolicySchema.safeParse({ ...BASE_INPUT, otMultiplier: '-1.00' }).success).toBe(false)
  })

  it('enforces strictly future payroll months', () => {
    const now = new Date('2026-12-19T12:00:00.000Z')
    expect(getNextPayrollMonth(now, 'Asia/Kolkata')).toBe('2027-01')
    expect(isFuturePayrollMonth('2026-11', now, 'Asia/Kolkata')).toBe(false)
    expect(isFuturePayrollMonth('2026-12', now, 'Asia/Kolkata')).toBe(false)
    expect(isFuturePayrollMonth('2027-01', now, 'Asia/Kolkata')).toBe(true)
  })

  it('resolves period-specific versions without letting future versions affect earlier periods', () => {
    const legacy: LegacyPayRuleRecord = {
      workingDaysBasis: 'CALENDAR',
      lopDeductionMode: 'GROSS',
      lopDivisor: null,
      otMultiplier: new Prisma.Decimal('1.50'),
      payrollCutoffDay: 25,
      regularisationWindowDays: 30,
      currency: 'INR',
      timezone: 'Asia/Kolkata',
    }
    const vJan2027: PolicyVersionRecord = {
      id: 'ver_1',
      companyId: 'comp_lqs',
      workingDaysBasis: 'FIXED_30',
      lopDeductionMode: 'BASIC',
      lopDivisor: null,
      otMultiplier: new Prisma.Decimal('0.00'),
      payrollCutoffDay: 31,
      regularisationWindowDays: 15,
      currency: 'INR',
      timezone: 'Asia/Kolkata',
      effectiveFrom: new Date('2027-01-01T00:00:00.000Z'),
      changeReason: 'Adopt approved policy',
      createdById: 'u_sa',
      createdAt: new Date('2026-12-19T10:00:00.000Z'),
    }

    // Current period Dec 2026 stays on legacy rule
    const dec = resolveEffectivePayRuleFromVersions([vJan2027], legacy, 2026, 12)
    expect(dec?.source).toBe('LEGACY')
    expect(dec?.workingDaysBasis).toBe('CALENDAR')
    expect(dec?.otMultiplier).toBe('1.50')

    // Future period Jan 2027 uses vJan2027
    const jan = resolveEffectivePayRuleFromVersions([vJan2027], legacy, 2027, 1)
    expect(jan?.source).toBe('VERSION')
    expect(jan?.workingDaysBasis).toBe('FIXED_30')
    expect(jan?.lopDeductionMode).toBe('BASIC')
    expect(jan?.otMultiplier).toBe('0.00')
    expect(jan?.effectiveLopDivisor).toBe('30')

    const diffs = diffPolicyFields(dec, jan!)
    expect(diffs.some((d) => d.field === 'workingDaysBasis')).toBe(true)
    expect(diffs.some((d) => d.field === 'lopDeductionMode')).toBe(true)
    expect(diffs.some((d) => d.field === 'otMultiplier')).toBe(true)
  })
})
