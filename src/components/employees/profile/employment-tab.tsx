'use client'

import { useCallback, useEffect, useState } from 'react'
import Link from 'next/link'
import {
  ArrowRightLeft,
  CalendarClock,
  Loader2,
  Pencil,
  Users,
  AlertCircle,
} from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import {
  EMPLOYMENT_CHANGE_TYPE_LABELS,
  EMPLOYMENT_TYPE_LABELS,
  PROBATION_STATUS_LABELS,
  WORK_MODE_LABELS,
  fmtDate,
  type EmploymentChangeType,
  type EmploymentType,
  type ProbationStatus,
  type WorkMode,
} from '@/lib/constants'
import {
  EditAssignmentDrawer,
  ProbationDrawer,
  TransferCompanyDrawer,
  type EmploymentAssignmentDTO,
} from './employment-drawers'

interface DirectReportItem {
  companyId: string
  companyCode: string
  companyName: string
  id: string
  employeeCode: string
  name: string
  designation: string
}

interface ChangeHistoryItem {
  id: string
  companyId: string | null
  assignmentId: string | null
  changeType: string
  previousValue: Record<string, unknown> | null
  newValue: Record<string, unknown> | null
  effectiveDate: string | null
  appliedAt: string | null
  reason: string
  createdAt: string
  actorName: string
  actorRole: string | null
}

interface ProbationHistoryItem {
  id: string
  action: string
  previousStatus: string | null
  newStatus: string
  previousStartDate: string | null
  newStartDate: string | null
  previousEndDate: string | null
  newEndDate: string | null
  effectiveDate: string | null
  reason: string
  createdAt: string
  actorName: string
  actorRole: string | null
}

interface EmploymentPayload {
  employee: {
    id: string
    employeeCode: string
    name: string
    email: string
    status: string
    designation: string
    groupJoinedAt: string | null
    legacyJoinedAt: string | null
    exitDate: string | null
    probationStatus: string
    probationStartDate: string | null
    probationEndDate: string | null
    probationConfirmedAt: string | null
    probationNotes: string | null
  }
  assignments: EmploymentAssignmentDTO[]
  directReports: DirectReportItem[]
  changeHistory: ChangeHistoryItem[]
  probationHistory: ProbationHistoryItem[]
  permissions: {
    canEditAssignments: boolean
    canEditProbation: boolean
    canTransferCompany: boolean
  }
}

function summarizeVal(v: Record<string, unknown> | null): string {
  if (!v) return '—'
  const entries = Object.entries(v).filter(([, val]) => val !== null && val !== undefined && val !== '')
  if (entries.length === 0) return 'None'
  return entries.map(([k, val]) => `${k}: ${String(val)}`).join(', ')
}

