import type { TutorialDefinition } from './types'

export type OnboardingStatus = 'pending' | 'started' | 'skipped' | 'completed'

export interface OnboardingContent {
  title: string
  subtitle: string
  primaryActionLabel: string
  launchMode: 'mission' | 'tutorial'
  responsibilities: string[]
  firstActions: string[]
  recommendedTutorialId: string
  recommendedMissionId: string
  contextualNotes: string[]
}

const ONBOARDING_PREFIX = 'unihr:onboarding:v1'
const ONBOARDING_SNOOZE_PREFIX = 'unihr:onboarding:snoozed:v1'
const MODULE_HINT_DISMISSED_PREFIX = 'unihr:module-hint:dismissed:v1'

const ELIGIBLE_ONBOARDING_ROUTES: ReadonlySet<string> = new Set([
  '/dashboard',
  '/companies',
])

function sanitize(value: string): string {
  const cleaned = value.trim().replace(/[^a-zA-Z0-9._,-]/g, '_')
  return cleaned.length > 0 ? cleaned.slice(0, 128) : 'default'
}

export function buildOnboardingStorageKey(
  userId: string,
  role: string,
  companyKey: string
): string {
  return [ONBOARDING_PREFIX, sanitize(userId), sanitize(role), sanitize(companyKey)].join(':')
}

export function buildOnboardingSnoozeKey(
  userId: string,
  role: string,
  companyKey: string
): string {
  return [ONBOARDING_SNOOZE_PREFIX, sanitize(userId), sanitize(role), sanitize(companyKey)].join(':')
}

export function buildModuleHintDismissedKey(
  userId: string,
  role: string,
  companyKey: string,
  tutorialId: string
): string {
  return [
    MODULE_HINT_DISMISSED_PREFIX,
    sanitize(userId),
    sanitize(role),
    sanitize(companyKey),
    sanitize(tutorialId),
  ].join(':')
}

export function clearOnboardingSnoozeKeys(storage: Storage | null | undefined): void {
  if (!storage) return
  try {
    const keysToRemove: string[] = []
    for (let i = 0; i < storage.length; i += 1) {
      const key = storage.key(i)
      if (key && key.startsWith(`${ONBOARDING_SNOOZE_PREFIX}:`)) {
        keysToRemove.push(key)
      }
    }
    for (const key of keysToRemove) {
      storage.removeItem(key)
    }
  } catch {
    // Ignore storage access errors in restricted contexts.
  }
}

