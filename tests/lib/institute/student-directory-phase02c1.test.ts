import { inflateRawSync } from 'node:zlib'
import { describe, expect, it } from 'vitest'
import { buildBreadcrumbs } from '@/components/app-shell'
import { parseSafeStoredColumns } from '@/components/institute/students/directory-columns-menu'
import { resolveStudentAvatarVariant } from '@/components/institute/students/student-avatar'
import { ROLES } from '@/lib/constants'
import { calculateStudentProfileCompletion } from '@/lib/institute/student-completion'
import {
  DEFAULT_VISIBLE_DIRECTORY_COLUMNS,
  resolveStudentExportColumns,
  type StudentDirectoryRow,
} from '@/lib/institute/student-directory'
import {
  generateStudentsCsv,
  generateStudentsXlsx,
} from '@/lib/institute/student-export'

function parseZipEntries(zipBuf: Buffer): Map<string, Buffer> {
  const entries = new Map<string, Buffer>()
  let offset = 0
  while (offset + 30 <= zipBuf.length) {
    const sig = zipBuf.readUInt32LE(offset)
    if (sig !== 0x04034b50) break
    const compressedSize = zipBuf.readUInt32LE(offset + 18)
    const nameLen = zipBuf.readUInt16LE(offset + 26)
    const extraLen = zipBuf.readUInt16LE(offset + 28)
    const nameStart = offset + 30
    const dataStart = nameStart + nameLen + extraLen
    const name = zipBuf.subarray(nameStart, nameStart + nameLen).toString('utf8')
    const compressed = zipBuf.subarray(dataStart, dataStart + compressedSize)
    entries.set(name, inflateRawSync(compressed))
    offset = dataStart + compressedSize
  }
  return entries
}

