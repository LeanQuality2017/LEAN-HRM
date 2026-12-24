import { describe, expect, it } from 'vitest'
import {
  exitCreateSchema,
  hasOverlappingCompanyIds,
  isExitClearanceComplete,
  isFutureExitDate,
  probationDecisionSchema,
  probationRecommendationSchema,
  rejoinEmployeeSchema,
  resignationActionSchema,
  resignationSubmitSchema,
} from '@/lib/employees/lifecycle-policy'

describe('E07 Employee Lifecycle pure policy', () => {
  it('validates probation recommendation and requires dates per type', () => {
    expect(
      probationRecommendationSchema.safeParse({
        requestType: 'EXTENSION',
        effectiveDate: '2026-12-21',
        reason: 'Needs additional ramp-up time',
      }).success
    ).toBe(false)

    expect(
      probationRecommendationSchema.safeParse({
        requestType: 'EXTENSION',
        proposedEndDate: '2027-02-28',
        effectiveDate: '2026-12-21',
        reason: 'Needs additional ramp-up time',
      }).success
    ).toBe(true)

    expect(
      probationRecommendationSchema.safeParse({
        requestType: 'CONFIRMATION',
        effectiveDate: '2026-12-21',
        reason: 'Performance meets expectations',
      }).success
    ).toBe(false)

    expect(
      probationRecommendationSchema.safeParse({
        requestType: 'CONFIRMATION',
        proposedConfirmedAt: '2026-12-21',
        effectiveDate: '2026-12-21',
        reason: 'Performance meets expectations',
      }).success
    ).toBe(true)
  })

  it('requires mandatory reason when rejecting probation or resignation', () => {
    expect(probationDecisionSchema.safeParse({ decision: 'REJECT' }).success).toBe(false)
    expect(
      probationDecisionSchema.safeParse({
        decision: 'REJECT',
        decisionReason: 'Incomplete evaluation feedback',
      }).success
    ).toBe(true)
    expect(
      resignationActionSchema.safeParse({ action: 'SA_REJECT', decisionReason: 'no' }).success
    ).toBe(false)
    expect(
      resignationActionSchema.safeParse({
        action: 'SA_REJECT',
        decisionReason: 'Retaining pending transition plan',
      }).success
    ).toBe(true)
  })

  it('accepts flexible notice periods and rejects inverted resignation dates', () => {
    expect(
      resignationSubmitSchema.safeParse({
        companyIds: ['c1', 'c1'],
        resignationDate: '2026-12-21',
        proposedLastWorkingDate: '2026-12-28',
        noticePeriodDays: 7,
        reason: 'Relocating to another city',
      }).success
    ).toBe(true)

    expect(
      resignationSubmitSchema.safeParse({
        companyIds: ['c1'],
        resignationDate: '2026-12-21',
        proposedLastWorkingDate: '2026-12-10',
        noticePeriodDays: 0,
        reason: 'Relocating to another city',
      }).success
    ).toBe(false)
  })

  it('detects overlapping active resignation companies', () => {
    expect(
      hasOverlappingCompanyIds(['c1', 'c2'], [{ companyIds: ['c2', 'c3'] }])
    ).toEqual(['c2'])
    expect(
      hasOverlappingCompanyIds(['c1'], [{ companyIds: ['c2', 'c3'] }])
    ).toEqual([])
  })

  it('evaluates clearance completion with optional exit interview', () => {
    expect(
      isExitClearanceComplete({
        workHandoverDone: true,
        assetReturnDone: true,
        hrClearanceDone: true,
        accountsClearanceDone: true,
        itClearanceDone: false,
      })
    ).toBe(false)

    expect(
      isExitClearanceComplete({
        workHandoverDone: true,
        assetReturnDone: true,
        hrClearanceDone: true,
        accountsClearanceDone: true,
        itClearanceDone: true,
      })
    ).toBe(true)
  })

  it('validates future exit check, exit types, and rejoin code normalization', () => {
    expect(isFutureExitDate('2026-12-22', '2026-12-21')).toBe(true)
    expect(isFutureExitDate('2026-12-21', '2026-12-21')).toBe(false)
    expect(
      exitCreateSchema.safeParse({
        exitType: 'TERMINATION',
        companyIds: ['c1'],
        effectiveDate: '2026-12-21',
        reason: 'Policy violation documented',
      }).success
    ).toBe(true)

    const parsed = rejoinEmployeeSchema.safeParse({
      newEmployeeCode: ' emp-2027-01 ',
      companyId: 'c1',
      designation: 'Senior Analyst',
      joinedAt: '2027-01-10',
      name: 'Riya Patel',
      email: 'Riya.Rejoin@Example.com',
      reason: 'Rehired for new project',
    })
    expect(parsed.success).toBe(true)
    if (parsed.success) {
      expect(parsed.data.newEmployeeCode).toBe('EMP-2027-01')
      expect(parsed.data.email).toBe('riya.rejoin@example.com')
    }
  })
})
