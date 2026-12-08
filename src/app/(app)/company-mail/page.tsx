import { redirect } from 'next/navigation'
import { getAuth } from '@/lib/api-auth'
import { isCompanyMailEnabled } from '@/lib/feature-gates'
import { assertPageAccess } from '@/lib/page-guard'
import { CompanyMailClient } from '@/app/(app)/company-mail/company-mail-client'

export default async function CompanyMailPage() {
  if (!isCompanyMailEnabled()) {
    redirect('/dashboard')
  }

  const auth = await getAuth()
  if (!auth) {
    redirect('/login')
  }

  assertPageAccess(auth.role, '/company-mail')

  return <CompanyMailClient userRole={auth.role} />
}
