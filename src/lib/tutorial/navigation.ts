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