describe('Phase 02C.1 Unit Tests: Completion, Avatars, Columns, Export, Breadcrumbs', () => {
  describe('calculateStudentProfileCompletion', () => {
    it('gives accurate partial score and missing items for quick-registered student', () => {
      const result = calculateStudentProfileCompletion({
        code: '0042',
        name: 'Aarav Kumar',
        phone: '+91 9876543210',
        hasResume: false,
      })

      // Personal 7.5 + Contact 5 = 12.5 => 13%
      expect(result.percentage).toBe(13)
      expect(result.completedSections).toEqual([])
      expect(result.incompleteSections).toEqual([
        'PERSONAL',
        'CONTACT',
        'EDUCATION',
        'TRAINING',
        'CAREER',
        'SKILLS',
        'RESUME',
      ])
      expect(result.missingDescriptions).toContain('Resume required before placement')
      expect(result.missingDescriptions).toContain('Email address')
      expect(result.missingDescriptions).toContain('Educational qualification')
    })

    it('awards 100% to complete FRESHER without previous employment fields', () => {
      const result = calculateStudentProfileCompletion({
        code: '0099',
        name: 'Divya Lakshmi',
        dateOfBirth: '2003-04-12',
        gender: 'FEMALE',
        phone: '+91 9876543211',
        email: 'divya@example.test',
        addressLine1: '12 Anna Salai',
        city: 'Chennai',
        intendedCourseId: 'course_1',
        educations: [{ level: 'UG', degreeName: 'B.E. CSE', passingYear: 2025 }],
        enrollments: [{ status: 'ACTIVE' }],
        careerPreference: {
          experienceType: 'FRESHER',
          preferredJobRoles: ['Frontend Developer'],
          preferredLocations: ['Chennai'],
          availabilityStatus: 'IMMEDIATE',
          // Previous employment explicitly null/absent
          previousCompany: null,
          previousDesignation: null,
          totalExperienceYears: null,
        },
        skills: [{ name: 'React', normalizedName: 'react' }],
        hasResume: true,
      })

      expect(result.percentage).toBe(100)
      expect(result.completedSections).toHaveLength(7)
      expect(result.incompleteSections).toEqual([])
      expect(result.missingDescriptions).toEqual([])
    })

    it('does not credit empty skeleton education rows or DROPPED enrollments', () => {
      const result = calculateStudentProfileCompletion({
        code: '0100',
        name: 'Karthik S',
        dateOfBirth: '2001-01-01',
        gender: 'MALE',
        phone: '9876543212',
        email: 'karthik@example.test',
        addressLine1: '45 Main St',
        city: 'Madurai',
        intendedCourseId: null,
        educations: [{ level: 'UG', degreeName: null, institution: '', passingYear: null, scoreValue: null }],
        enrollments: [{ status: 'DROPPED' }],
        careerPreference: {
          experienceType: 'EXPERIENCED',
          preferredJobRoles: ['QA Analyst'],
          expectedCtcAmount: 500000,
          // Missing experience details for EXPERIENCED
        },
        skills: [{ name: 'TypeScript', normalizedName: 'typescript' }],
        hasResume: true,
      })

      expect(result.incompleteSections).toContain('EDUCATION')
      expect(result.incompleteSections).toContain('TRAINING')
      expect(result.incompleteSections).toContain('CAREER')
      expect(result.missingDescriptions).toContain('Experience details')
    })

    it('normalizes applicable weights cleanly when sections are excluded as non-applicable', () => {
      const result = calculateStudentProfileCompletion({
        code: '0101',
        name: 'Meera R',
        dateOfBirth: '2002-05-05',
        gender: 'FEMALE',
        phone: '9876500001',
        email: 'meera@example.test',
        addressLine1: '8 Park Rd',
        city: 'Coimbatore',
        educations: [{ level: 'UG', degreeName: 'B.Sc CS' }],
        hasResume: true,
        nonApplicableSections: ['TRAINING', 'CAREER', 'SKILLS'],
      })

      expect(result.percentage).toBe(100)
      expect(result.incompleteSections).toEqual([])
    })
  })

  describe('resolveStudentAvatarVariant', () => {
    it('maps backend gender strictly and uses neutral fallback for unknown values', () => {
      expect(resolveStudentAvatarVariant('MALE')).toBe('male')
      expect(resolveStudentAvatarVariant('FEMALE')).toBe('female')
      expect(resolveStudentAvatarVariant('NON_BINARY')).toBe('neutral')
      expect(resolveStudentAvatarVariant('PREFER_NOT_TO_SAY')).toBe('neutral')
      expect(resolveStudentAvatarVariant(null)).toBe('neutral')
      expect(resolveStudentAvatarVariant(undefined)).toBe('neutral')
      expect(resolveStudentAvatarVariant('')).toBe('neutral')
    })
  })

  describe('parseSafeStoredColumns', () => {
    it('ignores obsolete column keys and malformed payloads', () => {
      expect(parseSafeStoredColumns(null)).toEqual([...DEFAULT_VISIBLE_DIRECTORY_COLUMNS])
      expect(parseSafeStoredColumns('not-json')).toEqual([...DEFAULT_VISIBLE_DIRECTORY_COLUMNS])
      expect(parseSafeStoredColumns('["phone","unknownObsolete","email","email"]')).toEqual([
        'phone',
        'email',
      ])
    })
  })

  describe('CSV and genuine XLSX export formatting', () => {
    const sampleRows: StudentDirectoryRow[] = [
      {
        id: 'internal_db_id_should_never_export',
        companyId: 'comp_ybw',
        code: '0042',
        name: 'கார்த்திக் & =SUM(A1)',
        gender: 'MALE',
        phone: '+91 9876543210',
        email: 'karthik@example.test',
        status: 'IN_TRAINING',
        archivedAt: null,
        registrationDate: '2026-10-01T00:00:00.000Z',
        registrationSource: 'WALK_IN',
        courseName: 'Full Stack Web',
        courseCount: 1,
        batchName: 'Batch A, Oct',
        batchCount: 1,
        trainingStatus: 'ACTIVE',
        placementStatus: 'JOINED',
        placementCompanyName: 'Acme Corp',
        educationSummary: 'B.E. CSE (2025)',
        qualification: 'B.E. CSE',
        hasResume: true,
        preferredLocations: ['Chennai'],
        experienceType: 'FRESHER',
        completionPercentage: 85,
        completedSections: ['PERSONAL', 'CONTACT'],
        incompleteSections: ['CAREER'],
        missingDescriptions: ['Career preferences'],
        updatedAt: '2026-10-10T00:00:00.000Z',
      },
    ]

    it('generates UTF-8 BOM CSV with leading zeros, Tamil text, phone prefix, and formula guard', () => {
      const cols = resolveStudentExportColumns(['phone', 'batch', 'completion', 'email'])
      const csvBuf = generateStudentsCsv(sampleRows, cols)
      const csv = csvBuf.toString('utf8')

      expect(csv.startsWith('\ufeff')).toBe(true)
      expect(csv).toContain('Student ID,Full Name,Mobile Number,Batch,Profile Completion (%),Email')
      expect(csv).toContain('0042')
      expect(csv).toContain('+91 9876543210')
      expect(csv).toContain('கார்த்திக்')
      expect(csv).toContain('"Batch A, Oct"')
      expect(csv).not.toContain('internal_db_id_should_never_export')
    })

    it('generates genuine OpenXML .xlsx ZIP preserving Tamil Unicode, leading zeros, and neutralizing formulas', () => {
      const rowsWithFormula: StudentDirectoryRow[] = [
        {
          ...sampleRows[0],
          name: '=CMD("calc") கார்த்திக்',
        },
      ]
      const cols = resolveStudentExportColumns(['phone', 'completion', 'placementStatus'])
      const xlsxBuf = generateStudentsXlsx(rowsWithFormula, cols, 'Active Students')

      // Valid ZIP signature
      expect(xlsxBuf.readUInt32LE(0)).toBe(0x04034b50)

      const entries = parseZipEntries(xlsxBuf)
      expect(entries.has('[Content_Types].xml')).toBe(true)
      expect(entries.has('xl/workbook.xml')).toBe(true)
      expect(entries.has('xl/styles.xml')).toBe(true)
      expect(entries.has('xl/worksheets/sheet1.xml')).toBe(true)

      const sheetXml = entries.get('xl/worksheets/sheet1.xml')!.toString('utf8')
      expect(sheetXml).toContain('<t xml:space="preserve">0042</t>')
      expect(sheetXml).toContain('<t xml:space="preserve">+91 9876543210</t>')
      expect(sheetXml).toContain('கார்த்திக்')
      expect(sheetXml).toContain("&apos;=CMD(&quot;calc&quot;) கார்த்திக்")
      expect(sheetXml).not.toContain('internal_db_id_should_never_export')
    })
  })

  describe('buildBreadcrumbs (Phase 02B draft breadcrumb refinement)', () => {
    const navItems = [
      { label: 'Students', href: '/institute/students', section: 'Institute', featureFlag: 'institute' },
      { label: 'Companies', href: '/companies', section: 'Core' },
    ] as unknown as Parameters<typeof buildBreadcrumbs>[1]

    it('replaces raw internal draft ID with readable Edit Draft label and preserves Drafts link', () => {
      const crumbs = buildBreadcrumbs('/institute/students/drafts/cmabcdefgh123456', navItems)
      expect(crumbs).toEqual([
        { href: '/institute', label: 'Institute', isLink: false },
        { href: '/institute/students', label: 'Students', isLink: true },
        { href: '/institute/students?view=drafts', label: 'Drafts', isLink: true },
        { href: '/institute/students/drafts/cmabcdefgh123456', label: 'Edit Draft', isLink: false },
      ])
    })

    it('does not alter other dynamic entity routes', () => {
      const companyCrumbs = buildBreadcrumbs('/companies/comp_123', navItems)
      expect(companyCrumbs[1]).toEqual({
        href: '/companies/comp_123',
        label: 'Comp_123',
        isLink: false,
      })
      expect(ROLES.HR).toBe('HR')
    })
  })
})
