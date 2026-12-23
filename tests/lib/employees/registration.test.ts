import { describe, expect, it } from 'vitest'
import {
  buildDisplayName,
  calculateAge,
  detectImageMime,
  getInitials,
  getMissingRequiredFields,
  mergeDraftPayload,
  normalizeEmail,
  normalizeEmployeeCode,
  normalizeMobile,
  syncCurrentAddress,
  validateCompleteRegistration,
} from '@/lib/employees/registration'

describe('E02C employee registration pure helpers', () => {
  it('normalizes employee code, email, mobile, and display name', () => {
    expect(normalizeEmployeeCode('  lqs-042  ')).toBe('LQS-042')
    expect(normalizeEmail('  Jane.Doe@Company.IN ')).toBe('jane.doe@company.in')
    expect(normalizeMobile('+91 98765-43210')).toBe('+919876543210')
    expect(normalizeMobile('98765 43210')).toBe('9876543210')
    expect(buildDisplayName({ firstName: 'Jane', middleName: 'M.', lastName: 'Doe' })).toBe('Jane M. Doe')
    expect(getInitials('Jane', 'Doe')).toBe('JD')
    expect(getInitials('', '', 'EMP-99')).toBe('EM')
  })

  it('derives age accurately and validates real non-future DOB without arbitrary age cap', () => {
    const ref = new Date(Date.UTC(2026, 11, 21)) // 2026-12-21
    expect(calculateAge('2000-12-21', ref)).toBe(26)
    expect(calculateAge('2000-12-22', ref)).toBe(25)
    expect(calculateAge('2030-01-01', ref)).toBeNull()
    expect(calculateAge('2024-02-30', ref)).toBeNull()
    expect(calculateAge('invalid', ref)).toBeNull()

    const base = {
      employeeCode: 'E2C-DOB',
      firstName: 'Test',
      lastName: 'User',
      gender: 'FEMALE',
      primaryCompanyId: 'comp_1',
      officialEmail: 'dob@example.test',
      primaryMobile: '9876500111',
      permanentAddress: {
        line1: '1 St',
        city: 'City',
        district: 'Dist',
        state: 'State',
        postalCode: '600001',
        country: 'India',
      },
      sameAsPermanent: true,
      emergencyContacts: [{ name: 'EC', relationship: 'Parent', mobile: '9876500222' }],
    }
    expect(validateCompleteRegistration({ ...base, dateOfBirth: '2015-01-01' }).ok).toBe(true)
    expect(validateCompleteRegistration({ ...base, dateOfBirth: '1910-01-01' }).ok).toBe(true)
    expect(validateCompleteRegistration({ ...base, dateOfBirth: '2099-01-01' }).ok).toBe(false)
    expect(validateCompleteRegistration({ ...base, dateOfBirth: '2024-02-30' }).ok).toBe(false)
  })

  it('syncs current address when sameAsPermanent is checked and keeps editable copy when unchecked', () => {
    const perm = {
      line1: '12 Main St',
      city: 'Chennai',
      district: 'Chennai',
      state: 'TN',
      postalCode: '600001',
      country: 'India',
    }
    const synced = syncCurrentAddress(perm, {}, true)
    expect(synced.line1).toBe('12 Main St')
    expect(synced).not.toBe(perm)

    const merged = mergeDraftPayload(
      { permanentAddress: perm, sameAsPermanent: true },
      { sameAsPermanent: false, currentAddress: { line1: '99 Second Rd' } }
    )
    expect(merged.sameAsPermanent).toBe(false)
    expect(merged.currentAddress?.line1).toBe('99 Second Rd')
    expect(merged.permanentAddress?.line1).toBe('12 Main St')
  })

  it('reports missing required fields and validates complete payload', () => {
    expect(getMissingRequiredFields({}).length).toBeGreaterThanOrEqual(10)

    const valid = validateCompleteRegistration({
      employeeCode: 'e2c-100',
      firstName: 'Asha',
      lastName: 'Rao',
      dateOfBirth: '1995-05-10',
      gender: 'FEMALE',
      primaryCompanyId: 'comp_1',
      companyIds: ['comp_1', 'comp_2'],
      officialEmail: 'ASHA.RAO@EXAMPLE.TEST',
      primaryMobile: '+91 98765 00001',
      permanentAddress: {
        line1: '42 Lake View',
        city: 'Bengaluru',
        district: 'Bengaluru Urban',
        state: 'Karnataka',
        postalCode: '560001',
        country: 'India',
      },
      sameAsPermanent: true,
      emergencyContacts: [
        { name: 'Ravi Rao', relationship: 'Brother', mobile: '9876500002' },
      ],
    })
    expect(valid.ok).toBe(true)
    if (valid.ok) {
      expect(valid.data.employeeCode).toBe('E2C-100')
      expect(valid.data.officialEmail).toBe('asha.rao@example.test')
      expect(valid.data.primaryMobile).toBe('+919876500001')
      expect(valid.data.resolvedCurrentAddress.city).toBe('Bengaluru')
      expect(valid.data.normalizedCompanyIds).toEqual(['comp_1', 'comp_2'])
    }

    const noContact = validateCompleteRegistration({
      employeeCode: 'E2C-101',
      firstName: 'Asha',
      lastName: 'Rao',
      dateOfBirth: '1995-05-10',
      gender: 'FEMALE',
      primaryCompanyId: 'comp_1',
      officialEmail: 'asha2@example.test',
      primaryMobile: '9876500003',
      permanentAddress: {
        line1: '42 Lake View',
        city: 'Bengaluru',
        district: 'Bengaluru Urban',
        state: 'Karnataka',
        postalCode: '560001',
        country: 'India',
      },
      sameAsPermanent: true,
      emergencyContacts: [],
    })
    expect(noContact.ok).toBe(false)
    if (!noContact.ok) {
      expect(noContact.fieldErrors.emergencyContacts).toBeTruthy()
    }
  })

  it('rejects duplicate official/personal email or primary/alternate mobile', () => {
    const res = validateCompleteRegistration({
      employeeCode: 'E2C-102',
      firstName: 'Kiran',
      lastName: 'Dev',
      dateOfBirth: '1992-01-01',
      gender: 'MALE',
      primaryCompanyId: 'comp_1',
      officialEmail: 'kiran@example.test',
      personalEmail: 'kiran@example.test',
      primaryMobile: '9876511111',
      alternateMobile: '9876511111',
      permanentAddress: {
        line1: '1 St',
        city: 'City',
        district: 'Dist',
        state: 'State',
        postalCode: '600001',
        country: 'India',
      },
      sameAsPermanent: true,
      emergencyContacts: [{ name: 'Mom', relationship: 'Mother', mobile: '9876522222' }],
    })
    expect(res.ok).toBe(false)
    if (!res.ok) {
      expect(res.fieldErrors.personalEmail).toBeTruthy()
      expect(res.fieldErrors.alternateMobile).toBeTruthy()
    }
  })

  it('detects image MIME types by magic bytes and rejects forged files', () => {
    expect(detectImageMime(new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]))).toBe('image/png')
    expect(detectImageMime(new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 0, 0, 0, 0, 0, 0, 0]))).toBe('image/jpeg')
    expect(
      detectImageMime(new Uint8Array([0x52, 0x49, 0x46, 0x46, 0, 0, 0, 0, 0x57, 0x45, 0x42, 0x50]))
    ).toBe('image/webp')
    expect(detectImageMime(new Uint8Array([0x3c, 0x73, 0x76, 0x67, 0x20, 0, 0, 0, 0, 0, 0, 0]))).toBeNull()
  })
})
