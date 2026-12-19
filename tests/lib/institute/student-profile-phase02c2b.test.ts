import { describe, expect, it } from 'vitest'
import {
  STUDENT_PROFILE_TABS,
  buildStudentProfileSearch,
  formatAcademicStatus,
  formatAvailabilityStatus,
  formatBatchStatus,
  formatCtcSummary,
  formatEducationLevel,
  formatEducationPeriod,
  formatEducationScore,
  formatEnrollmentStatus,
  formatExperienceType,
  formatGradingSystem,
  formatSkillProficiency,
  formatTrainingMode,
  resolveSafeExternalHttpUrl,
  resolveStudentProfileTab,
} from '@/lib/institute/student-profile-view'

describe('Phase 02C.2B: Student Profile horizontal tab & formatter helpers', () => {
  it('defines the canonical horizontal tabs starting with the core five followed by Phase 02C.2D tabs', () => {
    expect(STUDENT_PROFILE_TABS.map((t) => t.label)).toEqual([
      'Overview',
      'Education',
      'Training',
      'Career & Skills',
      'Documents',
      'Fees',
      'Assessments',
      'History',
    ])
  })

  it('resolves valid tab params and falls back cleanly to overview', () => {
    expect(resolveStudentProfileTab(undefined)).toBe('overview')
    expect(resolveStudentProfileTab('')).toBe('overview')
    expect(resolveStudentProfileTab('unknown-tab')).toBe('overview')
    expect(resolveStudentProfileTab('education')).toBe('education')
    expect(resolveStudentProfileTab(' TRAINING ')).toBe('training')
    expect(resolveStudentProfileTab(['career-skills', 'documents'])).toBe('career-skills')
    expect(resolveStudentProfileTab('documents')).toBe('documents')
  })

  it('preserves existing query params such as returnTo when updating tab search state', () => {
    expect(buildStudentProfileSearch('', 'overview')).toBe('')
    expect(buildStudentProfileSearch('?tab=documents', 'overview')).toBe('')
    expect(buildStudentProfileSearch('?returnTo=%2Finstitute%2Fstudents%3Fpage%3D2', 'education')).toBe(
      '?returnTo=%2Finstitute%2Fstudents%3Fpage%3D2&tab=education'
    )
    expect(
      buildStudentProfileSearch(
        '?returnTo=%2Finstitute%2Fstudents%3Fpage%3D2&tab=education',
        'overview'
      )
    ).toBe('?returnTo=%2Finstitute%2Fstudents%3Fpage%3D2')
  })

  it('formats education levels, scores, periods, and academic statuses', () => {
    expect(formatEducationLevel('SSLC')).toBe('SSLC / 10th')
    expect(formatEducationLevel('UG')).toBe('Undergraduate (UG)')
    expect(formatEducationLevel(null)).toBe('—')
    expect(formatAcademicStatus('COMPLETED')).toBe('Completed')
    expect(formatGradingSystem('CGPA')).toBe('CGPA')

    expect(
      formatEducationScore({
        gradingSystem: 'PERCENTAGE',
        scoreValue: '88.50',
        maxScale: '100.00',
      })
    ).toBe('88.50%')
    expect(
      formatEducationScore({
        gradingSystem: 'CGPA',
        scoreValue: '8.45',
        maxScale: '10.00',
      })
    ).toBe('CGPA 8.45 / 10.00')
    expect(
      formatEducationScore({
        gradingSystem: 'GRADE',
        scoreValue: 'A+',
        maxScale: null,
      })
    ).toBe('A+')
    expect(
      formatEducationScore({
        gradingSystem: null,
        scoreValue: null,
        maxScale: null,
      })
    ).toBe('—')

    expect(formatEducationPeriod(2020, 2024)).toBe('2020 - 2024')
    expect(formatEducationPeriod(null, 2020)).toBe('Passing year 2020')
    expect(formatEducationPeriod(2023, null)).toBe('Started 2023')
    expect(formatEducationPeriod(null, null)).toBe('—')
  })

  it('formats training, career CTC, skill proficiency, and safe external URLs', () => {
    expect(formatTrainingMode('HYBRID')).toBe('Hybrid')
    expect(formatEnrollmentStatus('ACTIVE')).toBe('Active')
    expect(formatBatchStatus('ONGOING')).toBe('Ongoing')
    expect(formatExperienceType('EXPERIENCED')).toBe('Experienced')
    expect(formatAvailabilityStatus('SERVING_NOTICE')).toBe('Serving Notice Period')
    expect(formatSkillProficiency('ADVANCED')).toBe('Advanced')

    expect(formatCtcSummary('650000.00', 'ANNUAL')).toBe('₹6,50,000.00 (Per Year)')
    expect(formatCtcSummary('45000.00', 'MONTHLY')).toBe('₹45,000.00 (Per Month)')
    expect(formatCtcSummary(null, 'ANNUAL')).toBe('—')

    expect(resolveSafeExternalHttpUrl('https://github.com/example')).toBe('https://github.com/example')
    expect(resolveSafeExternalHttpUrl('http://portfolio.example.test')).toBe('http://portfolio.example.test/')
    expect(resolveSafeExternalHttpUrl('javascript:alert(1)')).toBeNull()
    expect(resolveSafeExternalHttpUrl('not a url')).toBeNull()
    expect(resolveSafeExternalHttpUrl(null)).toBeNull()
  })
})
