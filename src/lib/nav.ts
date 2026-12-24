export interface NavItemDef {
  href?: string
  label: string
  roles: string[]
}

export interface EnabledModules {
  payroll?: boolean
  institute?: boolean
  companyMail?: boolean
}

export const NAV_ITEMS: NavItemDef[] = [
  { href: '/dashboard', label: 'Dashboard', roles: ['SUPER_ADMIN', 'COMPANY_ADMIN', 'HR', 'EMPLOYEE'] },
  { href: '/companies', label: 'Companies', roles: ['SUPER_ADMIN', 'COMPANY_ADMIN', 'HR'] },
  { href: '/employees', label: 'Employees', roles: ['SUPER_ADMIN', 'COMPANY_ADMIN', 'HR'] },
  { href: '/employees/lifecycle', label: 'Lifecycle Queue', roles: ['SUPER_ADMIN', 'COMPANY_ADMIN', 'HR'] },
  { href: '/assets', label: 'Assets', roles: ['SUPER_ADMIN', 'COMPANY_ADMIN', 'HR'] },
  { href: '/training', label: 'Training', roles: ['SUPER_ADMIN', 'COMPANY_ADMIN', 'HR'] },
  { href: '/accounts', label: 'Accounts', roles: ['SUPER_ADMIN'] },
  { href: '/settings/employment', label: 'Employment Masters', roles: ['SUPER_ADMIN', 'COMPANY_ADMIN', 'HR'] },
  { href: '/settings/holidays', label: 'Holidays', roles: ['SUPER_ADMIN', 'COMPANY_ADMIN', 'HR'] },
  { href: '/settings/shifts', label: 'Shifts', roles: ['SUPER_ADMIN', 'COMPANY_ADMIN', 'HR'] },
  { href: '/settings/week-off', label: 'Week-Off Policy', roles: ['SUPER_ADMIN', 'COMPANY_ADMIN', 'HR'] },
  { href: '/calendar', label: 'Working Calendar', roles: ['SUPER_ADMIN', 'COMPANY_ADMIN', 'HR', 'EMPLOYEE'] },
  { href: '/settings/leave-types', label: 'Leave Types', roles: ['SUPER_ADMIN'] },
  { href: '/settings/leave-accrual', label: 'Leave Accrual', roles: ['SUPER_ADMIN', 'COMPANY_ADMIN', 'HR'] },
  { href: '/settings/payroll', label: 'Payroll Settings', roles: ['SUPER_ADMIN', 'COMPANY_ADMIN'] },
  { href: '/attendance', label: 'Attendance', roles: ['SUPER_ADMIN', 'COMPANY_ADMIN', 'HR', 'EMPLOYEE'] },
  { href: '/leaves', label: 'Leaves', roles: ['SUPER_ADMIN', 'COMPANY_ADMIN', 'HR', 'EMPLOYEE'] },
  { href: '/leaves/approvals', label: 'Leave Approvals', roles: ['SUPER_ADMIN', 'COMPANY_ADMIN'] },
  { href: '/work-reports', label: 'Work Reports', roles: ['SUPER_ADMIN', 'COMPANY_ADMIN', 'HR', 'EMPLOYEE'] },
  { href: '/salary-zone', label: 'SalaryZone', roles: ['SUPER_ADMIN', 'COMPANY_ADMIN', 'HR', 'EMPLOYEE'] },
  { href: '/payroll', label: 'Payroll', roles: ['SUPER_ADMIN', 'COMPANY_ADMIN', 'HR', 'EMPLOYEE'] },
  { href: '/payroll/settlement', label: 'Full & Final', roles: ['SUPER_ADMIN', 'HR'] },
  { href: '/recruitment', label: 'Recruitment', roles: ['SUPER_ADMIN', 'COMPANY_ADMIN', 'HR'] },
  { href: '/performance', label: 'Performance', roles: ['SUPER_ADMIN', 'COMPANY_ADMIN', 'HR', 'EMPLOYEE'] },
  { label: 'Institute', roles: ['SUPER_ADMIN', 'COMPANY_ADMIN', 'HR'] },
  { href: '/institute/students', label: 'Students', roles: ['SUPER_ADMIN', 'COMPANY_ADMIN', 'HR'] },
  { href: '/institute/courses', label: 'Courses & Batches', roles: ['SUPER_ADMIN', 'COMPANY_ADMIN', 'HR'] },
  { href: '/institute/fees', label: 'Fees', roles: ['SUPER_ADMIN', 'COMPANY_ADMIN', 'HR'] },
  { href: '/institute/assessments', label: 'Assessments', roles: ['SUPER_ADMIN', 'COMPANY_ADMIN', 'HR'] },
  { href: '/institute/placements', label: 'Placements', roles: ['SUPER_ADMIN', 'COMPANY_ADMIN', 'HR'] },
  { label: 'General', roles: ['SUPER_ADMIN', 'COMPANY_ADMIN', 'HR', 'EMPLOYEE'] },
  { href: '/announcements', label: 'Announcements', roles: ['SUPER_ADMIN', 'COMPANY_ADMIN', 'HR', 'EMPLOYEE'] },
  { href: '/company-mail', label: 'Company Mail', roles: ['SUPER_ADMIN', 'COMPANY_ADMIN', 'HR', 'EMPLOYEE'] },
  { href: '/audit', label: 'Audit Log', roles: ['SUPER_ADMIN', 'COMPANY_ADMIN', 'HR'] },
  { href: '/profile', label: 'My Profile', roles: ['SUPER_ADMIN', 'COMPANY_ADMIN', 'HR', 'EMPLOYEE'] },
]

export function isInstituteModuleVisible(
  role: string,
  companies: ReadonlyArray<{ type: string }>,
  instituteFeatureEnabled: boolean
): boolean {
  return instituteFeatureEnabled && (role === 'SUPER_ADMIN' || companies.some((c) => c.type === 'INSTITUTE'))
}

export function getVisibleNavItems(role: string, enabledModules?: EnabledModules): NavItemDef[] {
  const isPayrollActive = enabledModules?.payroll ?? false
  const isInstituteActive = enabledModules?.institute ?? false
  const isCompanyMailActive = enabledModules?.companyMail ?? false

  return NAV_ITEMS.filter((n) => {
    if (!n.roles.includes(role)) return false
    if (n.href === '/payroll' && !isPayrollActive) return false
    if (n.href?.startsWith('/payroll/') && !isPayrollActive) return false
    if (n.href?.startsWith('/institute') && !isInstituteActive) return false
    if (!n.href && n.label === 'Institute' && !isInstituteActive) return false
    if (n.href === '/company-mail' && !isCompanyMailActive) return false
    return true
  })
}
