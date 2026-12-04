import { describe, it, expect } from 'vitest'
import {
  fullAndFinalCaseCreateSchema,
  fullAndFinalLineItemCreateSchema,
  fullAndFinalOverlapReviewSchema,
  fullAndFinalStatusUpdateSchema,
} from '@/lib/validation'
import { FULL_AND_FINAL_REASON_MIN } from '@/lib/constants'

describe('Full and Final validation', () => {
  it('accepts a valid case with a real calendar exit date', () => {
    const parsed = fullAndFinalCaseCreateSchema.parse({
      employeeId: 'emp_1',
      companyId: 'comp_1',
      exitDate: '2026-12-15',
    })
    expect(parsed.exitDate).toBe('2026-12-15')
  })

  it('rejects malformed or impossible exit dates', () => {
    expect(() =>
      fullAndFinalCaseCreateSchema.parse({ employeeId: 'emp_1', exitDate: '15-12-2026' })
    ).toThrow('exitDate must be in YYYY-MM-DD format')
    expect(() =>
      fullAndFinalCaseCreateSchema.parse({ employeeId: 'emp_1', exitDate: '2026-02-30' })
    ).toThrow('exitDate is not a valid calendar date')
  })

  it('accepts a manual component with explicit direction, Decimal amount and reason', () => {
    const parsed = fullAndFinalLineItemCreateSchema.parse({
      type: 'ADDITION',
      category: 'LEAVE_ENCASHMENT',
      label: 'Unused leave',
      amount: '1250.75',
      reason: 'Unused earned leave encashed as approved by HR',
    })
    expect(parsed.amount.toString()).toBe('1250.75')
  })

  it('rejects zero, negative, over-precise and oversized amounts', () => {
    const base = {
      type: 'ADDITION',
      category: 'BONUS',
      label: 'Bonus',
      reason: 'One-time settlement bonus approved in writing',
    }
    for (const amount of ['0', '-5.00', '1.234', '1000000000000.00']) {
      expect(() => fullAndFinalLineItemCreateSchema.parse({ ...base, amount })).toThrow()
    }
  })

  it('requires the reason minimum and rejects extra fields', () => {
    const base = {
      type: 'DEDUCTION',
      category: 'LOAN_RECOVERY',
      label: 'Loan',
      amount: '100.00',
      reason: 'x'.repeat(FULL_AND_FINAL_REASON_MIN - 1),
    }
    expect(() => fullAndFinalLineItemCreateSchema.parse(base)).toThrow(
      `Reason must be at least ${FULL_AND_FINAL_REASON_MIN} characters`
    )
    expect(() =>
      fullAndFinalLineItemCreateSchema.parse({
        ...base,
        reason: 'x'.repeat(FULL_AND_FINAL_REASON_MIN),
        autoCalculate: true,
      })
    ).toThrow()
  })

  it('requires a substantive overlap review note', () => {
    expect(() => fullAndFinalOverlapReviewSchema.parse({ note: 'ok' })).toThrow(
      `Review note must be at least ${FULL_AND_FINAL_REASON_MIN} characters`
    )
    expect(() =>
      fullAndFinalOverlapReviewSchema.parse({
        note: 'Payroll run already paid the exit month salary',
      })
    ).not.toThrow()
  })

  it('validates status updates', () => {
    expect(fullAndFinalStatusUpdateSchema.parse({ status: 'PREPARED' }).status).toBe('PREPARED')
    expect(() => fullAndFinalStatusUpdateSchema.parse({ status: 'SETTLED' })).toThrow()
  })
})
