import { describe, it, expect } from 'vitest'
import { checkPageAccess } from '@/lib/page-guard'

describe('salary structures page access guard', () => {
  it('allows SUPER_ADMIN and COMPANY_ADMIN to access /settings/payroll/salary-structures', () => {
    expect(checkPageAccess('SUPER_ADMIN', '/settings/payroll/salary-structures')).toBeNull()
    expect(checkPageAccess('COMPANY_ADMIN', '/settings/payroll/salary-structures')).toBeNull()
  })

  it('denies HR and EMPLOYEE access to /settings/payroll/salary-structures', () => {
    expect(checkPageAccess('HR', '/settings/payroll/salary-structures')).toBe('/dashboard')
    expect(checkPageAccess('EMPLOYEE', '/settings/payroll/salary-structures')).toBe('/dashboard')
  })
})
