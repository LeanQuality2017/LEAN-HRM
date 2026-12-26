import type { TutorialDefinition } from '../types'

export const SUPER_ADMIN_DASHBOARD_TUTORIAL_ID = 'super-admin-dashboard'

export const superAdminDashboardTutorial: TutorialDefinition = {
  id: SUPER_ADMIN_DASHBOARD_TUTORIAL_ID,
  title: 'LEAN CUBE dashboard tour',
  description: 'A short guide to the Super Admin workspace.',
  roles: ['SUPER_ADMIN'],
  route: '/dashboard',
  steps: [
    {
      id: 'welcome',
      title: '{{greeting}}, {{displayName}} · Welcome to the Owner Dashboard',
      description:
        'This consolidated executive workspace covers all companies (LQS, LKE, YBW). Use the company filter to drill down into one company, or press Escape to exit this tour.',
      target: 'dashboard-welcome',
      route: '/dashboard',
      placement: 'bottom',
    },
    {
      id: 'sidebar',
      title: 'Sidebar navigation',
      description:
        'Every administrative module lives in the sidebar. Personal employee self-service pages are intentionally excluded from the owner workspace.',
      target: 'sidebar-nav',
      fallbackTarget: 'mobile-menu',
      route: '/dashboard',
      placement: 'right',
    },
    {
      id: 'overview',
      title: 'Executive KPIs',
      description:
        'Track deduplicated active headcount, today’s attendance, masked monthly payroll expenses, pending approvals, new joiners, probation confirmations, and upcoming exits.',
      target: 'dashboard-kpis',
      route: '/dashboard',
      placement: 'bottom',
    },
    {
      id: 'pending-center',
      title: 'Pending Action Center',
      description:
        'Review leave approvals, cancellations, salary proposals, employee activations, probation, resignations, profile updates, and Full & Final settlements in one queue.',
      target: 'dashboard-pending-center',
      route: '/dashboard',
      placement: 'right',
    },
    {
      id: 'company-comparison',
      title: 'Company comparison',
      description:
        'Compare headcount, attendance, and payroll expenses across LQS, LKE, and YBW, then open any company to manage its details.',
      target: 'dashboard-company-table',
      route: '/dashboard',
      placement: 'left',
    },
    {
      id: 'analytics',
      title: 'Business analytics',
      description:
        'Inspect 6-month attendance and payroll expense trends alongside company headcount. Financial amounts stay masked until you click Reveal amounts.',
      target: 'dashboard-analytics',
      route: '/dashboard',
      placement: 'top',
    },
    {
      id: 'notifications',
      title: 'Notifications',
      description:
        'The bell shows administrative alerts and unread updates across your organization.',
      target: 'notifications-bell',
      route: '/dashboard',
      placement: 'bottom',
    },
    {
      id: 'complete',
      title: 'Tour complete',
      description:
        'Replay this tour anytime from Start Tutorial or open Learn in the header for Explore and Practice guides.',
      target: 'tutorial-start',
      route: '/dashboard',
      placement: 'bottom',
    },
  ],
}
