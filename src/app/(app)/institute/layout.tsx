import { redirect } from 'next/navigation'
import { getAuth } from '@/lib/api-auth'
import { isInstituteEnabled } from '@/lib/feature-gates'
import { getOptionalInstituteScope } from '@/lib/institute/scope'

export default async function InstituteLayout({ children }: { children: React.ReactNode }) {
  if (!isInstituteEnabled()) {
    redirect('/dashboard')
  }

  const auth = await getAuth()
  if (!auth) redirect('/login')

  if (auth.role !== 'SUPER_ADMIN') {
    const scopeIds = await getOptionalInstituteScope(auth)
    if (!scopeIds || scopeIds.length === 0) {
      redirect('/dashboard')
    }
  }

  return <>{children}</>
}
