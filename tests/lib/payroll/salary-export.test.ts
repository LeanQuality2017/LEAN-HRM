import { describe, it, expect } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'
import { inflateRawSync } from 'node:zlib'
import { Prisma } from '@prisma/client'
import {
  DEFAULT_SALARY_EXPORT_COLUMNS,
  buildSalaryExportFilename,
  generateSalaryExportCsv,
  generateSalaryExportXlsx,
  resolveSalaryExportColumns,
  type SalaryExportDataset,
} from '@/lib/payroll/salary-export'

function parseZipEntries(buf: Buffer): Map<string, string> {
  const entries = new Map<string, string>()
  let offset = 0
  while (offset + 30 <= buf.length) {
    if (buf.readUInt32LE(offset) !== 0x04034b50) break
    const method = buf.readUInt16LE(offset + 8)
    const compSize = buf.readUInt32LE(offset + 18)
    const nameLen = buf.readUInt16LE(offset + 26)
    const extraLen = buf.readUInt16LE(offset + 28)
    const name = buf.subarray(offset + 30, offset + 30 + nameLen).toString('utf8')
    const start = offset + 30 + nameLen + extraLen
    const comp = buf.subarray(start, start + compSize)
    entries.set(name, (method === 8 ? inflateRawSync(comp) : comp).toString('utf8'))
    offset = start + compSize
  }
  return entries
}

