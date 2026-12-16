export const dynamic = 'force-dynamic'

import { requirePageAuth } from '@/lib/page-auth'
import { getTrainingPageData } from '@/lib/training'
import {
  AssignTrainingButton,
  TrainingFilterBar,
  TrainingTableClient,
} from './training-client'

export default async function TrainingPage({
  searchParams,
}: {
  searchParams?: Promise<{
    companyId?: string
    status?: string
    complianceState?: string
    q?: string
  }>
}) {
  const auth = await requirePageAuth(['SUPER_ADMIN', 'COMPANY_ADMIN', 'HR'])
  const sp = searchParams ? await searchParams : {}

  const { companies, employees, rows, filters } = await getTrainingPageData({
    role: auth.role,
    administeredCompanyIds: auth.administeredCompanyIds,
    companyId: sp.companyId,
    status: sp.status,
    complianceState: sp.complianceState,
    q: sp.q,
  })

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between flex-wrap gap-2">
        <div>
          <h1 className="text-xl font-bold">Employee Training & Compliance</h1>
          <p className="text-sm text-muted-foreground">
            {rows.length} records · internal company-scoped training and renewal history
          </p>
        </div>
        <AssignTrainingButton companies={companies} employees={employees} />
      </div>

      <TrainingFilterBar
        companies={companies}
        selectedCompanyId={filters.companyId}
        selectedStatus={filters.status}
        selectedCompliance={filters.complianceState}
        searchQuery={filters.q}
      />

      <TrainingTableClient rows={rows} companies={companies} employees={employees} />
    </div>
  )
}
