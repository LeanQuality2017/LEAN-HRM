import type { Metadata } from 'next'
import { redirect } from 'next/navigation'
import { headers } from 'next/headers'
import { db } from '@/lib/db'
import { getCachedSession, getLiveUser, getScopedCompanyIds } from '@/lib/api-auth'
import { isPayrollEnabled, isInstituteEnabled, isCompanyMailEnabled } from '@/lib/feature-gates'
import { isInstituteModuleVisible } from '@/lib/nav'
import { assertPageAccess } from '@/lib/page-guard'
import {
  evaluateOfficeNetworkAccess,
  isOfficeNetworkEnforced,
  isRoleExemptFromOfficeNetwork,
} from '@/lib/security/network-access'
import { validateUserSessionByToken } from '@/lib/security/session-service'
import { AppShell } from '@/components/app-shell'
import { SessionLifecycleGuard } from '@/components/security/session-lifecycle-guard'
import { TutorialProvider } from '@/components/tutorial/tutorial-provider'
import { resolveDisplayName } from '@/lib/display-name'
import { getTimeZoneGreeting } from '@/lib/greeting'

export const metadata: Metadata = {
  robots: { index: false, follow: false },
}

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const session = await getCachedSession()
  if (!session?.user?.id) redirect('/api/auth/clear-session')

  const [live, headersList] = await Promise.all([
    getLiveUser(session.user.id),
    headers(),
  ])
  if (!live || !live.isActive) redirect('/api/auth/clear-session')
  const sessionToken = (session as { sessionId?: string }).sessionId
  if (sessionToken) {
    const check = await validateUserSessionByToken(sessionToken, live.id)
    if (!check.valid) {
      redirect('/api/auth/clear-session?reason=expired')
    }
  }
  if (isOfficeNetworkEnforced()) {
    if (!evaluateOfficeNetworkAccess(headersList).allowed) {
      const hasRemoteMfa = Boolean(
        isRoleExemptFromOfficeNetwork(live.role) &&
          (session.user as { mfaVerified?: boolean }).mfaVerified &&
          live.mfaFactor?.isEnabled
      )
      if (!hasRemoteMfa) {
        redirect('/api/auth/clear-session?reason=network')
      }
    }
  }
  if (live.mustChangePassword) redirect('/change-password')

  const pathname = headersList.get('x-pathname') || ''
  if (pathname) {
    assertPageAccess(live.role, pathname)
  }

  // SUPER_ADMIN sees every company; others see their assigned/scoped ones
  const loadCompanies = async (): Promise<
    { id: string; name: string; code: string; type: string; timezone: string }[]
  > => {
    if (live.role === 'SUPER_ADMIN') {
      return db.company.findMany({
        select: { id: true, name: true, code: true, type: true, timezone: true },
        orderBy: { createdAt: 'asc' },
      })
    }
    const scopedIds = await getScopedCompanyIds({
      role: live.role,
      userId: live.id,
      employeeId: live.employee?.id ?? null,
    })
    if (scopedIds && scopedIds.length > 0) {
      return db.company.findMany({
        where: { id: { in: scopedIds } },
        select: { id: true, name: true, code: true, type: true, timezone: true },
        orderBy: { createdAt: 'asc' },
      })
    }
    return []
  }

  const [unread, companies] = await Promise.all([
    db.notification.count({ where: { userId: live.id, isRead: false } }),
    loadCompanies(),
  ])

  const enabledModules = {
    payroll: isPayrollEnabled(),
    institute: isInstituteModuleVisible(live.role, companies, isInstituteEnabled()),
    companyMail: isCompanyMailEnabled(),
  }

  const displayName = resolveDisplayName({
    preferredName: live.employee?.preferredName ?? null,
    firstName: live.employee?.firstName ?? null,
    name: live.name ?? '',
    email: session.user.email ?? live.email ?? '',
  })
  const greeting = getTimeZoneGreeting(companies[0]?.timezone ?? null)

  return (
    <TutorialProvider
      role={live.role}
      userId={live.id}
      companyKey={companies.map((c) => c.id).sort().join(',') || 'none'}
      enabledModules={enabledModules}
      hasInstituteScope={enabledModules.institute}
      companyCount={companies.length}
      displayName={displayName}
      greeting={greeting}
    >
      <AppShell
        user={{
          id: live.id,
          name: live.name ?? '',
          displayName,
          email: session.user.email ?? live.email ?? '',
          role: live.role,
          employeeCode: session.user.employeeCode,
        }}
        companies={companies}
        unreadCount={unread}
        enabledModules={enabledModules}
      >
        <SessionLifecycleGuard initialMeta={session.sessionMeta ?? null} />
        {children}
      </AppShell>
    </TutorialProvider>
  )
}
