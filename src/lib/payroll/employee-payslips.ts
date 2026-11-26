import { Prisma } from '@prisma/client'
import { db } from '@/lib/db'
import { PAYROLL_STATUS } from '@/lib/constants'
import { parseEarningsBreakdown, serializeMoney } from './money'

export interface PaidPayslipSummary {
  id: string
  month: number
  year: number
  status: string
  netPay: string
}

export interface PayslipTableRow {
  id: string
  employeeId: string
  month: number
  year: number
  basic: string | null
  allowances: string | null
  deductions: string
  netPay: string
  status: string
  isLegacy: boolean
  employee: {
    employeeCode: string
    user: { name: string }
  }
}

export function normalizeLineBreakdownStrings(line: {
  gross: Prisma.Decimal | string | number
  deductions: Prisma.Decimal | string | number
  statutory: Prisma.Decimal | string | number
  net: Prisma.Decimal | string | number
  componentBreakdown: string | null
}): { basic: string | null; allowances: string | null; deductions: string; netPay: string } {
  const parsed = parseEarningsBreakdown(line.componentBreakdown)
  const totalDedDec = new Prisma.Decimal(line.deductions.toString()).add(
    new Prisma.Decimal(line.statutory.toString())
  )

  return {
    basic: parsed.basic,
    allowances: parsed.allowances,
    deductions: serializeMoney(totalDedDec),
    netPay: serializeMoney(line.net),
  }
}

/**
 * Returns the most recent PAID payslip summary for an employee (checking v2 PayrollLine first,
 * then legacy Payroll). Never returns DRAFT, LOCKED, or PROCESSED payslips.
 */
export async function getLatestPaidPayslipForEmployee(
  employeeId: string
): Promise<PaidPayslipSummary | null> {
  const latestLine = await db.payrollLine.findFirst({
    where: {
      employeeId,
      run: { status: PAYROLL_STATUS.PAID },
    },
    orderBy: [{ run: { year: 'desc' } }, { run: { month: 'desc' } }, { createdAt: 'desc' }],
    select: {
      id: true,
      net: true,
      run: { select: { month: true, year: true, status: true } },
    },
  })

  if (latestLine) {
    return {
      id: latestLine.id,
      month: latestLine.run.month,
      year: latestLine.run.year,
      status: latestLine.run.status,
      netPay: serializeMoney(latestLine.net),
    }
  }

  const latestLegacy = await db.payroll.findFirst({
    where: {
      employeeId,
      status: PAYROLL_STATUS.PAID,
    },
    orderBy: [{ year: 'desc' }, { month: 'desc' }],
    select: {
      id: true,
      month: true,
      year: true,
      status: true,
      netPay: true,
    },
  })

  if (!latestLegacy) return null

  return {
    id: latestLegacy.id,
    month: latestLegacy.month,
    year: latestLegacy.year,
    status: latestLegacy.status,
    netPay: serializeMoney(latestLegacy.netPay),
  }
}
