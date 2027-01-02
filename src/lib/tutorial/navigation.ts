const ROUTE_ACTION_LABELS: Readonly<Record<string, string>> = {
  '/dashboard': 'Open Dashboard',
  '/companies': 'Open Companies',
  '/accounts': 'Open Accounts',
  '/audit': 'Open Audit Log',
  '/employees': 'Open Employees',
  '/employees/register': 'Open Employee Registration',
  '/employees/lifecycle': 'Open Lifecycle Queue',
  '/employees/activation-requests': 'Open Activation Requests',
  '/settings/employment': 'Open Employment Masters',
  '/settings/shifts': 'Open Shifts',
  '/settings/week-off': 'Open Week-Off Policy',
  '/settings/holidays': 'Open Holidays',
  '/settings/leave-types': 'Open Leave Types',
  '/settings/leave-accrual': 'Open Leave Accrual',
  '/settings/payroll': 'Open Payroll Settings',
  '/settings/payroll/salary-structures': 'Open Salary Settings',
  '/attendance': 'Open Attendance',
  '/calendar': 'Open Working Calendar',
  '/leaves': 'Open Leaves',
  '/leaves/approvals': 'Open Leave Approvals',
  '/work-reports': 'Open Reports',
  '/salary-zone': 'Open SalaryZone',
  '/payroll': 'Open Payroll',
  '/payroll/settlement': 'Open Full & Final',
  '/recruitment': 'Open Recruitment',
  '/performance': 'Open Performance',
  '/training': 'Open Training',
  '/assets': 'Open Assets',
  '/announcements': 'Open Announcements',
  '/company-mail': 'Open Company Mail',
  '/profile': 'Open My Profile',
  '/institute/courses': 'Open Courses & Batches',
  '/institute/students': 'Open Students',
  '/institute/students/new': 'Open Student Registration',
  '/institute/fees': 'Open Fees Ledger',
  '/institute/assessments': 'Open Assessments',
  '/institute/placements': 'Open Placements',
}

export function getActionLabelForRoute(route?: string): string {
  if (!route) return 'Open Page'
  const normalized = (route.split(/[?#]/)[0] || '/').replace(/\/+$/, '') || '/'
  return ROUTE_ACTION_LABELS[normalized] ?? 'Open Relevant Page'
}

export function dispatchRevealSidebarTarget(params: { href?: string; target?: string }): void {
  if (typeof window === 'undefined') return
  window.dispatchEvent(new CustomEvent('unihr:tutorial-reveal-nav', { detail: params }))
}

/**
 * Checks whether the active document appears to have unsaved user edits inside
 * a form or open dialog before auto-navigating across routes.
 */
export function hasUnsavedFormChanges(): boolean {
  if (typeof document === 'undefined') return false
  if (document.querySelector('[data-unsaved-changes="true"], form[data-dirty="true"]')) {
    return true
  }
  const openDialog = document.querySelector('[role="dialog"][data-state="open"]')
  if (!openDialog) return false
  const inputs = Array.from(
    openDialog.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>(
      'input:not([type="hidden"]):not([type="checkbox"]):not([type="radio"]):not([readonly]), textarea:not([readonly])'
    )
  )
  return inputs.some((el) => el.value !== el.defaultValue && el.value.trim().length > 0)
}

export interface TutorialNavState {
  pendingRoute: string | null
  supersededRoute: string | null
}

export const INITIAL_TUTORIAL_NAV_STATE: TutorialNavState = {
  pendingRoute: null,
  supersededRoute: null,
}

/**
 * Decides whether a tutorial step navigation should call `router.push(targetRoute)`.
 * If the browser is still at `targetRoute` while an older tutorial navigation to a
 * different route is in flight, this does NOT return early — it overrides the older
 * navigation and marks it as superseded for single-shot reconciliation.
 */
export function resolveStepNavigation(params: {
  currentPathname: string
  targetRoute: string
  state: TutorialNavState
  matches: (pathname: string, route: string) => boolean
}): { shouldPush: boolean; nextState: TutorialNavState } {
  const { currentPathname, targetRoute, state, matches } = params
  const alreadyOnTarget = matches(currentPathname, targetRoute)
  const conflictingPending =
    state.pendingRoute !== null && !matches(state.pendingRoute, targetRoute)

  if (alreadyOnTarget && !conflictingPending) {
    return { shouldPush: false, nextState: state }
  }

  return {
    shouldPush: true,
    nextState: {
      pendingRoute: targetRoute,
      supersededRoute: conflictingPending ? state.pendingRoute : state.supersededRoute,
    },
  }
}

/**
 * Reconciles a committed route change against any active tutorial navigation.
 * - If the target route arrived, clears pending/superseded state.
 * - If a superseded in-flight tutorial route arrived while the mission is still active,
 *   requests a single reconciliation push back to `pendingRoute` (never loops).
 * - Any unrelated manual navigation clears state without redirecting.
 */
export function reconcileRouteArrival(params: {
  arrivedPathname: string
  missionActive: boolean
  state: TutorialNavState
  matches: (pathname: string, route: string) => boolean
}): { redirectTo: string | null; nextState: TutorialNavState } {
  const { arrivedPathname, missionActive, state, matches } = params
  if (!state.pendingRoute && !state.supersededRoute) {
    return { redirectTo: null, nextState: state }
  }
  if (!missionActive) {
    return { redirectTo: null, nextState: INITIAL_TUTORIAL_NAV_STATE }
  }
  if (state.pendingRoute && matches(arrivedPathname, state.pendingRoute)) {
    return { redirectTo: null, nextState: INITIAL_TUTORIAL_NAV_STATE }
  }
  if (
    state.pendingRoute &&
    state.supersededRoute &&
    matches(arrivedPathname, state.supersededRoute)
  ) {
    return {
      redirectTo: state.pendingRoute,
      nextState: { pendingRoute: state.pendingRoute, supersededRoute: null },
    }
  }
  // Unrelated manual navigation clears tutorial nav tracking cleanly.
  return { redirectTo: null, nextState: INITIAL_TUTORIAL_NAV_STATE }
}
