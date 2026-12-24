'use client'

import { useCallback, useEffect, useState } from 'react'
import Link from 'next/link'
import {
  AlertCircle,
  CheckCircle2,
  Loader2,
  LogOut,
  ShieldAlert,
  UserPlus,
} from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import {
  EXIT_STATUS,
  EXIT_STATUS_LABELS,
  EXIT_TYPE_LABELS,
  EXIT_TYPES,
  HR_RECOMMENDATION_LABELS,
  HR_RECOMMENDATIONS,
  LETTER_ISSUANCE_STATUS_LABELS,
  PROBATION_ACTION_STATUS,
  PROBATION_ACTION_STATUS_LABELS,
  PROBATION_ACTION_TYPE_LABELS,
  PROBATION_STATUS_LABELS,
  RESIGNATION_STATUS,
  RESIGNATION_STATUS_LABELS,
  fmtDate,
  todayISO,
  type ExitStatus,
  type ExitType,
  type HrRecommendation,
  type LetterIssuanceStatus,
  type ProbationActionStatus,
  type ProbationActionType,
  type ProbationStatus,
  type ResignationStatus,
} from '@/lib/constants'

interface CompanyRef {
  id: string
  code: string
  name: string
}

interface LifecyclePayload {
  employee: {
    id: string
    employeeCode: string
    name: string
    email: string
    employmentStatus: string
    loginActive: boolean
    exitDate: string | null
    probationStatus: string
    probationStartDate: string | null
    probationEndDate: string | null
    probationConfirmedAt: string | null
    probationNotes: string | null
    previousEmployee: { id: string; employeeCode: string; exitDate: string | null } | null
    rejoinedAs: Array<{ id: string; employeeCode: string; joinedAt: string | null; status: string }>
  }
  assignments: Array<{
    id: string
    companyId: string
    isPrimary: boolean
    isActive: boolean
    endedAt: string | null
    company: CompanyRef
  }>
  probationHistory: Array<{
    id: string
    action: string
    previousStatus: string | null
    newStatus: string
    previousEndDate: string | null
    newEndDate: string | null
    effectiveDate: string | null
    reason: string
    createdAt: string
    actorName: string
  }>
  probationRequests: Array<{
    id: string
    requestType: string
    status: string
    proposedEndDate: string | null
    proposedConfirmedAt: string | null
    effectiveDate: string | null
    reason: string
    notes: string | null
    decisionReason: string | null
    reviewedAt: string | null
    createdAt: string
    requestedByName: string
    reviewedByName: string | null
  }>
  resignations: Array<{
    id: string
    companyIds: string[]
    companies: CompanyRef[]
    resignationDate: string | null
    reason: string
    proposedLastWorkingDate: string | null
    noticePeriodDays: number
    isDuringProbation: boolean
    remarks: string | null
    status: string
    hrRecommendation: string | null
    hrComments: string | null
    hrReviewedAt: string | null
    hrReviewerName: string | null
    saDecisionReason: string | null
    saApprovedAt: string | null
    saApproverName: string | null
    approvedLastWorkingDate: string | null
    actualLastWorkingDate: string | null
    noticeShortfallDays: number | null
    noticeBuyoutRequested: boolean
    withdrawalReason: string | null
    withdrawalDecisionReason: string | null
    createdAt: string
    submittedByName: string
  }>
  exits: Array<{
    id: string
    resignationRequestId: string | null
    exitType: string
    status: string
    companyIds: string[]
    companies: CompanyRef[]
    effectiveDate: string | null
    actualLastWorkingDate: string | null
    appliedAt: string | null
    reason: string
    remarks: string | null
    workHandoverDone: boolean
    assetReturnDone: boolean
    hrClearanceDone: boolean
    accountsClearanceDone: boolean
    itClearanceDone: boolean
    exitInterviewDone: boolean
    exitInterviewNotes: string | null
    clearanceRemarks: string | null
    clearanceComplete: boolean
    relievingLetterStatus: string
    relievingLetterIssuedAt: string | null
    relievingLetterOverrideReason: string | null
    experienceLetterStatus: string
    experienceLetterIssuedAt: string | null
    createdAt: string
    createdByName: string
  }>
  references: {
    activeAssetCount: number
    settlementCases: Array<{
      id: string
      companyCode: string
      companyName: string
      status: string
      exitDate: string | null
    }>
  }
  permissions: {
    isSelf: boolean
    canRecommendProbation: boolean
    canApproveProbation: boolean
    canSubmitResignation: boolean
    canHrReviewResignation: boolean
    canSaApproveResignation: boolean
    canCreateExit: boolean
    canTerminate: boolean
    canManageClearance: boolean
    canOverrideRelievingLetter: boolean
    canDisableLogin: boolean
    canRejoin: boolean
  }
}

