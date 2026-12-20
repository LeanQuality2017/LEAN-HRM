import { describe, it, expect } from 'vitest'
import { Prisma } from '@prisma/client'
import {
  calculateSalaryStructure,
  compareSalaryStructures,
  copyComponentStructureOnly,
  deriveSalaryStructureLifecycleState,
  isFuturePayrollMonthStart,
  isMonthStartDateKey,
  normalizeComponentCode,
  SalaryStructureValidationError,
} from '@/lib/payroll/salary-structure'
import { resolveStructure } from '@/lib/payroll/salary'
import { computeEligibleRegularisationWindow } from '@/lib/payroll/policy'

describe('salary-structure calculation engine (pure)', () => {
  it('calculates the exact synthetic example with fixed and percentage components', () => {
    const result = calculateSalaryStructure([
      {
        code: 'BASIC',
        displayName: 'Basic Salary',
        type: 'EARNING',
        calculationType: 'FIXED_AMOUNT',
        fixedAmount: '15000',
      },
      {
        code: 'HRA',
        displayName: 'House Rent Allowance',
        type: 'EARNING',
        calculationType: 'PERCENTAGE',
        percentageValue: '40',
        percentageBasis: 'BASIC',
      },
      {
        code: 'SPECIAL_ALLOWANCE',
        displayName: 'Special Allowance',
        type: 'EARNING',
        calculationType: 'FIXED_AMOUNT',
        fixedAmount: '5000',
      },
      {
        code: 'CONVEYANCE',
        displayName: 'Conveyance Allowance',
        type: 'EARNING',
        calculationType: 'FIXED_AMOUNT',
        fixedAmount: '4000',
      },
      {
        code: 'CANTEEN_DEDUCTION',
        displayName: 'Canteen Deduction',
        type: 'DEDUCTION',
        calculationType: 'FIXED_AMOUNT',
        fixedAmount: '500',
      },
    ])

    expect(result.serializedSummary.monthlyBasic).toBe('15000.00')
    expect(result.serializedSummary.monthlyTotalEarnings).toBe('30000.00')
    expect(result.serializedSummary.monthlyGross).toBe('30000.00')
    expect(result.serializedSummary.monthlyFixedDeductions).toBe('500.00')
    expect(result.serializedSummary.annualizedGross).toBe('360000.00')
    expect(result.serializedSummary.annualizedFixedDeductions).toBe('6000.00')
    expect(result.serializedSummary.preStatutoryBalance).toBe('29500.00')

    const hra = result.components.find((c) => c.code === 'HRA')
    expect(hra?.percentageBasis).toBe('BASIC')
    expect(hra?.percentageValue?.toFixed(4)).toBe('40.0000')
    expect(hra?.resolvedAmount.toFixed(2)).toBe('6000.00')
  })

  it('uses deterministic ROUND_HALF_UP Decimal rounding for percentage components', () => {
    const result = calculateSalaryStructure([
      {
        code: 'BASIC',
        displayName: 'Basic',
        type: 'EARNING',
        calculationType: 'FIXED_AMOUNT',
        fixedAmount: '10001.00',
      },
      {
        code: 'HRA',
        displayName: 'HRA',
        type: 'EARNING',
        calculationType: 'PERCENTAGE',
        percentageValue: '33.335',
        percentageBasis: 'BASIC',
      },
    ])

    const hra = result.components.find((c) => c.code === 'HRA')
    // 10001.00 * 33.335 / 100 = 3333.83335 -> 3333.83
    expect(hra?.resolvedAmount.toFixed(2)).toBe('3333.83')
    expect(result.serializedSummary.monthlyGross).toBe('13334.83')
    expect(result.serializedSummary.annualizedGross).toBe('160017.96')
  })

  it('rejects missing BASIC component', () => {
    expect(() =>
      calculateSalaryStructure([
        {
          code: 'HRA',
          displayName: 'HRA',
          type: 'EARNING',
          calculationType: 'FIXED_AMOUNT',
          fixedAmount: '6000',
        },
      ])
    ).toThrow(SalaryStructureValidationError)
  })

  it('rejects duplicate normalized BASIC component', () => {
    expect(() =>
      calculateSalaryStructure([
        {
          code: 'BASIC',
          displayName: 'Basic Salary',
          type: 'EARNING',
          calculationType: 'FIXED_AMOUNT',
          fixedAmount: '15000',
        },
        {
          displayName: '  basic  ',
          type: 'EARNING',
          calculationType: 'FIXED_AMOUNT',
          fixedAmount: '5000',
        },
      ])
    ).toThrow(/Duplicate component/)
  })

  it('rejects percentage BASIC, zero BASIC, and negative BASIC', () => {
    expect(() =>
      calculateSalaryStructure([
        {
          code: 'BASIC',
          displayName: 'Basic',
          type: 'EARNING',
          calculationType: 'PERCENTAGE',
          percentageValue: '50',
          percentageBasis: 'BASIC',
        },
      ])
    ).toThrow(/FIXED_AMOUNT/)

    expect(() =>
      calculateSalaryStructure([
        {
          code: 'BASIC',
          displayName: 'Basic',
          type: 'EARNING',
          calculationType: 'FIXED_AMOUNT',
          fixedAmount: '0',
        },
      ])
    ).toThrow(/positive/)

    expect(() =>
      calculateSalaryStructure([
        {
          code: 'BASIC',
          displayName: 'Basic',
          type: 'EARNING',
          calculationType: 'FIXED_AMOUNT',
          fixedAmount: '-1000',
        },
      ])
    ).toThrow(/positive/)
  })

  it('rejects reserved statutory/system codes and isStatutory flag', () => {
    for (const code of ['PF', 'EPF', 'ESI', 'PT', 'TDS', 'OVERTIME', 'LOP']) {
      expect(() =>
        calculateSalaryStructure([
          {
            code: 'BASIC',
            displayName: 'Basic',
            type: 'EARNING',
            calculationType: 'FIXED_AMOUNT',
            fixedAmount: '15000',
          },
          {
            code,
            displayName: code,
            type: 'DEDUCTION',
            calculationType: 'FIXED_AMOUNT',
            fixedAmount: '500',
          },
        ])
      ).toThrow(/reserved/)
    }

    expect(() =>
      calculateSalaryStructure([
        {
          code: 'BASIC',
          displayName: 'Basic',
          type: 'EARNING',
          calculationType: 'FIXED_AMOUNT',
          fixedAmount: '15000',
          isStatutory: true,
        },
      ])
    ).toThrow(/statutory/)
  })

  it('rejects negative earnings, invalid percentages, NaN/Infinity, missing/unsupported basis, and self-reference', () => {
    expect(() =>
      calculateSalaryStructure([
        { code: 'BASIC', displayName: 'Basic', type: 'EARNING', calculationType: 'FIXED_AMOUNT', fixedAmount: '15000' },
        { code: 'HRA', displayName: 'HRA', type: 'EARNING', calculationType: 'FIXED_AMOUNT', fixedAmount: '-10' },
      ])
    ).toThrow(/negative/)

    expect(() =>
      calculateSalaryStructure([
        { code: 'BASIC', displayName: 'Basic', type: 'EARNING', calculationType: 'FIXED_AMOUNT', fixedAmount: '15000' },
        { code: 'HRA', displayName: 'HRA', type: 'EARNING', calculationType: 'PERCENTAGE', percentageValue: '150', percentageBasis: 'BASIC' },
      ])
    ).toThrow(/at most 100/)

    expect(() =>
      calculateSalaryStructure([
        { code: 'BASIC', displayName: 'Basic', type: 'EARNING', calculationType: 'FIXED_AMOUNT', fixedAmount: Number.NaN },
      ])
    ).toThrow(/finite/)

    expect(() =>
      calculateSalaryStructure([
        { code: 'BASIC', displayName: 'Basic', type: 'EARNING', calculationType: 'FIXED_AMOUNT', fixedAmount: Number.POSITIVE_INFINITY },
      ])
    ).toThrow(/finite/)

    expect(() =>
      calculateSalaryStructure([
        { code: 'BASIC', displayName: 'Basic', type: 'EARNING', calculationType: 'FIXED_AMOUNT', fixedAmount: '15000' },
        { code: 'HRA', displayName: 'HRA', type: 'EARNING', calculationType: 'PERCENTAGE', percentageValue: '40' },
      ])
    ).toThrow(/explicit calculation basis/)

    expect(() =>
      calculateSalaryStructure([
        { code: 'BASIC', displayName: 'Basic', type: 'EARNING', calculationType: 'FIXED_AMOUNT', fixedAmount: '15000' },
        { code: 'HRA', displayName: 'HRA', type: 'EARNING', calculationType: 'PERCENTAGE', percentageValue: '40', percentageBasis: 'GROSS' },
      ])
    ).toThrow(/Unsupported calculation basis/)

    expect(() =>
      calculateSalaryStructure([
        { code: 'BASIC', displayName: 'Basic', type: 'EARNING', calculationType: 'FIXED_AMOUNT', fixedAmount: '15000' },
        { code: 'CUSTOM_A', displayName: 'Custom A', type: 'EARNING', calculationType: 'PERCENTAGE', percentageValue: '10', percentageBasis: 'CUSTOM_A' },
      ])
    ).toThrow(/reference itself/)
  })

  it('normalizes component codes consistently', () => {
    expect(normalizeComponentCode('  special-allowance  ')).toBe('SPECIAL_ALLOWANCE')
    expect(normalizeComponentCode('Basic Salary (Monthly)')).toBe('BASIC_SALARY_MONTHLY')
  })

  it('compares structures and omits incrementPercentage on initial setup', () => {
    const initial = compareSalaryStructures(null, [
      { code: 'BASIC', displayName: 'Basic', type: 'EARNING', resolvedAmount: '15000.00' },
      { code: 'HRA', displayName: 'HRA', type: 'EARNING', resolvedAmount: '6000.00' },
    ])
    expect(initial.isInitialSetup).toBe(true)
    expect(initial.existingMonthlyGross).toBeNull()
    expect(initial.proposedMonthlyGross).toBe('21000.00')
    expect(initial.monthlyDifference).toBeNull()
    expect(initial.annualizedDifference).toBeNull()
    expect(initial.incrementPercentage).toBeNull()
    expect(initial.additions).toHaveLength(2)

    const revised = compareSalaryStructures(
      [
        { code: 'BASIC', displayName: 'Basic', type: 'EARNING', resolvedAmount: '15000.00' },
        { code: 'HRA', displayName: 'HRA', type: 'EARNING', resolvedAmount: '6000.00' },
        { code: 'OLD_BONUS', displayName: 'Old Bonus', type: 'EARNING', resolvedAmount: '4000.00' },
      ],
      [
        { code: 'BASIC', displayName: 'Basic', type: 'EARNING', resolvedAmount: '18000.00' },
        { code: 'HRA', displayName: 'HRA', type: 'EARNING', resolvedAmount: '7200.00' },
        { code: 'CONVEYANCE', displayName: 'Conveyance', type: 'EARNING', resolvedAmount: '4800.00' },
      ]
    )
    expect(revised.isInitialSetup).toBe(false)
    expect(revised.existingMonthlyGross).toBe('25000.00')
    expect(revised.proposedMonthlyGross).toBe('30000.00')
    expect(revised.monthlyDifference).toBe('5000.00')
    expect(revised.annualizedDifference).toBe('60000.00')
    expect(revised.incrementPercentage).toBe('20.00')
    expect(revised.additions.map((a) => a.code)).toEqual(['CONVEYANCE'])
    expect(revised.removals.map((r) => r.code)).toEqual(['OLD_BONUS'])
    expect(revised.changes.map((c) => c.code)).toEqual(['BASIC', 'HRA'])
  })

  it('copies component metadata only with zero monetary or rate leakage', () => {
    const copied = copyComponentStructureOnly([
      { code: 'BASIC', displayName: 'Basic', type: 'EARNING', calculationType: 'FIXED_AMOUNT', isTaxable: true },
      { code: 'HRA', displayName: 'HRA', type: 'EARNING', calculationType: 'PERCENTAGE', isTaxable: true },
      { code: 'PF', displayName: 'PF', type: 'DEDUCTION', calculationType: 'FIXED_AMOUNT', isTaxable: false },
    ])

    expect(copied).toEqual([
      { code: 'BASIC', displayName: 'Basic', type: 'EARNING', calculationType: 'FIXED_AMOUNT', isTaxable: true },
      { code: 'HRA', displayName: 'HRA', type: 'EARNING', calculationType: 'PERCENTAGE', isTaxable: true },
    ])
    expect(JSON.stringify(copied)).not.toMatch(/"(amount|fixedAmount|percentageValue|percentageBasis|resolvedAmount|employeeId)"/i)
  })

  it('derives SCHEDULED, ACTIVE, and SUPERSEDED lifecycle states from effective dates', () => {
    const asOf = new Date('2026-12-19T00:00:00.000Z')
    expect(
      deriveSalaryStructureLifecycleState({ effectiveFrom: '2027-01-01T00:00:00.000Z', effectiveTo: null }, asOf)
    ).toBe('SCHEDULED')
    expect(
      deriveSalaryStructureLifecycleState({ effectiveFrom: '2026-12-01T00:00:00.000Z', effectiveTo: null }, asOf)
    ).toBe('ACTIVE')
    expect(
      deriveSalaryStructureLifecycleState(
        { effectiveFrom: '2026-01-01T00:00:00.000Z', effectiveTo: '2026-11-30T23:59:59.999Z' },
        asOf
      )
    ).toBe('SUPERSEDED')
  })

  it('validates month-start future effective dates for revisions', () => {
    const now = new Date('2026-12-19T00:00:00.000Z')
    expect(isMonthStartDateKey('2027-01-01')).toBe(true)
    expect(isMonthStartDateKey('2027-01-15')).toBe(false)
    expect(isFuturePayrollMonthStart('2027-01-01', now)).toBe(true)
    expect(isFuturePayrollMonthStart('2026-12-01', now)).toBe(false)
  })
})