function makeSyntheticDataset(
  overrides: Partial<SalaryExportDataset> = {}
): SalaryExportDataset {
  return {
    company: {
      id: 'synth_lqs',
      code: 'LQS',
      name: 'LeanQuality Solutions India Pvt. Ltd.',
      timezone: 'Asia/Kolkata',
    },
    version: 'ACTIVE',
    businessDateKey: '2026-12-20',
    generatedAtIso: '2026-12-20T00:00:00.000Z',
    columns: [...DEFAULT_SALARY_EXPORT_COLUMNS, 'annualizedGross', 'preStatutoryBalance'],
    employeeCount: 2,
    recordCount: 2,
    snapshotHash: 'synthetic-verification',
    appliedFilters: {
      scope: 'filtered',
      version: 'ACTIVE',
      search: null,
      statusFilter: null,
      dateFrom: null,
      dateTo: null,
      selectedCount: null,
    },
    records: [
      {
        structureId: 's1',
        updatedAtIso: '2026-12-20T00:00:00.000Z',
        employeeId: 'e1',
        employeeCode: '00101',
        employeeName: 'Element Krypton',
        companyCode: 'LQS',
        companyName: 'LeanQuality Solutions India Pvt. Ltd.',
        designation: 'Senior Chemist',
        effectiveFrom: '2026-01-01',
        effectiveTo: null,
        versionNumber: 2,
        salaryVersion: 'v2 (2026-01-01)',
        status: 'ACTIVE',
        approvedDate: '2026-01-01',
        monthlyBasic: new Prisma.Decimal('20000.00'),
        earningTotal: new Prisma.Decimal('30000.00'),
        fixedDeductionsTotal: new Prisma.Decimal('500.00'),
        monthlyGross: new Prisma.Decimal('30000.00'),
        annualizedGross: new Prisma.Decimal('360000.00'),
        preStatutoryBalance: new Prisma.Decimal('29500.00'),
        earningsSummary: 'Basic Salary: 20000.00; Active Lab Allowance: 10000.00',
        deductionsSummary: 'Canteen Deduction: 500.00',
        earnings: [
          {
            employeeCode: '00101',
            employeeName: 'Element Krypton',
            versionLabel: 'v2 (2026-01-01)',
            effectiveFrom: '2026-01-01',
            componentName: 'Basic Salary',
            calculationType: 'FIXED_AMOUNT',
            percentageValue: null,
            resolvedAmount: new Prisma.Decimal('20000.00'),
          },
          {
            employeeCode: '00101',
            employeeName: 'Element Krypton',
            versionLabel: 'v2 (2026-01-01)',
            effectiveFrom: '2026-01-01',
            componentName: 'Active Lab Allowance',
            calculationType: 'FIXED_AMOUNT',
            percentageValue: null,
            resolvedAmount: new Prisma.Decimal('10000.00'),
          },
        ],
        deductions: [
          {
            employeeCode: '00101',
            employeeName: 'Element Krypton',
            versionLabel: 'v2 (2026-01-01)',
            effectiveFrom: '2026-01-01',
            componentName: 'Canteen Deduction',
            calculationType: 'FIXED_AMOUNT',
            percentageValue: null,
            resolvedAmount: new Prisma.Decimal('500.00'),
          },
        ],
      },
      {
        structureId: 's2',
        updatedAtIso: '2026-12-20T00:00:00.000Z',
        employeeId: 'e2',
        employeeCode: '00102',
        employeeName: 'கார்பன் தமிழ்',
        companyCode: 'LQS',
        companyName: 'LeanQuality Solutions India Pvt. Ltd.',
        designation: '=SUM(1,2) Analyst',
        effectiveFrom: '2026-01-01',
        effectiveTo: null,
        versionNumber: 1,
        salaryVersion: 'v1 (2026-01-01)',
        status: 'ACTIVE',
        approvedDate: '2026-01-01',
        monthlyBasic: new Prisma.Decimal('25000.50'),
        earningTotal: new Prisma.Decimal('40000.50'),
        fixedDeductionsTotal: new Prisma.Decimal('0.00'),
        monthlyGross: new Prisma.Decimal('40000.50'),
        annualizedGross: new Prisma.Decimal('480006.00'),
        preStatutoryBalance: new Prisma.Decimal('40000.50'),
        earningsSummary: 'Basic Salary: 25000.50; House Rent Allowance: 15000.00',
        deductionsSummary: '',
        earnings: [
          {
            employeeCode: '00102',
            employeeName: 'கார்பன் தமிழ்',
            versionLabel: 'v1 (2026-01-01)',
            effectiveFrom: '2026-01-01',
            componentName: 'Basic Salary',
            calculationType: 'FIXED_AMOUNT',
            percentageValue: null,
            resolvedAmount: new Prisma.Decimal('25000.50'),
          },
          {
            employeeCode: '00102',
            employeeName: 'கார்பன் தமிழ்',
            versionLabel: 'v1 (2026-01-01)',
            effectiveFrom: '2026-01-01',
            componentName: 'House Rent Allowance',
            calculationType: 'PERCENTAGE',
            percentageValue: '60.00',
            resolvedAmount: new Prisma.Decimal('15000.00'),
          },
        ],
        deductions: [],
      },
    ],
    ...overrides,
  }
}

