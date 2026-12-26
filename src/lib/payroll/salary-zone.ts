import { isOwnerRole } from '@/lib/employees/owner-eligibility'
import { Prisma } from '@prisma/client'
import { db } from '@/lib/db'
import { ApiError, type AuthContext } from '@/lib/api-auth'
import { PAYROLL_STATUS } from '@/lib/constants'
import { DEFAULT_TIMEZONE, startOfZonedDay, zonedDateKey } from '@/lib/shared/timezone'
import { add, div, mul, round, serializeMoney, sub, ZERO } from './money'
import { PdfDocument } from './pdf-builder'
import { normalizeComponentCode } from './salary-structure'

const HUNDRED = new Prisma.Decimal('100')
const TWELVE = new Prisma.Decimal('12')

export const MONTH_NAMES = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
] as const

export interface SalaryZoneCompanyOption {
  id: string
  name: string
  code: string
  designation: string
  isPrimary: boolean
  timezone: string
}

export interface SalaryZoneContext {
  hasEmployeeProfile: boolean
  employee: {
    id: string
    employeeCode: string
    name: string
    designation: string
  } | null
  companies: SalaryZoneCompanyOption[]
  selectedCompany: SalaryZoneCompanyOption | null
}

export interface EmployeeSafeSalaryComponent {
  code: string
  displayName: string
  type: 'EARNING' | 'DEDUCTION'
  calculationType: 'FIXED_AMOUNT' | 'PERCENTAGE'
  percentageValue: string | null
  percentageBasis: string | null
  monthlyAmount: string
}

export interface EmployeeSafeSalarySummary {
  monthlyTotalEarnings: string
  monthlyGross: string
  monthlyFixedDeductions: string
  annualizedGross: string
  preStatutoryBalance: string
}

export interface EmployeeSafeSalaryStructureDto {
  effectiveFrom: string
  employee: {
    name: string
    employeeCode: string
    designation: string
  }
  company: {
    name: string
    code: string
  }
  summary: EmployeeSafeSalarySummary
  earnings: EmployeeSafeSalaryComponent[]
  deductions: EmployeeSafeSalaryComponent[]
  disclaimer: string
}

export interface EmployeeSafeRevisionEntryDto {
  effectiveFrom: string
  isInitialSetup: boolean
  isReduction: boolean
  isUnchanged: boolean
  previousMonthlyGross: string | null
  revisedMonthlyGross: string
  monthlyDifference: string | null
  incrementPercentage: string | null
  earnings: EmployeeSafeSalaryComponent[]
  deductions: EmployeeSafeSalaryComponent[]
}

export interface EmployeeSafePayslipRowDto {
  id: string
  month: number
  monthLabel: string
  year: number
  financialYear: number
  financialYearLabel: string
  grossEarnings: string
  totalDeductions: string
  netPay: string
  paidAt: string | null
  viewUrl: string
  pdfUrl: string
  printUrl: string
}

export interface FinancialYearOption {
  startYear: number
  label: string
}

export const SALARY_STRUCTURE_DISCLAIMER =
  'Actual monthly payslips may vary based on attendance, loss of pay, payroll adjustments, and applicable statutory deductions.'

/**
 * Computes the Indian financial year start year (April to March).
 * Example: April 2026 -> 2026 (FY 2026–27). March 2027 -> 2026 (FY 2026–27).
 */
export function getFinancialYearStartYear(month: number, year: number): number {
  return month >= 4 ? year : year - 1
}

export function formatFinancialYearLabel(startYear: number): string {
  const endTwoDigits = String((startYear + 1) % 100).padStart(2, '0')
  return `FY ${startYear}–${endTwoDigits}`
}

export function getCurrentFinancialYearStartYear(
  instant: Date = new Date(),
  timeZone: string = DEFAULT_TIMEZONE
): number {
  const dateKey = zonedDateKey(instant, timeZone)
  const [y, m] = dateKey.split('-').map(Number)
  return getFinancialYearStartYear(m, y)
}