describe('multi-company salary resolution isolation', () => {
  it('excludes Company A structure from Company B payroll calculation', () => {
    const emp = {
      id: 'emp_argon',
      baseSalary: '0.00',
      salaryStructures: [
        {
          id: 'ss_comp_a',
          companyId: 'comp_a',
          sourceProposalId: 'prop_a',
          effectiveFrom: '2026-01-01T00:00:00.000Z',
          effectiveTo: null,
          components: [
            { name: 'BASIC', type: 'EARNING', amount: '20000.00' },
            { name: 'HRA', type: 'EARNING', amount: '8000.00' },
          ],
        },
      ],
      salaryRevisions: [],
    }

    const compAResolved = resolveStructure(emp, 12, 2026, { companyId: 'comp_a' })
    expect(compAResolved.gross.toFixed(2)).toBe('28000.00')
    expect(compAResolved.isSynthesized).toBe(false)
    expect(compAResolved.isCompanyScoped).toBe(true)

    const compBResolved = resolveStructure(emp, 12, 2026, { companyId: 'comp_b' })
    expect(compBResolved.gross.toFixed(2)).toBe('0.00')
    expect(compBResolved.isSynthesized).toBe(true)
  })

  it('prevents legacy EmployeeSalaryRevision from silently overriding approved modern structures', () => {
    const emp = {
      id: 'emp_neon',
      baseSalary: '10000.00',
      salaryStructures: [
        {
          id: 'ss_modern',
          companyId: 'comp_a',
          sourceProposalId: 'prop_modern',
          effectiveFrom: '2026-01-01T00:00:00.000Z',
          effectiveTo: null,
          components: [
            { name: 'BASIC', type: 'EARNING', amount: '15000.00' },
            { name: 'HRA', type: 'EARNING', amount: '6000.00' },
          ],
        },
      ],
      salaryRevisions: [
        {
          previousBase: '10000.00',
          newBase: '50000.00',
          effectiveFrom: '2026-06-01T00:00:00.000Z',
        },
      ],
    }

    const resolved = resolveStructure(emp, 12, 2026, { companyId: 'comp_a' })
    expect(resolved.gross.toFixed(2)).toBe('21000.00')
    expect(resolved.basic.toFixed(2)).toBe('15000.00')
    expect(resolved.revisionSupersedesStructure).toBe(false)
    expect(resolved.isSynthesized).toBe(false)
  })

  it('flags ambiguous overlapping structures for the same company', () => {
    const emp = {
      id: 'emp_xenon',
      salaryStructures: [
        {
          id: 'ss_1',
          companyId: 'comp_a',
          effectiveFrom: '2026-01-01T00:00:00.000Z',
          effectiveTo: null,
          components: [{ name: 'BASIC', type: 'EARNING', amount: '15000.00' }],
        },
        {
          id: 'ss_2',
          companyId: 'comp_a',
          effectiveFrom: '2026-06-01T00:00:00.000Z',
          effectiveTo: null,
          components: [{ name: 'BASIC', type: 'EARNING', amount: '18000.00' }],
        },
      ],
    }

    const resolved = resolveStructure(emp, 12, 2026, { companyId: 'comp_a' })
    expect(resolved.hasAmbiguousOverlap).toBe(true)
  })

  it('blocks unscoped legacy SalaryStructure on shared multi-company employees and allows single-company legacy', () => {
    const sharedEmp = {
      id: 'emp_krypton',
      assignments: [{ companyId: 'comp_a' }, { companyId: 'comp_b' }],
      salaryStructures: [
        {
          id: 'ss_legacy_shared',
          companyId: null,
          effectiveFrom: '2026-01-01T00:00:00.000Z',
          effectiveTo: null,
          components: [{ name: 'BASIC', type: 'EARNING', amount: '15000.00' }],
        },
      ],
    }

    const sharedResolved = resolveStructure(sharedEmp, 12, 2026, { companyId: 'comp_a' })
    expect(sharedResolved.hasAmbiguousLegacyOwnership).toBe(true)

    const singleEmp = {
      ...sharedEmp,
      id: 'emp_radon',
      assignments: [{ companyId: 'comp_a' }],
    }
    const singleResolved = resolveStructure(singleEmp, 12, 2026, { companyId: 'comp_a' })
    expect(singleResolved.hasAmbiguousLegacyOwnership).toBe(false)
    expect(singleResolved.gross.toFixed(2)).toBe('15000.00')
  })
})

