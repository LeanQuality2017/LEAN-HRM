'use client'

import { useState } from 'react'
import Link from 'next/link'
import { AlertCircle, ArrowUpRight, CheckCircle2, Info, ShieldAlert, Clock } from 'lucide-react'
import type { PayrollReadinessReport, PayrollConfigState, PayrollOverallReadiness } from '@/lib/payroll/readiness'
import {
  formatCutoffDayLabel,
  formatOtLabel,
  type CompanyPayrollPolicyState,
  type PolicyValuesSnapshot,
} from '@/lib/payroll/policy'
import { EditPayrollPolicyDrawer } from './policy-drawer'

type SectionTab = 'overview' | 'policy' | 'history'

function formatStateLabel(state: PayrollConfigState | PayrollOverallReadiness): string {
  switch (state) {
    case 'CONFIGURED':
      return 'Configured'
    case 'READY':
      return 'Ready'
    case 'REQUIRES_REVIEW':
      return 'Requires review'
    case 'MISSING_PREREQUISITES':
      return 'Missing prerequisites'
    case 'NOT_CONFIGURED':
    default:
      return 'Not configured'
  }
}

function stateTextClass(state: PayrollConfigState | PayrollOverallReadiness): string {
  switch (state) {
    case 'CONFIGURED':
    case 'READY':
      return 'text-success font-medium'
    case 'REQUIRES_REVIEW':
      return 'text-warning font-medium'
    case 'MISSING_PREREQUISITES':
      return 'text-destructive font-medium'
    case 'NOT_CONFIGURED':
    default:
      return 'text-muted-foreground font-medium'
  }
}

function formatDateTime(iso: string, timeZone: string): string {
  try {
    return new Date(iso).toLocaleString('en-IN', {
      timeZone,
      day: '2-digit',
      month: 'short',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      hour12: true,
    })
  } catch {
    return iso
  }
}

export interface SerializablePolicyState {
  activePolicy: (PolicyValuesSnapshot & {
    source: 'VERSION' | 'LEGACY'
    versionId: string | null
    effectiveFrom: string | null
    changeReason: string | null
  }) | null
  scheduledPolicies: CompanyPayrollPolicyState['scheduledPolicies']
  history: CompanyPayrollPolicyState['history']
  currentMonth: string
  nextSelectableMonth: string
}

