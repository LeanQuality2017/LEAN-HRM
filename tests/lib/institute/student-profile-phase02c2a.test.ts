import { describe, expect, it } from 'vitest'
import { buildBreadcrumbs } from '@/components/app-shell'
import {
  buildStudentProfileHref,
  computeStudentCompletionFromProfile,
  formatStudentAddressLines,
  formatStudentCalendarDate,
  formatStudentEmergencyContact,
  formatStudentGender,
  formatStudentRegistrationSource,
  formatStudentStatus,
  resolveSafeStudentsReturnHref,
  type StudentProfileDetail,
} from '@/lib/institute/student-profile-view'

describe('Phase 02C.2A: Student Profile Overview helpers & breadcrumbs', () => {
  it('replaces internal student ID in AppShell breadcrumbs with human-readable label', () => {
    const navItems = [
      { label: 'Students', href: '/institute/students', section: 'Institute', featureFlag: 'institute' },
    ] as unknown as Parameters<typeof buildBreadcrumbs>[1]

    const crumbs = buildBreadcrumbs('/institute/students/cm12345internalid', navItems)
    expect(crumbs).toEqual([
      { href: '/institute', label: 'Institute', isLink: false },
      { href: '/institute/students', label: 'Students', isLink: true },
      { href: '/institute/students/cm12345internalid', label: 'Student Profile', isLink: false },
    ])
  })

  it('validates safe Students directory return URLs and blocks open redirects', () => {
    expect(resolveSafeStudentsReturnHref('/institute/students?page=2&pageSize=10&tab=archived')).toBe(
      '/institute/students?page=2&pageSize=10&tab=archived'
    )
    expect(resolveSafeStudentsReturnHref(undefined)).toBe('/institute/students')
    expect(resolveSafeStudentsReturnHref('//evil.example.com/phish')).toBe('/institute/students')
    expect(resolveSafeStudentsReturnHref('https://evil.example.com')).toBe('/institute/students')
    expect(resolveSafeStudentsReturnHref('/dashboard')).toBe('/institute/students')

    expect(buildStudentProfileHref('stu_1', '/institute/students')).toBe('/institute/students/stu_1')
    expect(buildStudentProfileHref('stu_1', '/institute/students?page=2&courseId=c1')).toBe(
      '/institute/students/stu_1?returnTo=%2Finstitute%2Fstudents%3Fpage%3D2%26courseId%3Dc1'
    )
  })

  it('formats personal, contact, address, and emergency fields with restrained dash for missing values', () => {
    expect(formatStudentCalendarDate('2002-05-14')).toBe('14 May 2002')
    expect(formatStudentCalendarDate(null)).toBe('—')
    expect(formatStudentGender('FEMALE')).toBe('Female')
    expect(formatStudentGender(null)).toBe('—')
    expect(formatStudentStatus('IN_TRAINING')).toBe('In Training')
    expect(formatStudentRegistrationSource('WALK_IN', null)).toBe('Walk-in')
    expect(formatStudentRegistrationSource('OTHER', 'Campus Drive 2026')).toBe(
      'Other — Campus Drive 2026'
    )
    expect(formatStudentRegistrationSource(null, null)).toBe('—')

    expect(
      formatStudentAddressLines({
        addressLine1: '12 Cathedral Rd',
        addressLine2: 'Gopalapuram',
        city: 'Chennai',
        district: 'Chennai',
        state: 'Tamil Nadu',
        postalCode: '600086',
        country: 'India',
      })
    ).toEqual([
      '12 Cathedral Rd, Gopalapuram',
      'Chennai, Chennai, Tamil Nadu - 600086',
      'India',
    ])

    expect(
      formatStudentAddressLines({
        addressLine1: null,
        addressLine2: null,
        city: null,
        district: null,
        state: null,
        postalCode: null,
        country: null,
      })
    ).toBeNull()

    expect(
      formatStudentEmergencyContact({
        emergencyContactName: 'Lakshmi Raman',
        emergencyContactRelation: 'Mother',
        emergencyContactPhone: '+91 9840011122',
      })
    ).toEqual({
      primary: 'Lakshmi Raman (Mother)',
      phone: '+91 9840011122',
    })

    expect(
      formatStudentEmergencyContact({
        emergencyContactName: null,
        emergencyContactRelation: null,
        emergencyContactPhone: null,
      })
    ).toEqual({ primary: null, phone: null })
  })

  it('reuses canonical completion calculation from student detail payload', () => {
    const profile: StudentProfileDetail = {
      id: 'stu_001',
      companyId: 'cmp_ybw',
      code: '0042',
      name: 'Nithya Raman',
      dateOfBirth: '2003-04-12',
      gender: 'FEMALE',
      registrationDate: '2026-12-01',
      registrationSource: 'WALK_IN',
      registrationSourceOther: null,
      email: 'nithya@example.test',
      phone: '+91 9876543210',
      alternatePhone: null,
      addressLine1: '12 Anna Salai',
      addressLine2: null,
      city: 'Chennai',
      district: null,
      state: 'Tamil Nadu',
      postalCode: '600002',
      country: 'India',
      emergencyContactName: null,
      emergencyContactRelation: null,
      emergencyContactPhone: null,
      qualification: 'B.E. CSE',
      intendedCourseId: 'course_1',
      status: 'IN_TRAINING',
      archivedAt: null,
      enrollments: [{ id: 'enr_1', batchId: 'b_1', status: 'ACTIVE' }],
      educations: [{ level: 'UG', degreeName: 'B.E. CSE', passingYear: 2025 }],
      careerPreference: {
        experienceType: 'FRESHER',
        preferredJobRoles: ['Frontend Developer'],
        preferredLocations: ['Chennai'],
        availabilityStatus: 'IMMEDIATE',
      },
      skills: [{ name: 'TypeScript', normalizedName: 'typescript' }],
      resumeAvailability: { hasResume: true, resumeCount: 1 },
    }

    const completion = computeStudentCompletionFromProfile(profile)
    expect(completion.percentage).toBe(100)
    expect(completion.incompleteSections).toEqual([])
  })
})
