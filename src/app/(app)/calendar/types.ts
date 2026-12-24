export type CalendarDayStatus = 'WORKING_DAY' | 'WEEK_OFF' | 'HOLIDAY'

export interface CalendarDay {
  dateKey: string
  dayOfMonth: number
  status: CalendarDayStatus
  label: string | null
  isSaturday: boolean
}

export interface CalendarHoliday {
  id: string
  date: string
  name: string
  isOptional: boolean
}

export interface SaturdayEntry {
  dateKey: string
  dayOfMonth: number
  configured: boolean
  overrideType: 'WORKING_DAY' | 'WEEK_OFF' | 'HOLIDAY' | null
  resolvedStatus: CalendarDayStatus
  description: string | null
  holidayName: string | null
}

export interface MonthCalendar {
  company: { id: string; code: string; name: string; timezone: string }
  year: number
  month: number
  monthName: string
  weeklyOffDays: number[]
  days: CalendarDay[]
  holidays: CalendarHoliday[]
  saturdays: SaturdayEntry[]
  configuredSaturdayCount: number
  totalSaturdayCount: number
  canEdit: boolean
}

export interface AffectedLeaveRequest {
  id: string
  employeeId: string
  employeeName: string
  employeeCode: string
  startDate: string
  endDate: string
  deductibleDays: string
  status: string
}

export interface CompanyOption {
  id: string
  code: string
  name: string
}
