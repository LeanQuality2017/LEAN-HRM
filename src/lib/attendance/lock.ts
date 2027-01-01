import { Prisma, PrismaClient } from '@prisma/client'
import { db } from '@/lib/db'
import { ApiError } from '@/lib/api-auth'
import { businessDateKey, DEFAULT_TIMEZONE } from '@/lib/shared/timezone'

const LOCKED_PAYROLL_STATUSES = ['LOCKED', 'PROCESSED', 'PAID']

async function resolvePayrollPeriodForDate(
  companyId: string,
  date: Date | string,
  client: Prisma.TransactionClient | PrismaClient,
  companyTimezone?: string
): Promise<{ month: number; year: number }> {
  let tz = companyTimezone
  if (!tz) {
    const comp = await client.company.findUnique({
      where: { id: companyId },
      select: { timezone: true },
    })
    tz = comp?.timezone
  }

  const dateKey = businessDateKey(date, tz || DEFAULT_TIMEZONE)
  const [y, m] = dateKey.split('-').map(Number)

  return { month: m, year: y }
}

export interface LockedPayrollRunRow {
  id: string
  companyId: string
  month: number
  year: number
  status: string
}

/**
 * Acquires a canonical transaction-scoped PostgreSQL advisory lock keyed by
 * (companyId, year, month) to serialize payroll generation, recalculation,
 * status transitions, revert, legacy payment, and Full & Final settlement overlap decisions.
 */
export async function lockPayrollPeriod(
  tx: Prisma.TransactionClient,
  companyId: string,
  year: number,
  month: number
): Promise<void> {
  if (
    !Number.isInteger(year) ||
    year < 1900 ||
    year > 3000 ||
    !Number.isInteger(month) ||
    month < 1 ||
    month > 12
  ) {
    throw new ApiError(400, 'Invalid payroll period for locking')
  }
  const lockKey = `payroll_period:${companyId}:${year}:${String(month).padStart(2, '0')}`
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${lockKey}))`
}

/**
 * Acquires a PostgreSQL FOR UPDATE row lock on a PayrollRun inside an active transaction.
 * Serializes concurrent status transitions, exception resolutions, draft recalculations,
 * and attendance regularisations targeting the same payroll run.
 */
export async function lockPayrollRunRow(
  tx: Prisma.TransactionClient,
  runId: string
): Promise<LockedPayrollRunRow | null> {
  const rows = await tx.$queryRaw<LockedPayrollRunRow[]>`
    SELECT id, "companyId", month, year, status
    FROM "PayrollRun"
    WHERE id = ${runId}
    FOR UPDATE
  `
  return rows[0] ?? null
}

/**
 * Acquires a PostgreSQL FOR UPDATE row lock on the PayrollRun covering (companyId, date),
 * if one exists. Must be called inside an active transaction before mutating attendance.
 */
export async function lockPayrollRunForDate(
  tx: Prisma.TransactionClient,
  companyId: string,
  date: Date | string,
  companyTimezone?: string
): Promise<LockedPayrollRunRow | null> {
  const { month, year } = await resolvePayrollPeriodForDate(companyId, date, tx, companyTimezone)
  const rows = await tx.$queryRaw<LockedPayrollRunRow[]>`
    SELECT id, "companyId", month, year, status
    FROM "PayrollRun"
    WHERE "companyId" = ${companyId}
      AND month = ${month}
      AND year = ${year}
    FOR UPDATE
  `
  return rows[0] ?? null
}

/**
 * Checks whether attendance is locked for the given company and date.
 * Attendance mutations are locked once a PayrollRun exists in LOCKED, PROCESSED, or PAID.
 * Throws ApiError(409, "Attendance locked: payroll for <month>/<year> is <status>") if locked.
 */
export async function assertAttendanceNotLocked(
  companyId: string,
  date: Date | string,
  tx?: Prisma.TransactionClient | PrismaClient,
  companyTimezone?: string,
  options?: { allowLockedStatus?: boolean }
): Promise<void> {
  const client = tx || db
  const { month: m, year: y } = await resolvePayrollPeriodForDate(companyId, date, client, companyTimezone)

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

  const blockingStatuses = options?.allowLockedStatus
    ? ['PROCESSED', 'PAID']
    : LOCKED_PAYROLL_STATUSES

  if (payrollRun && blockingStatuses.includes(payrollRun.status)) {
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
  const client = tx || db
  const { month: m, year: y } = await resolvePayrollPeriodForDate(companyId, date, client, companyTimezone)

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

  if (payrollRun && LOCKED_PAYROLL_STATUSES.includes(payrollRun.status)) {
    return { locked: true, status: payrollRun.status, month: m, year: y }
  }

  return { locked: false, month: m, year: y }
}