export function isMonthInFinancialYear(month: number, year: number, fyStartYear: number): boolean {
  return getFinancialYearStartYear(month, year) === fyStartYear
}

export function getFinancialYearMonthRange(fyStartYear: number): {
  OR: Array<{ year: number; month: { gte?: number; lte?: number } }>
} {
  return {
    OR: [
      { year: fyStartYear, month: { gte: 4 } },
      { year: fyStartYear + 1, month: { lte: 3 } },
    ],
  }
}

export function parseFinancialYearParam(raw: string | null): number | null {
  if (!raw || !raw.trim()) return null
  const trimmed = raw.trim()
  if (!/^\d{4}$/.test(trimmed)) return null
  const year = Number(trimmed)
  if (year < 2000 || year > 2100) return null
  return year
}

/**
 * Resolves the authenticated user's own personal employee-company assignments.
 * Strictly ignores administrative scopes (UserCompanyScope) and client-supplied employee IDs.
 */
export async function resolveSalaryZoneContext(
  auth: Pick<AuthContext, 'userId'> & { role?: string },
  requestedCompanyId?: string | null
): Promise<SalaryZoneContext> {
  if (isOwnerRole(auth.role)) {
    return {
      hasEmployeeProfile: false,
      employee: null,
      companies: [],
      selectedCompany: null,
    }
  }

  const employee = await db.employee.findUnique({
    where: { userId: auth.userId },
    select: {
      id: true,
      employeeCode: true,
      designation: true,
      user: { select: { name: true, role: true } },
      assignments: {
        orderBy: [{ isPrimary: 'desc' }, { id: 'asc' }],
        select: {
          companyId: true,
          designation: true,
          isPrimary: true,
          company: {
            select: {
              id: true,
              name: true,
              code: true,
              timezone: true,
            },
          },
        },
      },
    },
  })

  if (!employee || isOwnerRole(employee.user.role)) {
    return {
      hasEmployeeProfile: false,
      employee: null,
      companies: [],
      selectedCompany: null,
    }
  }

  const seenCompanyIds = new Set<string>()
  const companies: SalaryZoneCompanyOption[] = []
  for (const a of employee.assignments) {
    if (seenCompanyIds.has(a.companyId)) continue
    seenCompanyIds.add(a.companyId)
    companies.push({
      id: a.company.id,
      name: a.company.name,
      code: a.company.code,
      designation: a.designation?.trim() || employee.designation || 'Staff',
      isPrimary: a.isPrimary,
      timezone: a.company.timezone?.trim() || DEFAULT_TIMEZONE,
    })
  }

  let selectedCompany: SalaryZoneCompanyOption | null = null
  if (requestedCompanyId && requestedCompanyId.trim()) {
    const match = companies.find((c) => c.id === requestedCompanyId.trim())
    if (!match) {
      throw new ApiError(403, 'Forbidden: you are not assigned to the requested company')
    }
    selectedCompany = match
  } else {
    selectedCompany = companies[0] ?? null
  }

  return {
    hasEmployeeProfile: true,
    employee: {
      id: employee.id,
      employeeCode: employee.employeeCode,
      name: employee.user.name,
      designation: selectedCompany?.designation || employee.designation || 'Staff',
    },
    companies,
    selectedCompany,
  }
}

export function getCompanyEffectiveCutoff(
  timeZone: string,
  instant: Date = new Date()
): { businessDate: Date; businessDateKey: string; endOfBusinessDayUtc: Date } {
  const businessDate = startOfZonedDay(instant, timeZone)
  const businessDateKey = businessDate.toISOString().slice(0, 10)
  // Structures stored at UTC midnight of YYYY-MM-DD are effective on or before businessDate.
  // Adding 23:59:59.999 is avoided for effectiveFrom so future dates never leak early.
  const endOfBusinessDayUtc = new Date(businessDate.getTime())
  return { businessDate, businessDateKey, endOfBusinessDayUtc }
}

interface RawStructureComponent {
  name: string
  code: string | null
  displayName: string | null
  type: string
  calculationType: string
  percentageValue: Prisma.Decimal | null
  percentageBasis: string | null
  amount: Prisma.Decimal
}