export function EmploymentTab({ employeeId }: { employeeId: string }) {
  const [data, setData] = useState<EmploymentPayload | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  const [editingAssignment, setEditingAssignment] = useState<EmploymentAssignmentDTO | null>(null)
  const [probationOpen, setProbationOpen] = useState(false)
  const [transferOpen, setTransferOpen] = useState(false)
  const [notice, setNotice] = useState<string | null>(null)

  const load = useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      const res = await fetch(`/api/employees/${employeeId}/employment`)
      const json = await res.json()
      if (!res.ok) throw new Error(json.error || 'Failed to load employment details')
      setData(json.data)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load employment details')
    } finally {
      setLoading(false)
    }
  }, [employeeId])

  const handleSaved = (msg?: string) => {
    if (msg) setNotice(msg)
    load()
  }

  useEffect(() => {
    load()
  }, [load])

  if (loading) {
    return (
      <div className="flex items-center justify-center gap-2 py-12 text-sm text-muted-foreground">
        <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
        Loading employment details...
      </div>
    )
  }

  if (error || !data) {
    return (
      <div role="alert" className="flex items-center gap-2 rounded-md border border-destructive/30 bg-destructive/5 px-4 py-3 text-sm text-destructive">
        <AlertCircle className="h-4 w-4 shrink-0" aria-hidden="true" />
        <span>{error || 'Unable to load employment information.'}</span>
      </div>
    )
  }

  const primaryAssignment = data.assignments.find((a) => a.isPrimary && a.isActive) ?? data.assignments[0] ?? null
  const probationLabel =
    PROBATION_STATUS_LABELS[data.employee.probationStatus as ProbationStatus] ??
    data.employee.probationStatus

  return (
    <div className="space-y-8">
      {notice && (
        <div role="status" className="rounded-md border border-border bg-muted/40 px-4 py-2.5 text-xs text-foreground">
          {notice}
        </div>
      )}
      {/* Overview strip */}
      <section className="space-y-3">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pb-2 border-b border-border">
          <div>
            <h2 className="text-sm font-semibold text-foreground">Employment Overview</h2>
            <p className="text-xs text-muted-foreground">
              Original group joining date is preserved separately from company-specific joining dates.
            </p>
          </div>
          {data.permissions.canTransferCompany && (
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => setTransferOpen(true)}
            >
              <ArrowRightLeft className="h-3.5 w-3.5 mr-1.5" aria-hidden="true" />
              Company Transfer
            </Button>
          )}
        </div>

        <dl className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 text-sm">
          <div>
            <dt className="text-xs text-muted-foreground">Employee ID</dt>
            <dd className="mt-1 font-mono font-medium text-foreground">{data.employee.employeeCode}</dd>
          </div>
          <div>
            <dt className="text-xs text-muted-foreground">Original Group Joining Date</dt>
            <dd className="mt-1 font-mono tabular-nums text-foreground">
              {data.employee.groupJoinedAt ? fmtDate(data.employee.groupJoinedAt) : '—'}
            </dd>
          </div>
          <div>
            <dt className="text-xs text-muted-foreground">Primary Company</dt>
            <dd className="mt-1 text-foreground font-medium">
              {primaryAssignment ? `${primaryAssignment.company.code} — ${primaryAssignment.company.name}` : '—'}
            </dd>
          </div>
          <div>
            <dt className="text-xs text-muted-foreground">Probation Status</dt>
            <dd className="mt-1">
              <Badge variant="outline">{probationLabel}</Badge>
            </dd>
          </div>
        </dl>
      </section>

      {/* Company-wise Assignments */}
      <section className="space-y-3">
        <div className="flex items-center justify-between pb-2 border-b border-border">
          <h2 className="text-sm font-semibold text-foreground">Company Assignments</h2>
          {data.permissions.canEditAssignments && (
            <Link
              href="/settings/employment"
              className="text-xs text-primary hover:underline underline-offset-4"
            >
              Manage masters
            </Link>
          )}
        </div>

        {data.assignments.length === 0 ? (
          <p className="text-sm text-muted-foreground">No company assignments found.</p>
        ) : (
          <div className="divide-y divide-border border border-border rounded-lg bg-card">
            {data.assignments.map((a) => (
              <div key={a.id} className="p-4 space-y-3">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="font-semibold text-foreground">
                      {a.company.code} — {a.company.name}
                    </span>
                    {a.isPrimary && <Badge variant="secondary">Primary</Badge>}
                    {!a.isActive && <Badge variant="outline">Inactive</Badge>}
                  </div>
                  {data.permissions.canEditAssignments && (
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={() => setEditingAssignment(a)}
                    >
                      <Pencil className="h-3.5 w-3.5 mr-1.5" aria-hidden="true" />
                      Edit Assignment
                    </Button>
                  )}
                </div>

                <dl className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-x-4 gap-y-3 text-sm">
                  <div>
                    <dt className="text-xs text-muted-foreground">Department</dt>
                    <dd className="mt-0.5 text-foreground">{a.department?.name ?? '—'}</dd>
                  </div>
                  <div>
                    <dt className="text-xs text-muted-foreground">Designation</dt>
                    <dd className="mt-0.5 text-foreground">
                      {a.designationMaster?.name ?? a.designation ?? '—'}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-xs text-muted-foreground">Reporting Manager</dt>
                    <dd className="mt-0.5 text-foreground">
                      {a.manager ? (
                        <span>
                          {a.manager.name}{' '}
                          <span className="font-mono text-xs text-muted-foreground">
                            ({a.manager.employeeCode})
                          </span>
                        </span>
                      ) : (
                        'Top-level (None)'
                      )}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-xs text-muted-foreground">Company Joining Date</dt>
                    <dd className="mt-0.5 font-mono tabular-nums text-foreground">
                      {a.joinedAt ? fmtDate(a.joinedAt) : '—'}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-xs text-muted-foreground">Employment Type</dt>
                    <dd className="mt-0.5 text-foreground">
                      {a.employmentType
                        ? EMPLOYMENT_TYPE_LABELS[a.employmentType as EmploymentType] ?? a.employmentType
                        : '—'}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-xs text-muted-foreground">Office Location</dt>
                    <dd className="mt-0.5 text-foreground">
                      {a.location
                        ? `${a.location.name} (${a.location.city}, ${a.location.state})`
                        : '—'}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-xs text-muted-foreground">Work Mode</dt>
                    <dd className="mt-0.5 text-foreground">
                      {a.workMode
                        ? WORK_MODE_LABELS[a.workMode as WorkMode] ?? a.workMode
                        : '—'}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-xs text-muted-foreground">Active Shift</dt>
                    <dd className="mt-0.5 text-foreground">
                      {a.activeShift
                        ? `${a.activeShift.name} (${a.activeShift.startTime}–${a.activeShift.endTime})`
                        : '—'}
                    </dd>
                  </div>
                </dl>
              </div>
            ))}
          </div>
        )}
      </section>

      {/* Accessible Reporting Hierarchy */}
      <section className="space-y-3" aria-labelledby="hierarchy-heading">
        <div className="flex items-center gap-2 pb-2 border-b border-border">
          <Users className="h-4 w-4 text-muted-foreground" aria-hidden="true" />
          <h2 id="hierarchy-heading" className="text-sm font-semibold text-foreground">
            Reporting Hierarchy
          </h2>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-sm">
          <div className="border border-border rounded-lg p-4 bg-card space-y-2">
            <h3 className="text-xs font-medium text-muted-foreground uppercase tracking-wide">
              Reports To (Single Manager per Company)
            </h3>
            <ul className="space-y-1.5">
              {data.assignments.map((a) => (
                <li key={a.id} className="flex items-center justify-between gap-2">
                  <span className="font-mono text-xs text-muted-foreground">{a.company.code}</span>
                  <span className="text-foreground text-right">
                    {a.manager
                      ? `${a.manager.name} (${a.manager.employeeCode}) · ${a.manager.designation}`
                      : 'Top-level management'}
                  </span>
                </li>
              ))}
            </ul>
          </div>

          <div className="border border-border rounded-lg p-4 bg-card space-y-2">
            <h3 className="text-xs font-medium text-muted-foreground uppercase tracking-wide">
              Direct Reports ({data.directReports.length})
            </h3>
            {data.directReports.length === 0 ? (
              <p className="text-xs text-muted-foreground">No active direct reports.</p>
            ) : (
              <ul className="space-y-1.5">
                {data.directReports.map((dr) => (
                  <li key={`${dr.companyId}-${dr.id}`} className="flex items-center justify-between gap-2">
                    <span className="text-foreground">
                      {dr.name}{' '}
                      <span className="font-mono text-xs text-muted-foreground">({dr.employeeCode})</span>
                    </span>
                    <span className="text-xs text-muted-foreground">{dr.companyCode} · {dr.designation}</span>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>
      </section>

      {/* Manual Probation Section */}
      <section className="space-y-3">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pb-2 border-b border-border">
          <div>
            <h2 className="text-sm font-semibold text-foreground">Probation (Manual &amp; Flexible)</h2>
            <p className="text-xs text-muted-foreground">
              No automatic probation duration or confirmation. Dates are recorded manually.
            </p>
          </div>
          {data.permissions.canEditProbation && (
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => setProbationOpen(true)}
            >
              <CalendarClock className="h-3.5 w-3.5 mr-1.5" aria-hidden="true" />
              Update Probation
            </Button>
          )}
        </div>

        <dl className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 text-sm">
          <div>
            <dt className="text-xs text-muted-foreground">Status</dt>
            <dd className="mt-0.5 font-medium text-foreground">{probationLabel}</dd>
          </div>
          <div>
            <dt className="text-xs text-muted-foreground">Start Date</dt>
            <dd className="mt-0.5 font-mono tabular-nums text-foreground">
              {data.employee.probationStartDate ? fmtDate(data.employee.probationStartDate) : '—'}
            </dd>
          </div>
          <div>
            <dt className="text-xs text-muted-foreground">End Date</dt>
            <dd className="mt-0.5 font-mono tabular-nums text-foreground">
              {data.employee.probationEndDate ? fmtDate(data.employee.probationEndDate) : '—'}
            </dd>
          </div>
          <div>
            <dt className="text-xs text-muted-foreground">Confirmed Date</dt>
            <dd className="mt-0.5 font-mono tabular-nums text-foreground">
              {data.employee.probationConfirmedAt ? fmtDate(data.employee.probationConfirmedAt) : '—'}
            </dd>
          </div>
        </dl>
        {data.employee.probationNotes && (
          <p className="text-xs text-muted-foreground">Notes: {data.employee.probationNotes}</p>
        )}

        {data.probationHistory.length > 0 && (
          <div className="border border-border rounded-lg divide-y divide-border bg-card text-xs">
            {data.probationHistory.map((p) => (
              <div key={p.id} className="px-4 py-2.5 flex flex-col sm:flex-row sm:items-center justify-between gap-1">
                <div>
                  <span className="font-medium text-foreground">{p.action}</span>{' '}
                  <span className="text-muted-foreground">
                    ({p.previousStatus ?? 'UNKNOWN'} → {p.newStatus})
                  </span>
                  <div className="text-muted-foreground mt-0.5">{p.reason}</div>
                </div>
                <div className="font-mono tabular-nums text-muted-foreground sm:text-right">
                  {p.effectiveDate ? `Effective ${fmtDate(p.effectiveDate)}` : '—'}
                  <div>{p.actorName}</div>
                </div>
              </div>
            ))}
          </div>
        )}
      </section>

      {/* Employment Change History */}
      <section className="space-y-3">
        <div className="pb-2 border-b border-border">
          <h2 className="text-sm font-semibold text-foreground">Employment Change History</h2>
        </div>

        {data.changeHistory.length === 0 ? (
          <p className="text-sm text-muted-foreground">No employment changes recorded yet.</p>
        ) : (
          <div className="border border-border rounded-lg divide-y divide-border bg-card text-xs">
            {data.changeHistory.map((h) => (
              <div key={h.id} className="p-3.5 space-y-1">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-1">
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="font-medium text-foreground">
                      {EMPLOYMENT_CHANGE_TYPE_LABELS[h.changeType as EmploymentChangeType] ?? h.changeType}
                    </span>
                    {!h.appliedAt && (
                      <Badge variant="outline">Scheduled</Badge>
                    )}
                  </div>
                  <span className="font-mono tabular-nums text-muted-foreground">
                    Effective {h.effectiveDate ? fmtDate(h.effectiveDate) : '—'}
                  </span>
                </div>
                <div className="text-muted-foreground">
                  <span>{summarizeVal(h.previousValue)}</span>
                  <span className="mx-1.5">→</span>
                  <span className="text-foreground">{summarizeVal(h.newValue)}</span>
                </div>
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-1 text-muted-foreground">
                  <span>Reason: {h.reason}</span>
                  <span>
                    {h.actorName} · {fmtDate(h.createdAt)}
                  </span>
                </div>
              </div>
            ))}
          </div>
        )}
      </section>

      <EditAssignmentDrawer
        open={Boolean(editingAssignment)}
        onOpenChange={(next) => {
          if (!next) setEditingAssignment(null)
        }}
        employeeId={employeeId}
        assignment={editingAssignment}
        groupJoinedAt={data.employee.groupJoinedAt}
        canEditGroupJoined={data.permissions.canEditProbation}
        onSaved={handleSaved}
      />

      <ProbationDrawer
        open={probationOpen}
        onOpenChange={setProbationOpen}
        employeeId={employeeId}
        currentStatus={data.employee.probationStatus}
        currentStart={data.employee.probationStartDate}
        currentEnd={data.employee.probationEndDate}
        currentConfirmed={data.employee.probationConfirmedAt}
        currentNotes={data.employee.probationNotes}
        onSaved={handleSaved}
      />

      <TransferCompanyDrawer
        open={transferOpen}
        onOpenChange={setTransferOpen}
        employeeId={employeeId}
        currentPrimaryCompanyId={primaryAssignment?.companyId ?? null}
        onSaved={handleSaved}
      />
    </div>
  )
}
