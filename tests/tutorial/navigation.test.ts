import { describe, it, expect } from 'vitest'
import {
  INITIAL_TUTORIAL_NAV_STATE,
  reconcileRouteArrival,
  resolveStepNavigation,
} from '@/lib/tutorial/navigation'

const matches = (pathname: string, route: string) =>
  pathname.replace(/\/+$/, '') === route.replace(/\/+$/, '')

describe('tutorial navigation race guard', () => {
  it('skips push when already on target route with no conflicting pending push', () => {
    const res = resolveStepNavigation({
      currentPathname: '/settings/leave-accrual',
      targetRoute: '/settings/leave-accrual',
      state: INITIAL_TUTORIAL_NAV_STATE,
      matches,
    })

    expect(res.shouldPush).toBe(false)
    expect(res.nextState).toEqual(INITIAL_TUTORIAL_NAV_STATE)
  })

  it('pushes and reconciles once when jumping back while an older step navigation is in flight', () => {
    // Step 1: Skip Step starts navigation to /employees/register
    const skip = resolveStepNavigation({
      currentPathname: '/settings/leave-accrual',
      targetRoute: '/employees/register',
      state: INITIAL_TUTORIAL_NAV_STATE,
      matches,
    })
    expect(skip.shouldPush).toBe(true)
    expect(skip.nextState).toEqual({
      pendingRoute: '/employees/register',
      supersededRoute: null,
    })

    // Step 2: User immediately jumps back to /settings/leave-accrual before /employees/register commits
    const jumpBack = resolveStepNavigation({
      currentPathname: '/settings/leave-accrual',
      targetRoute: '/settings/leave-accrual',
      state: skip.nextState,
      matches,
    })
    expect(jumpBack.shouldPush).toBe(true)
    expect(jumpBack.nextState).toEqual({
      pendingRoute: '/settings/leave-accrual',
      supersededRoute: '/employees/register',
    })

    // Step 3: Delayed /employees/register commits -> reconciled ONCE back to /settings/leave-accrual
    const staleArrival = reconcileRouteArrival({
      arrivedPathname: '/employees/register',
      missionActive: true,
      state: jumpBack.nextState,
      matches,
    })
    expect(staleArrival.redirectTo).toBe('/settings/leave-accrual')
    expect(staleArrival.nextState).toEqual({
      pendingRoute: '/settings/leave-accrual',
      supersededRoute: null,
    })

    // Step 4: If /employees/register arrived again, supersededRoute is cleared -> no loop
    const repeated = reconcileRouteArrival({
      arrivedPathname: '/employees/register',
      missionActive: true,
      state: staleArrival.nextState,
      matches,
    })
    expect(repeated.redirectTo).toBeNull()
    expect(repeated.nextState).toEqual(INITIAL_TUTORIAL_NAV_STATE)
  })

  it('clears state on manual navigation to an unrelated route without redirecting', () => {
    const manual = reconcileRouteArrival({
      arrivedPathname: '/dashboard',
      missionActive: true,
      state: { pendingRoute: '/settings/leave-accrual', supersededRoute: '/employees/register' },
      matches,
    })

    expect(manual.redirectTo).toBeNull()
    expect(manual.nextState).toEqual(INITIAL_TUTORIAL_NAV_STATE)
  })

  it('never redirects after the mission is exited or paused', () => {
    const exited = reconcileRouteArrival({
      arrivedPathname: '/employees/register',
      missionActive: false,
      state: { pendingRoute: '/settings/leave-accrual', supersededRoute: '/employees/register' },
      matches,
    })

    expect(exited.redirectTo).toBeNull()
    expect(exited.nextState).toEqual(INITIAL_TUTORIAL_NAV_STATE)
  })

  it('clears state cleanly when the intended target route arrives', () => {
    const arrived = reconcileRouteArrival({
      arrivedPathname: '/settings/leave-accrual',
      missionActive: true,
      state: { pendingRoute: '/settings/leave-accrual', supersededRoute: '/employees/register' },
      matches,
    })

    expect(arrived.redirectTo).toBeNull()
    expect(arrived.nextState).toEqual(INITIAL_TUTORIAL_NAV_STATE)
  })
})
