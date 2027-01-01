import { Prisma } from '@prisma/client'
import { db } from '@/lib/db'
import { PAYROLL_STATUS } from '@/lib/constants'
import { parseEarningsBreakdown, round, serializeMoney, sub, toDecimal, ZERO } from './money'

export interface DeductionSplit {
  totalDeductions: Prisma.Decimal
  statutoryDeductions: Prisma.Decimal
  otherDeductions: Prisma.Decimal
  isAmbiguous: boolean
}

/**
 * Splits a V2 PayrollLine's authoritative `deductions` total (which ALREADY includes statutory)
 * into statutory and other deductions using Decimal arithmetic without double-counting.
 * For ambiguous historical records (statutory < 0 or statutory > totalDeductions), preserves
 * totalDeductions untouched and avoids fabricating negative other deductions.
 */
export function deriveDeductionSplit(
  deductions: Prisma.Decimal | string | number | null | undefined,
  statutory: Prisma.Decimal | string | number | null | undefined
): DeductionSplit {
  const totalDeductions = round(toDecimal(deductions), 2)
  if (statutory === null || statutory === undefined || statutory === '') {
    return {
      totalDeductions,
      statutoryDeductions: ZERO,
      otherDeductions: totalDeductions,
      isAmbiguous: false,
    }
  }
  const rawStatutory = round(toDecimal(statutory), 2)
  if (rawStatutory.isNegative() || rawStatutory.greaterThan(totalDeductions)) {
    return {
      totalDeductions,
      statutoryDeductions: ZERO,
      otherDeductions: totalDeductions,
      isAmbiguous: true,
    }
  }
  return {
    totalDeductions,
    statutoryDeductions: rawStatutory,
    otherDeductions: round(sub(totalDeductions, rawStatutory), 2),
    isAmbiguous: false,
  }
}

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
  isManual?: boolean | null
  gross: Prisma.Decimal | string | number
  deductions: Prisma.Decimal | string | number
  statutory: Prisma.Decimal | string | number
  net: Prisma.Decimal | string | number
  componentBreakdown: string | null
}): { basic: string | null; allowances: string | null; deductions: string; netPay: string } {
  const parsed = parseEarningsBreakdown(line.componentBreakdown, {
    isManual: line.isManual,
    gross: line.gross,
  })

  return {
    basic: parsed.basic,
    allowances: parsed.allowances,
    // PayrollLine.deductions already includes statutory deductions (engine.ts); do not add line.statutory again.
    deductions: serializeMoney(line.deductions),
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
