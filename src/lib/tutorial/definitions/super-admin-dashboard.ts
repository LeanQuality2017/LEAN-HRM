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
      title: 'Welcome to LEAN CUBE',
      description:
        'This quick tour shows how to move around the Super Admin workspace. Use Next and Back, or press Escape to exit at any time.',
      target: 'dashboard-welcome',
      route: '/dashboard',
      placement: 'bottom',
    },
    {
      id: 'sidebar',
      title: 'Sidebar navigation',
      description:
        'Every module lives in the sidebar. On smaller screens, open the menu to reach the same modules.',
      target: 'sidebar-nav',
      fallbackTarget: 'mobile-menu',
      route: '/dashboard',
      placement: 'right',
    },
    {
      id: 'overview',
      title: 'Dashboard overview',
      description:
        'Key totals such as active headcount, today check-ins, leave queue and open positions stay visible at the top.',
      target: 'dashboard-kpis',
      route: '/dashboard',
      placement: 'bottom',
    },
    {
      id: 'employees',
      title: 'Employee management',
      description:
        'Employees holds the staff directory, lifecycle records and employment details.',
      target: 'nav-employees',
      fallbackTarget: 'mobile-menu',
      route: '/dashboard',
      placement: 'right',
    },
    {
      id: 'attendance',
      title: 'Attendance and leave',
      description:
        'Attendance tracks daily check-ins. Leaves handles requests, balances and manager approvals.',
      target: 'nav-attendance',
      fallbackTarget: 'mobile-menu',
      route: '/dashboard',
      placement: 'right',
    },
    {
      id: 'payroll',
      title: 'Payroll',
      description:
        'Payroll brings together salary runs and settings. Access depends on your role and company scope.',
      target: 'nav-payroll',
      fallbackTarget: 'mobile-menu',
      route: '/dashboard',
      placement: 'right',
    },
    {
      id: 'notifications',
      title: 'Notifications',
      description:
        'The bell shows unread updates. Open it to jump to your latest notifications on the dashboard.',
      target: 'notifications-bell',
      route: '/dashboard',
      placement: 'bottom',
    },
    {
      id: 'complete',
      title: 'Tour complete',
      description:
        'You can replay this tour anytime from the Start Tutorial button. Ready to continue?',
      target: 'tutorial-start',
      route: '/dashboard',
      placement: 'bottom',
    },
  ],
}
