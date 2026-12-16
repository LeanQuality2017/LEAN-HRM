export const dynamic = 'force-dynamic'

import { requirePageAuth } from '@/lib/page-auth'
import { getAssetsPageData } from '@/lib/assets'
import { PageHeader } from '@/components/page-header'
import {
  AssetsFilterBar,
  AssetsTableClient,
  RegisterAssetButton,
} from './assets-client'

export default async function AssetsPage({
  searchParams,
}: {
  searchParams?: Promise<{ companyId?: string; status?: string; q?: string }>
}) {
  const auth = await requirePageAuth(['SUPER_ADMIN', 'COMPANY_ADMIN', 'HR'])
  const sp = searchParams ? await searchParams : {}

  const { companies, employees, assets, filters } = await getAssetsPageData({
    role: auth.role,
    administeredCompanyIds: auth.administeredCompanyIds,
    companyId: sp.companyId,
    status: sp.status,
    q: sp.q,
  })

  return (
    <div className="space-y-4">
      <PageHeader
        title="Asset Register"
        description={`${assets.length} assets · company-owned hardware and custody history`}
        breadcrumbs={[{ label: 'Assets' }]}
        actions={<RegisterAssetButton companies={companies} />}
      />

      <AssetsFilterBar
        companies={companies}
        selectedCompanyId={filters.companyId}
        selectedStatus={filters.status}
        searchQuery={filters.q}
      />

      <AssetsTableClient assets={assets} employees={employees} />
    </div>
  )
}
