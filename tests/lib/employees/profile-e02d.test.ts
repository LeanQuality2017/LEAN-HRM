import { describe, expect, it } from 'vitest'
import { calculateEmployeeProfileCompletion } from '@/lib/employees/profile-completion'
import {
  buildSectionBaseline,
  changedFieldKeys,
  getFieldAccess,
  serializeEmployeeProfile,
  snapshotsMatch,
  type EmployeeProfileRecord,
} from '@/lib/employees/profile-policy'

describe('E02D — calculateEmployeeProfileCompletion', () => {
  const fullProfile = {
    employeeCode: 'EMP001',
    firstName: 'Asha',
    lastName: 'Rao',
    dateOfBirth: '1995-04-12',
    gender: 'FEMALE',
    officialEmail: 'asha@example.com',
    primaryMobile: '+919876543210',
    permanentAddress: {
      line1: '12 Main St',
      city: 'Bengaluru',
      district: 'Bengaluru Urban',
      state: 'Karnataka',
      postalCode: '560001',
      country: 'India',
    },
    currentAddress: {
      line1: '12 Main St',
      city: 'Bengaluru',
      district: 'Bengaluru Urban',
      state: 'Karnataka',
      postalCode: '560001',
      country: 'India',
    },
    sameAsPermanent: true,
    emergencyContacts: [
      { name: 'Ravi Rao', relationship: 'Spouse', mobile: '+919876543211' },
    ],
  }

  it('returns 100% when all approved required fields are present (optional fields omitted)', () => {
    const res = calculateEmployeeProfileCompletion(fullProfile)
    expect(res.percentage).toBe(100)
    expect(res.isComplete).toBe(true)
    expect(res.missingFields).toHaveLength(0)
    expect(res.completedCount).toBe(res.totalCount)
  })

  it('counts sameAsPermanent as satisfying current address when permanent is complete', () => {
    const res = calculateEmployeeProfileCompletion({
      ...fullProfile,
      currentAddress: null,
      sameAsPermanent: true,
    })
    expect(res.percentage).toBe(100)
  })

  it('flags missing fields for legacy incomplete employee without throwing', () => {
    const res = calculateEmployeeProfileCompletion({
      employeeCode: 'LEG001',
      officialEmail: 'legacy@example.com',
    })
    expect(res.percentage).toBe(20) // 2 of 10
    expect(res.isComplete).toBe(false)
    expect(res.missingFields.map((m) => m.key)).toEqual([
      'firstName',
      'lastName',
      'dateOfBirth',
      'gender',
      'primaryMobile',
      'permanentAddress',
      'currentAddress',
      'emergencyContacts',
    ])
  })

  it('does not count invalid emergency contact entries as complete', () => {
    const res = calculateEmployeeProfileCompletion({
      ...fullProfile,
      emergencyContacts: [{ name: 'Ravi', relationship: '', mobile: '123' }],
    })
    expect(res.percentage).toBe(90)
    expect(res.missingFields).toEqual([
      { key: 'emergencyContacts', label: 'Emergency contact', section: 'emergency' },
    ])
  })
})