export function isEligibleOnboardingRoute(pathname: string): boolean {
  const normalized = (pathname.split(/[?#]/)[0] || '/').replace(/\/+$/, '') || '/'
  return ELIGIBLE_ONBOARDING_ROUTES.has(normalized)
}

const MODULE_HINT_EXCLUDED_ROUTES: ReadonlySet<string> = new Set([
  '/dashboard',
  '/employees/register',
  '/institute/students/new',
])

export function findModuleTourForRoute(
  pathname: string,
  tutorials: TutorialDefinition[]
): TutorialDefinition | null {
  const normalized = (pathname.split(/[?#]/)[0] || '/').replace(/\/+$/, '') || '/'
  if (!normalized || MODULE_HINT_EXCLUDED_ROUTES.has(normalized)) return null
  return (
    tutorials.find((tutorial) => {
      if (!tutorial.route) return false
      const route = tutorial.route.replace(/\/+$/, '') || '/'
      return route === normalized
    }) ?? null
  )
}

export function isOnboardingStatus(value: string | null): value is OnboardingStatus {
  return value === 'pending' || value === 'started' || value === 'skipped' || value === 'completed'
}

export function getOnboardingContent(params: {
  role: string
  hasInstituteScope?: boolean
  companyCount?: number
  displayName?: string | null
  greeting?: string | null
}): OnboardingContent {
  const {
    role,
    hasInstituteScope = false,
    companyCount = 1,
    displayName = null,
    greeting = null,
  } = params
  const contextualNotes: string[] = []
  const safeDisplayName = typeof displayName === 'string' ? displayName.trim() : ''
  const safeGreeting = typeof greeting === 'string' && greeting.trim() ? greeting.trim() : 'Welcome back'
  const personalized = safeDisplayName.length > 0
  const title = personalized ? `${safeGreeting}, ${safeDisplayName}!` : 'Welcome to LEAN CUBE!'
  const withBrand = (subtitle: string) =>
    personalized ? `Welcome to LEAN CUBE! ${subtitle}` : subtitle

  if (companyCount > 1 && role === 'EMPLOYEE') {
    contextualNotes.push(
      'Shared employee access: your profile links to multiple companies for employment records only.'
    )
  }
  if (hasInstituteScope && role !== 'EMPLOYEE') {
    contextualNotes.push(
      role === 'HR'
        ? 'YBW Institute access: you can manage students, courses, batches, assessments, and placements. Fee records are read-only for HR.'
        : 'YBW Institute access: you can manage the full student, course, batch, fee, assessment, and placement pipeline.'
    )
  }
  if (role === 'COMPANY_ADMIN') {
    contextualNotes.push(
      'Reporting managers review direct-report work reports and receive leave notifications within authorized company scope.'
    )
  }
  if (role === 'SUPER_ADMIN') {
    contextualNotes.push(
      'Owner workspace: no personal attendance, leave, salary, or EOD report duties apply. Financial amounts stay masked until you click Reveal amounts.'
    )
  }

  switch (role) {
    case 'SUPER_ADMIN':
      return {
        title,
        subtitle: withBrand("Let's set up your organization together."),
        primaryActionLabel: 'Start Guided Setup',
        launchMode: 'mission',
        responsibilities: [
          'Monitor consolidated KPIs, company comparison, analytics charts, and pending approvals from the Owner Dashboard.',
          'Register employees, create independent Super Admin or delegated Company Admin/HR accounts, and manage approvals including emergency on-behalf leave.',
          'Review administrative settings, official Company Mail monitoring, payroll readiness, and audit history.',
        ],
        firstActions: [
          'Start Guided Setup walks through your organization checklist step by step (Explore or Practice mode).',
          'Use the Learn button in the header anytime to resume or replay guides.',
        ],
        recommendedTutorialId: 'super-admin-dashboard',
        recommendedMissionId: 'super-admin-fresh-start',
        contextualNotes,
      }
    case 'COMPANY_ADMIN':
      return {
        title,
        subtitle: withBrand("Let's orient your Company Admin workspace."),
        primaryActionLabel: 'Start Guided Tour',
        launchMode: 'tutorial',
        responsibilities: [
          'Manage employees, lifecycle recommendations, and employment masters for your companies.',
          'Approve or reject leave requests and monitor attendance and work reports.',
          'Review payroll readiness and audit events within your company scope.',
        ],
        firstActions: [
          'Start the guided tour to see your pending actions and navigation.',
          'Open Leave Approvals or Employee Lifecycle Queue to handle waiting items.',
        ],
        recommendedTutorialId: 'company-admin-dashboard',
        recommendedMissionId: 'mission-leave-approvals',
        contextualNotes,
      }
    case 'HR':
      return {
        title,
        subtitle: withBrand("Let's walk through your HR operations workspace."),
        primaryActionLabel: 'Start Guided Tour',
        launchMode: 'tutorial',
        responsibilities: [
          'Maintain employee profiles, documents, training, assets, and recruitment pipelines.',
          'Monitor daily attendance, regularisation, and employee work reports.',
          'Prepare payroll drafts where enabled and track Full & Final settlement cases.',
        ],
        firstActions: [
          'Start the HR dashboard tour to explore your navigation.',
          'Open Employees or Attendance to begin daily operations.',
        ],
        recommendedTutorialId: 'hr-dashboard',
        recommendedMissionId: 'mission-employee-lifecycle',
        contextualNotes,
      }
    default:
      return {
        title,
        subtitle: withBrand("Let's explore your employee self-service workspace."),
        primaryActionLabel: 'Start Guided Tour',
        launchMode: 'tutorial',
        responsibilities: [
          'Record daily attendance punch-in/punch-out and check your working calendar.',
          'Submit leave requests, daily work reports, and track your performance reviews.',
          'View your own payslips in SalaryZone and keep your profile up to date.',
        ],
        firstActions: [
          'Take the short dashboard tour to locate key self-service tools.',
          'Try the Mark Attendance or Submit Work Report guided mission.',
        ],
        recommendedTutorialId: 'employee-dashboard',
        recommendedMissionId: 'mission-mark-attendance',
        contextualNotes,
      }
  }
}
