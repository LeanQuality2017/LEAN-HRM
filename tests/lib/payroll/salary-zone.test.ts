import { describe, it, expect } from 'vitest'
import { Prisma } from '@prisma/client'
import {
  formatFinancialYearLabel,
  generateSalaryStructurePdf,
  getCurrentFinancialYearStartYear,
  getFinancialYearStartYear,
  isMonthInFinancialYear,
  parseFinancialYearParam,
  sanitizePdfFilenameSegment,
  serializeEmployeeSafeStructure,
} from '@/lib/payroll/salary-zone'
import { isSalaryRevisionEffectiveForNotification } from '@/lib/payroll/salary-zone-notifications'

describe('SalaryZone pure unit tests', () => {
  describe('Indian financial year helpers (April–March)', () => {
    it('maps April–December to same year FY start and January–March to previous year FY start', () => {
      expect(getFinancialYearStartYear(4, 2026)).toBe(2026)
      expect(getFinancialYearStartYear(12, 2026)).toBe(2026)
      expect(getFinancialYearStartYear(1, 2027)).toBe(2026)
      expect(getFinancialYearStartYear(3, 2027)).toBe(2026)
      expect(getFinancialYearStartYear(4, 2027)).toBe(2027)
    })

    it('formats FY labels cleanly', () => {
      expect(formatFinancialYearLabel(2026)).toBe('FY 2026–27')
      expect(formatFinancialYearLabel(2025)).toBe('FY 2025–26')
    })

    it('computes current FY respecting company timezone', () => {
      // 2026-03-31T20:00:00Z is 2026-04-01 01:30 IST -> FY 2026–27
      expect(
        getCurrentFinancialYearStartYear(new Date('2026-03-31T20:00:00.000Z'), 'Asia/Kolkata')
      ).toBe(2026)
      // Same UTC instant in UTC is still 2026-03-31 -> FY 2025–26
      expect(getCurrentFinancialYearStartYear(new Date('2026-03-31T20:00:00.000Z'), 'UTC')).toBe(
        2025
      )
    })

    it('checks month membership in FY boundaries', () => {
      expect(isMonthInFinancialYear(3, 2026, 2026)).toBe(false)
      expect(isMonthInFinancialYear(4, 2026, 2026)).toBe(true)
      expect(isMonthInFinancialYear(3, 2027, 2026)).toBe(true)
      expect(isMonthInFinancialYear(4, 2027, 2026)).toBe(false)
    })

    it('parses valid FY params and rejects invalid inputs', () => {
      expect(parseFinancialYearParam('2026')).toBe(2026)
      expect(parseFinancialYearParam(' 2025 ')).toBe(2025)
      expect(parseFinancialYearParam('26')).toBeNull()
      expect(parseFinancialYearParam('abc')).toBeNull()
      expect(parseFinancialYearParam('1990')).toBeNull()
      expect(parseFinancialYearParam(null)).toBeNull()
    })
  })

  describe('Employee-safe serialization & metadata exclusion', () => {
    it('strips internal metadata and computes totals using Prisma.Decimal', () => {
      const dto = serializeEmployeeSafeStructure({
        effectiveFrom: new Date('2026-04-01T00:00:00.000Z'),
        components: [
          {
            name: 'BASIC',
            code: 'BASIC',
            displayName: 'Basic Salary',
            type: 'EARNING',
            calculationType: 'FIXED_AMOUNT',
            percentageValue: null,
            percentageBasis: null,
            amount: new Prisma.Decimal('20000.00'),
          },
          {
            name: 'HRA',
            code: 'HRA',
            displayName: 'House Rent Allowance',
            type: 'EARNING',
            calculationType: 'PERCENTAGE',
            percentageValue: new Prisma.Decimal('50.0000'),
            percentageBasis: 'BASIC',
            amount: new Prisma.Decimal('10000.00'),
          },
          {
            name: 'CANT',
            code: 'CANT',
            displayName: 'Canteen Deduction',
            type: 'DEDUCTION',
            calculationType: 'FIXED_AMOUNT',
            percentageValue: null,
            percentageBasis: null,
            amount: new Prisma.Decimal('1500.00'),
          },
        ],
      })

      expect(dto.effectiveFrom).toBe('2026-04-01')
      expect(dto.summary.monthlyGross).toBe('30000.00')
      expect(dto.summary.annualizedGross).toBe('360000.00')
      expect(dto.summary.monthlyFixedDeductions).toBe('1500.00')
      expect(dto.summary.preStatutoryBalance).toBe('28500.00')
      expect(dto.lifecycleState).toBe('ACTIVE')
      expect(Object.keys(dto)).toEqual(['lifecycleState', 'effectiveFrom', 'summary', 'earnings', 'deductions'])
    })
  })

  describe('Salary Structure PDF generation', () => {
    it('produces a valid, readable PDF without internal IDs, drafts, or tax/bank fields', () => {
      const buffer = generateSalaryStructurePdf({
        effectiveFrom: '2026-04-01',
        employee: {
          name: 'Helium Synth',
          employeeCode: 'CHEM-HE-01',
          designation: 'Lab Analyst',
        },
        company: {
          name: 'Alpha Chemical Co',
          code: 'ACC',
        },
        summary: {
          monthlyTotalEarnings: '33000.00',
          monthlyGross: '33000.00',
          monthlyFixedDeductions: '1000.00',
          annualizedGross: '396000.00',
          preStatutoryBalance: '32000.00',
        },
        earnings: [
          {
            code: 'BASIC',
            displayName: 'Basic Salary',
            type: 'EARNING',
            calculationType: 'FIXED_AMOUNT',
            percentageValue: null,
            percentageBasis: null,
            monthlyAmount: '22000.00',
          },
          {
            code: 'HRA',
            displayName: 'House Rent Allowance',
            type: 'EARNING',
            calculationType: 'PERCENTAGE',
            percentageValue: '50.0000',
            percentageBasis: 'BASIC',
            monthlyAmount: '11000.00',
          },
        ],
        deductions: [
          {
            code: 'CANTEEN',
            displayName: 'Canteen Deduction',
            type: 'DEDUCTION',
            calculationType: 'FIXED_AMOUNT',
            percentageValue: null,
            percentageBasis: null,
            monthlyAmount: '1000.00',
          },
        ],
        disclaimer: 'Actual payslips may vary.',
      })

      expect(buffer.subarray(0, 8).toString('utf-8')).toBe('%PDF-1.4')
      const text = buffer.toString('utf-8')
      expect(text).toContain('Alpha Chemical Co')
      expect(text).toContain('Helium Synth')
      expect(text).toContain('CHEM-HE-01')
      expect(text).toContain('INR 33000.00')
      expect(text).toContain('INR 396000.00')
      expect(text).toContain('INR 32000.00')
      expect(text).toContain('CONFIDENTIAL')
      expect(text).not.toContain('PAN')
      expect(text).not.toContain('Bank Account')
      expect(text).not.toContain('sourceProposalId')
      expect(text).not.toContain('approvedById')
    })

    it('sanitizes PDF filename segments safely', () => {
      expect(sanitizePdfFilenameSegment('EMP/01 ..\\evil')).toBe('EMP-01-evil')
    })
  })

  describe('Notification effective-date eligibility', () => {
    it('prevents notifications before effectiveFrom in company timezone', () => {
      const effectiveFrom = new Date('2027-01-01T00:00:00.000Z')
      // 2026-12-31 18:00 UTC is 2026-12-31 23:30 IST -> NOT effective yet
      expect(
        isSalaryRevisionEffectiveForNotification(
          effectiveFrom,
          'Asia/Kolkata',
          new Date('2026-12-31T18:00:00.000Z')
        )
      ).toBe(false)
      // 2026-12-31 19:00 UTC is 2027-01-01 00:30 IST -> EFFECTIVE
      expect(
        isSalaryRevisionEffectiveForNotification(
          effectiveFrom,
          'Asia/Kolkata',
          new Date('2026-12-31T19:00:00.000Z')
        )
      ).toBe(true)
    })
  })
})
