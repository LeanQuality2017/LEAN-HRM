import { describe, it, expect } from 'vitest'
import {
  HIDDEN_SALARY_AUDIT_ENTITIES,
  isHiddenSalaryAuditAction,
} from '@/lib/payroll/salary-visibility'

describe('Full and Final audit visibility', () => {
  it('hides full and final audit actions from non-salary readers', () => {
    expect(isHiddenSalaryAuditAction('FULL_AND_FINAL_CASE_CREATE')).toBe(true)
    expect(isHiddenSalaryAuditAction('FULL_AND_FINAL_APPROVE')).toBe(true)
    expect(isHiddenSalaryAuditAction('FULL_AND_FINAL_PAY')).toBe(true)
  })

  it('keeps unrelated and already-visible actions unchanged', () => {
    expect(isHiddenSalaryAuditAction('FEE_VOID')).toBe(false)
    expect(isHiddenSalaryAuditAction('DOCUMENT_DOWNLOAD')).toBe(false)
    expect(isHiddenSalaryAuditAction('PAYROLL_LOCK')).toBe(true)
  })

  it('hides full and final entities from non-salary readers', () => {
    expect(HIDDEN_SALARY_AUDIT_ENTITIES).toContain('FullAndFinalCase')
    expect(HIDDEN_SALARY_AUDIT_ENTITIES).toContain('FullAndFinalLineItem')
  })
})
