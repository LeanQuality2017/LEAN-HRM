import { zonedDateKey } from '@/lib/attendance/timezone'

export interface FullAndFinalPayrollPeriod {
  month: number
  year: number
}

/**
 * Resolves the calendar payroll period (month/year) that contains the exit date
 * in the company timezone. PayrollRun rows are keyed by this calendar month, so
 * the same resolution is used to detect an exit-month payroll overlap.
 */
export function exitMonthPayrollPeriod(
  exitDate: Date | string,
  timeZone: string = 'Asia/Kolkata'
): FullAndFinalPayrollPeriod {
  const dateKey = zonedDateKey(exitDate, timeZone)
  const [year, month] = dateKey.split('-').map(Number)
  return { month, year }
}
