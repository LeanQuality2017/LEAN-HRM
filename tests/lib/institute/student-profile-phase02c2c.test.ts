import { describe, expect, it } from 'vitest'
import { extractFieldErrors } from '@/lib/institute/student-profile-client-api'
import { toIsoTimestamp } from '@/lib/institute/student-profile-view'
import { validateClientDocumentFile } from '@/lib/institute/student-document-upload'
import {
  studentCareerPreferenceSchema,
  studentDraftUpdateSchema,
  studentEducationItemSchema,
} from '@/lib/institute/student-validation'

describe('Phase 02C.2C: Student section editing helpers', () => {
  it('converts Date and ISO strings safely for optimistic concurrency checks', () => {
    const dt = new Date('2026-12-18T10:15:30.000Z')
    expect(toIsoTimestamp(dt)).toBe('2026-12-18T10:15:30.000Z')
    expect(toIsoTimestamp('2026-12-18T10:15:30.000Z')).toBe('2026-12-18T10:15:30.000Z')
    expect(toIsoTimestamp('not-a-date')).toBeUndefined()
    expect(toIsoTimestamp(null)).toBeUndefined()
  })

  it('extracts field-level validation issues cleanly from API responses', () => {
    expect(
      extractFieldErrors({
        field: 'phone',
        error: 'Invalid phone number',
        issues: [
          { field: 'phone', message: 'Enter a valid phone number' },
          { field: 'email', message: 'Enter a valid email address.' },
        ],
      })
    ).toEqual({
      phone: 'Enter a valid phone number',
      email: 'Enter a valid email address.',
    })

    expect(
      extractFieldErrors({
        field: 'newCode',
        error: 'Student ID already exists',
      })
    ).toEqual({
      newCode: 'Student ID already exists',
    })
  })

  it('validates client document size and MIME allowlist', () => {
    const emptyPdf = new File([], 'empty.pdf', { type: 'application/pdf' })
    expect(validateClientDocumentFile(emptyPdf)).toBe('Selected file is empty.')

    const badMime = new File(['hello'], 'script.exe', { type: 'application/x-msdownload' })
    expect(validateClientDocumentFile(badMime)).toMatch(/Unsupported file type/i)

    const validPdf = new File(['%PDF-1.4\n%test\n'], 'resume.pdf', {
      type: 'application/pdf',
    })
    expect(validateClientDocumentFile(validPdf)).toBeNull()
  })

  it('normalizes blank nullable numeric fields to null while preserving zero and rejecting invalid inputs', () => {
    const eduParsed = studentEducationItemSchema.parse({
      level: 'UG',
      startYear: '   ',
      passingYear: '',
      activeBacklogs: '',
    })
    expect(eduParsed.startYear).toBeNull()
    expect(eduParsed.passingYear).toBeNull()
    expect(eduParsed.activeBacklogs).toBeNull()

    const eduZero = studentEducationItemSchema.parse({
      level: 'UG',
      startYear: undefined,
      activeBacklogs: 0,
    })
    expect(eduZero.startYear).toBeUndefined()
    expect(eduZero.activeBacklogs).toBe(0)

    const eduZeroStr = studentEducationItemSchema.parse({
      level: 'UG',
      activeBacklogs: ' 0 ',
    })
    expect(eduZeroStr.activeBacklogs).toBe(0)

    const careerBlank = studentCareerPreferenceSchema.parse({
      experienceType: 'FRESHER',
      noticePeriodDays: '   ',
    })
    expect(careerBlank.noticePeriodDays).toBeNull()

    const careerZero = studentCareerPreferenceSchema.parse({
      experienceType: 'EXPERIENCED',
      noticePeriodDays: 0,
    })
    expect(careerZero.noticePeriodDays).toBe(0)

    // Invalid inputs and out-of-range values remain rejected
    expect(
      studentEducationItemSchema.safeParse({ level: 'UG', activeBacklogs: 'abc' }).success
    ).toBe(false)
    expect(
      studentEducationItemSchema.safeParse({ level: 'UG', activeBacklogs: false }).success
    ).toBe(false)
    expect(
      studentEducationItemSchema.safeParse({ level: 'UG', activeBacklogs: 51 }).success
    ).toBe(false)
    expect(
      studentEducationItemSchema.safeParse({ level: 'UG', startYear: 1900 }).success
    ).toBe(false)
    expect(
      studentCareerPreferenceSchema.safeParse({ noticePeriodDays: 400 }).success
    ).toBe(false)

    // Required / concurrency fields stay non-nullable
    expect(
      studentEducationItemSchema.safeParse({ level: 'UG', sortOrder: '' }).data?.sortOrder
    ).not.toBeNull()
    expect(
      studentDraftUpdateSchema.safeParse({ expectedVersion: '', data: {} }).success
    ).toBe(false)
  })
})