export function LifecycleTab({ employeeId }: { employeeId: string }) {
  const [data, setData] = useState<LifecyclePayload | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)

  // Dialog states
  const [probationOpen, setProbationOpen] = useState(false)
  const [probationType, setProbationType] = useState<ProbationActionType>('EXTENSION')
  const [probationProposedDate, setProbationProposedDate] = useState('')
  const [probationEffectiveDate, setProbationEffectiveDate] = useState(todayISO())
  const [probationReason, setProbationReason] = useState('')

  const [resignOpen, setResignOpen] = useState(false)
  const [resignCompanyIds, setResignCompanyIds] = useState<string[]>([])
  const [resignDate, setResignDate] = useState(todayISO())
  const [resignProposedLwd, setResignProposedLwd] = useState('')
  const [resignNoticeDays, setResignNoticeDays] = useState('')
  const [resignDuringProbation, setResignDuringProbation] = useState(false)
  const [resignReason, setResignReason] = useState('')
  const [resignRemarks, setResignRemarks] = useState('')

  const [exitOpen, setExitOpen] = useState(false)
  const [exitType, setExitType] = useState<ExitType>('CONTRACT_COMPLETION')
  const [exitCompanyIds, setExitCompanyIds] = useState<string[]>([])
  const [exitEffectiveDate, setExitEffectiveDate] = useState(todayISO())
  const [exitReason, setExitReason] = useState('')

  const [disableLoginOpen, setDisableLoginOpen] = useState(false)
  const [disableReason, setDisableReason] = useState('')

  const [rejoinOpen, setRejoinOpen] = useState(false)
  const [rejoinCode, setRejoinCode] = useState('')
  const [rejoinCompanyId, setRejoinCompanyId] = useState('')
  const [rejoinDesignation, setRejoinDesignation] = useState('')
  const [rejoinDate, setRejoinDate] = useState(todayISO())
  const [rejoinName, setRejoinName] = useState('')
  const [rejoinEmail, setRejoinEmail] = useState('')
  const [rejoinReason, setRejoinReason] = useState('')

  // Inline action modal (HR review / SA approve / reject / withdraw / letter override)
  const [hrReviewTarget, setHrReviewTarget] = useState<string | null>(null)
  const [hrRec, setHrRec] = useState<HrRecommendation>('RECOMMEND_APPROVE')
  const [hrComments, setHrComments] = useState('')

  const [saResignTarget, setSaResignTarget] = useState<string | null>(null)
  const [saDecisionMode, setSaDecisionMode] = useState<'APPROVE' | 'REJECT'>('APPROVE')
  const [saApprovedLwd, setSaApprovedLwd] = useState('')
  const [saShortfall, setSaShortfall] = useState('')
  const [saBuyout, setSaBuyout] = useState(false)
  const [saDecisionReason, setSaDecisionReason] = useState('')

  const [withdrawTarget, setWithdrawTarget] = useState<string | null>(null)
  const [withdrawReason, setWithdrawReason] = useState('')

  const [saving, setSaving] = useState(false)
  const [dialogError, setDialogError] = useState<string | null>(null)

  const load = useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      const res = await fetch(`/api/employees/${employeeId}/lifecycle`, { cache: 'no-store' })
      const json = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(json.error || 'Failed to load lifecycle details')
      setData(json.data)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load lifecycle details')
    } finally {
      setLoading(false)
    }
  }, [employeeId])

  useEffect(() => {
    void load()
  }, [load])

  async function runAction(url: string, method: string, body: unknown, successMsg: string, close?: () => void) {
    setSaving(true)
    setDialogError(null)
    setError(null)
    try {
      const res = await fetch(url, {
        method,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      })
      const json = await res.json().catch(() => ({}))
      if (!res.ok) {
        if (close) setDialogError(json.error || 'Action failed.')
        else setError(json.error || 'Action failed.')
        return
      }
      setNotice(successMsg)
      close?.()
      await load()
    } catch {
      if (close) setDialogError('Network error.')
      else setError('Network error.')
    } finally {
      setSaving(false)
    }
  }

  if (loading) {
    return (
      <div className="flex items-center justify-center gap-2 py-12 text-sm text-muted-foreground">
        <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
        Loading lifecycle details...
      </div>
    )
  }

  if (error && !data) {
    return (
      <div role="alert" className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-destructive/30 bg-destructive/5 px-4 py-3 text-sm text-destructive">
        <div className="flex items-center gap-2">
          <AlertCircle className="h-4 w-4 shrink-0" aria-hidden="true" />
          <span>{error}</span>
        </div>
        <Button type="button" variant="outline" size="sm" onClick={() => void load()}>
          Retry
        </Button>
      </div>
    )
  }

  if (!data) return null
  const { employee, assignments, probationRequests, probationHistory, resignations, exits, references, permissions } = data
  const activeAssignments = assignments.filter((a) => a.isActive)

  return (
    <div className="space-y-6">
      {notice && (
        <div role="status" className="rounded-md border border-border bg-muted/40 px-4 py-2.5 text-xs text-foreground">
          {notice}
        </div>
      )}
      {error && (
        <div role="alert" className="flex items-center gap-2 rounded-md border border-destructive/30 bg-destructive/5 px-4 py-2.5 text-xs text-destructive">
          <AlertCircle className="h-4 w-4 shrink-0" aria-hidden="true" />
          <span>{error}</span>
        </div>
      )}

      {/* Lifecycle & Login Status Summary */}
      <section className="space-y-3 border-b border-border pb-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h3 className="text-sm font-semibold text-foreground">Lifecycle Status</h3>
            <p className="text-xs text-muted-foreground">
              Employment status and login access are tracked separately. Login is never disabled automatically.
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            {permissions.canSubmitResignation && (
              <Button
                type="button"
                size="sm"
                onClick={() => {
                  setResignCompanyIds(activeAssignments.map((a) => a.companyId))
                  setResignDate(todayISO())
                  setResignProposedLwd('')
                  setResignNoticeDays('')
                  setResignDuringProbation(
                    employee.probationStatus === 'ON_PROBATION' || employee.probationStatus === 'EXTENDED'
                  )
                  setResignReason('')
                  setResignRemarks('')
                  setDialogError(null)
                  setResignOpen(true)
                }}
              >
                <LogOut className="h-3.5 w-3.5 mr-1.5" aria-hidden="true" />
                Submit Resignation
              </Button>
            )}
            {permissions.canCreateExit && activeAssignments.length > 0 && (
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => {
                  setExitType('CONTRACT_COMPLETION')
                  setExitCompanyIds(activeAssignments.map((a) => a.companyId))
                  setExitEffectiveDate(todayISO())
                  setExitReason('')
                  setDialogError(null)
                  setExitOpen(true)
                }}
              >
                Initiate Exit
              </Button>
            )}
            {permissions.canDisableLogin && (
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="text-destructive hover:text-destructive"
                onClick={() => {
                  setDisableReason('')
                  setDialogError(null)
                  setDisableLoginOpen(true)
                }}
              >
                <ShieldAlert className="h-3.5 w-3.5 mr-1.5" aria-hidden="true" />
                Disable Login
              </Button>
            )}
            {permissions.canRejoin && (
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => {
                  setRejoinCode('')
                  setRejoinCompanyId(assignments[0]?.companyId ?? '')
                  setRejoinDesignation('')
                  setRejoinDate(todayISO())
                  setRejoinName(employee.name)
                  setRejoinEmail('')
                  setRejoinReason('')
                  setDialogError(null)
                  setRejoinOpen(true)
                }}
              >
                <UserPlus className="h-3.5 w-3.5 mr-1.5" aria-hidden="true" />
                Rejoin Employee
              </Button>
            )}
          </div>
        </div>

        <dl className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 text-sm pt-2">
          <div>
            <dt className="text-xs text-muted-foreground">Employment Status</dt>
            <dd className="mt-1">
              <Badge variant={employee.employmentStatus === 'ACTIVE' ? 'secondary' : 'outline'}>
                {employee.employmentStatus}
              </Badge>
            </dd>
          </div>
          <div>
            <dt className="text-xs text-muted-foreground">Login Access</dt>
            <dd className="mt-1">
              <Badge variant={employee.loginActive ? 'secondary' : 'destructive'} data-testid="lifecycle-login-status">
                {employee.loginActive ? 'Active' : 'Disabled'}
              </Badge>
            </dd>
          </div>
          <div>
            <dt className="text-xs text-muted-foreground">Probation Status</dt>
            <dd className="mt-1">
              <Badge variant="outline">
                {PROBATION_STATUS_LABELS[employee.probationStatus as ProbationStatus] ?? employee.probationStatus}
              </Badge>
            </dd>
          </div>
          <div>
            <dt className="text-xs text-muted-foreground">Active Assets / F&amp;F</dt>
            <dd className="mt-1 font-mono tabular-nums text-xs text-foreground">
              {references.activeAssetCount} active asset{references.activeAssetCount === 1 ? '' : 's'}
              {references.settlementCases.length > 0 && ` · ${references.settlementCases.length} F&F case(s)`}
            </dd>
          </div>
        </dl>

        {(employee.previousEmployee || employee.rejoinedAs.length > 0) && (
          <div className="pt-2 flex flex-wrap gap-4 text-xs text-muted-foreground">
            {employee.previousEmployee && (
              <span>
                Previous Record:{' '}
                <Link
                  href={`/employees/${employee.previousEmployee.id}?tab=lifecycle`}
                  className="font-mono text-primary hover:underline"
                >
                  {employee.previousEmployee.employeeCode}
                </Link>
              </span>
            )}
            {employee.rejoinedAs.length > 0 && (
              <span>
                Rejoined As:{' '}
                {employee.rejoinedAs.map((r, i) => (
                  <span key={r.id}>
                    {i > 0 ? ', ' : ''}
                    <Link
                      href={`/employees/${r.id}?tab=lifecycle`}
                      className="font-mono text-primary hover:underline"
                    >
                      {r.employeeCode}
                    </Link>
                  </span>
                ))}
              </span>
            )}
          </div>
        )}
      </section>

      {/* Probation & Confirmation Section */}
      <section className="space-y-3 border-b border-border pb-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-sm font-semibold text-foreground">Probation &amp; Confirmation</h3>
            <p className="text-xs text-muted-foreground">
              Manual flexible dates. Confirmation requires Company Admin recommendation and Super Admin approval.
            </p>
          </div>
          {permissions.canRecommendProbation && (
            <div className="flex flex-wrap gap-2">
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => {
                  setProbationType('EXTENSION')
                  setProbationProposedDate('')
                  setProbationEffectiveDate(todayISO())
                  setProbationReason('')
                  setDialogError(null)
                  setProbationOpen(true)
                }}
              >
                Recommend Extension
              </Button>
              <Button
                type="button"
                size="sm"
                onClick={() => {
                  setProbationType('CONFIRMATION')
                  setProbationProposedDate(todayISO())
                  setProbationEffectiveDate(todayISO())
                  setProbationReason('')
                  setDialogError(null)
                  setProbationOpen(true)
                }}
              >
                Recommend Confirmation
              </Button>
            </div>
          )}
        </div>

        <dl className="grid grid-cols-1 sm:grid-cols-3 gap-4 text-xs">
          <div>
            <dt className="text-muted-foreground">Start Date</dt>
            <dd className="mt-0.5 font-mono tabular-nums text-foreground">
              {employee.probationStartDate ? fmtDate(employee.probationStartDate) : '—'}
            </dd>
          </div>
          <div>
            <dt className="text-muted-foreground">End Date</dt>
            <dd className="mt-0.5 font-mono tabular-nums text-foreground">
              {employee.probationEndDate ? fmtDate(employee.probationEndDate) : '—'}
            </dd>
          </div>
          <div>
            <dt className="text-muted-foreground">Confirmed On</dt>
            <dd className="mt-0.5 font-mono tabular-nums text-foreground">
              {employee.probationConfirmedAt ? fmtDate(employee.probationConfirmedAt) : '—'}
            </dd>
          </div>
        </dl>

        {probationRequests.length > 0 && (
          <div className="divide-y divide-border border-y border-border">
            {probationRequests.map((req) => (
              <div key={req.id} className="py-3 flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between text-xs">
                <div className="space-y-0.5">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-medium text-foreground">
                      {PROBATION_ACTION_TYPE_LABELS[req.requestType as ProbationActionType] ?? req.requestType}
                    </span>
                    <Badge variant="outline">
                      {PROBATION_ACTION_STATUS_LABELS[req.status as ProbationActionStatus] ?? req.status}
                    </Badge>
                  </div>
                  <p className="text-muted-foreground">
                    {req.reason} · By {req.requestedByName}
                    {req.proposedEndDate ? ` · Revised end: ${fmtDate(req.proposedEndDate)}` : ''}
                    {req.proposedConfirmedAt ? ` · Confirm date: ${fmtDate(req.proposedConfirmedAt)}` : ''}
                  </p>
                </div>
                {permissions.canApproveProbation && req.status === PROBATION_ACTION_STATUS.PENDING_SA && (
                  <div className="flex gap-2 shrink-0">
                    <Button
                      type="button"
                      size="sm"
                      disabled={saving}
                      onClick={() =>
                        void runAction(
                          `/api/employees/${employeeId}/lifecycle/probation/${req.id}`,
                          'PATCH',
                          { decision: 'APPROVE' },
                          'Probation request approved.'
                        )
                      }
                    >
                      Approve
                    </Button>
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      disabled={saving}
                      onClick={() => {
                        const r = window.prompt('Enter rejection reason (min 5 characters):')
                        if (!r || r.trim().length < 5) return
                        void runAction(
                          `/api/employees/${employeeId}/lifecycle/probation/${req.id}`,
                          'PATCH',
                          { decision: 'REJECT', decisionReason: r.trim() },
                          'Probation request rejected.'
                        )
                      }}
                    >
                      Reject
                    </Button>
                  </div>
                )}
              </div>
            ))}
          </div>
        )}

        {probationHistory.length > 0 && (
          <details className="text-xs">
            <summary className="cursor-pointer text-muted-foreground hover:text-foreground">
              Probation history ({probationHistory.length})
            </summary>
            <div className="mt-2 divide-y divide-border border-y border-border">
              {probationHistory.map((h) => (
                <div key={h.id} className="py-2 flex flex-wrap justify-between gap-2">
                  <span>
                    {h.action}: {h.previousStatus ?? '—'} → {h.newStatus} ({h.reason})
                  </span>
                  <span className="font-mono tabular-nums text-muted-foreground">
                    {h.effectiveDate ? fmtDate(h.effectiveDate) : '—'}
                  </span>
                </div>
              ))}
            </div>
          </details>
        )}
      </section>

      {/* Resignation Requests */}
      <section className="space-y-3 border-b border-border pb-5">
        <h3 className="text-sm font-semibold text-foreground">Resignation Requests</h3>
        {resignations.length === 0 ? (
          <p className="text-xs text-muted-foreground">No resignation requests recorded.</p>
        ) : (
          <div className="divide-y divide-border border-y border-border">
            {resignations.map((r) => (
              <div key={r.id} className="py-4 space-y-2 text-xs">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-semibold text-foreground">
                      {r.companies.map((c) => c.code).join(', ')}
                    </span>
                    <Badge variant="outline" data-testid={`resignation-status-${r.id}`}>
                      {RESIGNATION_STATUS_LABELS[r.status as ResignationStatus] ?? r.status}
                    </Badge>
                    {r.isDuringProbation && <Badge variant="secondary">During Probation</Badge>}
                  </div>
                  <span className="font-mono tabular-nums text-muted-foreground">
                    Notice: {r.noticePeriodDays} days
                  </span>
                </div>
                <p className="text-foreground">{r.reason}</p>
                <p className="text-muted-foreground font-mono tabular-nums">
                  Resigned: {r.resignationDate ? fmtDate(r.resignationDate) : '—'} · Proposed LWD:{' '}
                  {r.proposedLastWorkingDate ? fmtDate(r.proposedLastWorkingDate) : '—'}
                  {r.approvedLastWorkingDate ? ` · Approved LWD: ${fmtDate(r.approvedLastWorkingDate)}` : ''}
                  {r.actualLastWorkingDate ? ` · Actual LWD: ${fmtDate(r.actualLastWorkingDate)}` : ''}
                </p>
                {r.hrRecommendation && (
                  <p className="text-muted-foreground">
                    HR ({r.hrReviewerName}): {HR_RECOMMENDATION_LABELS[r.hrRecommendation as HrRecommendation] ?? r.hrRecommendation} — {r.hrComments}
                  </p>
                )}
                {r.saDecisionReason && (
                  <p className="text-muted-foreground">
                    SA ({r.saApproverName}): {r.saDecisionReason}
                  </p>
                )}
                {(r.noticeShortfallDays !== null || r.noticeBuyoutRequested) && (
                  <p className="text-muted-foreground">
                    Notice shortfall: {r.noticeShortfallDays ?? 0} days
                    {r.noticeBuyoutRequested ? ' · Buyout indicated' : ''}
                  </p>
                )}

                <div className="flex flex-wrap gap-2 pt-1">
                  {permissions.canHrReviewResignation && r.status === RESIGNATION_STATUS.PENDING_HR && (
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      onClick={() => {
                        setHrReviewTarget(r.id)
                        setHrRec('RECOMMEND_APPROVE')
                        setHrComments('')
                        setDialogError(null)
                      }}
                    >
                      HR Review
                    </Button>
                  )}
                  {permissions.canSaApproveResignation &&
                    r.status === RESIGNATION_STATUS.PENDING_SA && (
                      <>
                        <Button
                          type="button"
                          size="sm"
                          onClick={() => {
                            setSaResignTarget(r.id)
                            setSaDecisionMode('APPROVE')
                            setSaApprovedLwd(r.proposedLastWorkingDate ?? todayISO())
                            setSaShortfall('')
                            setSaBuyout(false)
                            setSaDecisionReason('')
                            setDialogError(null)
                          }}
                        >
                          Approve
                        </Button>
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          onClick={() => {
                            setSaResignTarget(r.id)
                            setSaDecisionMode('REJECT')
                            setSaDecisionReason('')
                            setDialogError(null)
                          }}
                        >
                          Reject
                        </Button>
                      </>
                    )}
                  {permissions.isSelf &&
                    (r.status === RESIGNATION_STATUS.PENDING_HR ||
                      r.status === RESIGNATION_STATUS.PENDING_SA ||
                      r.status === RESIGNATION_STATUS.APPROVED) && (
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        onClick={() => {
                          setWithdrawTarget(r.id)
                          setWithdrawReason('')
                          setDialogError(null)
                        }}
                      >
                        Request Withdrawal
                      </Button>
                    )}
                  {permissions.canSaApproveResignation &&
                    r.status === RESIGNATION_STATUS.WITHDRAWAL_REQUESTED && (
                      <>
                        <Button
                          type="button"
                          size="sm"
                          disabled={saving}
                          onClick={() => {
                            const reason = window.prompt('Reason for approving withdrawal:')
                            if (!reason || reason.trim().length < 5) return
                            void runAction(
                              `/api/employees/${employeeId}/lifecycle/resignations/${r.id}`,
                              'PATCH',
                              { action: 'DECIDE_WITHDRAWAL', decision: 'APPROVE', decisionReason: reason.trim() },
                              'Withdrawal approved.'
                            )
                          }}
                        >
                          Approve Withdrawal
                        </Button>
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          disabled={saving}
                          onClick={() => {
                            const reason = window.prompt('Reason for rejecting withdrawal:')
                            if (!reason || reason.trim().length < 5) return
                            void runAction(
                              `/api/employees/${employeeId}/lifecycle/resignations/${r.id}`,
                              'PATCH',
                              { action: 'DECIDE_WITHDRAWAL', decision: 'REJECT', decisionReason: reason.trim() },
                              'Withdrawal rejected.'
                            )
                          }}
                        >
                          Reject Withdrawal
                        </Button>
                      </>
                    )}
                </div>
              </div>
            ))}
          </div>
        )}
      </section>

      {/* Exit Clearance & History */}
      <section className="space-y-3">
        <h3 className="text-sm font-semibold text-foreground">Exit Clearance &amp; History</h3>
        {exits.length === 0 ? (
          <p className="text-xs text-muted-foreground">No exit records created.</p>
        ) : (
          <div className="space-y-4">
            {exits.map((ex) => {
              const items: Array<{ key: string; label: string; done: boolean; optional?: boolean }> = [
                { key: 'workHandoverDone', label: 'Work handover', done: ex.workHandoverDone },
                { key: 'assetReturnDone', label: 'Asset return', done: ex.assetReturnDone },
                { key: 'hrClearanceDone', label: 'HR clearance', done: ex.hrClearanceDone },
                { key: 'accountsClearanceDone', label: 'Accounts clearance', done: ex.accountsClearanceDone },
                { key: 'itClearanceDone', label: 'IT / access clearance', done: ex.itClearanceDone },
                { key: 'exitInterviewDone', label: 'Exit interview', done: ex.exitInterviewDone, optional: true },
              ]
              return (
                <div key={ex.id} className="rounded-md border border-border p-4 space-y-3 text-xs">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-semibold text-foreground">
                        {EXIT_TYPE_LABELS[ex.exitType as ExitType] ?? ex.exitType}
                      </span>
                      <Badge variant="outline">
                        {EXIT_STATUS_LABELS[ex.status as ExitStatus] ?? ex.status}
                      </Badge>
                      <span className="font-mono text-muted-foreground">
                        {ex.companies.map((c) => c.code).join(', ')}
                      </span>
                    </div>
                    <span className="font-mono tabular-nums text-muted-foreground">
                      Effective: {ex.effectiveDate ? fmtDate(ex.effectiveDate) : '—'}
                    </span>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
                    {items.map((item) => (
                      <label
                        key={item.key}
                        className="flex items-center gap-2 rounded border border-border px-2.5 py-2"
                      >
                        <input
                          type="checkbox"
                          checked={item.done}
                          disabled={!permissions.canManageClearance || ex.status === EXIT_STATUS.CANCELLED || saving}
                          onChange={(e) =>
                            void runAction(
                              `/api/employees/${employeeId}/lifecycle/exits/${ex.id}`,
                              'PATCH',
                              { action: 'UPDATE_CLEARANCE', [item.key]: e.target.checked },
                              'Clearance updated.'
                            )
                          }
                          className="h-4 w-4 accent-primary"
                        />
                        <span className="text-foreground">
                          {item.label}
                          {item.optional ? ' (optional)' : ''}
                        </span>
                        {item.done && <CheckCircle2 className="h-3.5 w-3.5 text-success ml-auto" aria-hidden="true" />}
                      </label>
                    ))}
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-2 pt-1 border-t border-border">
                    <div className="flex flex-wrap gap-3 text-muted-foreground">
                      <span>
                        Relieving Letter:{' '}
                        <strong className="text-foreground">
                          {LETTER_ISSUANCE_STATUS_LABELS[ex.relievingLetterStatus as LetterIssuanceStatus] ?? ex.relievingLetterStatus}
                        </strong>
                        {ex.relievingLetterIssuedAt ? ` (${fmtDate(ex.relievingLetterIssuedAt)})` : ''}
                      </span>
                      <span>
                        Experience Letter:{' '}
                        <strong className="text-foreground">
                          {LETTER_ISSUANCE_STATUS_LABELS[ex.experienceLetterStatus as LetterIssuanceStatus] ?? ex.experienceLetterStatus}
                        </strong>
                        {ex.experienceLetterIssuedAt ? ` (${fmtDate(ex.experienceLetterIssuedAt)})` : ''}
                      </span>
                    </div>

                    {permissions.canManageClearance && ex.status !== EXIT_STATUS.CANCELLED && (
                      <div className="flex flex-wrap gap-2">
                        {ex.relievingLetterStatus !== 'ISSUED' && (
                          <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            disabled={saving}
                            onClick={() => {
                              let overrideReason: string | undefined
                              if (!ex.clearanceComplete) {
                                if (!permissions.canOverrideRelievingLetter) {
                                  setError('Complete all mandatory clearance items first.')
                                  return
                                }
                                const entered = window.prompt('Clearance incomplete. Enter Super Admin override reason:')
                                if (!entered || entered.trim().length < 5) return
                                overrideReason = entered.trim()
                              }
                              void runAction(
                                `/api/employees/${employeeId}/lifecycle/exits/${ex.id}`,
                                'PATCH',
                                { action: 'ISSUE_RELIEVING_LETTER', overrideReason },
                                'Relieving letter marked issued.'
                              )
                            }}
                          >
                            Issue Relieving Letter
                          </Button>
                        )}
                        {ex.experienceLetterStatus !== 'ISSUED' && (
                          <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            disabled={saving}
                            onClick={() =>
                              void runAction(
                                `/api/employees/${employeeId}/lifecycle/exits/${ex.id}`,
                                'PATCH',
                                { action: 'ISSUE_EXPERIENCE_LETTER' },
                                'Experience letter marked issued.'
                              )
                            }
                          >
                            Issue Experience Letter
                          </Button>
                        )}
                        {ex.status !== EXIT_STATUS.COMPLETED && (
                          <Button
                            type="button"
                            size="sm"
                            disabled={saving}
                            onClick={() =>
                              void runAction(
                                `/api/employees/${employeeId}/lifecycle/exits/${ex.id}`,
                                'PATCH',
                                { action: 'COMPLETE_EXIT' },
                                'Exit completed for approved company assignment(s).'
                              )
                            }
                          >
                            Complete Exit
                          </Button>
                        )}
                      </div>
                    )}
                  </div>
                </div>
              )
            })}
          </div>
        )}
      </section>

      {/* Dialog: Probation Recommendation */}
      <Dialog open={probationOpen} onOpenChange={setProbationOpen}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>
              Recommend Probation {probationType === 'CONFIRMATION' ? 'Confirmation' : 'Extension'}
            </DialogTitle>
            <DialogDescription>Submits to Super Admin for final approval.</DialogDescription>
          </DialogHeader>
          <form
            className="space-y-3"
            onSubmit={(e) => {
              e.preventDefault()
              void runAction(
                `/api/employees/${employeeId}/lifecycle/probation`,
                'POST',
                {
                  requestType: probationType,
                  ...(probationType === 'EXTENSION'
                    ? { proposedEndDate: probationProposedDate }
                    : { proposedConfirmedAt: probationProposedDate }),
                  effectiveDate: probationEffectiveDate,
                  reason: probationReason,
                },
                'Probation recommendation submitted.',
                () => setProbationOpen(false)
              )
            }}
          >
            {dialogError && <p role="alert" className="text-xs text-destructive">{dialogError}</p>}
            <div className="space-y-1">
              <Label htmlFor="prob-date">
                {probationType === 'EXTENSION' ? 'Revised End Date' : 'Confirmation Date'}
              </Label>
              <Input id="prob-date" type="date" value={probationProposedDate} onChange={(e) => setProbationProposedDate(e.target.value)} required />
            </div>
            <div className="space-y-1">
              <Label htmlFor="prob-eff">Effective Date</Label>
              <Input id="prob-eff" type="date" value={probationEffectiveDate} onChange={(e) => setProbationEffectiveDate(e.target.value)} required />
            </div>
            <div className="space-y-1">
              <Label htmlFor="prob-reason">Reason</Label>
              <Textarea id="prob-reason" value={probationReason} onChange={(e) => setProbationReason(e.target.value)} required />
            </div>
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setProbationOpen(false)}>Cancel</Button>
              <Button type="submit" disabled={saving}>Submit</Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* Dialog: Submit Resignation */}
      <Dialog open={resignOpen} onOpenChange={setResignOpen}>
        <DialogContent className="sm:max-w-md max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>Submit Resignation</DialogTitle>
            <DialogDescription>Select applicable companies and enter your notice details.</DialogDescription>
          </DialogHeader>
          <form
            className="space-y-3"
            onSubmit={(e) => {
              e.preventDefault()
              const noticeDays = Number.parseInt(resignNoticeDays, 10)
              void runAction(
                `/api/employees/${employeeId}/lifecycle/resignations`,
                'POST',
                {
                  companyIds: resignCompanyIds,
                  resignationDate: resignDate,
                  proposedLastWorkingDate: resignProposedLwd,
                  noticePeriodDays: Number.isNaN(noticeDays) ? -1 : noticeDays,
                  isDuringProbation: resignDuringProbation,
                  reason: resignReason,
                  remarks: resignRemarks || null,
                },
                'Resignation request submitted for HR review.',
                () => setResignOpen(false)
              )
            }}
          >
            {dialogError && <p role="alert" className="text-xs text-destructive">{dialogError}</p>}
            <div className="space-y-1.5">
              <Label>Applicable Companies</Label>
              <div className="space-y-1">
                {activeAssignments.map((a) => (
                  <label key={a.companyId} className="flex items-center gap-2 text-xs">
                    <input
                      type="checkbox"
                      checked={resignCompanyIds.includes(a.companyId)}
                      onChange={(e) =>
                        setResignCompanyIds((prev) =>
                          e.target.checked
                            ? [...prev, a.companyId]
                            : prev.filter((id) => id !== a.companyId)
                        )
                      }
                    />
                    <span>{a.company.code} — {a.company.name}</span>
                  </label>
                ))}
              </div>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1">
                <Label htmlFor="resign-date">Resignation Date</Label>
                <Input id="resign-date" type="date" value={resignDate} onChange={(e) => setResignDate(e.target.value)} required />
              </div>
              <div className="space-y-1">
                <Label htmlFor="resign-lwd">Proposed LWD</Label>
                <Input id="resign-lwd" type="date" value={resignProposedLwd} onChange={(e) => setResignProposedLwd(e.target.value)} required />
              </div>
            </div>
            <div className="space-y-1">
              <Label htmlFor="resign-notice">Notice Period (days)</Label>
              <Input id="resign-notice" type="number" min={0} max={365} value={resignNoticeDays} onChange={(e) => setResignNoticeDays(e.target.value)} placeholder="e.g. 30" required />
            </div>
            <label className="flex items-center gap-2 text-xs">
              <input type="checkbox" checked={resignDuringProbation} onChange={(e) => setResignDuringProbation(e.target.checked)} />
              <span>Resigning during probation</span>
            </label>
            <div className="space-y-1">
              <Label htmlFor="resign-reason">Reason</Label>
              <Textarea id="resign-reason" value={resignReason} onChange={(e) => setResignReason(e.target.value)} required />
            </div>
            <div className="space-y-1">
              <Label htmlFor="resign-remarks">Remarks (optional)</Label>
              <Textarea id="resign-remarks" value={resignRemarks} onChange={(e) => setResignRemarks(e.target.value)} />
            </div>
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setResignOpen(false)}>Cancel</Button>
              <Button type="submit" disabled={saving}>Submit Resignation</Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* Dialog: HR Review */}
      <Dialog open={Boolean(hrReviewTarget)} onOpenChange={(o) => !o && setHrReviewTarget(null)}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>HR Review</DialogTitle>
            <DialogDescription>Add your recommendation before Super Admin decision.</DialogDescription>
          </DialogHeader>
          <form
            className="space-y-3"
            onSubmit={(e) => {
              e.preventDefault()
              if (!hrReviewTarget) return
              void runAction(
                `/api/employees/${employeeId}/lifecycle/resignations/${hrReviewTarget}`,
                'PATCH',
                { action: 'HR_REVIEW', recommendation: hrRec, comments: hrComments },
                'HR review submitted.',
                () => setHrReviewTarget(null)
              )
            }}
          >
            {dialogError && <p role="alert" className="text-xs text-destructive">{dialogError}</p>}
            <div className="space-y-1">
              <Label htmlFor="hr-rec">Recommendation</Label>
              <select id="hr-rec" className="w-full rounded-md border border-input bg-background px-3 py-2 text-sm" value={hrRec} onChange={(e) => setHrRec(e.target.value as HrRecommendation)}>
                {HR_RECOMMENDATIONS.map((val) => (
                  <option key={val} value={val}>{HR_RECOMMENDATION_LABELS[val]}</option>
                ))}
              </select>
            </div>
            <div className="space-y-1">
              <Label htmlFor="hr-comments">Comments</Label>
              <Textarea id="hr-comments" value={hrComments} onChange={(e) => setHrComments(e.target.value)} required />
            </div>
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setHrReviewTarget(null)}>Cancel</Button>
              <Button type="submit" disabled={saving}>Save Review</Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* Dialog: SA Resignation Decision */}
      <Dialog open={Boolean(saResignTarget)} onOpenChange={(o) => !o && setSaResignTarget(null)}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>{saDecisionMode === 'APPROVE' ? 'Approve Resignation' : 'Reject Resignation'}</DialogTitle>
          </DialogHeader>
          <form
            className="space-y-3"
            onSubmit={(e) => {
              e.preventDefault()
              if (!saResignTarget) return
              const payload =
                saDecisionMode === 'APPROVE'
                  ? {
                      action: 'SA_APPROVE',
                      approvedLastWorkingDate: saApprovedLwd,
                      decisionReason: saDecisionReason || null,
                      noticeShortfallDays: saShortfall ? Number.parseInt(saShortfall, 10) : null,
                      noticeBuyoutRequested: saBuyout,
                    }
                  : {
                      action: 'SA_REJECT',
                      decisionReason: saDecisionReason,
                    }
              void runAction(
                `/api/employees/${employeeId}/lifecycle/resignations/${saResignTarget}`,
                'PATCH',
                payload,
                saDecisionMode === 'APPROVE' ? 'Resignation approved.' : 'Resignation rejected.',
                () => setSaResignTarget(null)
              )
            }}
          >
            {dialogError && <p role="alert" className="text-xs text-destructive">{dialogError}</p>}
            {saDecisionMode === 'APPROVE' && (
              <>
                <div className="space-y-1">
                  <Label htmlFor="sa-lwd">Approved Last Working Date</Label>
                  <Input id="sa-lwd" type="date" value={saApprovedLwd} onChange={(e) => setSaApprovedLwd(e.target.value)} required />
                </div>
                <div className="space-y-1">
                  <Label htmlFor="sa-shortfall">Notice Shortfall Days (optional)</Label>
                  <Input id="sa-shortfall" type="number" min={0} max={365} value={saShortfall} onChange={(e) => setSaShortfall(e.target.value)} />
                </div>
                <label className="flex items-center gap-2 text-xs">
                  <input type="checkbox" checked={saBuyout} onChange={(e) => setSaBuyout(e.target.checked)} />
                  <span>Notice buyout indicated (no automatic calculation)</span>
                </label>
              </>
            )}
            <div className="space-y-1">
              <Label htmlFor="sa-reason">{saDecisionMode === 'REJECT' ? 'Rejection Reason' : 'Notes (optional)'}</Label>
              <Textarea id="sa-reason" value={saDecisionReason} onChange={(e) => setSaDecisionReason(e.target.value)} required={saDecisionMode === 'REJECT'} />
            </div>
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setSaResignTarget(null)}>Cancel</Button>
              <Button type="submit" disabled={saving}>{saDecisionMode === 'APPROVE' ? 'Approve' : 'Reject'}</Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* Dialog: Request Withdrawal */}
      <Dialog open={Boolean(withdrawTarget)} onOpenChange={(o) => !o && setWithdrawTarget(null)}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Request Resignation Withdrawal</DialogTitle>
          </DialogHeader>
          <form
            className="space-y-3"
            onSubmit={(e) => {
              e.preventDefault()
              if (!withdrawTarget) return
              void runAction(
                `/api/employees/${employeeId}/lifecycle/resignations/${withdrawTarget}`,
                'PATCH',
                { action: 'REQUEST_WITHDRAWAL', withdrawalReason: withdrawReason },
                'Withdrawal request submitted.',
                () => setWithdrawTarget(null)
              )
            }}
          >
            {dialogError && <p role="alert" className="text-xs text-destructive">{dialogError}</p>}
            <div className="space-y-1">
              <Label htmlFor="withdraw-reason">Reason</Label>
              <Textarea id="withdraw-reason" value={withdrawReason} onChange={(e) => setWithdrawReason(e.target.value)} required />
            </div>
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setWithdrawTarget(null)}>Cancel</Button>
              <Button type="submit" disabled={saving}>Submit Request</Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* Dialog: Initiate Exit */}
      <Dialog open={exitOpen} onOpenChange={setExitOpen}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Initiate Exit</DialogTitle>
            <DialogDescription>Future-dated exits stay scheduled until the effective date.</DialogDescription>
          </DialogHeader>
          <form
            className="space-y-3"
            onSubmit={(e) => {
              e.preventDefault()
              void runAction(
                `/api/employees/${employeeId}/lifecycle/exits`,
                'POST',
                {
                  exitType,
                  companyIds: exitCompanyIds,
                  effectiveDate: exitEffectiveDate,
                  reason: exitReason,
                },
                'Exit record created.',
                () => setExitOpen(false)
              )
            }}
          >
            {dialogError && <p role="alert" className="text-xs text-destructive">{dialogError}</p>}
            <div className="space-y-1">
              <Label htmlFor="exit-type">Exit Type</Label>
              <select id="exit-type" className="w-full rounded-md border border-input bg-background px-3 py-2 text-sm" value={exitType} onChange={(e) => setExitType(e.target.value as ExitType)}>
                {EXIT_TYPES.filter((t) => t !== 'RESIGNATION' && (t !== 'TERMINATION' || permissions.canTerminate)).map((t) => (
                  <option key={t} value={t}>{EXIT_TYPE_LABELS[t]}</option>
                ))}
              </select>
            </div>
            <div className="space-y-1.5">
              <Label>Affected Companies</Label>
              {activeAssignments.map((a) => (
                <label key={a.companyId} className="flex items-center gap-2 text-xs">
                  <input
                    type="checkbox"
                    checked={exitCompanyIds.includes(a.companyId)}
                    onChange={(e) =>
                      setExitCompanyIds((prev) =>
                        e.target.checked ? [...prev, a.companyId] : prev.filter((id) => id !== a.companyId)
                      )
                    }
                  />
                  <span>{a.company.code} — {a.company.name}</span>
                </label>
              ))}
            </div>
            <div className="space-y-1">
              <Label htmlFor="exit-eff">Effective Date</Label>
              <Input id="exit-eff" type="date" value={exitEffectiveDate} onChange={(e) => setExitEffectiveDate(e.target.value)} required />
            </div>
            <div className="space-y-1">
              <Label htmlFor="exit-reason">Reason</Label>
              <Textarea id="exit-reason" value={exitReason} onChange={(e) => setExitReason(e.target.value)} required />
            </div>
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setExitOpen(false)}>Cancel</Button>
              <Button type="submit" disabled={saving}>Create Exit</Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* Dialog: Manual Login Disable */}
      <Dialog open={disableLoginOpen} onOpenChange={setDisableLoginOpen}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Disable Login Account</DialogTitle>
            <DialogDescription>Immediately invalidates all active sessions for this user.</DialogDescription>
          </DialogHeader>
          <form
            className="space-y-3"
            onSubmit={(e) => {
              e.preventDefault()
              void runAction(
                `/api/employees/${employeeId}/lifecycle/disable-login`,
                'POST',
                { reason: disableReason },
                'Login account disabled and active sessions invalidated.',
                () => setDisableLoginOpen(false)
              )
            }}
          >
            {dialogError && <p role="alert" className="text-xs text-destructive">{dialogError}</p>}
            <div className="space-y-1">
              <Label htmlFor="disable-reason">Reason</Label>
              <Textarea id="disable-reason" value={disableReason} onChange={(e) => setDisableReason(e.target.value)} required />
            </div>
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setDisableLoginOpen(false)}>Cancel</Button>
              <Button type="submit" variant="destructive" disabled={saving}>Disable Login</Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* Dialog: Rejoin Employee */}
      <Dialog open={rejoinOpen} onOpenChange={setRejoinOpen}>
        <DialogContent className="sm:max-w-md max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>Rejoin Employee</DialogTitle>
            <DialogDescription>Creates a new Employee ID linked to this historical record.</DialogDescription>
          </DialogHeader>
          <form
            className="space-y-3"
            onSubmit={(e) => {
              e.preventDefault()
              void runAction(
                `/api/employees/${employeeId}/lifecycle/rejoin`,
                'POST',
                {
                  newEmployeeCode: rejoinCode,
                  companyId: rejoinCompanyId,
                  designation: rejoinDesignation,
                  joinedAt: rejoinDate,
                  name: rejoinName,
                  email: rejoinEmail,
                  reason: rejoinReason,
                },
                'New employee record created for rejoin.',
                () => setRejoinOpen(false)
              )
            }}
          >
            {dialogError && <p role="alert" className="text-xs text-destructive">{dialogError}</p>}
            <div className="space-y-1">
              <Label htmlFor="rejoin-code">New Employee ID</Label>
              <Input id="rejoin-code" value={rejoinCode} onChange={(e) => setRejoinCode(e.target.value)} required />
            </div>
            <div className="space-y-1">
              <Label htmlFor="rejoin-company">Company</Label>
              <select id="rejoin-company" className="w-full rounded-md border border-input bg-background px-3 py-2 text-sm" value={rejoinCompanyId} onChange={(e) => setRejoinCompanyId(e.target.value)} required>
                {assignments.map((a) => (
                  <option key={a.companyId} value={a.companyId}>{a.company.code} — {a.company.name}</option>
                ))}
              </select>
            </div>
            <div className="space-y-1">
              <Label htmlFor="rejoin-desig">Designation</Label>
              <Input id="rejoin-desig" value={rejoinDesignation} onChange={(e) => setRejoinDesignation(e.target.value)} required />
            </div>
            <div className="space-y-1">
              <Label htmlFor="rejoin-date">Joining Date</Label>
              <Input id="rejoin-date" type="date" value={rejoinDate} onChange={(e) => setRejoinDate(e.target.value)} required />
            </div>
            <div className="space-y-1">
              <Label htmlFor="rejoin-name">Full Name</Label>
              <Input id="rejoin-name" value={rejoinName} onChange={(e) => setRejoinName(e.target.value)} required />
            </div>
            <div className="space-y-1">
              <Label htmlFor="rejoin-email">Unique Login Email</Label>
              <Input id="rejoin-email" type="email" value={rejoinEmail} onChange={(e) => setRejoinEmail(e.target.value)} required />
            </div>
            <div className="space-y-1">
              <Label htmlFor="rejoin-reason">Reason</Label>
              <Textarea id="rejoin-reason" value={rejoinReason} onChange={(e) => setRejoinReason(e.target.value)} required />
            </div>
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setRejoinOpen(false)}>Cancel</Button>
              <Button type="submit" disabled={saving}>Create Rejoin Record</Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  )
}
