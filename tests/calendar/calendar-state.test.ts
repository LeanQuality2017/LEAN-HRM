import { describe, it, expect } from 'vitest'
import {
  buildCalendarSelectionKey,
  deriveCalendarViewState,
  isCurrentCalendarRequest,
} from '@/app/(app)/calendar/calendar-state'
import type { MonthCalendar } from '@/app/(app)/calendar/types'

function makeCalendar(code: string, id: string, year: number, month: number): MonthCalendar {
  return {
    company: { id, code, name: code, timezone: 'Asia/Kolkata' },
    year,
    month,
    monthName: 'January',
    weeklyOffDays: [0],
    days: [],
    holidays: [],
    saturdays: [],
    configuredSaturdayCount: 0,
    totalSaturdayCount: 5,
    canEdit: true,
  }
}

describe('calendar-state stale selection guard', () => {
  it('hides previous company data and disables controls immediately on selection change', () => {
    const lkeKey = buildCalendarSelectionKey('lke', 2027, 1)
    const state = deriveCalendarViewState({
      companyId: 'lqs',
      year: 2027,
      month: 1,
      loaded: { key: lkeKey, data: makeCalendar('LKE', 'lke', 2027, 1) },
      loadError: null,
      loading: false, // Even on the render before useEffect sets loading=true
    })

    expect(state.visibleData).toBeNull()
    expect(state.visibleError).toBeNull()
    expect(state.isTransitioning).toBe(true)
    expect(state.controlsEnabled).toBe(false)
  })

  it('hides previous month data on month/year switches', () => {
    const janKey = buildCalendarSelectionKey('lke', 2027, 1)
    const state = deriveCalendarViewState({
      companyId: 'lke',
      year: 2027,
      month: 2,
      loaded: { key: janKey, data: makeCalendar('LKE', 'lke', 2027, 1) },
      loadError: null,
      loading: true,
    })

    expect(state.visibleData).toBeNull()
    expect(state.isTransitioning).toBe(true)
    expect(state.controlsEnabled).toBe(false)
  })

  it('surfaces error for active selection without exposing prior company controls', () => {
    const lkeKey = buildCalendarSelectionKey('lke', 2027, 1)
    const lqsKey = buildCalendarSelectionKey('lqs', 2027, 1)
    const state = deriveCalendarViewState({
      companyId: 'lqs',
      year: 2027,
      month: 1,
      loaded: { key: lkeKey, data: makeCalendar('LKE', 'lke', 2027, 1) },
      loadError: { key: lqsKey, message: 'Server error' },
      loading: false,
    })

    expect(state.visibleData).toBeNull()
    expect(state.visibleError).toBe('Server error')
    expect(state.isTransitioning).toBe(false)
    expect(state.controlsEnabled).toBe(false)
  })

  it('rejects out-of-order, aborted, and wrong-key responses in A -> B -> A race', () => {
    const lkeKey = buildCalendarSelectionKey('lke', 2027, 1)
    const lqsKey = buildCalendarSelectionKey('lqs', 2027, 1)

    // B (req 2) arrives late while A (req 3) is active
    expect(
      isCurrentCalendarRequest({
        requestId: 2,
        latestRequestId: 3,
        requestKey: lqsKey,
        activeKey: lkeKey,
        aborted: false,
      })
    ).toBe(false)

    // Aborted request is ignored even if ids match
    expect(
      isCurrentCalendarRequest({
        requestId: 3,
        latestRequestId: 3,
        requestKey: lkeKey,
        activeKey: lkeKey,
        aborted: true,
      })
    ).toBe(false)

    // Latest active request is accepted
    expect(
      isCurrentCalendarRequest({
        requestId: 3,
        latestRequestId: 3,
        requestKey: lkeKey,
        activeKey: lkeKey,
        aborted: false,
      })
    ).toBe(true)
  })

  it('enables controls only when loaded data matches active key and is not loading', () => {
    const lkeKey = buildCalendarSelectionKey('lke', 2027, 1)
    const state = deriveCalendarViewState({
      companyId: 'lke',
      year: 2027,
      month: 1,
      loaded: { key: lkeKey, data: makeCalendar('LKE', 'lke', 2027, 1) },
      loadError: null,
      loading: false,
    })

    expect(state.visibleData?.company.code).toBe('LKE')
    expect(state.visibleError).toBeNull()
    expect(state.isTransitioning).toBe(false)
    expect(state.controlsEnabled).toBe(true)
  })
})