describe('attendance regularisation date-keyed policy consistency', () => {
  const makeVersion = (effectiveFrom: string, windowDays: number) => ({
    id: `v_${effectiveFrom}`,
    companyId: 'comp_a',
    workingDaysBasis: 'FIXED_30',
    lopDeductionMode: 'BASIC',
    lopDivisor: null,
    otMultiplier: new Prisma.Decimal('0.00'),
    payrollCutoffDay: 31,
    regularisationWindowDays: windowDays,
    currency: 'INR',
    timezone: 'Asia/Kolkata',
    effectiveFrom: new Date(`${effectiveFrom}T00:00:00.000Z`),
    changeReason: 'Test policy',
    createdById: null,
    createdAt: new Date(`${effectiveFrom}T00:00:00.000Z`),
  })

  it('allows previous-month 30d window when current month is 7d', () => {
    const now = new Date('2026-12-05T06:00:00.000Z')
    const result = computeEligibleRegularisationWindow(
      [makeVersion('2026-11-01', 30), makeVersion('2026-12-01', 7)],
      null,
      now,
      'Asia/Kolkata'
    )
    expect(result.currentMonthWindowDays).toBe(7)
    expect(result.previousMonthWindowDays).toBe(30)
    expect(result.hasDifferentPreviousWindow).toBe(true)
    // 2026-12-05 minus 30 days = 2026-11-05 (which IS in November's 30-day window!)
    expect(result.earliestAllowedDateKey).toBe('2026-11-05')
  })

  it('respects reverse configuration (previous month 7d, current month 30d)', () => {
    const now = new Date('2026-12-05T06:00:00.000Z')
    const result = computeEligibleRegularisationWindow(
      [makeVersion('2026-11-01', 7), makeVersion('2026-12-01', 30)],
      null,
      now,
      'Asia/Kolkata'
    )
    expect(result.currentMonthWindowDays).toBe(30)
    expect(result.previousMonthWindowDays).toBe(7)
    expect(result.hasDifferentPreviousWindow).toBe(true)
    // 2026-12-05 minus 7 days = 2026-11-28 (earlier Nov dates are outside Nov's 7d window!)
    expect(result.earliestAllowedDateKey).toBe('2026-11-28')
  })
})
