export const dynamic = 'force-dynamic'

import Link from 'next/link'
import { db } from '@/lib/db'
import { requirePageAuth } from '@/lib/page-auth'
import { PageHeader } from '@/components/page-header'
import { Badge } from '@/components/ui/badge'
import {
  EXIT_STATUS,
  EXIT_STATUS_LABELS,
  EXIT_TYPE_LABELS,
  PROBATION_ACTION_STATUS,
  PROBATION_ACTION_TYPE_LABELS,
  RESIGNATION_STATUS,
  RESIGNATION_STATUS_LABELS,
  fmtDate,
  type ExitStatus,
  type ExitType,
  type ProbationActionType,
  type ResignationStatus,
} from '@/lib/constants'
import { extractCompanyIds } from '@/lib/employees/lifecycle-policy'

export default async function LifecycleQueuePage() {
  const auth = await requirePageAuth(['SUPER_ADMIN', 'COMPANY_ADMIN', 'HR'])
  const { administeredCompanyIds } = auth

  const companyScopeFilter =
    administeredCompanyIds === null
      ? {}
      : {
          employee: {
            assignments: {
              some: { companyId: { in: administeredCompanyIds }, isActive: true },
            },
          },
        }

  const [probationRequests, resignations, activeExits] = await Promise.all([
    db.probationActionRequest.findMany({
      where: { status: PROBATION_ACTION_STATUS.PENDING_SA, ...companyScopeFilter },
      orderBy: { createdAt: 'desc' },
      take: 100,
      select: {
        id: true,
        employeeId: true,
        requestType: true,
        effectiveDate: true,
        reason: true,
        employee: { select: { employeeCode: true, user: { select: { name: true } } } },
        requestedBy: { select: { name: true } },
      },
    }),
    db.employeeResignationRequest.findMany({
      where: {
        status: {
          in: [
            RESIGNATION_STATUS.PENDING_HR,
            RESIGNATION_STATUS.PENDING_SA,
            RESIGNATION_STATUS.WITHDRAWAL_REQUESTED,
          ],
        },
        ...companyScopeFilter,
      },
      orderBy: { createdAt: 'desc' },
      take: 100,
      select: {
        id: true,
        employeeId: true,
        companyIds: true,
        status: true,
        proposedLastWorkingDate: true,
        noticePeriodDays: true,
        employee: { select: { employeeCode: true, user: { select: { name: true } } } },
      },
    }),
    db.employeeExitRecord.findMany({
      where: {
        status: { in: [EXIT_STATUS.SCHEDULED, EXIT_STATUS.IN_CLEARANCE] },
        ...companyScopeFilter,
      },
      orderBy: { effectiveDate: 'asc' },
      take: 100,
      select: {
        id: true,
        employeeId: true,
        companyIds: true,
        exitType: true,
        status: true,
        effectiveDate: true,
        workHandoverDone: true,
        assetReturnDone: true,
        hrClearanceDone: true,
        accountsClearanceDone: true,
        itClearanceDone: true,
        employee: { select: { employeeCode: true, user: { select: { name: true } } } },
      },
    }),
  ])

  const scopedResignations =
    administeredCompanyIds === null
      ? resignations
      : resignations.filter((r) =>
          extractCompanyIds(r.companyIds).some((cid) => administeredCompanyIds.includes(cid))
        )
  const scopedExits =
    administeredCompanyIds === null
      ? activeExits
      : activeExits.filter((e) =>
          extractCompanyIds(e.companyIds).some((cid) => administeredCompanyIds.includes(cid))
        )

  return (
    <div className="space-y-6">
      <PageHeader
        title="Lifecycle Review Queue"
        description="Pending probation recommendations, resignations, withdrawals, and exit clearances."
        breadcrumbs={[
          { label: 'Employees', href: '/employees' },
          { label: 'Lifecycle Queue' },
        ]}
      />

      {/* Pending Probation Requests */}
      <section className="space-y-3 border-b border-border pb-5">
        <h2 className="text-sm font-semibold text-foreground">
          Pending Probation Requests ({probationRequests.length})
        </h2>
        {probationRequests.length === 0 ? (
          <p className="text-xs text-muted-foreground">No pending probation recommendations.</p>
        ) : (
          <div className="divide-y divide-border border-y border-border">
            {probationRequests.map((r) => (
              <div key={r.id} className="py-3 flex flex-wrap items-center justify-between gap-2 text-sm">
                <div className="space-y-0.5">
                  <Link href={`/employees/${r.employeeId}?tab=lifecycle`} className="font-medium text-primary hover:underline">
                    {r.employee.user.name} ({r.employee.employeeCode})
                  </Link>
                  <p className="text-xs text-muted-foreground">
                    {PROBATION_ACTION_TYPE_LABELS[r.requestType as ProbationActionType] ?? r.requestType} · {r.reason}
                  </p>
                </div>
                <span className="font-mono text-xs tabular-nums text-muted-foreground">
                  {fmtDate(r.effectiveDate)}
                </span>
              </div>
            ))}
          </div>
        )}
      </section>

      {/* Pending Resignations & Withdrawals */}
      <section className="space-y-3 border-b border-border pb-5">
        <h2 className="text-sm font-semibold text-foreground">
          Pending Resignations &amp; Withdrawals ({scopedResignations.length})
        </h2>
        {scopedResignations.length === 0 ? (
          <p className="text-xs text-muted-foreground">No pending resignation requests.</p>
        ) : (
          <div className="divide-y divide-border border-y border-border">
            {scopedResignations.map((r) => (
              <div key={r.id} className="py-3 flex flex-wrap items-center justify-between gap-2 text-sm">
                <div className="space-y-0.5">
                  <Link href={`/employees/${r.employeeId}?tab=lifecycle`} className="font-medium text-primary hover:underline">
                    {r.employee.user.name} ({r.employee.employeeCode})
                  </Link>
                  <p className="text-xs text-muted-foreground font-mono tabular-nums">
                    Proposed LWD: {fmtDate(r.proposedLastWorkingDate)} · Notice: {r.noticePeriodDays} days
                  </p>
                </div>
                <Badge variant="outline">
                  {RESIGNATION_STATUS_LABELS[r.status as ResignationStatus] ?? r.status}
                </Badge>
              </div>
            ))}
          </div>
        )}
      </section>

      {/* Active Exits */}
      <section className="space-y-3">
        <h2 className="text-sm font-semibold text-foreground">
          Active Exits &amp; Clearances ({scopedExits.length})
        </h2>
        {scopedExits.length === 0 ? (
          <p className="text-xs text-muted-foreground">No active exits in clearance.</p>
        ) : (
          <div className="divide-y divide-border border-y border-border">
            {scopedExits.map((e) => {
              const done = [
                e.workHandoverDone,
                e.assetReturnDone,
                e.hrClearanceDone,
                e.accountsClearanceDone,
                e.itClearanceDone,
              ].filter(Boolean).length
              return (
                <div key={e.id} className="py-3 flex flex-wrap items-center justify-between gap-2 text-sm">
                  <div className="space-y-0.5">
                    <Link href={`/employees/${e.employeeId}?tab=lifecycle`} className="font-medium text-primary hover:underline">
                      {e.employee.user.name} ({e.employee.employeeCode})
                    </Link>
                    <p className="text-xs text-muted-foreground font-mono tabular-nums">
                      {EXIT_TYPE_LABELS[e.exitType as ExitType] ?? e.exitType} · Clearance {done}/5 · Effective {fmtDate(e.effectiveDate)}
                    </p>
                  </div>
                  <Badge variant="outline">
                    {EXIT_STATUS_LABELS[e.status as ExitStatus] ?? e.status}
                  </Badge>
                </div>
              )
            })}
          </div>
        )}
      </section>
    </div>
  )
}