export function mapComponentsToEmployeeSafe(rawComponents: ReadonlyArray<RawStructureComponent>): {
  earnings: EmployeeSafeSalaryComponent[]
  deductions: EmployeeSafeSalaryComponent[]
  monthlyGross: Prisma.Decimal
  monthlyFixedDeductions: Prisma.Decimal
} {
  let monthlyGross = ZERO
  let monthlyFixedDeductions = ZERO
  const earnings: EmployeeSafeSalaryComponent[] = []
  const deductions: EmployeeSafeSalaryComponent[] = []

  for (const c of rawComponents) {
    const code = normalizeComponentCode(c.code || c.name)
    const isDeduction = c.type.toUpperCase() === 'DEDUCTION'
    const amountDec = round(new Prisma.Decimal(c.amount.toString()))
    const item: EmployeeSafeSalaryComponent = {
      code,
      displayName: (c.displayName || c.name).trim(),
      type: isDeduction ? 'DEDUCTION' : 'EARNING',
      calculationType: c.calculationType === 'PERCENTAGE' ? 'PERCENTAGE' : 'FIXED_AMOUNT',
      percentageValue: c.percentageValue ? c.percentageValue.toFixed(4) : null,
      percentageBasis: c.percentageBasis,
      monthlyAmount: serializeMoney(amountDec),
    }

    if (isDeduction) {
      monthlyFixedDeductions = add(monthlyFixedDeductions, amountDec)
      deductions.push(item)
    } else {
      monthlyGross = add(monthlyGross, amountDec)
      earnings.push(item)
    }
  }

  const sortFn = (a: EmployeeSafeSalaryComponent, b: EmployeeSafeSalaryComponent) => {
    if (a.code === 'BASIC') return -1
    if (b.code === 'BASIC') return 1
    return a.displayName.localeCompare(b.displayName)
  }
  earnings.sort(sortFn)
  deductions.sort(sortFn)

  return { earnings, deductions, monthlyGross, monthlyFixedDeductions }
}

/**
 * Employee-safe serializer for the legacy /api/salary-structures GET endpoint (EMPLOYEE role).
 * Strips all internal IDs, proposal links, approver metadata, and internal change reasons.
 */
export function serializeEmployeeSafeStructure(structure: {
  effectiveFrom: Date
  components: ReadonlyArray<RawStructureComponent>
}) {
  const { earnings, deductions, monthlyGross, monthlyFixedDeductions } =
    mapComponentsToEmployeeSafe(structure.components)
  const annualizedGross = round(mul(monthlyGross, TWELVE))
  const preStatutoryBalance = round(sub(monthlyGross, monthlyFixedDeductions))

  return {
    lifecycleState: 'ACTIVE' as const,
    effectiveFrom: structure.effectiveFrom.toISOString().slice(0, 10),
    summary: {
      monthlyTotalEarnings: serializeMoney(monthlyGross),
      monthlyGross: serializeMoney(monthlyGross),
      monthlyFixedDeductions: serializeMoney(monthlyFixedDeductions),
      annualizedGross: serializeMoney(annualizedGross),
      preStatutoryBalance: serializeMoney(preStatutoryBalance),
    },
    earnings,
    deductions,
  }
}

