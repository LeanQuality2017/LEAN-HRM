import { describe, expect, it } from 'vitest'
import { ROLE_LABELS, STAFF_ROLES } from '@/lib/constants'
import { roleEnum } from '@/lib/validation'
import { checkPageAccess } from '@/lib/page-guard'

describe('Company admin role consolidation', () => {
  it('rejects the retired login role and excludes it from assignment', () => {
    expect(roleEnum.safeParse('MANAGER').success).toBe(false)
    expect(STAFF_ROLES).not.toContain('MANAGER')
    expect(ROLE_LABELS).not.toHaveProperty('MANAGER')
    expect(checkPageAccess('MANAGER', '/dashboard')).toBe('/login')
  })

  it('retains scoped administration without super-admin account control', () => {
    expect(roleEnum.parse('COMPANY_ADMIN')).toBe('COMPANY_ADMIN')
    expect(checkPageAccess('COMPANY_ADMIN', '/employees')).toBeNull()
    expect(checkPageAccess('COMPANY_ADMIN', '/accounts')).toBe('/dashboard')
  })
})
