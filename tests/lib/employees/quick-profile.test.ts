import { describe, it, expect } from 'vitest'
import {
  EMPLOYEE_QUICK_PROFILE_SELECT,
  serializeEmployeeQuickProfile,
  type EmployeeQuickProfileRecord,
} from '@/lib/employees/quick-profile'

const sampleRecord: EmployeeQuickProfileRecord = {
  id: 'emp_1',
  employeeCode: 'LQS-001',
  designation: 'Senior Engineer',
  status: 'ACTIVE',
  joinedAt: new Date('2024-06-01T00:00:00.000Z'),
  exitDate: null,
  user: {
    name: 'Test Employee',
    email: 'test@example.com',
    phone: '9990001111',
  },
  manager: {
    employeeCode: 'LQS-MGR',
    user: {
      name: 'Test Manager',
    },
    assignments: [{ companyId: 'comp_a' }],
  },
  assignments: [
    {
      id: 'asg_1',
      companyId: 'comp_a',
      isPrimary: true,
      designation: 'Lead Co A',
      company: { code: 'LQS', name: 'LeanQuality Solutions' },
    },
    {
      id: 'asg_2',
      companyId: 'comp_b',
      isPrimary: false,
      designation: 'Consultant Co B',
      company: { code: 'LKE', name: 'Lean K Services' },
    },
  ],
}

describe('serializeEmployeeQuickProfile', () => {
  it('selects only allowlisted non-sensitive fields in EMPLOYEE_QUICK_PROFILE_SELECT', () => {
    const userSelect = EMPLOYEE_QUICK_PROFILE_SELECT.user.select
    expect(Object.keys(userSelect).sort()).toEqual(['email', 'name', 'phone'])
    expect('baseSalary' in EMPLOYEE_QUICK_PROFILE_SELECT).toBe(false)
    expect('statutoryProfile' in EMPLOYEE_QUICK_PROFILE_SELECT).toBe(false)
  })

  it('returns all assignments for SUPER_ADMIN (null scope)', () => {
    const profile = serializeEmployeeQuickProfile(sampleRecord, null)
    expect(profile).not.toBeNull()
    expect(profile?.assignments.map((a) => a.companyId)).toEqual(['comp_a', 'comp_b'])
  })

  it('filters assignments to authorized companies for HR / COMPANY_ADMIN', () => {
    const profile = serializeEmployeeQuickProfile(sampleRecord, ['comp_a'])
    expect(profile).not.toBeNull()
    expect(profile?.assignments).toHaveLength(1)
    expect(profile?.assignments[0].companyId).toBe('comp_a')
  })

  it('returns null when caller has empty scope or no matching company assignment', () => {
    expect(serializeEmployeeQuickProfile(sampleRecord, [])).toBeNull()
    expect(serializeEmployeeQuickProfile(sampleRecord, ['comp_c'])).toBeNull()
  })

  it('hides manager details when manager has no assignment in caller scope', () => {
    const profile = serializeEmployeeQuickProfile(sampleRecord, ['comp_b'])
    expect(profile).not.toBeNull()
    expect(profile?.manager).toBeNull()
  })
})
