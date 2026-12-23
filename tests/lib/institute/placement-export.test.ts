import { describe, expect, it } from 'vitest'
import {
    buildPlacementExportSheet,
    getAuthorizedPlacementExportColumns,
    PLACEMENT_EXPORT_BASE_COLUMNS,
    type PlacementExportRow,
} from '@/lib/institute/placement-export'

const hr = { role: 'HR', instituteIds: ['i1'] }
const admin = { role: 'COMPANY_ADMIN', instituteIds: ['i1'] }
const superAdmin = { role: 'SUPER_ADMIN', instituteIds: null }

const sampleRow: PlacementExportRow = {
    studentCode: 'STU-0001',
    studentName: 'Ravi Kumar',
    hiringCompany: 'Acme Technologies',
    roleTitle: 'Software Engineer',
    status: 'JOINED',
    offerStatus: 'OFFER_ACCEPTED',
    actualJoiningDate: new Date('2026-03-01T00:00:00Z'),
    annualCtcInr: '350000.50',
}

describe('placement export authorization', () => {
    it('denies export to HR and out-of-scope or unknown roles', () => {
        expect(getAuthorizedPlacementExportColumns(hr, 'i1')).toEqual([])
        expect(getAuthorizedPlacementExportColumns(admin, 'i2')).toEqual([])
        expect(getAuthorizedPlacementExportColumns({ role: 'EMPLOYEE', instituteIds: ['i1'] }, 'i1')).toEqual([])
        expect(getAuthorizedPlacementExportColumns(admin, '')).toEqual([])
    })
    it('authorizes scoped admin and super admin columns including salary when permitted', () => {
        expect(getAuthorizedPlacementExportColumns(admin, 'i1')).toEqual([...PLACEMENT_EXPORT_BASE_COLUMNS, 'annualCtcInr'])
        expect(getAuthorizedPlacementExportColumns(superAdmin, 'i2')).toEqual([...PLACEMENT_EXPORT_BASE_COLUMNS, 'annualCtcInr'])
    })
})

describe('placement export sheet', () => {
    it('builds header and rows only for authorized columns', () => {
        const sheet = buildPlacementExportSheet([sampleRow], ['studentCode', 'hiringCompany', 'actualJoiningDate'])
        expect(sheet.header).toEqual(['Student ID', 'Hiring Company', 'Actual Joining Date'])
        expect(sheet.rows).toEqual([['STU-0001', 'Acme Technologies', '2026-03-01']])
    })
    it('omits salary values when the salary column is not authorized', () => {
        const sheet = buildPlacementExportSheet([sampleRow], [...PLACEMENT_EXPORT_BASE_COLUMNS])
        expect(sheet.header).not.toContain('Annual CTC (INR)')
        expect(sheet.rows[0]).toHaveLength(PLACEMENT_EXPORT_BASE_COLUMNS.length)
        expect(sheet.rows[0]).not.toContain('350000.50')
    })
    it('serializes missing dates and salaries as empty strings and handles empty inputs', () => {
        const sheet = buildPlacementExportSheet(
            [{ ...sampleRow, actualJoiningDate: null, annualCtcInr: null }, { ...sampleRow, actualJoiningDate: new Date('invalid') }],
            ['actualJoiningDate', 'annualCtcInr']
        )
        expect(sheet.rows).toEqual([['', ''], ['', '350000.50']])
        expect(buildPlacementExportSheet([sampleRow], [])).toEqual({ header: [], rows: [] })
        expect(buildPlacementExportSheet([], ['studentCode'])).toEqual({ header: ['Student ID'], rows: [] })
    })
})
