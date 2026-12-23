export const dynamic = 'force-dynamic'

import { db } from '@/lib/db'
import { requirePageAuth } from '@/lib/page-auth'
import { CalendarWorkspace } from './calendar-workspace'

export default async function CalendarPage() {
  const auth = await requirePageAuth(['SUPER_ADMIN', 'COMPANY_ADMIN', 'HR', 'EMPLOYEE'])
  const { role, administeredCompanyIds, employedCompanyIds } = auth

  const visibleCompanyIds: string[] | null =
    role === 'SUPER_ADMIN'
      ? null
      : role === 'COMPANY_ADMIN' || role === 'HR'
        ? administeredCompanyIds ?? []
        : employedCompanyIds

  const companies = await db.company.findMany({
    where: visibleCompanyIds === null ? {} : { id: { in: visibleCompanyIds } },
    select: { id: true, code: true, name: true },
    orderBy: [{ code: 'asc' }],
  })

  const now = new Date()
  const options = companies.map((company) => ({ id: company.id, code: company.code, name: company.name }))

  return (
    <CalendarWorkspace
      companies={options}
      initialCompanyId={options[0]?.id ?? ''}
      initialYear={now.getUTCFullYear()}
      initialMonth={now.getUTCMonth() + 1}
    />
  )
}
