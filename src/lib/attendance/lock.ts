import { Prisma, PrismaClient } from '@prisma/client'
import { db } from '@/lib/db'
import { ApiError } from '@/lib/api-auth'
import { normalizeDateKey, DEFAULT_TIMEZONE } from '@/lib/calendar'

/**
 * Checks whether attendance is locked for the given company and date.
 * Attendance mutations are locked once a PayrollRun exists in PROCESSED or PAID.
 * Throws ApiError(409, "Attendance locked: payroll for <month>/<year> is <status>") if locked.
 */
export async function assertAttendanceNotLocked(
  companyId: string,
  date: Date | string,
  tx?: Prisma.TransactionClient | PrismaClient,
  companyTimezone?: string
): Promise<void> {
  const client = (tx || db) as any
  if (!client.payrollRun?.findUnique) {
    return
  }
  let tz = companyTimezone
  if (!tz && client.company?.findUnique) {
    const comp = await client.company.findUnique({
      where: { id: companyId },
      select: { timezone: true },
    })
    tz = comp?.timezone
  }
  const dateKey = normalizeDateKey(date, tz || DEFAULT_TIMEZONE)
  const [y, m] = dateKey.split('-').map(Number)

  const payrollRun = await client.payrollRun.findUnique({
    where: {
      companyId_month_year: {
        companyId,
        month: m,
        year: y,
      },
    },
    select: { status: true },
  })

  if (payrollRun && (payrollRun.status === 'PROCESSED' || payrollRun.status === 'PAID')) {
    throw new ApiError(409, `Attendance locked: payroll for ${m}/${y} is ${payrollRun.status}`)
  }
}

/**
 * Returns true if attendance is locked for the given company and date.
 */
export async function isAttendanceLocked(
  companyId: string,
  date: Date | string,
  tx?: Prisma.TransactionClient | PrismaClient,
  companyTimezone?: string
): Promise<{ locked: boolean; status?: string; month?: number; year?: number }> {
  const client = (tx || db) as any
  if (!client.payrollRun?.findUnique) {
    return { locked: false }
  }
  let tz = companyTimezone
  if (!tz && client.company?.findUnique) {
    const comp = await client.company.findUnique({
      where: { id: companyId },
      select: { timezone: true },
    })
    tz = comp?.timezone
  }
  const dateKey = normalizeDateKey(date, tz || DEFAULT_TIMEZONE)
  const [y, m] = dateKey.split('-').map(Number)

  const payrollRun = await client.payrollRun.findUnique({
    where: {
      companyId_month_year: {
        companyId,
        month: m,
        year: y,
      },
    },
    select: { status: true },
  })

  if (payrollRun && (payrollRun.status === 'PROCESSED' || payrollRun.status === 'PAID')) {
    return { locked: true, status: payrollRun.status, month: m, year: y }
  }

  return { locked: false, month: m, year: y }
}