describe('salary-export pure generators & column allowlist', () => {
  it('enforces strict column allowlist and rejects sensitive fields', () => {
    expect(() => resolveSalaryExportColumns(['panNumber'])).toThrow(/not permitted/)
    expect(() => resolveSalaryExportColumns(['bankAccountNumber'])).toThrow(/not permitted/)
    expect(() => resolveSalaryExportColumns(['department'])).toThrow(/not permitted/)
    expect(resolveSalaryExportColumns(['monthlyGross', 'employeeCode'])).toEqual([
      'employeeCode',
      'monthlyGross',
    ])
  })

  it('builds safe standardized filenames', () => {
    expect(buildSalaryExportFilename('LQS', 'ACTIVE', 'xlsx', '2026-12-20')).toBe(
      'LEAN-CUBE_Salary_LQS_Active_2026-12-20.xlsx'
    )
    expect(buildSalaryExportFilename('LQS', 'SCHEDULED', 'csv', '2026-12-20')).toBe(
      'LEAN-CUBE_Salary_LQS_Scheduled_2026-12-20.csv'
    )
    expect(buildSalaryExportFilename('LQS', 'HISTORICAL', 'xlsx', '2026-12-20')).toBe(
      'LEAN-CUBE_Salary_LQS_Historical_2026-12-20.xlsx'
    )
  })

  it('generates genuine multi-worksheet XLSX with exact Decimal money, text IDs, Tamil Unicode, and formula neutralization', () => {
    const dataset = makeSyntheticDataset()
    const buf = generateSalaryExportXlsx(dataset)
    expect(buf.subarray(0, 2).toString('ascii')).toBe('PK')

    const entries = parseZipEntries(buf)
    const wb = entries.get('xl/workbook.xml') ?? ''
    expect(wb).toContain('name="Summary"')
    expect(wb).toContain('name="Salary Structures"')
    expect(wb).toContain('name="Earnings"')
    expect(wb).toContain('name="Deductions"')

    const s1 = entries.get('xl/worksheets/sheet1.xml') ?? ''
    expect(s1).toContain('LEAN CUBE')
    expect(s1).toContain('<v>70000.50</v>')

    const s2 = entries.get('xl/worksheets/sheet2.xml') ?? ''
    expect(s2).toContain('00101')
    expect(s2).toContain('t="inlineStr"')
    expect(s2).toContain('கார்பன் தமிழ்')
    expect(s2).toContain('&apos;=SUM(1,2) Analyst')
    expect(s2).toContain('<v>40000.50</v>')

    const s3 = entries.get('xl/worksheets/sheet3.xml') ?? ''
    expect(s3).toContain('60.00')

    const s4 = entries.get('xl/worksheets/sheet4.xml') ?? ''
    expect(s4).toContain('Canteen Deduction')
    expect(s4).toContain('<v>500.00</v>')

    // Persist synthetic sample for owner review
    const outDir = path.resolve(process.cwd(), '.playwright/exports/phase08b4d4b')
    fs.mkdirSync(outDir, { recursive: true })
    fs.writeFileSync(path.join(outDir, buildSalaryExportFilename('LQS', 'ACTIVE', 'xlsx', '2026-12-20')), buf)
  })

  it('omits Earnings/Deductions sheets and monetary totals when excluded by column customization', () => {
    const dataset = makeSyntheticDataset({ columns: ['employeeCode', 'employeeName'] })
    const entries = parseZipEntries(generateSalaryExportXlsx(dataset))
    const wb = entries.get('xl/workbook.xml') ?? ''
    expect(wb).not.toContain('name="Earnings"')
    expect(wb).not.toContain('name="Deductions"')
    expect(entries.get('xl/worksheets/sheet1.xml') ?? '').not.toContain('30000')
    expect(entries.get('xl/worksheets/sheet2.xml') ?? '').not.toContain('30000')
  })

  it('omits aggregate monthly totals for HISTORICAL exports', () => {
    const dataset = makeSyntheticDataset({ version: 'HISTORICAL' })
    const entries = parseZipEntries(generateSalaryExportXlsx(dataset))
    expect(entries.get('xl/worksheets/sheet1.xml') ?? '').toContain('Historical Totals Notice')
    expect(entries.get('xl/worksheets/sheet1.xml') ?? '').not.toContain('Total Monthly Gross')
  })

  it('generates UTF-8 BOM CSV with Tamil Unicode and formula-injection protection', () => {
    const dataset = makeSyntheticDataset()
    const buf = generateSalaryExportCsv(dataset)
    expect(buf[0]).toBe(0xef)
    expect(buf[1]).toBe(0xbb)
    expect(buf[2]).toBe(0xbf)
    const text = buf.toString('utf8')
    expect(text).toContain('00101')
    expect(text).toContain('கார்பன் தமிழ்')
    expect(text).toContain("'=SUM(1,2) Analyst")
    expect(text).toContain('40000.50')

    const outDir = path.resolve(process.cwd(), '.playwright/exports/phase08b4d4b')
    fs.mkdirSync(outDir, { recursive: true })
    fs.writeFileSync(path.join(outDir, buildSalaryExportFilename('LQS', 'ACTIVE', 'csv', '2026-12-20')), buf)
  })
})
