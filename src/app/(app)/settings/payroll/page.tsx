export const dynamic = 'force-dynamic'

import { Building2, ShieldAlert } from 'lucide-react'
import { db } from '@/lib/db'
import { requirePageAuth } from '@/lib/page-auth'
import { getCompanyPayrollReadiness } from '@/lib/payroll/readiness'
import { getCompanyPayrollPolicyState } from '@/lib/payroll/policy'
import { CompanySelector } from './company-selector'
import { PayrollSettingsTabs } from './payroll-settings-tabs'

export default async function PayrollSettingsPage({
  searchParams,
}: {
  searchParams?: Promise<{ company?: string }>
}) {
  const auth = await requirePageAuth(['SUPER_ADMIN', 'COMPANY_ADMIN'])
  const { role, administeredCompanyIds } = auth
  const isSuperAdmin = role === 'SUPER_ADMIN'

  // Strict server-side scope: SUPER_ADMIN gets all companies; COMPANY_ADMIN gets UserCompanyScope only.
  const companies = isSuperAdmin
    ? await db.company.findMany({
        select: { id: true, code: true, name: true, timezone: true, isActive: true },
        orderBy: [{ createdAt: 'asc' }, { code: 'asc' }],
      })
    : administeredCompanyIds && administeredCompanyIds.length > 0
      ? await db.company.findMany({
          where: { id: { in: administeredCompanyIds } },
          select: { id: true, code: true, name: true, timezone: true, isActive: true },
          orderBy: [{ createdAt: 'asc' }, { code: 'asc' }],
        })
      : []

  const resolvedParams = searchParams ? await searchParams : {}
  const requestedCode =
    typeof resolvedParams?.company === 'string'
      ? resolvedParams.company.trim().toUpperCase()
      : ''

  const hasUnauthorizedQuery =
    Boolean(requestedCode) &&
    companies.length > 0 &&
    !companies.some((c) => c.code.toUpperCase() === requestedCode)

  const selectedCompany =
    companies.find((c) => c.code.toUpperCase() === requestedCode) ??
    companies[0] ??
    null

  const [report, policyState] = selectedCompany
    ? await Promise.all([
        getCompanyPayrollReadiness(selectedCompany.id),
        getCompanyPayrollPolicyState(db, selectedCompany.id, selectedCompany.timezone),
      ])
    : [null, null]

  const serializablePolicyState = policyState
    ? {
        ...policyState,
        activePolicy: policyState.activePolicy
          ? {
              workingDaysBasis: policyState.activePolicy.workingDaysBasis,
              lopDeductionMode: policyState.activePolicy.lopDeductionMode,
              lopDivisor: policyState.activePolicy.lopDivisor,
              effectiveLopDivisor: policyState.activePolicy.effectiveLopDivisor,
              otMultiplier: policyState.activePolicy.otMultiplier,
              payrollCutoffDay: policyState.activePolicy.payrollCutoffDay,
              regularisationWindowDays: policyState.activePolicy.regularisationWindowDays,
              currency: policyState.activePolicy.currency,
              timezone: policyState.activePolicy.timezone,
              source: policyState.activePolicy.source,
              versionId: policyState.activePolicy.versionId,
              effectiveFrom: policyState.activePolicy.effectiveFrom,
              changeReason: policyState.activePolicy.changeReason,
            }
          : null,
      }
    : null

  return (
    <div className="mx-auto w-full max-w-5xl space-y-6">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
        <div className="min-w-0 space-y-1">
          <h1 className="text-2xl font-bold tracking-tight text-foreground">
            Payroll Settings
          </h1>
          <p className="text-sm text-muted-foreground">
            Effective-dated company configuration and readiness workspace. Operational payroll execution remains disabled.
          </p>
        </div>
        {selectedCompany && (
          <CompanySelector
            companies={companies}
            selectedCode={selectedCompany.code}
          />
        )}
      </div>

      {hasUnauthorizedQuery && (
        <div
          role="alert"
          className="flex items-start gap-2.5 rounded-lg border border-warning/40 bg-card px-4 py-3 text-sm text-foreground"
        >
          <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-warning" aria-hidden="true" />
          <p>
            Company <span className="font-mono font-medium">{requestedCode}</span> is not in your authorized scope. Showing{' '}
            <span className="font-mono font-medium">{selectedCompany?.code}</span> instead.
          </p>
        </div>
      )}

      {!selectedCompany || !report || !serializablePolicyState ? (
        <div className="rounded-lg border border-border bg-card px-6 py-12 text-center">
          <Building2 className="mx-auto h-8 w-8 text-muted-foreground/50" aria-hidden="true" />
          <h2 className="mt-3 text-base font-semibold text-foreground">
            No authorized companies
          </h2>
          <p className="mt-1 text-sm text-muted-foreground">
            You do not have administrative scope for any company. Contact a Super Admin to assign access.
          </p>
        </div>
      ) : (
        <PayrollSettingsTabs report={report} policyState={serializablePolicyState} />
      )}
    </div>
  )
}
