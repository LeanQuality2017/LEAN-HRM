export const dynamic = 'force-dynamic'

import { redirect } from 'next/navigation'
import { getCachedSession, getLiveUser } from '@/lib/api-auth'
import { ChangePasswordClient } from './change-password-client'

export default async function ChangePasswordPage() {
  const session = await getCachedSession()
  if (!session?.user?.id) {
    redirect('/api/auth/clear-session')
  }

  const live = await getLiveUser(session.user.id)
  if (!live || !live.isActive) {
    redirect('/api/auth/clear-session')
  }

  if (!live.mustChangePassword) {
    redirect(live.role === 'SUPER_ADMIN' ? '/companies' : '/dashboard')
  }

  return <ChangePasswordClient email={session.user.email ?? ''} name={live.name ?? ''} />
}
