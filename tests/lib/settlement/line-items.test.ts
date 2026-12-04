import { describe, it, expect } from 'vitest'
import {
  assertLineItemDirection,
  directionForCategory,
  isFullAndFinalLineCategory,
} from '@/lib/settlement/line-items'

describe('Full and Final manual line item direction', () => {
  it('pins recovery categories to DEDUCTION and earnings to ADDITION', () => {
    expect(directionForCategory('LEAVE_ENCASHMENT')).toBe('ADDITION')
    expect(directionForCategory('GRATUITY')).toBe('ADDITION')
    expect(directionForCategory('BONUS')).toBe('ADDITION')
    expect(directionForCategory('NOTICE_PERIOD_RECOVERY')).toBe('DEDUCTION')
    expect(directionForCategory('ASSET_RECOVERY')).toBe('DEDUCTION')
    expect(directionForCategory('LOAN_RECOVERY')).toBe('DEDUCTION')
    expect(directionForCategory('OTHER')).toBeNull()
  })

  it('accepts matching directions and rejects mismatches', () => {
    expect(() => assertLineItemDirection('LEAVE_ENCASHMENT', 'ADDITION')).not.toThrow()
    expect(() => assertLineItemDirection('LOAN_RECOVERY', 'DEDUCTION')).not.toThrow()
    expect(() => assertLineItemDirection('OTHER', 'ADDITION')).not.toThrow()
    expect(() => assertLineItemDirection('OTHER', 'DEDUCTION')).not.toThrow()

    expect(() => assertLineItemDirection('LEAVE_ENCASHMENT', 'DEDUCTION')).toThrow(
      'Category LEAVE_ENCASHMENT must use type ADDITION'
    )
    expect(() => assertLineItemDirection('LOAN_RECOVERY', 'ADDITION')).toThrow(
      'Category LOAN_RECOVERY must use type DEDUCTION'
    )
  })

  it('rejects unknown categories and types', () => {
    expect(() => assertLineItemDirection('SALARY', 'ADDITION')).toThrow(
      'Unknown full and final line item category: SALARY'
    )
    expect(() => assertLineItemDirection('OTHER', 'CREDIT')).toThrow(
      'Unknown full and final line item type: CREDIT'
    )
    expect(isFullAndFinalLineCategory('BONUS')).toBe(true)
    expect(isFullAndFinalLineCategory('SALARY')).toBe(false)
  })
})
