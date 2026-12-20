import { describe, it, expect } from 'vitest'
import { Prisma } from '@prisma/client'
import {
  APPROVED_PAYROLL_POLICY_TARGETS,
  evaluatePayrollReadiness,
  type ReadinessCompanyInput,
  type ReadinessPayRuleInput,
  type ReadinessEmployeeInput,
} from '@/lib/payroll/readiness'

const AS_OF = new Date('2026-12-19T00:00:00.000Z')

const COMPANY_LQS: ReadinessCompanyInput = {
  id: 'comp_lqs',
  code: 'LQS',
  name: 'LeanQuality Solutions India Pvt. Ltd.',
  type: 'NORMAL',
  timezone: 'Asia/Kolkata',
  isActive: true,
}

const VALID_PAY_RULE: ReadinessPayRuleInput = {
  workingDaysBasis: 'FIXED_30',
  lopDeductionMode: 'BASIC',
  lopDivisor: null,
  otMultiplier: new Prisma.Decimal('0.00'),
  payrollCutoffDay: 31,
  currency: 'INR',
  timezone: 'Asia/Kolkata',
  regularisationWindowDays: 7,
}

function makeValidEmployee(): ReadinessEmployeeInput {
  return {
    salaryStructures: [
      {
        effectiveFrom: new Date('2026-01-01T00:00:00.000Z'),
        effectiveTo: null,
        components: [
          { name: 'BASIC', type: 'EARNING', amount: new Prisma.Decimal('20000.00') },
          { name: 'HRA', type: 'EARNING', amount: new Prisma.Decimal('8000.00') },
        ],
      },
    ],
    salaryRevisions: [],
    statutoryProfile: {
      tdsRegime: 'NEW',
      ptState: 'TN',
      pfApplicable: true,
      esiApplicable: false,
    },
  }
}

