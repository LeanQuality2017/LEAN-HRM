export const dynamic = 'force-dynamic'

import { db } from '@/lib/db'
import { requirePageAuth } from '@/lib/page-auth'
import { PageHeader } from '@/components/page-header'
import { EmploymentMastersClient } from './employment-masters-client'

export default async function EmploymentMastersPage() {
  const auth = await requirePageAuth(['SUPER_ADMIN', 'COMPANY_ADMIN', 'HR'])
  const { administeredCompanyIds } = auth

  const companies = await db.company.findMany({
    where: {
      isActive: true,
      ...(administeredCompanyIds !== null
        ? { id: { in: administeredCompanyIds } }
        : {}),
    },
    orderBy: { name: 'asc' },
    select: { id: true, name: true, code: true, type: true },
  })

  return (
    <div className="space-y-6">
      <PageHeader
        title="Employment Masters"
        description="Configure company-specific departments, designations, and office locations."
        breadcrumbs={[
          { label: 'Settings' },
          { label: 'Employment Masters' },
        ]}
      />
      <EmploymentMastersClient companies={companies} />
    </div>
  )
}