export async function getEmployeeSafeSalaryStructure(
  context: SalaryZoneContext,
  instant: Date = new Date()
): Promise<EmployeeSafeSalaryStructureDto | null> {
  if (!context.hasEmployeeProfile || !context.employee || !context.selectedCompany) {
    return null
  }

  const { company, employee } = {
    company: context.selectedCompany,
    employee: context.employee,
  }
  const { businessDate } = getCompanyEffectiveCutoff(company.timezone, instant)
  const isSingleCompanyEmployee = context.companies.length <= 1

  const structure = await db.salaryStructure.findFirst({
    where: {
      employeeId: employee.id,
      effectiveFrom: { lte: businessDate },
      OR: [
        { effectiveTo: null },
        { effectiveTo: { gte: businessDate } },
      ],
      AND: [
        isSingleCompanyEmployee
          ? { OR: [{ companyId: company.id }, { companyId: null }] }
          : { companyId: company.id },
      ],
    },
    include: { components: true },
    orderBy: [{ effectiveFrom: 'desc' }, { versionNumber: 'desc' }],
  })

  if (!structure) return null

  const { earnings, deductions, monthlyGross, monthlyFixedDeductions } =
    mapComponentsToEmployeeSafe(structure.components)
  const annualizedGross = round(mul(monthlyGross, TWELVE))
  const preStatutoryBalance = round(sub(monthlyGross, monthlyFixedDeductions))

  return {
    effectiveFrom: structure.effectiveFrom.toISOString().slice(0, 10),
    employee: {
      name: employee.name,
      employeeCode: employee.employeeCode,
      designation: company.designation,
    },
    company: {
      name: company.name,
      code: company.code,
    },
    summary: {
      monthlyTotalEarnings: serializeMoney(monthlyGross),
      monthlyGross: serializeMoney(monthlyGross),
      monthlyFixedDeductions: serializeMoney(monthlyFixedDeductions),
      annualizedGross: serializeMoney(annualizedGross),
      preStatutoryBalance: serializeMoney(preStatutoryBalance),
    },
    earnings,
    deductions,
    disclaimer: SALARY_STRUCTURE_DISCLAIMER,
  }
}

export async function getEmployeeSafeRevisionHistory(
  context: SalaryZoneContext,
  instant: Date = new Date()
): Promise<EmployeeSafeRevisionEntryDto[]> {
  if (!context.hasEmployeeProfile || !context.employee || !context.selectedCompany) {
    return []
  }

  const company = context.selectedCompany
  const employee = context.employee
  const { businessDate } = getCompanyEffectiveCutoff(company.timezone, instant)
  const isSingleCompanyEmployee = context.companies.length <= 1

  const structuresAsc = await db.salaryStructure.findMany({
    where: {
      employeeId: employee.id,
      effectiveFrom: { lte: businessDate },
      ...(isSingleCompanyEmployee
        ? { OR: [{ companyId: company.id }, { companyId: null }] }
        : { companyId: company.id }),
    },
    include: { components: true },
    orderBy: [{ effectiveFrom: 'asc' }, { versionNumber: 'asc' }],
  })

  let prevGross: Prisma.Decimal | null = null
  const entriesAsc: EmployeeSafeRevisionEntryDto[] = structuresAsc.map((s, idx) => {
    const { earnings, deductions, monthlyGross } = mapComponentsToEmployeeSafe(s.components)
    const isInitialSetup = idx === 0 || prevGross === null || prevGross.lessThanOrEqualTo(ZERO)
    const monthlyDiff = isInitialSetup ? null : round(sub(monthlyGross, prevGross!))
    const incrementPercentage = isInitialSetup
      ? null
      : round(mul(div(sub(monthlyGross, prevGross!), prevGross!), HUNDRED)).toFixed(2)
    const isReduction = monthlyDiff !== null && monthlyDiff.isNegative()
    const isUnchanged = monthlyDiff !== null && monthlyDiff.isZero()

    const entry: EmployeeSafeRevisionEntryDto = {
      effectiveFrom: s.effectiveFrom.toISOString().slice(0, 10),
      isInitialSetup,
      isReduction,
      isUnchanged,
      previousMonthlyGross: isInitialSetup ? null : serializeMoney(prevGross!),
      revisedMonthlyGross: serializeMoney(monthlyGross),
      monthlyDifference: monthlyDiff === null ? null : serializeMoney(monthlyDiff),
      incrementPercentage,
      earnings,
      deductions,
    }
    prevGross = monthlyGross
    return entry
  })

  return entriesAsc.reverse()
}

