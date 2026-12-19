import { describe, expect, it } from 'vitest'
import {
  getStudentResumeReadiness,
  RESUME_REQUIRED_REASON,
} from '@/lib/institute/student-documents'
import {
  normalizePhoneNumber,
  normalizePostalCode,
  normalizeSkillName,
  studentCareerPreferenceSchema,
  studentDraftPayloadSchema,
  studentEducationItemSchema,
  studentFinalSubmitSchema,
  studentIdCorrectionSchema,
  studentSkillListSchema,
} from '@/lib/institute/student-validation'

describe('Phase 02A: Student validation & resume readiness unit tests', () => {
  it('normalizes phone numbers and postal codes while preserving leading zeros and country prefixes', () => {
    expect(normalizePhoneNumber('09876543210')).toBe('09876543210')
    expect(normalizePhoneNumber('+91 98111-22334')).toBe('+919811122334')
    expect(normalizePhoneNumber('(044) 2345 6789')).toBe('04423456789')
    expect(() => normalizePhoneNumber('123')).toThrow()
    expect(() => normalizePhoneNumber('abc12345')).toThrow()

    expect(normalizePostalCode('  011001  ')).toBe('011001')
    expect(normalizePostalCode('SW1A 1AA')).toBe('SW1A 1AA')
    expect(() => normalizePostalCode('12')).toThrow()
  })

  it('validates education grading scales (Percentage 0-100, CGPA against maxScale, year order)', () => {
    expect(
      studentEducationItemSchema.safeParse({
        level: 'UG',
        degreeName: 'B.Tech',
        startYear: 2020,
        passingYear: 2024,
        gradingSystem: 'PERCENTAGE',
        scoreValue: '84.5',
      }).success
    ).toBe(true)

    expect(
      studentEducationItemSchema.safeParse({
        level: 'UG',
        gradingSystem: 'PERCENTAGE',
        scoreValue: '105',
      }).success
    ).toBe(false)

    expect(
      studentEducationItemSchema.safeParse({
        level: 'PG',
        gradingSystem: 'CGPA',
        scoreValue: '8.75',
        maxScale: '10',
      }).success
    ).toBe(true)

    expect(
      studentEducationItemSchema.safeParse({
        level: 'PG',
        gradingSystem: 'CGPA',
        scoreValue: '10.5',
        maxScale: '10',
      }).success
    ).toBe(false)

    expect(
      studentEducationItemSchema.safeParse({
        level: 'PG',
        gradingSystem: 'CGPA',
        scoreValue: '8.2',
      }).success
    ).toBe(false)

    expect(
      studentEducationItemSchema.safeParse({
        level: 'UG',
        startYear: 2024,
        passingYear: 2022,
      }).success
    ).toBe(false)
  })

  it('validates career preferences with Decimal CTC frequency distinction and fresher exemptions', () => {
    const fresher = studentCareerPreferenceSchema.safeParse({
      experienceType: 'FRESHER',
      preferredJobRoles: ['Data Analyst', 'data analyst', 'Backend Developer'],
      preferredLocations: ['Pune', 'pune', 'Bengaluru'],
      willingToRelocate: true,
    })
    expect(fresher.success).toBe(true)
    if (fresher.success) {
      expect(fresher.data.preferredJobRoles).toEqual(['Data Analyst', 'Backend Developer'])
      expect(fresher.data.preferredLocations).toEqual(['Pune', 'Bengaluru'])
    }

    // Amount without ANNUAL/MONTHLY frequency is rejected
    expect(
      studentCareerPreferenceSchema.safeParse({
        experienceType: 'EXPERIENCED',
        currentCtcAmount: '650000',
      }).success
    ).toBe(false)

    const experienced = studentCareerPreferenceSchema.safeParse({
      experienceType: 'EXPERIENCED',
      totalExperienceYears: '3.5',
      previousCompany: 'Acme Analytics',
      previousDesignation: 'Analyst',
      currentCtcAmount: '55000.50',
      currentCtcFrequency: 'MONTHLY',
      expectedCtcAmount: '900000',
      expectedCtcFrequency: 'ANNUAL',
      availabilityStatus: 'SERVING_NOTICE',
      noticePeriodDays: 30,
    })
    expect(experienced.success).toBe(true)
    if (experienced.success) {
      expect(experienced.data.currentCtcAmount).toBe('55000.50')
      expect(experienced.data.expectedCtcAmount).toBe('900000.00')
    }
  })

  it('rejects duplicate skills caused by inconsistent case or whitespace and validates URLs', () => {
    expect(normalizeSkillName('  React   JS ')).toBe('react js')
    expect(
      studentSkillListSchema.safeParse([
        { name: 'React JS', proficiencyLevel: 'ADVANCED' },
        { name: 'react   js', proficiencyLevel: 'INTERMEDIATE' },
      ]).success
    ).toBe(false)

    expect(
      studentDraftPayloadSchema.safeParse({
        linkedinUrl: 'https://www.linkedin.com/in/example',
        githubUrl: 'https://github.com/example',
        portfolioUrl: 'javascript:alert(1)',
      }).success
    ).toBe(false)
  })

  it('keeps draft validation partial while enforcing essential fields & Other source on final submit', () => {
    const partialDraft = studentDraftPayloadSchema.safeParse({
      name: 'Partial Candidate',
      registrationSource: 'WALK_IN',
    })
    expect(partialDraft.success).toBe(true)

    const missingEssentials = studentFinalSubmitSchema.safeParse({
      name: 'Incomplete Candidate',
    })
    expect(missingEssentials.success).toBe(false)

    const otherWithoutDetails = studentFinalSubmitSchema.safeParse({
      code: '00125',
      name: 'Candidate One',
      phone: '09876543210',
      registrationSource: 'OTHER',
    })
    expect(otherWithoutDetails.success).toBe(false)

    const validMinimal = studentFinalSubmitSchema.safeParse({
      code: '  00125 ',
      name: 'Candidate One',
      phone: '+91 98765-43210',
      email: 'Candidate@Example.COM',
    })
    expect(validMinimal.success).toBe(true)
    if (validMinimal.success) {
      expect(validMinimal.data.code).toBe('00125')
      expect(validMinimal.data.phone).toBe('+919876543210')
      expect(validMinimal.data.email).toBe('candidate@example.com')
    }

    expect(
      studentIdCorrectionSchema.safeParse({ newCode: '00999', reason: 'Fix' }).success
    ).toBe(false)
    expect(
      studentIdCorrectionSchema.safeParse({
        newCode: '00999',
        reason: 'Corrected clerical typo in manual register',
      }).success
    ).toBe(true)
  })

  it('computes pure resume readiness for pending vs eligible students', () => {
    const pending = getStudentResumeReadiness([
      {
        id: 'doc_1',
        type: 'ID_PROOF',
        fileName: 'id.pdf',
        mime: 'application/pdf',
        size: 1024,
        createdAt: new Date('2026-12-01T10:00:00.000Z'),
      },
    ])
    expect(pending.hasResume).toBe(false)
    expect(pending.placementReady).toBe(false)
    expect(pending.status).toBe('PENDING_RESUME')
    expect(pending.reason).toBe(RESUME_REQUIRED_REASON)
    expect(pending.latestResume).toBeNull()

    const ready = getStudentResumeReadiness([
      {
        id: 'doc_old',
        type: 'RESUME',
        fileName: 'resume-v1.pdf',
        mime: 'application/pdf',
        size: 2048,
        createdAt: new Date('2026-12-01T10:00:00.000Z'),
      },
      {
        id: 'doc_new',
        type: 'RESUME',
        fileName: 'resume-v2.pdf',
        mime: 'application/pdf',
        size: 4096,
        createdAt: new Date('2026-12-02T10:00:00.000Z'),
      },
    ])
    expect(ready.hasResume).toBe(true)
    expect(ready.resumeCount).toBe(2)
    expect(ready.placementReady).toBe(true)
    expect(ready.status).toBe('READY')
    expect(ready.reason).toBeNull()
    expect(ready.latestResume?.id).toBe('doc_new')
  })
})
