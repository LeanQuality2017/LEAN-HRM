import type { TutorialDefinition } from '../types'

export const roleDashboardTutorials: TutorialDefinition[] = [
  {
    id: 'company-admin-dashboard',
    title: 'Company Admin workspace tour',
    description: 'Overview of your scoped dashboard, navigation, approvals, and notifications.',
    roles: ['COMPANY_ADMIN'],
    route: '/dashboard',
    category: 'onboarding',
    emptyStateNote: 'Works with zero employee or request records. Totals show 0 until data is added.',
    steps: [
      {
        id: 'ca-welcome',
        title: '{{greeting}}, {{displayName}} · Your scoped dashboard',
        description:
          'Everything here is restricted to your assigned companies. Use the company filter when administering more than one company.',
        target: 'dashboard-welcome',
        route: '/dashboard',
        placement: 'bottom',
      },
      {
        id: 'ca-sidebar',
        title: 'Available modules',
        description:
          'Open Employees, Leave Approvals, Attendance, Payroll Settings, and Audit Log from the sidebar. On mobile, tap the menu button.',
        target: 'sidebar-nav',
        fallbackTarget: 'mobile-menu',
        route: '/dashboard',
        placement: 'right',
      },
      {
        id: 'ca-kpis',
        title: 'Live operational totals',
        description:
          'Active headcount, today check-ins, leave queue, and open positions update automatically from real records.',
        target: 'dashboard-kpis',
        route: '/dashboard',
        placement: 'bottom',
      },
      {
        id: 'ca-approvals',
        title: 'Attendance & leave',
        description:
          'Monitor daily check-ins under Attendance and process waiting requests under Leave Approvals.',
        target: 'nav-attendance',
        fallbackTarget: 'mobile-menu',
        route: '/dashboard',
        placement: 'right',
      },
      {
        id: 'ca-bell',
        title: 'Notifications',
        description:
          'The bell highlights unread leave, lifecycle, and announcement notifications.',
        target: 'notifications-bell',
        route: '/dashboard',
        placement: 'bottom',
      },
    ],
  },
  {
    id: 'hr-dashboard',
    title: 'HR workspace tour',
    description: 'Learn where to manage staff records, attendance, recruitment, and reports.',
    roles: ['HR'],
    route: '/dashboard',
    category: 'onboarding',
    emptyStateNote: 'Works cleanly on a fresh workspace with empty lists.',
    steps: [
      {
        id: 'hr-welcome',
        title: '{{greeting}}, {{displayName}} · HR operations hub',
        description:
          'Your view covers only the companies delegated to you. HR cannot approve leave or modify admin-only account settings.',
        target: 'dashboard-welcome',
        route: '/dashboard',
        placement: 'bottom',
      },
      {
        id: 'hr-sidebar',
        title: 'Daily navigation',
        description:
          'Use the sidebar to jump between Employees, Attendance, Recruitment, Training, Assets, and Work Reports.',
        target: 'sidebar-nav',
        fallbackTarget: 'mobile-menu',
        route: '/dashboard',
        placement: 'right',
      },
      {
        id: 'hr-employees',
        title: 'Staff directory',
        description:
          'Manage profiles, documents, employment details, and lifecycle recommendations under Employees.',
        target: 'nav-employees',
        fallbackTarget: 'mobile-menu',
        route: '/dashboard',
        placement: 'right',
      },
      {
        id: 'hr-kpis',
        title: 'Today at a glance',
        description:
          'Review headcount, check-ins, pending queue counts, and open job positions here.',
        target: 'dashboard-kpis',
        route: '/dashboard',
        placement: 'bottom',
      },
      {
        id: 'hr-bell',
        title: 'Unread updates',
        description:
          'Check the bell icon for new requests, announcements, and review updates.',
        target: 'notifications-bell',
        route: '/dashboard',
        placement: 'bottom',
      },
    ],
  },
  {
    id: 'employee-dashboard',
    title: 'Employee self-service tour',
    description: 'Find attendance, leaves, work reports, SalaryZone, and your profile quickly.',
    roles: ['EMPLOYEE'],
    route: '/dashboard',
    category: 'onboarding',
    contextualTags: ['shared-employee', 'manager'],
    emptyStateNote: 'Works immediately even before your first punch-in or leave request.',
    steps: [
      {
        id: 'emp-welcome',
        title: '{{greeting}}, {{displayName}} · Your personal workspace',
        description:
          'Track daily attendance, leave balances, work reports, performance, and your own salary records from one place.',
        target: 'dashboard-welcome',
        route: '/dashboard',
        placement: 'bottom',
      },
      {
        id: 'emp-sidebar',
        title: 'Self-service navigation',
        description:
          'Use the sidebar (or menu button on mobile) to open Attendance, Leaves, Work Reports, Working Calendar, SalaryZone, and My Profile.',
        target: 'sidebar-nav',
        fallbackTarget: 'mobile-menu',
        route: '/dashboard',
        placement: 'right',
      },
      {
        id: 'emp-attendance',
        title: 'Attendance & Leaves',
        description:
          'Punch in/out daily in Attendance. Apply for leave, check balances, and track approvals under Leaves.',
        target: 'nav-attendance',
        fallbackTarget: 'mobile-menu',
        route: '/dashboard',
        placement: 'right',
      },
      {
        id: 'emp-bell',
        title: 'Notifications',
        description:
          'Leave decisions, announcements, and reminders appear under the notification bell.',
        target: 'notifications-bell',
        route: '/dashboard',
        placement: 'bottom',
      },
    ],
  },
]
