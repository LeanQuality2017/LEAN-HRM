import type { MonthCalendar } from './types'

export interface KeyedCalendarData {
  key: string
  data: MonthCalendar
}

export interface KeyedCalendarError {
  key: string
  message: string
}

export interface CalendarViewState {
  activeKey: string
  visibleData: MonthCalendar | null
  visibleError: string | null
  isTransitioning: boolean
  controlsEnabled: boolean
}

export function buildCalendarSelectionKey(companyId: string, year: number, month: number): string {
  return `${companyId}:${year}:${month}`
}

export function isCurrentCalendarRequest(params: {
  requestId: number
  latestRequestId: number
  requestKey: string
  activeKey: string
  aborted: boolean
}): boolean {
  return (
    !params.aborted &&
    params.requestId === params.latestRequestId &&
    params.requestKey === params.activeKey
  )
}

/**
 * Ensures displayed data, errors, and actionable controls strictly belong to the
 * active company/year/month selection — including on the render before effects run.
 */
export function deriveCalendarViewState(params: {
  companyId: string
  year: number
  month: number
  loaded: KeyedCalendarData | null
  loadError: KeyedCalendarError | null
  loading: boolean
}): CalendarViewState {
  const activeKey = buildCalendarSelectionKey(params.companyId, params.year, params.month)
  const matchesLoaded = params.loaded?.key === activeKey
  const matchesError = params.loadError?.key === activeKey
  const visibleData = matchesLoaded ? params.loaded!.data : null
  const visibleError = matchesError ? params.loadError!.message : null
  const isTransitioning = Boolean(params.companyId) && !matchesLoaded && !matchesError
  const controlsEnabled = Boolean(visibleData) && !params.loading && !visibleError

  return {
    activeKey,
    visibleData,
    visibleError,
    isTransitioning,
    controlsEnabled,
  }
}
