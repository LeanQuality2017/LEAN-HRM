import { redirect } from 'next/navigation'
import { headers } from 'next/headers'
import { getCachedSession, getLiveUser, getAdministeredCompanyIds, getEmployedCompanyIds } from '@/lib/api-auth'
import {
  evaluateOfficeNetworkAccess,
  isOfficeNetworkEnforced,
  isRoleExemptFromOfficeNetwork,
} from '@/lib/security/network-access'
import { validateUserSessionByToken } from '@/lib/security/session-service'

export interface PageAuthContext {
  userId: string
  employeeId: string | null
  role: string
  name: string
  administeredCompanyIds: string[] | null
  employedCompanyIds: string[]
}

export async function requirePageAuth(allowedRoles?: string[]): Promise<PageAuthContext> {
  const session = await getCachedSession()
  if (!session?.user?.id) {
    redirect('/api/auth/clear-session')
  }

  const live = await getLiveUser(session.user.id)
  if (!live || !live.isActive) {
    redirect('/api/auth/clear-session')
  }
  const sessionToken = (session as { sessionId?: string }).sessionId
  if (sessionToken) {
    const check = await validateUserSessionByToken(sessionToken, live.id)
    if (!check.valid) {
      redirect('/api/auth/clear-session?reason=expired')
    }
  }
  if (live.mustChangePassword) {
    redirect('/change-password')
  }

  const role = live.role
  if (isOfficeNetworkEnforced()) {
    const hdrs = await headers()
    if (!evaluateOfficeNetworkAccess(hdrs).allowed) {
      const hasRemoteMfa = Boolean(
        isRoleExemptFromOfficeNetwork(role) &&
          (session.user as { mfaVerified?: boolean }).mfaVerified &&
          live.mfaFactor?.isEnabled
      )
      if (!hasRemoteMfa) {
        redirect('/api/auth/clear-session?reason=network')
      }
    }
  }
  if (allowedRoles && !allowedRoles.includes(role)) {
    redirect('/dashboard')
  }

  const authCtx = {
    userId: live.id,
    role,
    employeeId: live.employee?.id ?? null,
    name: live.name ?? '',
  }

  const [administeredCompanyIds, employedCompanyIds] = await Promise.all([
    getAdministeredCompanyIds(authCtx),
    getEmployedCompanyIds(authCtx),
  ])

  return {
    ...authCtx,
    administeredCompanyIds,
    employedCompanyIds,
  }
}
