export const dynamic = 'force-dynamic'

import { Building2, ShieldAlert } from 'lucide-react'
import { db } from '@/lib/db'
import { requirePageAuth } from '@/lib/page-auth'
import {
  loadSalaryDirectory,
  loadSalaryTemplatesForCompanies,
  type SalaryDirectoryStatus,
  type SalaryDirectoryTab,
} from '@/lib/payroll/salary-directory'
import { SalaryDirectoryClient } from './salary-directory-client'

const VALID_TABS = new Set<SalaryDirectoryTab>(['employees', 'drafts', 'pending', 'scheduled'])
const VALID_STATUSES = new Set<SalaryDirectoryStatus>([
  'NOT_CONFIGURED',
  'DRAFT',
  'PENDING_APPROVAL',
  'SCHEDULED',
  'ACTIVE',
  'REJECTED',
])

export default async function SalaryStructuresPage({
  searchParams,
}: {
  searchParams?: Promise<{
    company?: string
    tab?: string
    q?: string
    status?: string
    page?: string
  }>
}) {
  const auth = await requirePageAuth(['SUPER_ADMIN', 'COMPANY_ADMIN'])
  const { role, administeredCompanyIds } = auth
  const isSuperAdmin = role === 'SUPER_ADMIN'

  // Strict server-side scope: SUPER_ADMIN gets all companies; COMPANY_ADMIN gets UserCompanyScope only.
  const companies = isSuperAdmin
    ? await db.company.findMany({
        select: { id: true, code: true, name: true },
        orderBy: [{ createdAt: 'asc' }, { code: 'asc' }],
      })
    : administeredCompanyIds && administeredCompanyIds.length > 0
      ? await db.company.findMany({
          where: { id: { in: administeredCompanyIds } },
          select: { id: true, code: true, name: true },
          orderBy: [{ createdAt: 'asc' }, { code: 'asc' }],
        })
      : []

  const sp = searchParams ? await searchParams : {}
  const requestedCode = typeof sp.company === 'string' ? sp.company.trim().toUpperCase() : ''

  const hasUnauthorizedQuery =
    Boolean(requestedCode) &&
    companies.length > 0 &&
    !companies.some((c) => c.code.toUpperCase() === requestedCode)

  const selectedCompany =
    companies.find((c) => c.code.toUpperCase() === requestedCode) ??
    companies[0] ??
    null

  if (!selectedCompany) {
    return (
      <div className="mx-auto w-full max-w-6xl">
        <div className="rounded-[6px] border border-border bg-card px-6 py-12 text-center">
          <Building2 className="mx-auto h-8 w-8 text-muted-foreground/50" aria-hidden="true" />
          <h1 className="mt-3 text-base font-semibold text-foreground">No authorized companies</h1>
          <p className="mt-1 text-sm text-muted-foreground">
            You do not have administrative scope for any company. Contact a Super Admin to assign access.
          </p>
        </div>
      </div>
    )
  }

  const rawTab = typeof sp.tab === 'string' ? sp.tab.trim().toLowerCase() : 'employees'
  const activeTab: SalaryDirectoryTab = VALID_TABS.has(rawTab as SalaryDirectoryTab)
    ? (rawTab as SalaryDirectoryTab)
    : 'employees'

  const rawStatus = typeof sp.status === 'string' ? sp.status.trim().toUpperCase() : ''
  const statusFilter: SalaryDirectoryStatus | '' = VALID_STATUSES.has(rawStatus as SalaryDirectoryStatus)
    ? (rawStatus as SalaryDirectoryStatus)
    : ''

  const search = typeof sp.q === 'string' ? sp.q.trim() : ''
  const page = Math.max(1, parseInt(sp.page || '1', 10) || 1)

  const [directory, templates] = await Promise.all([
    loadSalaryDirectory({
      companyIds: [selectedCompany.id],
      tab: activeTab,
      search,
      statusFilter,
      page,
      pageSize: 20,
      viewer: {
        userId: auth.userId,
        role: auth.role,
        employeeId: auth.employeeId,
      },
    }),
    loadSalaryTemplatesForCompanies([selectedCompany.id]),
  ])

  return (
    <div className="space-y-4">
      {hasUnauthorizedQuery && (
        <div
          role="alert"
          className="mx-auto flex w-full max-w-6xl items-start gap-2.5 rounded-[6px] border border-warning/40 bg-card px-4 py-3 text-sm text-foreground"
        >
          <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-warning" aria-hidden="true" />
          <p>
            Company <span className="font-mono font-medium">{requestedCode}</span> is not in your authorized scope. Showing{' '}
            <span className="font-mono font-medium">{selectedCompany.code}</span> instead.
          </p>
        </div>
      )}

      <SalaryDirectoryClient
        companies={companies}
        selectedCompanyCode={selectedCompany.code}
        isSuperAdmin={isSuperAdmin}
        directory={directory}
        templates={templates}
        activeTab={activeTab}
        initialSearch={search}
        initialStatus={statusFilter}
      />
    </div>
  )
}