export async function getEmployeeSafePayslips(
  context: SalaryZoneContext,
  requestedFyStartYear?: number | null,
  instant: Date = new Date()
): Promise<{
  selectedFinancialYear: number
  selectedFinancialYearLabel: string
  availableFinancialYears: FinancialYearOption[]
  payslips: EmployeeSafePayslipRowDto[]
}> {
  const tz = context.selectedCompany?.timezone ?? DEFAULT_TIMEZONE
  const currentFy = getCurrentFinancialYearStartYear(instant, tz)

  if (!context.hasEmployeeProfile || !context.employee || !context.selectedCompany) {
    return {
      selectedFinancialYear: currentFy,
      selectedFinancialYearLabel: formatFinancialYearLabel(currentFy),
      availableFinancialYears: [{ startYear: currentFy, label: formatFinancialYearLabel(currentFy) }],
      payslips: [],
    }
  }

  const company = context.selectedCompany
  const employee = context.employee
  const isSingleCompanyEmployee = context.companies.length <= 1

  // Collect all distinct available FYs from PAID payslips only
  const [linePeriods, legacyPeriods] = await Promise.all([
    db.payrollLine.findMany({
      where: {
        employeeId: employee.id,
        run: {
          companyId: company.id,
          status: PAYROLL_STATUS.PAID,
        },
      },
      select: {
        run: { select: { month: true, year: true } },
      },
    }),
    isSingleCompanyEmployee
      ? db.payroll.findMany({
          where: {
            employeeId: employee.id,
            status: PAYROLL_STATUS.PAID,
          },
          select: { month: true, year: true },
        })
      : Promise.resolve([]),
  ])

  const fySet = new Set<number>([currentFy])
  for (const row of linePeriods) {
    fySet.add(getFinancialYearStartYear(row.run.month, row.run.year))
  }
  for (const row of legacyPeriods) {
    fySet.add(getFinancialYearStartYear(row.month, row.year))
  }

  const availableFinancialYears = Array.from(fySet)
    .sort((a, b) => b - a)
    .map((startYear) => ({
      startYear,
      label: formatFinancialYearLabel(startYear),
    }))

  const selectedFy = requestedFyStartYear ?? currentFy
  const rangeFilter = getFinancialYearMonthRange(selectedFy)

  const [paidLines, paidLegacy] = await Promise.all([
    db.payrollLine.findMany({
      where: {
        employeeId: employee.id,
        run: {
          companyId: company.id,
          status: PAYROLL_STATUS.PAID,
          ...rangeFilter,
        },
      },
      select: {
        id: true,
        gross: true,
        deductions: true,
        statutory: true,
        net: true,
        run: {
          select: {
            month: true,
            year: true,
            paidAt: true,
          },
        },
      },
      orderBy: [{ run: { year: 'desc' } }, { run: { month: 'desc' } }],
    }),
    isSingleCompanyEmployee
      ? db.payroll.findMany({
          where: {
            employeeId: employee.id,
            status: PAYROLL_STATUS.PAID,
            ...rangeFilter,
          },
          select: {
            id: true,
            month: true,
            year: true,
            basic: true,
            allowances: true,
            deductions: true,
            netPay: true,
            paidAt: true,
          },
          orderBy: [{ year: 'desc' }, { month: 'desc' }],
        })
      : Promise.resolve([]),
  ])

  const seenPeriod = new Set<string>()
  const payslips: EmployeeSafePayslipRowDto[] = []

  for (const line of paidLines) {
    const key = `${line.run.year}-${line.run.month}`
    seenPeriod.add(key)
    const totalDed = round(
      add(new Prisma.Decimal(line.deductions.toString()), new Prisma.Decimal(line.statutory.toString()))
    )
    const fy = getFinancialYearStartYear(line.run.month, line.run.year)
    payslips.push({
      id: line.id,
      month: line.run.month,
      monthLabel: `${MONTH_NAMES[line.run.month - 1] ?? 'Month'} ${line.run.year}`,
      year: line.run.year,
      financialYear: fy,
      financialYearLabel: formatFinancialYearLabel(fy),
      grossEarnings: serializeMoney(line.gross),
      totalDeductions: serializeMoney(totalDed),
      netPay: serializeMoney(line.net),
      paidAt: line.run.paidAt ? line.run.paidAt.toISOString().slice(0, 10) : null,
      viewUrl: `/salary-zone/payslips/${encodeURIComponent(line.id)}/print`,
      pdfUrl: `/api/salary-zone/payslips/${encodeURIComponent(line.id)}/pdf`,
      printUrl: `/salary-zone/payslips/${encodeURIComponent(line.id)}/print`,
    })
  }

  for (const row of paidLegacy) {
    const key = `${row.year}-${row.month}`
    if (seenPeriod.has(key)) continue
    seenPeriod.add(key)
    const gross = round(
      add(new Prisma.Decimal(row.basic.toString()), new Prisma.Decimal(row.allowances.toString()))
    )
    const fy = getFinancialYearStartYear(row.month, row.year)
    payslips.push({
      id: row.id,
      month: row.month,
      monthLabel: `${MONTH_NAMES[row.month - 1] ?? 'Month'} ${row.year}`,
      year: row.year,
      financialYear: fy,
      financialYearLabel: formatFinancialYearLabel(fy),
      grossEarnings: serializeMoney(gross),
      totalDeductions: serializeMoney(row.deductions),
      netPay: serializeMoney(row.netPay),
      paidAt: row.paidAt ? row.paidAt.toISOString().slice(0, 10) : null,
      viewUrl: `/salary-zone/payslips/${encodeURIComponent(row.id)}/print`,
      pdfUrl: `/api/salary-zone/payslips/${encodeURIComponent(row.id)}/pdf`,
      printUrl: `/salary-zone/payslips/${encodeURIComponent(row.id)}/print`,
    })
  }

  payslips.sort((a, b) => (b.year !== a.year ? b.year - a.year : b.month - a.month))

  return {
    selectedFinancialYear: selectedFy,
    selectedFinancialYearLabel: formatFinancialYearLabel(selectedFy),
    availableFinancialYears,
    payslips,
  }
}