describe('E02D — profile-policy matrix & baseline helpers', () => {
  it('enforces the final owner-approved field access classification (E02D.1)', () => {
    expect(getFieldAccess('employeeCode')).toBe('PROTECTED')
    expect(getFieldAccess('officialEmail')).toBe('PROTECTED')
    expect(getFieldAccess('preferredName')).toBe('SELF_EDIT')
    expect(getFieldAccess('personalEmail')).toBe('SELF_EDIT')
    expect(getFieldAccess('alternatePhone')).toBe('SELF_EDIT')
    expect(getFieldAccess('emergencyContacts')).toBe('SELF_EDIT')
    expect(getFieldAccess('firstName')).toBe('APPROVAL_REQUIRED')
    expect(getFieldAccess('middleName')).toBe('APPROVAL_REQUIRED')
    expect(getFieldAccess('lastName')).toBe('APPROVAL_REQUIRED')
    expect(getFieldAccess('dateOfBirth')).toBe('APPROVAL_REQUIRED')
    expect(getFieldAccess('gender')).toBe('APPROVAL_REQUIRED')
    expect(getFieldAccess('maritalStatus')).toBe('APPROVAL_REQUIRED')
    expect(getFieldAccess('bloodGroup')).toBe('APPROVAL_REQUIRED')
    expect(getFieldAccess('primaryMobile')).toBe('APPROVAL_REQUIRED')
    expect(getFieldAccess('permanentAddress')).toBe('APPROVAL_REQUIRED')
    expect(getFieldAccess('currentAddress')).toBe('APPROVAL_REQUIRED')
  })

  it('excludes preferredName from PERSONAL approval baseline so direct edits are never overwritten', () => {
    const emp = {
      firstName: 'Asha',
      middleName: null,
      lastName: 'Rao',
      preferredName: 'Ash',
      dateOfBirth: new Date('1995-04-12T00:00:00.000Z'),
      gender: 'FEMALE',
      maritalStatus: null,
      bloodGroup: null,
      permanentAddress: null,
      currentAddress: null,
      sameAsPermanent: false,
      user: { phone: '+91 98765 43210' },
    }
    const personalBase = buildSectionBaseline('PERSONAL', emp)
    expect(personalBase).not.toHaveProperty('preferredName')
  })

  it('detects stale baselines and computes changed keys accurately', () => {
    const emp = {
      firstName: 'Asha',
      middleName: null,
      lastName: 'Rao',
      preferredName: null,
      dateOfBirth: new Date('1995-04-12T00:00:00.000Z'),
      gender: 'FEMALE',
      maritalStatus: null,
      bloodGroup: null,
      permanentAddress: null,
      currentAddress: null,
      sameAsPermanent: false,
      user: { phone: '+91 98765 43210' },
    }
    const base = buildSectionBaseline('CONTACT', emp)
    expect(base).toEqual({ primaryMobile: '+919876543210' })
    expect(snapshotsMatch(base, { primaryMobile: '+919876543210' })).toBe(true)
    expect(snapshotsMatch(base, { primaryMobile: '+919999999999' })).toBe(false)
    expect(changedFieldKeys(base, { primaryMobile: '+919999999999' })).toEqual(['primaryMobile'])
    expect(changedFieldKeys(base, { primaryMobile: '+919876543210' })).toEqual([])
  })

  it('filters out-of-scope company assignments and hides salary/secrets', () => {
    const rec: EmployeeProfileRecord = {
      id: 'emp-1',
      userId: 'usr-1',
      employeeCode: 'EMP001',
      designation: 'Engineer',
      status: 'ACTIVE',
      joinedAt: new Date('2025-01-01T00:00:00.000Z'),
      exitDate: null,
      firstName: 'Asha',
      middleName: null,
      lastName: 'Rao',
      preferredName: null,
      dateOfBirth: new Date('1995-04-12T00:00:00.000Z'),
      gender: 'FEMALE',
      maritalStatus: null,
      bloodGroup: null,
      personalEmail: 'asha.personal@example.com',
      alternatePhone: null,
      permanentAddress: null,
      currentAddress: null,
      sameAsPermanent: false,
      emergencyContacts: null,
      photoFileKey: 'secret-key.png',
      photoMime: 'image/png',
      createdAt: new Date('2025-01-01T00:00:00.000Z'),
      updatedAt: new Date('2025-01-01T00:00:00.000Z'),
      user: {
        id: 'usr-1',
        name: 'Asha Rao',
        email: 'asha@lqs.test',
        phone: '+919876543210',
        role: 'EMPLOYEE',
        isActive: true,
        createdAt: new Date('2025-01-01T00:00:00.000Z'),
      },
      manager: {
        id: 'mgr-1',
        employeeCode: 'MGR001',
        user: { name: 'Out of Scope Manager' },
        assignments: [{ companyId: 'co-2' }],
      },
      assignments: [
        {
          id: 'a-1',
          companyId: 'co-1',
          isPrimary: true,
          designation: 'Engineer',
          company: { id: 'co-1', code: 'LQS', name: 'LQS India' },
        },
        {
          id: 'a-2',
          companyId: 'co-2',
          isPrimary: false,
          designation: 'Lead',
          company: { id: 'co-2', code: 'LKE', name: 'LKE Services' },
        },
      ],
    }

    const dto = serializeEmployeeProfile(rec, ['co-1'])
    expect(dto).not.toBeNull()
    expect(dto?.assignments).toHaveLength(1)
    expect(dto?.assignments[0].companyId).toBe('co-1')
    expect(dto?.isSharedEmployee).toBe(true)
    expect(dto?.manager).toBeNull()
    expect(dto?.hasPhoto).toBe(true)
    expect(dto).not.toHaveProperty('photoFileKey')
    expect(dto).not.toHaveProperty('baseSalary')

    const denied = serializeEmployeeProfile(rec, ['co-3'])
    expect(denied).toBeNull()
  })
})