describe('evaluatePayrollReadiness (Phase 08B.4B)', () => {
  it('1. reports NOT_CONFIGURED with null stored values when no CompanyPayRule exists', () => {
    const report = evaluatePayrollReadiness({
      company: COMPANY_LQS,
      payRule: null,
      activeEmployees: [makeValidEmployee()],
      runStatusCounts: [],
      asOf: AS_OF,
      operationalPayrollEnabled: false,
    })

    expect(report.configurationState).toBe('NOT_CONFIGURED')
    expect(report.overallStatus).toBe('NOT_CONFIGURED')
    expect(report.policy.payRuleExists).toBe(false)
    expect(report.policy.stored).toBeNull()
    expect(report.policy.target).toEqual(APPROVED_PAYROLL_POLICY_TARGETS)
    expect(report.policy.fieldChecks.every((f) => f.storedValue === null && f.state === 'NOT_CONFIGURED')).toBe(true)
    expect(report.activationRequirements.some((r) => r.code === 'MISSING_PAY_RULE' && r.severity === 'blocker')).toBe(true)
    expect(report.operationalPayrollEnabled).toBe(false)
  })

  it('2. reports CONFIGURED and READY for valid FIXED_30 + BASIC + 0.00 OT configuration', () => {
    const report = evaluatePayrollReadiness({
      company: COMPANY_LQS,
      payRule: VALID_PAY_RULE,
      activeEmployees: [makeValidEmployee(), makeValidEmployee()],
      runStatusCounts: [],
      asOf: AS_OF,
    })

    expect(report.configurationState).toBe('CONFIGURED')
    expect(report.overallStatus).toBe('READY')
    expect(report.policy.stored?.effectiveLopDivisor).toBe('30')
    expect(report.policy.stored?.otMultiplier).toBe('0.00')
    expect(report.salary.activeEmployees).toBe(2)
    expect(report.salary.validBasicStructure).toBe(2)
    expect(report.salary.missingSalaryStructure).toBe(0)
    expect(report.salary.missingBasicComponent).toBe(0)
    expect(report.salary.duplicateBasicComponents).toBe(0)
    expect(report.statutory.withStatutoryProfile).toBe(2)
    expect(report.statutory.missingStatutoryProfile).toBe(0)
    expect(report.statutory.missingTdsRegime).toBe(0)
    expect(report.activationRequirements).toHaveLength(0)
  })

  it('3. flags unexpected non-zero OT multiplier for review', () => {
    const report = evaluatePayrollReadiness({
      company: COMPANY_LQS,
      payRule: {
        ...VALID_PAY_RULE,
        otMultiplier: new Prisma.Decimal('1.50'),
      },
      activeEmployees: [makeValidEmployee()],
      runStatusCounts: [],
      asOf: AS_OF,
    })

    expect(report.configurationState).toBe('REQUIRES_REVIEW')
    expect(report.overallStatus).toBe('REQUIRES_REVIEW')
    const otCheck = report.policy.fieldChecks.find((c) => c.field === 'otPayment')
    expect(otCheck?.state).toBe('REQUIRES_REVIEW')
    expect(otCheck?.storedValue).toBe('Enabled (1.50x)')
    expect(report.activationRequirements.some((r) => r.code === 'OVERTIME_MULTIPLIER_NON_ZERO')).toBe(true)
  })

  it('4. flags non-approved workingDaysBasis and lopDeductionMode as REQUIRES_REVIEW', () => {
    const report = evaluatePayrollReadiness({
      company: COMPANY_LQS,
      payRule: {
        ...VALID_PAY_RULE,
        workingDaysBasis: 'CALENDAR',
        lopDeductionMode: 'GROSS',
      },
      activeEmployees: [makeValidEmployee()],
      runStatusCounts: [],
      asOf: AS_OF,
    })

    expect(report.configurationState).toBe('REQUIRES_REVIEW')
    expect(report.policy.stored?.effectiveLopDivisor).toBe('CALENDAR')
    expect(report.activationRequirements.some((r) => r.code === 'POLICY_WORKING_DAYS_MISMATCH')).toBe(true)
    expect(report.activationRequirements.some((r) => r.code === 'POLICY_LOP_MODE_MISMATCH')).toBe(true)
  })

  it('5. counts missing salary structure, missing BASIC, duplicate BASIC, and invalid configs', () => {
    const missingStruct: ReadinessEmployeeInput = {
      salaryStructures: [],
      salaryRevisions: [],
      statutoryProfile: makeValidEmployee().statutoryProfile,
    }
    const missingBasic: ReadinessEmployeeInput = {
      salaryStructures: [
        {
          effectiveFrom: new Date('2026-01-01T00:00:00.000Z'),
          effectiveTo: null,
          components: [{ name: 'HRA', type: 'EARNING', amount: new Prisma.Decimal('10000.00') }],
        },
      ],
      salaryRevisions: [],
      statutoryProfile: makeValidEmployee().statutoryProfile,
    }
    const duplicateBasic: ReadinessEmployeeInput = {
      salaryStructures: [
        {
          effectiveFrom: new Date('2026-01-01T00:00:00.000Z'),
          effectiveTo: null,
          components: [
            { name: 'BASIC', type: 'EARNING', amount: new Prisma.Decimal('10000.00') },
            { name: 'basic', type: 'EARNING', amount: new Prisma.Decimal('5000.00') },
          ],
        },
      ],
      salaryRevisions: [],
      statutoryProfile: makeValidEmployee().statutoryProfile,
    }
    const revisionConflict: ReadinessEmployeeInput = {
      salaryStructures: [
        {
          effectiveFrom: new Date('2026-01-01T00:00:00.000Z'),
          effectiveTo: null,
          components: [{ name: 'BASIC', type: 'EARNING', amount: new Prisma.Decimal('15000.00') }],
        },
      ],
      salaryRevisions: [{ effectiveFrom: new Date('2026-06-01T00:00:00.000Z') }],
      statutoryProfile: makeValidEmployee().statutoryProfile,
    }

    const report = evaluatePayrollReadiness({
      company: COMPANY_LQS,
      payRule: VALID_PAY_RULE,
      activeEmployees: [missingStruct, missingBasic, duplicateBasic, revisionConflict],
      runStatusCounts: [],
      asOf: AS_OF,
    })

    expect(report.overallStatus).toBe('MISSING_PREREQUISITES')
    expect(report.salary.activeEmployees).toBe(4)
    expect(report.salary.missingSalaryStructure).toBe(1)
    expect(report.salary.withEffectiveStructure).toBe(3)
    expect(report.salary.missingBasicComponent).toBe(1)
    expect(report.salary.duplicateBasicComponents).toBe(1)
    expect(report.salary.validBasicStructure).toBe(1)
    expect(report.salary.invalidSalaryConfiguration).toBe(1)
    expect(report.salary.salaryRevisionConflicts).toBe(1)
  })

  it('6. counts missing statutory profile and missing TDS regime accurately', () => {
    const missingProfile: ReadinessEmployeeInput = {
      ...makeValidEmployee(),
      statutoryProfile: null,
    }
    const missingTds: ReadinessEmployeeInput = {
      ...makeValidEmployee(),
      statutoryProfile: {
        tdsRegime: '',
        ptState: 'TN',
        pfApplicable: true,
        esiApplicable: false,
      },
    }
    const badPt: ReadinessEmployeeInput = {
      ...makeValidEmployee(),
      statutoryProfile: {
        tdsRegime: 'OLD',
        ptState: 'XX',
        pfApplicable: true,
        esiApplicable: false,
      },
    }

    const report = evaluatePayrollReadiness({
      company: COMPANY_LQS,
      payRule: VALID_PAY_RULE,
      activeEmployees: [missingProfile, missingTds, badPt],
      runStatusCounts: [],
      asOf: AS_OF,
    })

    expect(report.statutory.withStatutoryProfile).toBe(2)
    expect(report.statutory.missingStatutoryProfile).toBe(1)
    expect(report.statutory.missingTdsRegime).toBe(1)
    expect(report.statutory.invalidOrIncompleteConfig).toBe(2)
    expect(report.activationRequirements.some((r) => r.code === 'MISSING_STATUTORY_PROFILES' && r.count === 1)).toBe(true)
    expect(report.activationRequirements.some((r) => r.code === 'MISSING_TDS_REGIME' && r.count === 1)).toBe(true)
  })

  it('7. handles zero active employees gracefully without READY false positive', () => {
    const report = evaluatePayrollReadiness({
      company: COMPANY_LQS,
      payRule: VALID_PAY_RULE,
      activeEmployees: [],
      runStatusCounts: [
        { status: 'DRAFT', count: 1 },
        { status: 'LOCKED', count: 2 },
        { status: 'PROCESSED', count: 3 },
        { status: 'PAID', count: 4 },
      ],
      asOf: AS_OF,
    })

    expect(report.overallStatus).toBe('MISSING_PREREQUISITES')
    expect(report.salary.activeEmployees).toBe(0)
    expect(report.history).toEqual({
      draftRuns: 1,
      lockedRuns: 2,
      processedRuns: 3,
      paidRuns: 4,
      totalRuns: 10,
    })
    expect(report.activationRequirements.some((r) => r.code === 'NO_ACTIVE_EMPLOYEES')).toBe(true)
  })
})
