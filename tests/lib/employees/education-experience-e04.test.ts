import { describe, expect, it } from 'vitest'
import {
  calculateDurationDaysInclusive,
  calculateSingleExperienceDuration,
  calculateWorkExperienceSummary,
  employeeEducationCreateSchema,
  employeeExperienceTypeSchema,
  employeeWorkExperienceCreateSchema,
  mergeDateIntervals,
  validateWorkExperienceDates,
} from '@/lib/employees/education-experience-policy'
import { calculateEmployeeProfileCompletion } from '@/lib/employees/profile-completion'

describe('E04 Education & Work Experience pure policy', () => {
  describe('education validation', () => {
    it('accepts valid education payload with optional specialization', () => {
      const parsed = employeeEducationCreateSchema.safeParse({
        qualification: ' B.Tech ',
        specialization: '   ',
        institution: 'Pune University',
        yearOfPassing: 2021,
        isHighest: true,
      })
      expect(parsed.success).toBe(true)
      if (parsed.success) {
        expect(parsed.data.qualification).toBe('B.Tech')
        expect(parsed.data.specialization).toBeNull()
        expect(parsed.data.isHighest).toBe(true)
      }
    })

    it('rejects missing required fields and out-of-range years', () => {
      expect(
        employeeEducationCreateSchema.safeParse({
          qualification: '',
          institution: 'Pune University',
          yearOfPassing: 2020,
        }).success
      ).toBe(false)

      expect(
        employeeEducationCreateSchema.safeParse({
          qualification: 'MBA',
          institution: 'Pune University',
          yearOfPassing: 1940,
        }).success
      ).toBe(false)

      expect(
        employeeEducationCreateSchema.safeParse({
          qualification: 'MBA',
          institution: 'Pune University',
          yearOfPassing: 2020.5,
        }).success
      ).toBe(false)
    })

    it('rejects out-of-scope fields via strict schema', () => {
      expect(
        employeeEducationCreateSchema.safeParse({
          qualification: 'B.Sc',
          institution: 'SPPU',
          yearOfPassing: 2019,
          cgpa: 8.5,
        }).success
      ).toBe(false)
    })
  })

  describe('work experience validation & dates', () => {
    it('validates Fresher / Experienced enum', () => {
      expect(employeeExperienceTypeSchema.safeParse({ experienceType: 'FRESHER' }).success).toBe(true)
      expect(employeeExperienceTypeSchema.safeParse({ experienceType: 'EXPERIENCED' }).success).toBe(true)
      expect(employeeExperienceTypeSchema.safeParse({ experienceType: 'STUDENT' }).success).toBe(false)
    })

    it('rejects out-of-scope fields like previousSalary', () => {
      expect(
        employeeWorkExperienceCreateSchema.safeParse({
          companyName: 'Acme',
          designation: 'Dev',
          joiningDate: '2021-01-01',
          lastWorkingDate: '2022-12-31',
          previousSalary: 500000,
        }).success
      ).toBe(false)
    })

    it('enforces chronological order and rejects future dates', () => {
      expect(validateWorkExperienceDates('2022-05-01', '2022-04-30', '2026-12-21')).toMatch(
        /cannot be earlier/i
      )
      expect(validateWorkExperienceDates('2026-12-22', '2026-12-25', '2026-12-21')).toMatch(
        /future/i
      )
      expect(validateWorkExperienceDates('2022-01-01', '2026-12-22', '2026-12-21')).toMatch(
        /future/i
      )
      expect(validateWorkExperienceDates('2022-01-01', '2022-01-01', '2026-12-21')).toBeNull()
    })
  })

  describe('duration calculations & overlap merging', () => {
    it('computes exact inclusive single period durations', () => {
      expect(calculateDurationDaysInclusive('2020-01-01', '2020-01-01')).toBe(1)
      expect(calculateSingleExperienceDuration('2020-01-01', '2021-12-31')).toEqual({
        years: 2,
        months: 0,
        totalDays: 731,
        formatted: '2 years',
      })
      expect(calculateSingleExperienceDuration('2020-01-01', '2020-03-31')).toEqual({
        years: 0,
        months: 3,
        totalDays: 91,
        formatted: '3 months',
      })
      expect(calculateSingleExperienceDuration('2020-01-15', '2021-01-14').formatted).toBe('1 year')
    })

    it('merges overlapping and adjacent date intervals', () => {
      const merged = mergeDateIntervals([
        { start: '2020-01-01', end: '2021-06-30' },
        { start: '2021-01-01', end: '2022-06-30' }, // overlaps first
        { start: '2022-07-01', end: '2022-12-31' }, // adjacent to second
        { start: '2024-01-01', end: '2024-12-31' }, // separate period
      ])
      expect(merged).toEqual([
        { start: '2020-01-01', end: '2022-12-31' },
        { start: '2024-01-01', end: '2024-12-31' },
      ])
    })

    it('does not double-count overlapping employment periods', () => {
      const summary = calculateWorkExperienceSummary([
        { joiningDate: '2020-01-01', lastWorkingDate: '2021-12-31' }, // 2 yrs
        { joiningDate: '2021-01-01', lastWorkingDate: '2022-12-31' }, // 2 yrs (1 yr overlap)
      ])
      expect(summary.hasOverlaps).toBe(true)
      expect(summary.years).toBe(3)
      expect(summary.months).toBe(0)
      expect(summary.formatted).toBe('3 years')
    })

    it('handles empty list cleanly for freshers', () => {
      const summary = calculateWorkExperienceSummary([])
      expect(summary.hasOverlaps).toBe(false)
      expect(summary.totalDays).toBe(0)
      expect(summary.formatted).toBe('0 months')
    })
  })

  describe('profile completion rules preserved', () => {
    it('does not penalize missing education or work experience', () => {
      const result = calculateEmployeeProfileCompletion({
        employeeCode: 'EMP001',
        firstName: 'Asha',
        lastName: 'Patel',
        dateOfBirth: '1995-04-10',
        gender: 'FEMALE',
        officialEmail: 'asha@example.com',
        primaryMobile: '9876543210',
        permanentAddress: {
          line1: '1 Main St',
          city: 'Pune',
          district: 'Pune',
          state: 'MH',
          postalCode: '411001',
          country: 'India',
        },
        sameAsPermanent: true,
        emergencyContacts: [
          { name: 'Riya Patel', relationship: 'Sister', mobile: '9876543211' },
        ],
      })
      expect(result.percentage).toBe(100)
      expect(result.totalCount).toBe(10)
    })
  })
})
