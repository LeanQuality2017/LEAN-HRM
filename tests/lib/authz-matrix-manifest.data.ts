import { ADMIN_ROLES, HR_ROLES, MANAGEMENT_ROLES, ROLES, STAFF_ROLES } from '@/lib/constants'

export type HttpMethod = 'GET' | 'POST' | 'PATCH' | 'DELETE' | 'PUT'

export type AuthzExpectation =
  | readonly string[]
  | 'SESSION_ONLY'
  | 'PUBLIC'
  | 'HMAC'
  | 'UNREVIEWED'

export const EXPECTED: Record<string, Partial<Record<HttpMethod, AuthzExpectation>>> = {
  '/api/activate': {
    // Public token-based employee activation endpoint (read-only scanner-safe GET, rate-limited POST)
    GET: 'PUBLIC',
    POST: 'PUBLIC',
  },
  '/api/activation-invitations': {
    POST: [ROLES.SUPER_ADMIN],
  },
  '/api/activation-invitations/[id]/revoke': {
    POST: [ROLES.SUPER_ADMIN],
  },
  '/api/activation-requests': {
    GET: HR_ROLES,
    POST: HR_ROLES,
  },
  '/api/activation-requests/[id]': {
    PATCH: HR_ROLES,
  },
  '/api/announcements': {
    GET: 'SESSION_ONLY',
    POST: MANAGEMENT_ROLES,
  },
  '/api/announcements/[id]': {
    PATCH: [ROLES.SUPER_ADMIN],
  },
  '/api/announcements/[id]/archive': {
    POST: [ROLES.SUPER_ADMIN],
  },
  '/api/applications': {
    GET: MANAGEMENT_ROLES,
    POST: HR_ROLES,
    PATCH: HR_ROLES,
  },
  '/api/assessments': {
    GET: HR_ROLES,
    POST: HR_ROLES,
    PATCH: HR_ROLES,
    DELETE: HR_ROLES,
  },
  '/api/assets': {
    GET: HR_ROLES,
    POST: HR_ROLES,
  },
  '/api/assets/[id]': {
    GET: HR_ROLES,
    PATCH: HR_ROLES,
  },
  '/api/assets/[id]/issue': {
    POST: HR_ROLES,
  },
  '/api/assets/[id]/return': {
    POST: HR_ROLES,
  },
  '/api/assignments': {
    POST: ['SUPER_ADMIN', 'COMPANY_ADMIN'],
    PATCH: ['SUPER_ADMIN', 'COMPANY_ADMIN'],
    DELETE: ['SUPER_ADMIN', 'COMPANY_ADMIN'],
  },
  '/api/attendance': {
    GET: 'SESSION_ONLY',
    POST: ['COMPANY_ADMIN', 'HR', 'EMPLOYEE'],
    PATCH: HR_ROLES,
  },
  '/api/attendance/late-marks': {
    GET: STAFF_ROLES,
  },
  '/api/attendance/late-punches': {
    GET: HR_ROLES,
  },
  '/api/attendance/late-punches/[id]/resolve': {
    POST: HR_ROLES,
  },
  '/api/attendance/regularisation': {
    GET: STAFF_ROLES,
    POST: [ROLES.COMPANY_ADMIN, ROLES.HR, ROLES.EMPLOYEE],
  },
  '/api/attendance/regularisation/[id]': {
    GET: STAFF_ROLES,
    PATCH: MANAGEMENT_ROLES,
  },
  '/api/attendance/sync': {
    GET: ADMIN_ROLES,
    // Machine-to-machine biometric device endpoint authenticated via x-api-key (BIOMETRIC_API_KEY)
    POST: 'HMAC',
  },
  // Machine credential (Bearer secret), covered by salary job route tests.
  '/api/internal/jobs/salary-effective-notifications': { POST: 'HMAC' },
  '/api/audit': {
    GET: HR_ROLES,
  },
  '/api/audit/archive': {
    POST: [ROLES.SUPER_ADMIN],
  },
  '/api/auth/[...nextauth]': {
    // NextAuth credential/session handler; handles sign-in before a session exists
    GET: 'PUBLIC',
    // NextAuth credential/session handler; handles sign-in before a session exists
    POST: 'PUBLIC',
  },
  '/api/auth/change-password': {
    POST: STAFF_ROLES,
  },
  '/api/auth/clear-session': {
    // Clears stale/invalid NextAuth cookies when no valid session is present
    GET: 'PUBLIC',
  },
  '/api/auth/forgot-password': {
    // Unauthenticated password-reset request endpoint
    POST: 'PUBLIC',
  },
  '/api/auth/mfa': {
    GET: [ROLES.SUPER_ADMIN],
  },
  '/api/auth/mfa/disable': {
    POST: [ROLES.SUPER_ADMIN],
  },
  '/api/auth/mfa/recovery-codes': {
    POST: [ROLES.SUPER_ADMIN],
  },
  '/api/auth/mfa/setup': {
    POST: [ROLES.SUPER_ADMIN],
  },
  '/api/auth/mfa/verify': {
    POST: [ROLES.SUPER_ADMIN],
  },
  '/api/auth/reset-password': {
    // Unauthenticated password-reset completion endpoint using one-time token
    POST: 'PUBLIC',
  },
  '/api/auth/sessions': {
    GET: STAFF_ROLES,
  },
  '/api/auth/sessions/[id]/revoke': {
    POST: STAFF_ROLES,
  },
  '/api/auth/sessions/activity': {
    POST: STAFF_ROLES,
  },
  '/api/auth/sessions/revoke-all': {
    POST: STAFF_ROLES,
  },
  '/api/batches': {
    GET: HR_ROLES,
    POST: HR_ROLES,
    PATCH: HR_ROLES,
    DELETE: HR_ROLES,
  },
  '/api/batches/[id]/attendance': {
    GET: HR_ROLES,
    POST: HR_ROLES,
  },
  '/api/calendar/overrides': {
    GET: STAFF_ROLES,
    POST: [ROLES.SUPER_ADMIN],
    DELETE: [ROLES.SUPER_ADMIN],
  },
  '/api/calendar/mixed-policy': {
    PATCH: [ROLES.SUPER_ADMIN],
  },
  '/api/calendar/month': {
    // Month grid for the working calendar (read only for every signed-in role).
    GET: STAFF_ROLES,
  },
  '/api/calendar/saturdays': {
    // Monthly Saturday working-calendar configuration. Read for all staff,
    // mutations are reserved for SUPER_ADMIN (owner-approved decision).
    GET: STAFF_ROLES,
    PATCH: [ROLES.SUPER_ADMIN],
  },
  '/api/calendar/week-off': {
    GET: HR_ROLES,
    PATCH: ADMIN_ROLES,
  },
  '/api/companies': {
    GET: 'SESSION_ONLY',
    PATCH: [ROLES.SUPER_ADMIN],
  },
  '/api/company-mail/callback': {
    GET: STAFF_ROLES,
  },
  '/api/company-mail/connect': {
    POST: STAFF_ROLES,
  },
  '/api/company-mail/disconnect': {
    POST: STAFF_ROLES,
  },
  '/api/company-mail/messages': {
    GET: STAFF_ROLES,
  },
  '/api/company-mail/messages/[id]': {
    GET: STAFF_ROLES,
  },
  '/api/company-mail/messages/[id]/attachments/[attachmentId]': {
    GET: STAFF_ROLES,
  },
  '/api/company-mail/send': {
    POST: STAFF_ROLES,
  },
  '/api/company-mail/status': {
    GET: STAFF_ROLES,
  },
  '/api/company-mail/sync': {
    POST: STAFF_ROLES,
  },
  '/api/courses': {
    GET: HR_ROLES,
    POST: HR_ROLES,
    PATCH: HR_ROLES,
    DELETE: HR_ROLES,
  },
  '/api/documents': {
    GET: 'SESSION_ONLY',
  },
  '/api/dashboard/owner-financials': {
    GET: [ROLES.SUPER_ADMIN],
  },
  '/api/documents/[id]/download': {
    GET: 'SESSION_ONLY',
  },
  '/api/documents/expiring': {
    GET: 'SESSION_ONLY',
  },
  '/api/documents/mock-upload': {
    // Local mock S3 presigned PUT endpoint authenticated via HMAC-signed key/exp/sig query params
    PUT: 'HMAC',
  },
  '/api/documents/presign': {
    POST: 'SESSION_ONLY',
  },
  '/api/employee-drafts': {
    GET: [ROLES.SUPER_ADMIN],
    POST: [ROLES.SUPER_ADMIN],
  },
  '/api/employee-drafts/[id]': {
    GET: [ROLES.SUPER_ADMIN],
    PATCH: [ROLES.SUPER_ADMIN],
    DELETE: [ROLES.SUPER_ADMIN],
  },
  '/api/employee-drafts/[id]/photo': {
    GET: [ROLES.SUPER_ADMIN],
    POST: [ROLES.SUPER_ADMIN],
    DELETE: [ROLES.SUPER_ADMIN],
  },
  '/api/employee-drafts/[id]/submit': {
    POST: [ROLES.SUPER_ADMIN],
  },
  '/api/employees': {
    GET: 'SESSION_ONLY',
    POST: HR_ROLES,
    PATCH: HR_ROLES,
  },
  '/api/employees/directory': {
    GET: HR_ROLES,
  },
  '/api/employees/export': {
    GET: ADMIN_ROLES,
  },
  '/api/employees/managers': {
    GET: HR_ROLES,
  },
  '/api/employees/[id]/education': {
    GET: 'SESSION_ONLY',
    POST: HR_ROLES,
  },
  '/api/employees/[id]/education/[recordId]': {
    PATCH: HR_ROLES,
    DELETE: HR_ROLES,
  },
  '/api/employees/[id]/employment': {
    GET: 'SESSION_ONLY',
    PATCH: HR_ROLES,
  },
  '/api/employees/[id]/employment/managers': {
    GET: HR_ROLES,
  },
  '/api/employees/[id]/employment/probation': {
    PATCH: HR_ROLES,
  },
  '/api/employees/[id]/employment/transfer': {
    POST: [ROLES.SUPER_ADMIN],
  },
  '/api/employees/[id]/history': {
    GET: HR_ROLES,
  },
  '/api/employees/[id]/lifecycle': {
    GET: 'SESSION_ONLY',
  },
  '/api/employees/[id]/lifecycle/disable-login': {
    POST: [ROLES.SUPER_ADMIN],
  },
  '/api/employees/[id]/lifecycle/exits': {
    POST: HR_ROLES,
  },
  '/api/employees/[id]/lifecycle/exits/[exitId]': {
    PATCH: HR_ROLES,
  },
  '/api/employees/[id]/lifecycle/probation': {
    POST: [ROLES.COMPANY_ADMIN],
  },
  '/api/employees/[id]/lifecycle/probation/[requestId]': {
    PATCH: [ROLES.SUPER_ADMIN],
  },
  '/api/employees/[id]/lifecycle/rejoin': {
    POST: [ROLES.SUPER_ADMIN],
  },
  '/api/employees/[id]/lifecycle/resignations': {
    POST: 'SESSION_ONLY',
  },
  '/api/employees/[id]/lifecycle/resignations/[requestId]': {
    PATCH: 'SESSION_ONLY',
  },
  '/api/employees/[id]/photo': {
    GET: 'SESSION_ONLY',
  },
  '/api/employees/[id]/profile': {
    GET: 'SESSION_ONLY',
    PATCH: 'SESSION_ONLY',
  },
  '/api/employees/[id]/profile/correct': {
    POST: [ROLES.SUPER_ADMIN],
  },
  '/api/employees/[id]/quick-profile': {
    GET: HR_ROLES,
  },
  '/api/employees/[id]/work-experience': {
    GET: 'SESSION_ONLY',
    PATCH: HR_ROLES,
    POST: HR_ROLES,
  },
  '/api/employees/[id]/work-experience/[recordId]': {
    PATCH: HR_ROLES,
    DELETE: HR_ROLES,
  },
  '/api/enroll': {
    POST: HR_ROLES,
  },
  '/api/export/[type]': {
    GET: HR_ROLES,
  },
  '/api/fees': {
    GET: HR_ROLES,
    POST: ADMIN_ROLES,
    PATCH: ADMIN_ROLES,
    DELETE: 'SESSION_ONLY',
  },
  '/api/fees/dashboard': {
    GET: HR_ROLES,
  },
  '/api/fees/export/xlsx': {
    GET: ADMIN_ROLES,
  },
  '/api/fees/[id]/cheque': {
    POST: ADMIN_ROLES,
  },
  '/api/fees/[id]/receipt': {
    GET: ADMIN_ROLES,
  },
  '/api/fees/[id]/void': {
    POST: [ROLES.SUPER_ADMIN],
  },
  '/api/fees/refund': {
    // New refunds are disabled for all roles by policy; historical records remain readable.
    POST: [],
  },
  '/api/health': {
    // Public liveness probe for Docker/load-balancer healthchecks
    GET: 'PUBLIC',
  },
  '/api/holidays': {
    GET: STAFF_ROLES,
    POST: [ROLES.SUPER_ADMIN],
  },
  '/api/holidays/[id]': {
    GET: STAFF_ROLES,
    PATCH: [ROLES.SUPER_ADMIN],
    DELETE: [ROLES.SUPER_ADMIN],
  },
  '/api/jobs': {
    GET: 'SESSION_ONLY',
    POST: HR_ROLES,
    PATCH: HR_ROLES,
  },
  '/api/kpis': {
    GET: 'SESSION_ONLY',
    POST: MANAGEMENT_ROLES,
    PATCH: MANAGEMENT_ROLES,
  },
  '/api/leave/accrual': {
    GET: HR_ROLES,
    POST: HR_ROLES,
  },
  '/api/leave/carry-forward': {
    POST: HR_ROLES,
  },
  '/api/leave/encashment': {
    GET: STAFF_ROLES,
    POST: STAFF_ROLES,
  },
  '/api/leave/encashment/[id]': {
    PATCH: ADMIN_ROLES,
  },
  '/api/leaves': {
    GET: 'SESSION_ONLY',
    POST: STAFF_ROLES,
  },
  '/api/leaves/[id]': {
    PATCH: ADMIN_ROLES,
  },
  '/api/leaves/[id]/cancel': {
    POST: STAFF_ROLES,
    PATCH: ADMIN_ROLES,
  },
  '/api/leaves/balance': {
    GET: 'SESSION_ONLY',
  },
  '/api/leaves/preview': {
    // Calendar-aware leave calculation preview, shared with submission and approval.
    POST: STAFF_ROLES,
  },
  '/api/leave-types': {
    // Leave type configuration (annual entitlement + company applicability).
    GET: STAFF_ROLES,
    POST: [ROLES.SUPER_ADMIN, ROLES.COMPANY_ADMIN],
  },
  '/api/leave-types/[id]': {
    PATCH: [ROLES.SUPER_ADMIN, ROLES.COMPANY_ADMIN],
  },
  '/api/lifecycle/queue': {
    GET: HR_ROLES,
  },
  '/api/notifications': {
    GET: 'SESSION_ONLY',
    PATCH: 'SESSION_ONLY',
  },
  '/api/payroll': {
    GET: 'SESSION_ONLY',
    POST: ADMIN_ROLES,
    PATCH: ADMIN_ROLES,
  },
  '/api/payroll/[id]/exceptions': {
    GET: ADMIN_ROLES,
    POST: ADMIN_ROLES,
  },
  '/api/payroll/[id]/pdf': {
    GET: 'SESSION_ONLY',
  },
  '/api/payroll/[id]/recalculate': {
    POST: ADMIN_ROLES,
  },
  '/api/payroll/[id]/revert': {
    POST: ADMIN_ROLES,
  },
  '/api/payroll/adjustments': {
    GET: ADMIN_ROLES,
    POST: ADMIN_ROLES,
  },
  '/api/payroll/adjustments/[id]': {
    DELETE: ADMIN_ROLES,
  },
  '/api/payroll/settlement': {
    GET: [ROLES.SUPER_ADMIN, ROLES.HR],
    POST: [ROLES.SUPER_ADMIN, ROLES.HR],
  },
  '/api/payroll/settlement/[id]': {
    GET: [ROLES.SUPER_ADMIN, ROLES.HR],
  },
  '/api/payroll/settlement/[id]/compute-salary': {
    POST: [ROLES.SUPER_ADMIN],
  },
  '/api/payroll/settlement/[id]/line-items': {
    POST: [ROLES.SUPER_ADMIN],
  },
  '/api/payroll/settlement/[id]/line-items/[lineItemId]': {
    DELETE: [ROLES.SUPER_ADMIN],
  },
  '/api/payroll/settlement/[id]/overlap-review': {
    POST: [ROLES.SUPER_ADMIN],
  },
  '/api/payroll/settlement/[id]/statement': {
    GET: [ROLES.SUPER_ADMIN],
  },
  '/api/payroll/settlement/[id]/status': {
    PATCH: [ROLES.SUPER_ADMIN, ROLES.HR],
  },
  '/api/placements': {
    GET: HR_ROLES,
    POST: HR_ROLES,
    PATCH: HR_ROLES,
    DELETE: HR_ROLES,
  },
  '/api/placements/candidates': {
    GET: HR_ROLES,
    POST: HR_ROLES,
  },
  '/api/placements/candidates/[id]': {
    GET: HR_ROLES,
    PATCH: HR_ROLES,
    DELETE: HR_ROLES,
  },
  '/api/placements/dashboard': {
    GET: HR_ROLES,
  },
  '/api/placements/export': {
    GET: ADMIN_ROLES,
  },
  '/api/placements/followups': {
    GET: HR_ROLES,
    POST: HR_ROLES,
  },
  '/api/placements/followups/[id]': {
    PATCH: HR_ROLES,
  },
  '/api/placements/followups/reminders': {
    POST: HR_ROLES,
  },
  '/api/placements/hiring-companies': {
    GET: HR_ROLES,
    POST: HR_ROLES,
  },
  '/api/placements/hiring-companies/[id]': {
    PATCH: HR_ROLES,
    DELETE: HR_ROLES,
  },
  '/api/placements/interviews/[id]': {
    PATCH: HR_ROLES,
  },
  '/api/placements/offers': {
    GET: HR_ROLES,
    POST: HR_ROLES,
  },
  '/api/placements/offers/[id]': {
    GET: HR_ROLES,
    PATCH: HR_ROLES,
  },
  '/api/placements/recruiters': {
    GET: HR_ROLES,
    POST: HR_ROLES,
  },
  '/api/placements/recruiters/[id]': {
    PATCH: HR_ROLES,
    DELETE: HR_ROLES,
  },
  '/api/placements/referrals': {
    GET: HR_ROLES,
    POST: HR_ROLES,
  },
  '/api/placements/referrals/[id]': {
    GET: HR_ROLES,
    PATCH: HR_ROLES,
  },
  '/api/placements/referrals/[id]/interviews': {
    POST: HR_ROLES,
  },
  '/api/profile': {
    PATCH: 'SESSION_ONLY',
  },
  '/api/profile-change-requests': {
    GET: 'SESSION_ONLY',
    POST: 'SESSION_ONLY',
  },
  '/api/profile-change-requests/[id]': {
    PATCH: 'SESSION_ONLY',
  },
  '/api/reviews': {
    GET: 'SESSION_ONLY',
    POST: MANAGEMENT_ROLES,
    PATCH: MANAGEMENT_ROLES,
  },
  '/api/salary-structures': {
    GET: [ROLES.SUPER_ADMIN, ROLES.COMPANY_ADMIN, ROLES.EMPLOYEE],
    POST: ADMIN_ROLES,
  },
  '/api/salary-structures/[id]': {
    GET: ADMIN_ROLES,
    PATCH: ADMIN_ROLES,
  },
  '/api/salary-structures/[id]/approve': {
    POST: [ROLES.SUPER_ADMIN],
  },
  '/api/salary-structures/[id]/compare': {
    GET: ADMIN_ROLES,
  },
  '/api/salary-structures/[id]/reject': {
    POST: [ROLES.SUPER_ADMIN],
  },
  '/api/salary-structures/[id]/submit': {
    POST: ADMIN_ROLES,
  },
  '/api/salary-structures/copy-structure': {
    GET: ADMIN_ROLES,
    POST: ADMIN_ROLES,
  },
  '/api/salary-structures/export': {
    POST: ADMIN_ROLES,
  },
  '/api/salary-structures/history': {
    GET: ADMIN_ROLES,
  },
  '/api/salary-structures/preview': {
    POST: ADMIN_ROLES,
  },
  '/api/salary-structures/templates': {
    GET: ADMIN_ROLES,
    POST: ADMIN_ROLES,
  },
  '/api/salary-structures/templates/[id]': {
    GET: ADMIN_ROLES,
    PATCH: ADMIN_ROLES,
  },
  '/api/salary-structures/templates/[id]/archive': {
    POST: ADMIN_ROLES,
  },
  '/api/salary-structures/templates/[id]/restore': {
    POST: ADMIN_ROLES,
  },
  '/api/salary-zone': {
    GET: STAFF_ROLES,
  },
  '/api/salary-zone/history': {
    GET: STAFF_ROLES,
  },
  '/api/salary-zone/payslips': {
    GET: STAFF_ROLES,
  },
  '/api/salary-zone/payslips/[id]/pdf': {
    GET: STAFF_ROLES,
  },
  '/api/salary-zone/structure/pdf': {
    GET: STAFF_ROLES,
  },
  '/api/settings/departments': {
    GET: HR_ROLES,
    POST: HR_ROLES,
  },
  '/api/settings/departments/[id]': {
    PATCH: HR_ROLES,
  },
  '/api/settings/designations': {
    GET: HR_ROLES,
    POST: HR_ROLES,
  },
  '/api/settings/designations/[id]': {
    PATCH: HR_ROLES,
  },
  '/api/settings/office-locations': {
    GET: HR_ROLES,
    POST: HR_ROLES,
  },
  '/api/settings/office-locations/[id]': {
    PATCH: HR_ROLES,
  },
  '/api/settings/payroll': {
    GET: ADMIN_ROLES,
    POST: ADMIN_ROLES,
  },
  '/api/shift-assignments': {
    GET: HR_ROLES,
    POST: HR_ROLES,
  },
  '/api/shifts': {
    GET: STAFF_ROLES,
    POST: HR_ROLES,
  },
  '/api/shifts/[id]': {
    GET: STAFF_ROLES,
    PATCH: HR_ROLES,
    DELETE: HR_ROLES,
  },
  '/api/student-drafts': {
    GET: HR_ROLES,
    POST: HR_ROLES,
  },
  '/api/student-drafts/[id]': {
    GET: HR_ROLES,
    PATCH: HR_ROLES,
    DELETE: HR_ROLES,
  },
  '/api/student-drafts/[id]/documents/[documentId]': {
    DELETE: HR_ROLES,
  },
  '/api/student-drafts/[id]/submit': {
    POST: HR_ROLES,
  },
  '/api/students': {
    GET: HR_ROLES,
    POST: HR_ROLES,
    PATCH: HR_ROLES,
    DELETE: HR_ROLES,
  },
  '/api/students/[id]': {
    GET: HR_ROLES,
    PATCH: HR_ROLES,
  },
  '/api/students/[id]/archive': {
    POST: HR_ROLES,
  },
  '/api/students/[id]/assessments': {
    GET: HR_ROLES,
  },
  '/api/students/[id]/certifications': {
    POST: HR_ROLES,
  },
  '/api/students/[id]/certifications/[certificationId]': {
    PATCH: HR_ROLES,
    DELETE: HR_ROLES,
  },
  '/api/students/[id]/correct-id': {
    POST: [ROLES.SUPER_ADMIN],
  },
  '/api/students/[id]/documents/[documentId]': {
    DELETE: HR_ROLES,
  },
  '/api/students/[id]/educations': {
    POST: HR_ROLES,
  },
  '/api/students/[id]/educations/[educationId]': {
    PATCH: HR_ROLES,
    DELETE: HR_ROLES,
  },
  '/api/students/[id]/enrollments': {
    GET: HR_ROLES,
    POST: HR_ROLES,
    PATCH: HR_ROLES,
  },
  '/api/students/[id]/enrollments/[enrollmentId]/certificate': {
    GET: HR_ROLES,
  },
  '/api/students/[id]/fees': {
    GET: HR_ROLES,
  },
  '/api/students/[id]/fee-accounts': {
    POST: ADMIN_ROLES,
  },
  '/api/students/[id]/fee-accounts/[accountId]/charges': {
    POST: ADMIN_ROLES,
    PATCH: [ROLES.SUPER_ADMIN],
  },
  '/api/students/[id]/fee-accounts/[accountId]/installments': {
    POST: ADMIN_ROLES,
  },
  '/api/students/[id]/fee-accounts/[accountId]/installments/[installmentId]': {
    PATCH: ADMIN_ROLES,
  },
  '/api/students/[id]/fee-accounts/[accountId]/settle': {
    POST: [ROLES.SUPER_ADMIN],
  },
  '/api/students/[id]/fee-reminders': {
    GET: HR_ROLES,
    POST: ADMIN_ROLES,
  },
  '/api/students/[id]/fee-reminders/[reminderId]': {
    PATCH: ADMIN_ROLES,
  },
  '/api/students/[id]/history': {
    GET: HR_ROLES,
  },
  '/api/students/[id]/quick-preview': {
    GET: HR_ROLES,
  },
  '/api/students/[id]/restore': {
    POST: HR_ROLES,
  },
  '/api/students/[id]/resume-readiness': {
    GET: HR_ROLES,
  },
  '/api/students/[id]/skills': {
    POST: HR_ROLES,
  },
  '/api/students/[id]/skills/[skillId]': {
    PATCH: HR_ROLES,
    DELETE: HR_ROLES,
  },
  '/api/students/[id]/status': {
    POST: HR_ROLES,
  },
  '/api/students/directory': {
    GET: HR_ROLES,
  },
  '/api/students/export': {
    GET: HR_ROLES,
  },
  '/api/students/lookup': {
    GET: HR_ROLES,
  },
  '/api/training': {
    GET: HR_ROLES,
    POST: HR_ROLES,
  },
  '/api/training/[id]': {
    PATCH: HR_ROLES,
  },
  '/api/users': {
    POST: [ROLES.SUPER_ADMIN],
  },
  '/api/users/[id]/status': {
    PATCH: [ROLES.SUPER_ADMIN],
  },
  '/api/users/reset-password': {
    POST: [ROLES.SUPER_ADMIN],
  },
  '/api/users/super-admins': {
    POST: [ROLES.SUPER_ADMIN],
  },
  '/api/work-reports': {
    GET: 'SESSION_ONLY',
    POST: [ROLES.COMPANY_ADMIN, ROLES.HR, ROLES.EMPLOYEE],
  },
  '/api/work-reports/[id]': {
    PATCH: MANAGEMENT_ROLES,
  },
}
