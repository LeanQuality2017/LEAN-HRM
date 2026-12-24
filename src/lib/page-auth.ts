import { redirect } from 'next/navigation'
import { getCachedSession, getLiveUser, getAdministeredCompanyIds, getEmployedCompanyIds } from '@/lib/api-auth'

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
  if (live.mustChangePassword) {
    redirect('/change-password')
  }

  const role = live.role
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