export function sanitizePdfFilenameSegment(raw: string): string {
  return raw.replace(/[^a-zA-Z0-9_-]/g, '-').replace(/-+/g, '-').slice(0, 48) || 'employee'
}

/**
 * Generates an employee-safe approved Salary Structure PDF buffer using PdfDocument.
 * Excludes internal IDs, proposal notes, drafts, future revisions, bank accounts, and tax IDs.
 */
export function generateSalaryStructurePdf(data: EmployeeSafeSalaryStructureDto): Buffer {
  const doc = new PdfDocument()

  // Top Amber Accent Bar (LEAN CUBE brand gold)
  doc.setFillColor(0.85, 0.62, 0.08).drawRect(40, 796, 515.28, 4)

  // Company Branding
  doc.drawText(data.company.name, 40, 768, {
    font: 'Helvetica-Bold',
    size: 16,
    color: [0.04, 0.04, 0.05],
  })
  doc.drawText(`Company Code: ${data.company.code}`, 40, 752, {
    font: 'Helvetica',
    size: 8.5,
    color: [0.4, 0.39, 0.37],
  })

  // Document Title Badge (Right)
  doc.setFillColor(0.98, 0.96, 0.92).drawRect(380, 742, 175.28, 40, true, false)
  doc.setStrokeColor(0.89, 0.89, 0.9).setLineWidth(0.5).drawRect(380, 742, 175.28, 40, false, true)
  doc.drawText('SALARY STRUCTURE', 392, 764, {
    font: 'Helvetica-Bold',
    size: 10.5,
    color: [0.37, 0.23, 0.09],
  })
  doc.drawText(`Effective: ${data.effectiveFrom}`, 392, 750, {
    font: 'Helvetica',
    size: 8.5,
    color: [0.3, 0.3, 0.3],
  })

  // Employee Details Box
  const boxY = 672
  doc.setFillColor(0.98, 0.98, 0.97).drawRect(40, boxY, 515.28, 52, true, false)
  doc.setStrokeColor(0.89, 0.89, 0.9).setLineWidth(0.5).drawRect(40, boxY, 515.28, 52, false, true)

  doc.drawText('Employee Name', 52, boxY + 34, { font: 'Helvetica', size: 8, color: [0.4, 0.39, 0.37] })
  doc.drawText(data.employee.name, 52, boxY + 19, { font: 'Helvetica-Bold', size: 10 })

  doc.drawText('Employee Code', 235, boxY + 34, { font: 'Helvetica', size: 8, color: [0.4, 0.39, 0.37] })
  doc.drawText(data.employee.employeeCode, 235, boxY + 19, { font: 'Helvetica-Bold', size: 10 })

  doc.drawText('Designation', 390, boxY + 34, { font: 'Helvetica', size: 8, color: [0.4, 0.39, 0.37] })
  doc.drawText(data.employee.designation, 390, boxY + 19, { font: 'Helvetica-Bold', size: 9.5 })

  // Summary Strip (Monthly Gross & Annualized Gross — NOT CTC)
  const sumY = 612
  doc.setFillColor(0.96, 0.96, 0.95).drawRect(40, sumY, 250, 44, true, false)
  doc.setStrokeColor(0.89, 0.89, 0.9).setLineWidth(0.5).drawRect(40, sumY, 250, 44, false, true)
  doc.drawText('MONTHLY GROSS', 52, sumY + 28, { font: 'Helvetica-Bold', size: 7.5, color: [0.4, 0.39, 0.37] })
  doc.drawText(`INR ${data.summary.monthlyGross}`, 52, sumY + 12, { font: 'Helvetica-Bold', size: 12 })

  doc.setFillColor(0.96, 0.96, 0.95).drawRect(305.28, sumY, 250, 44, true, false)
  doc.setStrokeColor(0.89, 0.89, 0.9).setLineWidth(0.5).drawRect(305.28, sumY, 250, 44, false, true)
  doc.drawText('ANNUALIZED GROSS (NOT CTC)', 317.28, sumY + 28, {
    font: 'Helvetica-Bold',
    size: 7.5,
    color: [0.4, 0.39, 0.37],
  })
  doc.drawText(`INR ${data.summary.annualizedGross}`, 317.28, sumY + 12, { font: 'Helvetica-Bold', size: 12 })

  // Earnings Table
  let y = 584
  doc.setFillColor(0.08, 0.08, 0.09).drawRect(40, y - 18, 515.28, 20, true, false)
  doc.drawText('APPROVED EARNINGS', 52, y - 12, { font: 'Helvetica-Bold', size: 8.5, color: [1, 1, 1] })
  doc.drawText('CALCULATION', 270, y - 12, { font: 'Helvetica-Bold', size: 8.5, color: [1, 1, 1] })
  doc.drawText('MONTHLY (INR)', 460, y - 12, { font: 'Helvetica-Bold', size: 8.5, color: [1, 1, 1] })
  y -= 28

  for (const earn of data.earnings) {
    const calcLabel =
      earn.calculationType === 'PERCENTAGE' && earn.percentageValue
        ? `${Number(earn.percentageValue).toFixed(2)}% of ${earn.percentageBasis || 'BASIC'}`
        : 'Fixed Amount'
    doc.drawText(earn.displayName, 52, y, { font: 'Helvetica', size: 9 })
    doc.drawText(calcLabel, 270, y, { font: 'Helvetica', size: 8.5, color: [0.35, 0.35, 0.35] })
    doc.drawText(`INR ${earn.monthlyAmount}`, 440, y, {
      font: 'Helvetica',
      size: 9,
      align: 'right',
      width: 105,
    })
    doc.setStrokeColor(0.92, 0.92, 0.92).setLineWidth(0.5).drawLine(40, y - 5, 555.28, y - 5)
    y -= 18
  }

  doc.setFillColor(0.96, 0.97, 0.96).drawRect(40, y - 14, 515.28, 18, true, false)
  doc.drawText('Total Monthly Earnings (Monthly Gross)', 52, y - 10, { font: 'Helvetica-Bold', size: 9 })
  doc.drawText(`INR ${data.summary.monthlyTotalEarnings}`, 440, y - 10, {
    font: 'Helvetica-Bold',
    size: 9,
    align: 'right',
    width: 105,
  })
  y -= 32

  // Fixed Deductions Table
  doc.setFillColor(0.08, 0.08, 0.09).drawRect(40, y - 18, 515.28, 20, true, false)
  doc.drawText('FIXED DEDUCTIONS', 52, y - 12, { font: 'Helvetica-Bold', size: 8.5, color: [1, 1, 1] })
  doc.drawText('CALCULATION', 270, y - 12, { font: 'Helvetica-Bold', size: 8.5, color: [1, 1, 1] })
  doc.drawText('MONTHLY (INR)', 460, y - 12, { font: 'Helvetica-Bold', size: 8.5, color: [1, 1, 1] })
  y -= 28

  if (data.deductions.length === 0) {
    doc.drawText('No fixed deductions configured.', 52, y, {
      font: 'Helvetica',
      size: 9,
      color: [0.45, 0.45, 0.45],
    })
    y -= 18
  } else {
    for (const ded of data.deductions) {
      const calcLabel =
        ded.calculationType === 'PERCENTAGE' && ded.percentageValue
          ? `${Number(ded.percentageValue).toFixed(2)}% of ${ded.percentageBasis || 'BASIC'}`
          : 'Fixed Amount'
      doc.drawText(ded.displayName, 52, y, { font: 'Helvetica', size: 9 })
      doc.drawText(calcLabel, 270, y, { font: 'Helvetica', size: 8.5, color: [0.35, 0.35, 0.35] })
      doc.drawText(`INR ${ded.monthlyAmount}`, 440, y, {
        font: 'Helvetica',
        size: 9,
        align: 'right',
        width: 105,
      })
      doc.setStrokeColor(0.92, 0.92, 0.92).setLineWidth(0.5).drawLine(40, y - 5, 555.28, y - 5)
      y -= 18
    }
  }

  doc.setFillColor(0.98, 0.96, 0.96).drawRect(40, y - 14, 515.28, 18, true, false)
  doc.drawText('Total Fixed Deductions', 52, y - 10, { font: 'Helvetica-Bold', size: 9 })
  doc.drawText(`INR ${data.summary.monthlyFixedDeductions}`, 440, y - 10, {
    font: 'Helvetica-Bold',
    size: 9,
    align: 'right',
    width: 105,
  })
  y -= 32

  // Pre-statutory Balance Summary (NOT labeled net salary / take-home)
  doc.setFillColor(0.99, 0.96, 0.9).drawRect(40, y - 20, 515.28, 28, true, false)
  doc.setStrokeColor(0.85, 0.62, 0.08).setLineWidth(1).drawRect(40, y - 20, 515.28, 28, false, true)
  doc.drawText('PRE-STATUTORY BALANCE (BEFORE STATUTORY & ADJUSTMENTS)', 52, y - 11, {
    font: 'Helvetica-Bold',
    size: 8.5,
    color: [0.37, 0.23, 0.09],
  })
  doc.drawText(`INR ${data.summary.preStatutoryBalance}`, 420, y - 11, {
    font: 'Helvetica-Bold',
    size: 11,
    align: 'right',
    width: 125,
    color: [0.04, 0.04, 0.05],
  })

  // Disclaimer & Confidentiality Notice
  doc.setStrokeColor(0.86, 0.86, 0.87).setLineWidth(0.5).drawLine(40, 88, 555.28, 88)
  doc.drawText(
    'Note: Actual monthly payslips may vary based on attendance, loss of pay, payroll adjustments, and applicable statutory deductions.',
    40,
    72,
    { font: 'Helvetica', size: 7.5, color: [0.35, 0.35, 0.35] }
  )
  doc.drawText(
    'CONFIDENTIAL: Issued exclusively for personal reference of the named employee. Do not distribute.',
    40,
    58,
    { font: 'Helvetica-Bold', size: 7.5, color: [0.4, 0.39, 0.37] }
  )
  doc.drawText(
    'This document reflects the approved salary structure effective as of the date stated above.',
    40,
    45,
    { font: 'Helvetica', size: 7, color: [0.5, 0.5, 0.5] }
  )

  return doc.build()
}
