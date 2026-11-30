import { describe, it, expect } from 'vitest'
import { redactAuditMetaForReader } from '@/lib/audit'

describe('HR fee audit amount visibility', () => {
  const feeMeta = JSON.stringify({ amount: '5000.00', actorId: 'u1', invoiceNo: 'SK/2026-27/000001' })
  const salaryMeta = JSON.stringify({ amount: '90000.00', previousBase: '80000.00', actorId: 'u1' })

  it('lets HR see FEE_* amounts on FeePayment only', () => {
    const visible = redactAuditMetaForReader(feeMeta, {
      action: 'FEE_CREATE',
      entity: 'FeePayment',
      canSeeSalary: false,
    })
    expect(String(visible)).toContain('5000.00')
  })

  it('still redacts salary amount keys for HR', () => {
    const redacted = redactAuditMetaForReader(salaryMeta, {
      action: 'EMPLOYEE_SALARY_UPDATE',
      entity: 'Employee',
      canSeeSalary: false,
    })
    expect(String(redacted)).not.toContain('90000.00')
    expect(String(redacted)).not.toContain('80000.00')
  })
})
