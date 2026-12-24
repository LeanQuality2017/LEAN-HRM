import { redirect } from 'next/navigation'
import { isPayrollEnabled, isInstituteEnabled, isCompanyMailEnabled } from '@/lib/feature-gates'

// Shared page access check returning redirect target or null if permitted
export function checkPageAccess(role: string, pathname: string): string | null {
  const path = pathname.split('?')[0].replace(/\/+$/, '') || '/'

  // Deny unknown or legacy non-staff roles
  if (!['SUPER_ADMIN', 'COMPANY_ADMIN', 'HR', 'EMPLOYEE'].includes(role)) {
    return '/login'
  }

  // Public/shared routes for all authenticated staff users
  if (path === '/dashboard' || path === '/profile' || path === '/announcements' || path === '/' || path === '/offline') {
    return null
  }

  // /accounts -> SUPER_ADMIN only
  if (path === '/accounts' || path.startsWith('/accounts/')) {
    if (role !== 'SUPER_ADMIN') {
      return '/dashboard'
    }
    return null
  }

  // /companies -> SUPER_ADMIN + COMPANY_ADMIN + HR
  if (path === '/companies' || path.startsWith('/companies/')) {
    if (!['SUPER_ADMIN', 'COMPANY_ADMIN', 'HR'].includes(role)) {
      return '/dashboard'
    }
    return null
  }

  // /audit -> SUPER_ADMIN + COMPANY_ADMIN + HR
  if (path === '/audit' || path.startsWith('/audit/')) {
    if (!['SUPER_ADMIN', 'COMPANY_ADMIN', 'HR'].includes(role)) {
      return '/dashboard'
    }
    return null
  }

  // /assets -> SUPER_ADMIN + COMPANY_ADMIN + HR
  if (path === '/assets' || path.startsWith('/assets/')) {
    if (!['SUPER_ADMIN', 'COMPANY_ADMIN', 'HR'].includes(role)) {
      return '/dashboard'
    }
    return null
  }

  // /training -> SUPER_ADMIN + COMPANY_ADMIN + HR (independent of Institute/Payroll gates)
  if (path === '/training' || path.startsWith('/training/')) {
    if (!['SUPER_ADMIN', 'COMPANY_ADMIN', 'HR'].includes(role)) {
      return '/dashboard'
    }
    return null
  }

  // /leaves/approvals -> ADMIN_ROLES (SUPER_ADMIN, COMPANY_ADMIN only; HR cannot approve/reject leave)
  if (path === '/leaves/approvals' || path.startsWith('/leaves/approvals/')) {
    if (!['SUPER_ADMIN', 'COMPANY_ADMIN'].includes(role)) {
      return '/dashboard'
    }
    return null
  }

  // /employees/register -> SUPER_ADMIN only (E02C dedicated registration wizard)
  if (path === '/employees/register' || path.startsWith('/employees/register/')) {
    if (role !== 'SUPER_ADMIN') {
      return '/dashboard'
    }
    return null
  }

  // /employees, /recruitment -> HR_ROLES
  if (
    path === '/employees' || path.startsWith('/employees/') ||
    path === '/recruitment' || path.startsWith('/recruitment/')
  ) {
    if (!['SUPER_ADMIN', 'COMPANY_ADMIN', 'HR'].includes(role)) {
      return '/dashboard'
    }
    return null
  }

  // /salary-zone -> personal self-service salary view for all staff roles (independent of operational payroll gate)
  if (path === '/salary-zone' || path.startsWith('/salary-zone/')) {
    if (!['SUPER_ADMIN', 'COMPANY_ADMIN', 'HR', 'EMPLOYEE'].includes(role)) {
      return '/dashboard'
    }
    return null
  }

  // /payroll -> gated unless enabled; staff roles (employees can view their own payslips, HR can manage)
  if (path === '/payroll' || path.startsWith('/payroll/')) {
    if (!isPayrollEnabled()) {
      return '/dashboard'
    }
    if (!['SUPER_ADMIN', 'COMPANY_ADMIN', 'HR', 'EMPLOYEE'].includes(role)) {
      return '/dashboard'
    }
    return null
  }

  // /institute/* -> gated unless enabled; SUPER_ADMIN + COMPANY_ADMIN + HR
  if (path === '/institute' || path.startsWith('/institute/')) {
    if (!isInstituteEnabled()) {
      return '/dashboard'
    }
    if (!['SUPER_ADMIN', 'COMPANY_ADMIN', 'HR'].includes(role)) {
      return '/dashboard'
    }
    return null
  }

  // /company-mail -> gated unless enabled; staff roles only (never STUDENT)
  if (path === '/company-mail' || path.startsWith('/company-mail/')) {
    if (!isCompanyMailEnabled()) {
      return '/dashboard'
    }
    if (!['SUPER_ADMIN', 'COMPANY_ADMIN', 'HR', 'EMPLOYEE'].includes(role)) {
      return '/dashboard'
    }
    return null
  }

  // /settings/leave-types -> SUPER_ADMIN only (L01.1)
  if (path === '/settings/leave-types' || path.startsWith('/settings/leave-types/')) {
    if (role !== 'SUPER_ADMIN') return '/dashboard'
    return null
  }

  // /settings/payroll -> SUPER_ADMIN, COMPANY_ADMIN only (read-only readiness workspace; HR and EMPLOYEE denied)
  if (path === '/settings/payroll' || path.startsWith('/settings/payroll/')) {
    if (!['SUPER_ADMIN', 'COMPANY_ADMIN'].includes(role)) return '/dashboard'
    return null
  }

  // /settings/* -> SUPER_ADMIN, COMPANY_ADMIN, HR
  if (path === '/settings' || path.startsWith('/settings/')) {
    if (!['SUPER_ADMIN', 'COMPANY_ADMIN', 'HR'].includes(role)) return '/dashboard'
    return null
  }

  // General staff modules (/attendance, /work-reports, /performance, /leaves) -> staff roles
  if (!['SUPER_ADMIN', 'COMPANY_ADMIN', 'HR', 'EMPLOYEE'].includes(role)) {
    return '/dashboard'
  }

  return null
}

// Assert server-side page access; redirect if unauthorized
export function assertPageAccess(role: string, pathname: string): void {
  const redirectTarget = checkPageAccess(role, pathname)
  if (redirectTarget && redirectTarget !== pathname) {
    redirect(redirectTarget)
  }
}
