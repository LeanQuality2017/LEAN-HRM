import { db } from '@/lib/db'
import { ApiError, getAdministeredCompanyIds, requireAuth, type AuthContext } from '@/lib/api-auth'
import { ROLES, STAFF_ROLES } from '@/lib/constants'
import { isCompanyMailEnabled } from '@/lib/feature-gates'

export const COMPANY_MAIL_DISCLOSURE_TEXT =
  'This mailbox connection is for work email only. By connecting your company Zoho Mail account, you acknowledge that SUPER_ADMIN may search and view message metadata, message content, and attachments within authorized company scope.'

export function requireCompanyMailEnabled(): void {
  if (!isCompanyMailEnabled()) {
    throw new ApiError(404, 'Company Mail module is disabled')
  }
}

export async function requireCompanyMailActor(): Promise<AuthContext> {
  requireCompanyMailEnabled()
  const auth = await requireAuth()

  if (!(STAFF_ROLES as readonly string[]).includes(auth.role)) {
    throw new ApiError(403, 'Forbidden: invalid account role for Company Mail')
  }

  if (auth.role !== ROLES.SUPER_ADMIN) {
    await requireActiveEmployeeId(auth)
  }

  return auth
}

export async function requireActiveEmployeeId(auth: AuthContext): Promise<string> {
  if (!auth.employeeId) {
    throw new ApiError(403, 'Forbidden: active employee record is required for Company Mail')
  }

  const employee = await db.employee.findUnique({
    where: { id: auth.employeeId },
    select: { id: true, status: true },
  })

  if (!employee || employee.status !== 'ACTIVE') {
    throw new ApiError(403, 'Forbidden: employee account is not active')
  }

  return employee.id
}

export async function assertEmployeeAssignedToCompany(employeeId: string, companyId: string): Promise<void> {
  const assignment = await db.employeeCompanyAssignment.findUnique({
    where: {
      employeeId_companyId: {
        employeeId,
        companyId,
      },
    },
    select: {
      id: true,
      isActive: true,
      company: {
        select: { isActive: true },
      },
    },
  })

  if (!assignment || !assignment.isActive || !assignment.company.isActive) {
    throw new ApiError(403, 'Forbidden: employee is not assigned to this active company')
  }
}

export function isMailboxParticipant(
  message: {
    fromAddress: string
    toAddresses: string[]
    ccAddresses: string[]
  },
  mailboxEmail: string
): boolean {
  const normalized = mailboxEmail.trim().toLowerCase()
  if (!normalized) return false
  if (message.fromAddress.trim().toLowerCase() === normalized) return true
  if (message.toAddresses.some((a) => a.trim().toLowerCase() === normalized)) return true
  if (message.ccAddresses.some((a) => a.trim().toLowerCase() === normalized)) return true
  return false
}

export async function canAccessMailMessage(
  auth: AuthContext,
  message: {
    companyId: string
    employeeId: string
    fromAddress: string
    toAddresses: string[]
    ccAddresses: string[]
    mailAccount: {
      employeeId: string
      mailboxEmail: string
    }
  }
): Promise<boolean> {
  if (!(STAFF_ROLES as readonly string[]).includes(auth.role)) {
    return false
  }

  if (auth.role === ROLES.SUPER_ADMIN) {
    const adminCompanyIds = await getAdministeredCompanyIds(auth)
    if (adminCompanyIds === null) return true
    return adminCompanyIds.includes(message.companyId)
  }

  // HR, COMPANY_ADMIN, EMPLOYEE: strictly own connected mailbox only
  if (!auth.employeeId) return false
  if (message.employeeId !== auth.employeeId) return false
  if (message.mailAccount.employeeId !== auth.employeeId) return false

  return isMailboxParticipant(message, message.mailAccount.mailboxEmail)
}
