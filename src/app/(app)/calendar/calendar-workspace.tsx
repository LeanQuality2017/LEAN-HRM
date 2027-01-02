'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { CalendarDays, ChevronLeft, ChevronRight, Loader2, RotateCcw } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Label } from '@/components/ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import {
  buildCalendarSelectionKey,
  deriveCalendarViewState,
  isCurrentCalendarRequest,
  type KeyedCalendarData,
  type KeyedCalendarError,
} from './calendar-state'
import { HolidayDrawer } from './holiday-drawer'
import { SaturdayPanel } from './saturday-panel'
import type { CompanyOption, MonthCalendar } from './types'

const WEEKDAY_SHORT = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']
const MONTH_NAMES = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December',
]

function monthName(month: number): string {
  return MONTH_NAMES[month - 1] ?? ''
}

export function CalendarWorkspace({
  companies,
  initialCompanyId,
  initialYear,
  initialMonth,
}: {
  companies: CompanyOption[]
  initialCompanyId: string
  initialYear: number
  initialMonth: number
}) {
  const [companyId, setCompanyId] = useState(initialCompanyId)
  const [year, setYear] = useState(initialYear)
  const [month, setMonth] = useState(initialMonth)
  const [loaded, setLoaded] = useState<KeyedCalendarData | null>(null)
  const [loading, setLoading] = useState(false)
  const [loadError, setLoadError] = useState<KeyedCalendarError | null>(null)

  const activeKey = buildCalendarSelectionKey(companyId, year, month)
  const activeKeyRef = useRef(activeKey)

  const requestIdRef = useRef(0)
  const abortControllerRef = useRef<AbortController | null>(null)

  useEffect(() => {
    activeKeyRef.current = activeKey
  }, [activeKey])

  const load = useCallback(async () => {
    if (!companyId) return
    const reqKey = buildCalendarSelectionKey(companyId, year, month)
    const reqId = requestIdRef.current + 1
    requestIdRef.current = reqId

    abortControllerRef.current?.abort()
    const controller = new AbortController()
    abortControllerRef.current = controller

    setLoading(true)
    setLoadError((prev) => (prev?.key === reqKey ? null : prev))
    try {
      const res = await fetch(
        `/api/calendar/month?companyId=${encodeURIComponent(companyId)}&month=${month}&year=${year}`,
        { cache: 'no-store', signal: controller.signal }
      )
      const json = await res.json().catch(() => ({}))
      if (
        !isCurrentCalendarRequest({
          requestId: reqId,
          latestRequestId: requestIdRef.current,
          requestKey: reqKey,
          activeKey: activeKeyRef.current,
          aborted: controller.signal.aborted,
        })
      ) {
        return
      }
      if (!res.ok) {
        const msg = json.error || 'Could not load the working calendar.'
        setLoaded(null)
        setLoadError({ key: reqKey, message: msg })
        return
      }
      setLoadError(null)
      setLoaded({ key: reqKey, data: json.data as MonthCalendar })
    } catch (err: unknown) {
      if (
        controller.signal.aborted ||
        (err instanceof DOMException && err.name === 'AbortError')
      ) {
        return
      }
      if (
        !isCurrentCalendarRequest({
          requestId: reqId,
          latestRequestId: requestIdRef.current,
          requestKey: reqKey,
          activeKey: activeKeyRef.current,
          aborted: false,
        })
      ) {
        return
      }
      const msg = err instanceof Error ? err.message : 'Could not load the working calendar.'
      setLoaded(null)
      setLoadError({ key: reqKey, message: msg })
    } finally {
      if (
        isCurrentCalendarRequest({
          requestId: reqId,
          latestRequestId: requestIdRef.current,
          requestKey: reqKey,
          activeKey: activeKeyRef.current,
          aborted: controller.signal.aborted,
        })
      ) {
        setLoading(false)
      }
    }
  }, [companyId, month, year])

  useEffect(() => {
    void load()
    return () => {
      abortControllerRef.current?.abort()
    }
  }, [load])

  const { visibleData, visibleError, isTransitioning } = deriveCalendarViewState({
    companyId,
    year,
    month,
    loaded,
    loadError,
    loading,
  })
  const showLoading = loading || isTransitioning

  function shiftMonth(delta: number) {
    let nextMonth = month + delta
    let nextYear = year
    if (nextMonth < 1) {
      nextMonth = 12
      nextYear -= 1
    } else if (nextMonth > 12) {
      nextMonth = 1
      nextYear += 1
    }
    setMonth(nextMonth)
    setYear(nextYear)
  }

  const handleChangedForKey = useCallback(
    (sourceKey: string) => {
      if (activeKeyRef.current === sourceKey) {
        void load()
      }
    },
    [load]
  )

  const grid = useMemo(() => {
    if (!visibleData) return []
    const firstWeekday = new Date(`${visibleData.days[0]?.dateKey ?? `${year}-${month}-01`}T00:00:00.000Z`).getUTCDay()
    const cells: Array<MonthCalendar['days'][number] | null> = Array.from({ length: firstWeekday }, () => null)
    for (const day of visibleData.days) cells.push(day)
    while (cells.length % 7 !== 0) cells.push(null)
    return cells
  }, [visibleData, month, year])

  return (
    <div className="space-y-5">
      <header className="space-y-1">
        <h1 className="text-xl font-bold">Working Calendar</h1>
        <p className="text-sm text-muted-foreground">
          Company working days, public holidays and the Saturday setup used for leave and attendance.
        </p>
      </header>

      <div className="flex flex-wrap items-end gap-3">
        <div className="space-y-1.5 min-w-[200px]">
          <Label htmlFor="calendar-company">Company</Label>
          <Select value={companyId} onValueChange={setCompanyId}>
            <SelectTrigger id="calendar-company" className="min-h-11 w-[240px]" aria-label="Company">
              <SelectValue placeholder="Select a company" />
            </SelectTrigger>
            <SelectContent>
              {companies.map((company) => (
                <SelectItem key={company.id} value={company.id}>
                  {company.code} · {company.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>

        <div className="flex items-center gap-1.5">
          <Button
            type="button"
            variant="outline"
            size="icon"
            aria-label="Previous month"
            className="min-h-11 min-w-11"
            onClick={() => shiftMonth(-1)}
          >
            <ChevronLeft className="h-4 w-4" />
          </Button>
          <span className="min-w-[140px] text-center text-sm font-medium tabular-nums" data-testid="calendar-month-label">
            {monthName(month)} {year}
          </span>
          <Button
            type="button"
            variant="outline"
            size="icon"
            aria-label="Next month"
            className="min-h-11 min-w-11"
            onClick={() => shiftMonth(1)}
          >
            <ChevronRight className="h-4 w-4" />
          </Button>
        </div>

        {visibleData && (
          <HolidayDrawer
            key={activeKey}
            companyId={visibleData.company.id}
            year={visibleData.year}
            month={visibleData.month}
            holidays={visibleData.holidays}
            canEdit={visibleData.canEdit}
            onChanged={() => handleChangedForKey(activeKey)}
          />
        )}
      </div>

      {visibleError && (
        <div
          role="alert"
          aria-live="polite"
          className="flex flex-wrap items-center justify-between gap-2 text-sm text-destructive border border-destructive/40 bg-destructive/10 rounded-lg p-3"
        >
          <span>{visibleError}</span>
          <Button type="button" variant="outline" size="sm" className="min-h-9" onClick={() => void load()}>
            <RotateCcw className="h-3.5 w-3.5 mr-1.5" aria-hidden="true" /> Retry
          </Button>
        </div>
      )}

      <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_380px] items-start" aria-busy={showLoading}>
        <section aria-labelledby="calendar-grid-heading" className="border border-border rounded-lg bg-card overflow-hidden">
          <h2 id="calendar-grid-heading" className="sr-only">
            {monthName(month)} {year} calendar
          </h2>
          <div className="flex items-center justify-between gap-2 border-b border-border px-3 py-2">
            <span className="text-sm font-medium">{monthName(month)} {year}</span>
            {showLoading && <Loader2 className="h-4 w-4 animate-spin text-muted-foreground" aria-label="Loading" />}
          </div>
          {!visibleData ? (
            <div className="p-8 text-center text-sm text-muted-foreground">
              {showLoading
                ? `Loading ${monthName(month)} ${year} calendar…`
                : visibleError
                  ? 'Calendar unavailable. Use Retry above to try again.'
                  : 'No calendar available for this selection.'}
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full border-collapse text-sm">
                <caption className="sr-only">{monthName(month)} {year} working calendar</caption>
                <thead>
                  <tr className="border-b border-border">
                    {WEEKDAY_SHORT.map((day, index) => (
                      <th
                        key={day}
                        scope="col"
                        className={`px-1 py-2 text-xs font-medium uppercase tracking-wide ${
                          index === 6 ? 'text-brand-brown bg-brand-gold/25' : 'text-muted-foreground'
                        }`}
                      >
                        {day}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {Array.from({ length: grid.length / 7 }, (_, weekIndex) => (
                    <tr key={weekIndex} className="border-b border-border last:border-b-0">
                      {grid.slice(weekIndex * 7, weekIndex * 7 + 7).map((day, dayIndex) => (
                        <td
                          key={day?.dateKey ?? `empty-${weekIndex}-${dayIndex}`}
                          className={`align-top px-1 py-1.5 sm:px-2 ${
                            day?.isSaturday ? 'bg-brand-gold/15' : ''
                          }`}
                        >
                          {day ? (
                            <div className="space-y-0.5">
                              <span
                                className={`inline-flex h-6 min-w-6 items-center justify-center rounded-md px-1 text-xs font-semibold tabular-nums ${
                                  day.status === 'WORKING_DAY'
                                    ? 'bg-primary text-primary-foreground'
                                    : day.status === 'HOLIDAY'
                                      ? 'bg-brand-gold text-brand-gold-foreground'
                                      : 'bg-muted text-muted-foreground'
                                }`}
                                title={day.label ?? day.status}
                              >
                                {day.dayOfMonth}
                              </span>
                              <span className="block text-[10px] leading-tight text-muted-foreground sm:text-[11px]">
                                <span className="sr-only">{day.status}: </span>
                                {day.label ?? (day.status === 'WORKING_DAY' ? 'Working' : day.status === 'HOLIDAY' ? 'Holiday' : 'Weekly off')}
                              </span>
                            </div>
                          ) : null}
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          <div className="flex flex-wrap gap-x-4 gap-y-1 border-t border-border px-3 py-2 text-[11px] text-muted-foreground">
            <span className="inline-flex items-center gap-1.5">
              <span className="h-3 w-3 rounded bg-primary" aria-hidden="true" /> Working day
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="h-3 w-3 rounded bg-brand-gold" aria-hidden="true" /> Public holiday
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="h-3 w-3 rounded bg-muted" aria-hidden="true" /> Weekly off
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="h-3 w-3 rounded bg-brand-gold/40" aria-hidden="true" /> Saturday
            </span>
          </div>
        </section>

        <div className="space-y-4">
          {visibleData ? (
            <SaturdayPanel
              key={activeKey}
              companyId={visibleData.company.id}
              year={visibleData.year}
              month={visibleData.month}
              saturdays={visibleData.saturdays}
              canEdit={visibleData.canEdit}
              onChanged={() => handleChangedForKey(activeKey)}
            />
          ) : (
            !showLoading && !visibleError && (
              <p className="flex items-center gap-2 text-sm text-muted-foreground">
                <CalendarDays className="h-4 w-4" aria-hidden="true" /> No calendar available for this company.
              </p>
            )
          )}
        </div>
      </div>
    </div>
  )
}