export function PayrollSettingsTabs({
  report,
  policyState,
}: {
  report: PayrollReadinessReport
  policyState: SerializablePolicyState
}) {
  const [activeTab, setActiveTab] = useState<SectionTab>('overview')

  const tabs: Array<{ id: SectionTab; label: string }> = [
    { id: 'overview', label: 'Overview' },
    { id: 'policy', label: 'Payroll Policy' },
    { id: 'history', label: 'Change History' },
  ]

  const activePolicySnap: PolicyValuesSnapshot | null = policyState.activePolicy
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
      }
    : null

  const scheduledMonths = policyState.scheduledPolicies.map((p) => p.effectiveMonth)

  return (
    <div className="space-y-4">
      {/* Three Horizontal Section Tabs */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border">
        <div
          role="tablist"
          aria-label="Payroll settings sections"
          className="flex gap-1 overflow-x-auto"
        >
        {tabs.map((tab) => {
          const isActive = activeTab === tab.id
          return (
            <button
              key={tab.id}
              type="button"
              role="tab"
              id={`tab-${tab.id}`}
              aria-selected={isActive}
              aria-controls={`panel-${tab.id}`}
              onClick={() => setActiveTab(tab.id)}
              className={`min-h-11 shrink-0 whitespace-nowrap border-b-2 px-4 text-sm transition-colors duration-150 motion-reduce:transition-none focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-ring ${
                isActive
                  ? 'border-[#b77900] font-semibold text-foreground dark:border-brand-gold'
                  : 'border-transparent font-normal text-muted-foreground hover:text-foreground'
              }`}
            >
              {tab.label}
              {tab.id === 'history' && policyState.history.length > 0 && (
                <span className="ml-2 font-mono text-xs tabular-nums text-muted-foreground">
                  {policyState.history.length}
                </span>
              )}
            </button>
          )
        })}
        </div>
        <Link
          href={`/settings/payroll/salary-structures?company=${encodeURIComponent(report.company.code)}`}
          className="inline-flex min-h-10 shrink-0 items-center gap-1 px-2 text-sm font-medium text-foreground transition-colors duration-150 hover:text-primary"
        >
          <span>Salary Structures</span>
          <ArrowUpRight className="h-3.5 w-3.5 text-muted-foreground" aria-hidden="true" />
        </Link>
      </div>

      {/* Main Content Surface */}
      <div className="rounded-lg border border-border bg-card">
        {activeTab === 'overview' && (
          <div id="panel-overview" role="tabpanel" aria-labelledby="tab-overview">
            {/* Configuration Overview */}
            <section className="border-b border-border px-5 py-5 sm:px-6">
              <div className="flex flex-wrap items-center justify-between gap-2 pb-4">
                <h2 className="text-base font-semibold text-foreground">
                  Configuration Overview
                </h2>
                <span className="font-mono text-xs text-muted-foreground">
                  {report.company.code} · {report.company.name}
                </span>
              </div>

              <dl className="grid grid-cols-1 gap-4 sm:grid-cols-3">
                <div>
                  <dt className="text-xs text-muted-foreground">Payroll Policy</dt>
                  <dd className={`mt-1 text-sm ${stateTextClass(report.configurationState)}`}>
                    {formatStateLabel(report.configurationState)}
                  </dd>
                </div>
                <div>
                  <dt className="text-xs text-muted-foreground">Payroll Readiness</dt>
                  <dd className={`mt-1 text-sm ${stateTextClass(report.overallStatus)}`}>
                    {formatStateLabel(report.overallStatus)}
                  </dd>
                </div>
                <div>
                  <dt className="text-xs text-muted-foreground">Operational Payroll</dt>
                  <dd className="mt-1 text-sm font-medium text-foreground">
                    {report.operationalPayrollEnabled
                      ? 'Enabled (feature gate)'
                      : 'Disabled (read-only phase)'}
                  </dd>
                </div>
              </dl>
            </section>

            {/* Employee Readiness */}
            <section className="border-b border-border px-5 py-5 sm:px-6">
              <div className="space-y-1 pb-4">
                <h2 className="text-base font-semibold text-foreground">
                  Employee Readiness
                </h2>
                <p className="text-sm text-muted-foreground">
                  Aggregate counts only. Individual employee names, salaries, and tax identifiers are excluded.
                </p>
              </div>

              <dl className="divide-y divide-border border-t border-border">
                {[
                  { label: 'Active Employees', value: report.salary.activeEmployees },
                  { label: 'Effective Salary Structures', value: report.salary.withEffectiveStructure },
                  { label: 'Missing Salary Structures', value: report.salary.missingSalaryStructure },
                  { label: 'Valid Salary Structures (single positive BASIC)', value: report.salary.validBasicStructure },
                  { label: 'Missing Basic Component', value: report.salary.missingBasicComponent },
                  { label: 'Duplicate Basic Components', value: report.salary.duplicateBasicComponents },
                  { label: 'Invalid Salary Configuration', value: report.salary.invalidSalaryConfiguration },
                  { label: 'Salary Revision Conflicts', value: report.salary.salaryRevisionConflicts },
                  { label: 'Statutory Profiles', value: report.statutory.withStatutoryProfile },
                  { label: 'Missing Statutory Profiles', value: report.statutory.missingStatutoryProfile },
                  { label: 'Missing TDS Configuration', value: report.statutory.missingTdsRegime },
                  { label: 'Incomplete Statutory Configuration', value: report.statutory.invalidOrIncompleteConfig },
                ].map((row) => (
                  <div key={row.label} className="flex items-center justify-between gap-4 py-2.5 text-sm">
                    <dt className="text-foreground">{row.label}</dt>
                    <dd className="font-mono font-medium tabular-nums text-foreground">
                      {row.value}
                    </dd>
                  </div>
                ))}
              </dl>
            </section>

            {/* Payroll History */}
            <section className="border-b border-border px-5 py-5 sm:px-6">
              <h2 className="pb-3 text-base font-semibold text-foreground">Payroll History</h2>
              <dl className="grid grid-cols-2 gap-4 sm:grid-cols-4">
                <div>
                  <dt className="text-xs text-muted-foreground">Draft Runs</dt>
                  <dd className="mt-1 font-mono text-sm font-medium tabular-nums text-foreground">
                    {report.history.draftRuns}
                  </dd>
                </div>
                <div>
                  <dt className="text-xs text-muted-foreground">Locked Runs</dt>
                  <dd className="mt-1 font-mono text-sm font-medium tabular-nums text-foreground">
                    {report.history.lockedRuns}
                  </dd>
                </div>
                <div>
                  <dt className="text-xs text-muted-foreground">Processed Runs</dt>
                  <dd className="mt-1 font-mono text-sm font-medium tabular-nums text-foreground">
                    {report.history.processedRuns}
                  </dd>
                </div>
                <div>
                  <dt className="text-xs text-muted-foreground">Paid Runs</dt>
                  <dd className="mt-1 font-mono text-sm font-medium tabular-nums text-foreground">
                    {report.history.paidRuns}
                  </dd>
                </div>
              </dl>
            </section>

            {/* Activation Requirements */}
            <section className="px-5 py-5 sm:px-6">
              <div className="space-y-1 pb-4">
                <h2 className="text-base font-semibold text-foreground">
                  Activation Requirements
                </h2>
                <p className="text-sm text-muted-foreground">
                  Unresolved configuration and data prerequisites before operational payroll can be enabled.
                </p>
              </div>

              {report.activationRequirements.length === 0 ? (
                <div className="flex items-center gap-2.5 border-t border-border pt-4 text-sm text-success">
                  <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden="true" />
                  <span>All configuration and employee readiness prerequisites are met.</span>
                </div>
              ) : (
                <ul className="divide-y divide-border border-t border-border">
                  {report.activationRequirements.map((req) => {
                    const Icon =
                      req.severity === 'blocker'
                        ? AlertCircle
                        : req.severity === 'review'
                          ? ShieldAlert
                          : Info
                    const iconClass =
                      req.severity === 'blocker'
                        ? 'text-destructive'
                        : req.severity === 'review'
                          ? 'text-warning'
                          : 'text-muted-foreground'

                    return (
                      <li key={req.code} className="flex items-start gap-3 py-3 text-sm">
                        <Icon className={`mt-0.5 h-4 w-4 shrink-0 ${iconClass}`} aria-hidden="true" />
                        <div className="min-w-0 flex-1 space-y-0.5">
                          <div className="flex flex-wrap items-baseline justify-between gap-2">
                            <span className="font-medium text-foreground">{req.title}</span>
                            {typeof req.count === 'number' && (
                              <span className="font-mono text-xs tabular-nums text-muted-foreground">
                                {req.count}
                              </span>
                            )}
                          </div>
                          <p className="text-xs text-muted-foreground">{req.detail}</p>
                        </div>
                      </li>
                    )
                  })}
                </ul>
              )}
            </section>
          </div>
        )}

        {activeTab === 'policy' && (
          <div id="panel-policy" role="tabpanel" aria-labelledby="tab-policy">
            {/* Active Policy */}
            <section className="border-b border-border px-5 py-5 sm:px-6">
              <div className="flex flex-col gap-3 pb-4 sm:flex-row sm:items-center sm:justify-between">
                <div className="space-y-1">
                  <h2 className="text-base font-semibold text-foreground">
                    Company Payroll Policy
                  </h2>
                  <p className="text-sm text-muted-foreground">
                    {policyState.activePolicy
                      ? 'Active policy effective for the current payroll month.'
                      : 'No CompanyPayRule record exists for this company. Database defaults are not treated as active policy.'}
                  </p>
                </div>
                <EditPayrollPolicyDrawer
                  company={{
                    id: report.company.id,
                    code: report.company.code,
                    name: report.company.name,
                    timezone: report.company.timezone,
                  }}
                  activePolicy={activePolicySnap}
                  nextSelectableMonth={policyState.nextSelectableMonth}
                  scheduledMonths={scheduledMonths}
                />
              </div>

              <div className="divide-y divide-border border-t border-border">
                <div className="hidden grid-cols-12 gap-3 py-2.5 text-xs font-medium text-muted-foreground sm:grid">
                  <span className="col-span-4">Policy Setting</span>
                  <span className="col-span-3">Stored</span>
                  <span className="col-span-3">Approved Target</span>
                  <span className="col-span-2 text-right">State</span>
                </div>

                {report.policy.fieldChecks.map((check) => (
                  <div
                    key={check.field}
                    className="grid grid-cols-1 gap-1.5 py-3 text-sm sm:grid-cols-12 sm:items-center sm:gap-3"
                  >
                    <div className="sm:col-span-4">
                      <div className="font-medium text-foreground">{check.label}</div>
                      {check.note && (
                        <div className="text-xs text-muted-foreground">{check.note}</div>
                      )}
                    </div>
                    <div className="flex items-center justify-between sm:col-span-3 sm:block">
                      <span className="text-xs text-muted-foreground sm:hidden">Stored</span>
                      <span className="font-mono text-foreground">
                        {check.storedValue ?? 'Not configured'}
                      </span>
                    </div>
                    <div className="flex items-center justify-between sm:col-span-3 sm:block">
                      <span className="text-xs text-muted-foreground sm:hidden">Target</span>
                      <span className="font-mono text-muted-foreground">{check.targetValue}</span>
                    </div>
                    <div className="flex items-center justify-between sm:col-span-2 sm:justify-end sm:text-right">
                      <span className="text-xs text-muted-foreground sm:hidden">State</span>
                      <span className={`text-xs ${stateTextClass(check.state)}`}>
                        {formatStateLabel(check.state)}
                      </span>
                    </div>
                  </div>
                ))}

                {/* Additional fields explicitly required on Payroll Policy tab */}
                <div className="grid grid-cols-1 gap-1.5 py-3 text-sm sm:grid-cols-12 sm:items-center sm:gap-3">
                  <div className="font-medium text-foreground sm:col-span-4">Effective Divisor</div>
                  <div className="flex items-center justify-between sm:col-span-3 sm:block">
                    <span className="text-xs text-muted-foreground sm:hidden">Stored</span>
                    <span className="font-mono text-foreground">
                      {activePolicySnap
                        ? activePolicySnap.effectiveLopDivisor === 'CALENDAR'
                          ? 'Calendar days'
                          : `${activePolicySnap.effectiveLopDivisor} days`
                        : 'Not configured'}
                    </span>
                  </div>
                  <div className="flex items-center justify-between sm:col-span-3 sm:block">
                    <span className="text-xs text-muted-foreground sm:hidden">Target</span>
                    <span className="font-mono text-muted-foreground">30 days</span>
                  </div>
                  <div className="flex items-center justify-between sm:col-span-2 sm:justify-end sm:text-right">
                    <span className="text-xs text-muted-foreground sm:hidden">State</span>
                    <span className="text-xs font-medium text-muted-foreground">
                      {activePolicySnap ? 'Derived' : 'Not configured'}
                    </span>
                  </div>
                </div>

                <div className="grid grid-cols-1 gap-1.5 py-3 text-sm sm:grid-cols-12 sm:items-center sm:gap-3">
                  <div className="font-medium text-foreground sm:col-span-4">
                    Regularisation Window
                  </div>
                  <div className="flex items-center justify-between sm:col-span-3 sm:block">
                    <span className="text-xs text-muted-foreground sm:hidden">Stored</span>
                    <span className="font-mono text-foreground">
                      {activePolicySnap
                        ? `${activePolicySnap.regularisationWindowDays} days`
                        : 'Not configured'}
                    </span>
                  </div>
                  <div className="flex items-center justify-between sm:col-span-3 sm:block">
                    <span className="text-xs text-muted-foreground sm:hidden">Target</span>
                    <span className="font-mono text-muted-foreground">7 days</span>
                  </div>
                  <div className="flex items-center justify-between sm:col-span-2 sm:justify-end sm:text-right">
                    <span className="text-xs text-muted-foreground sm:hidden">State</span>
                    <span
                      className={`text-xs font-medium ${
                        !activePolicySnap
                          ? 'text-muted-foreground'
                          : activePolicySnap.regularisationWindowDays === 7
                            ? 'text-success'
                            : 'text-warning'
                      }`}
                    >
                      {!activePolicySnap
                        ? 'Not configured'
                        : activePolicySnap.regularisationWindowDays === 7
                          ? 'Configured'
                          : 'Requires review'}
                    </span>
                  </div>
                </div>

                <div className="grid grid-cols-1 gap-1.5 py-3 text-sm sm:grid-cols-12 sm:items-center sm:gap-3">
                  <div className="font-medium text-foreground sm:col-span-4">Effective Date</div>
                  <div className="flex items-center justify-between sm:col-span-6 sm:block">
                    <span className="text-xs text-muted-foreground sm:hidden">Effective</span>
                    <span className="font-mono text-foreground">
                      {policyState.activePolicy?.effectiveFrom
                        ? policyState.activePolicy.effectiveFrom.slice(0, 10)
                        : policyState.activePolicy?.source === 'LEGACY'
                          ? 'Legacy base rule'
                          : 'Not configured'}
                    </span>
                  </div>
                  <div className="flex items-center justify-between sm:col-span-2 sm:justify-end sm:text-right">
                    <span className="text-xs text-muted-foreground sm:hidden">Source</span>
                    <span className="text-xs text-muted-foreground">
                      {policyState.activePolicy?.source === 'VERSION'
                        ? 'Versioned'
                        : policyState.activePolicy?.source === 'LEGACY'
                          ? 'Legacy'
                          : '—'}
                    </span>
                  </div>
                </div>
              </div>
            </section>

            {/* Scheduled Future Policies */}
            <section className="px-5 py-5 sm:px-6">
              <h3 className="pb-3 text-sm font-semibold text-foreground">
                Scheduled Future Policies
              </h3>
              {policyState.scheduledPolicies.length === 0 ? (
                <p className="border-t border-border pt-3 text-sm text-muted-foreground">
                  No future payroll policies are currently scheduled.
                </p>
              ) : (
                <ul className="divide-y divide-border border-t border-border">
                  {policyState.scheduledPolicies.map((entry) => (
                    <li key={entry.id} className="space-y-2 py-3.5 text-sm">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex items-center gap-2">
                          <Clock className="h-4 w-4 text-warning" aria-hidden="true" />
                          <span className="font-mono font-semibold text-foreground">
                            Effective {entry.effectiveMonth}-01
                          </span>
                        </div>
                        <span className="text-xs font-medium text-warning">Scheduled</span>
                      </div>
                      <dl className="grid grid-cols-2 gap-x-6 gap-y-1 text-xs sm:grid-cols-4">
                        <div>
                          <dt className="text-muted-foreground">Basis</dt>
                          <dd className="font-mono text-foreground">{entry.values.workingDaysBasis}</dd>
                        </div>
                        <div>
                          <dt className="text-muted-foreground">LOP Mode</dt>
                          <dd className="font-mono text-foreground">{entry.values.lopDeductionMode}</dd>
                        </div>
                        <div>
                          <dt className="text-muted-foreground">OT Payment</dt>
                          <dd className="font-mono text-foreground">
                            {formatOtLabel(entry.values.otMultiplier)}
                          </dd>
                        </div>
                        <div>
                          <dt className="text-muted-foreground">Cutoff</dt>
                          <dd className="font-mono text-foreground">
                            {formatCutoffDayLabel(entry.values.payrollCutoffDay)}
                          </dd>
                        </div>
                      </dl>
                      <p className="text-xs text-muted-foreground">
                        Reason: {entry.changeReason}
                      </p>
                    </li>
                  ))}
                </ul>
              )}
            </section>
          </div>
        )}

        {activeTab === 'history' && (
          <div id="panel-history" role="tabpanel" aria-labelledby="tab-history">
            <section className="px-5 py-5 sm:px-6">
              <div className="space-y-1 pb-4">
                <h2 className="text-base font-semibold text-foreground">Change History</h2>
                <p className="text-sm text-muted-foreground">
                  Immutable audit log of versioned payroll policy changes for {report.company.code}.
                </p>
              </div>

              {policyState.history.length === 0 ? (
                <p className="border-t border-border pt-4 text-sm text-muted-foreground">
                  No versioned payroll policy changes have been scheduled yet.
                </p>
              ) : (
                <ul className="divide-y divide-border border-t border-border">
                  {policyState.history.map((entry) => (
                    <li key={entry.id} className="space-y-2.5 py-4 text-sm">
                      <div className="flex flex-wrap items-baseline justify-between gap-2">
                        <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                          <span className="font-mono font-semibold text-foreground">
                            Effective {entry.effectiveMonth}-01
                          </span>
                          <span
                            className={`text-xs font-medium ${
                              entry.status === 'CURRENT'
                                ? 'text-success'
                                : entry.status === 'SCHEDULED'
                                  ? 'text-warning'
                                  : 'text-muted-foreground'
                            }`}
                          >
                            {entry.status === 'CURRENT'
                              ? 'Current'
                              : entry.status === 'SCHEDULED'
                                ? 'Scheduled'
                                : 'Superseded'}
                          </span>
                        </div>
                        <span className="font-mono text-xs text-muted-foreground">
                          {formatDateTime(entry.createdAtISO, report.company.timezone)}
                        </span>
                      </div>

                      <div className="text-xs text-muted-foreground">
                        Changed by <span className="font-medium text-foreground">{entry.actorName}</span> ·{' '}
                        {entry.changeReason}
                      </div>

                      {entry.changedFields.length > 0 && (
                        <div className="divide-y divide-border rounded-[6px] border border-border bg-background/50">
                          {entry.changedFields.map((diff) => (
                            <div
                              key={diff.field}
                              className="grid grid-cols-1 gap-1 px-3 py-2 text-xs sm:grid-cols-12 sm:gap-3"
                            >
                              <span className="font-medium text-foreground sm:col-span-4">
                                {diff.label}
                              </span>
                              <span className="font-mono text-muted-foreground sm:col-span-4">
                                {diff.previousValue}
                              </span>
                              <span className="font-mono font-medium text-foreground sm:col-span-4">
                                → {diff.newValue}
                              </span>
                            </div>
                          ))}
                        </div>
                      )}
                    </li>
                  ))}
                </ul>
              )}
            </section>
          </div>
        )}
      </div>
    </div>
  )
}
