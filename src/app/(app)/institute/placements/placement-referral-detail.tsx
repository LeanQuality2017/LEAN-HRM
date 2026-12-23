'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Textarea } from '@/components/ui/textarea'
import { toast } from '@/hooks/use-toast'
import { downloadOrPreviewStudentDocument } from '@/lib/institute/student-document-upload'
import {
  BadgeCheck,
  CalendarPlus,
  CheckCircle2,
  Download,
  FileUp,
  Loader2,
  MessageSquarePlus,
  ShieldCheck,
  ThumbsDown,
  ThumbsUp,
  UserCheck,
  XCircle,
} from 'lucide-react'
import {
  formatInr,
  formatPlacementDate,
  formatPlacementDateTime,
  placementRequestJson,
  toDateInputValue,
  type PlacementFollowUp,
  type PlacementInterview,
  type PlacementOffer,
  type PlacementReferral,
} from './placement-types'
import { uploadPlacementDocument } from './placement-upload'

const TERMINAL_STATUSES = ['JOINED', 'REJECTED', 'WITHDRAWN']
const REJECTABLE_STATUSES = ['REFERRED', 'SHORTLISTED', 'INTERVIEWING', 'SELECTED']
const WITHDRAWABLE_STATUSES = [
  'REFERRED',
  'SHORTLISTED',
  'INTERVIEWING',
  'SELECTED',
  'OFFER_RECEIVED',
  'OFFER_ACCEPTED',
  'OFFER_DECLINED',
]
const INTERVIEW_SCHEDULABLE_STATUSES = ['REFERRED', 'SHORTLISTED', 'INTERVIEWING']
const OFFER_CREATABLE_STATUSES = ['SELECTED', 'OFFER_RECEIVED', 'OFFER_DECLINED']
const INTERVIEW_MODES = ['IN_PERSON', 'VIDEO', 'PHONE'] as const
const INTERVIEW_RESULTS = ['SELECTED', 'REJECTED', 'ON_HOLD'] as const

function candidateName(referral: PlacementReferral): string {
  return referral.student?.name ?? referral.externalCandidate?.name ?? 'Candidate'
}

function candidateCode(referral: PlacementReferral): string {
  return referral.student?.code ?? referral.externalCandidate?.code ?? ''
}

function stageTone(status: string): string {
  if (status === 'JOINED') return 'text-success'
  if (status === 'REJECTED' || status === 'WITHDRAWN') return 'text-destructive'
  if (status === 'OFFER_ACCEPTED' || status === 'SELECTED') return 'text-primary'
  return 'text-muted-foreground'
}

function InterviewRoundCard({
  interview,
  onChanged,
}: {
  interview: PlacementInterview
  onChanged: () => void
}) {
  const [feedback, setFeedback] = useState(interview.feedback ?? '')
  const [result, setResult] = useState(
    interview.result !== 'PENDING' ? interview.result : 'SELECTED'
  )
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const editable = interview.status !== 'CANCELLED'

  async function saveFeedback() {
    setSaving(true)
    setError(null)
    try {
      await placementRequestJson(`/api/placements/interviews/${encodeURIComponent(interview.id)}`, {
        method: 'PATCH',
        body: JSON.stringify({ feedback, result, status: 'COMPLETED' }),
      })
      toast({ title: `Round ${interview.roundNumber} feedback saved` })
      onChanged()
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Failed to save interview feedback'
      setError(message)
      toast({ title: 'Error', description: message, variant: 'destructive' })
    } finally {
      setSaving(false)
    }
  }

  async function cancelInterview() {
    setSaving(true)
    setError(null)
    try {
      await placementRequestJson(`/api/placements/interviews/${encodeURIComponent(interview.id)}`, {
        method: 'PATCH',
        body: JSON.stringify({ status: 'CANCELLED' }),
      })
      toast({ title: `Round ${interview.roundNumber} cancelled` })
      onChanged()
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Failed to cancel interview'
      setError(message)
      toast({ title: 'Error', description: message, variant: 'destructive' })
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className="rounded-lg border border-border bg-muted/20 p-3 space-y-2">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <div className="text-sm font-medium">
            Round {interview.roundNumber}: {interview.roundName}
          </div>
          <div className="text-xs text-muted-foreground">
            {formatPlacementDateTime(interview.scheduledAt)} · {interview.mode ?? '—'} ·{' '}
            {interview.interviewerName || 'Unassigned'}
          </div>
        </div>
        <div className="text-xs text-right">
          <div className="font-medium">{interview.status}</div>
          <div className="text-muted-foreground">{interview.result}</div>
        </div>
      </div>

      {interview.feedback && (
        <p className="text-xs text-muted-foreground whitespace-pre-wrap border-l-2 border-border pl-2">
          {interview.feedback}
        </p>
      )}

      {editable && (
        <div className="space-y-2 pt-1">
          {error && (
            <p role="alert" className="text-xs text-destructive border border-destructive/30 bg-destructive/5 rounded-md px-2 py-1.5">
              {error}
            </p>
          )}
          <div className="grid grid-cols-1 sm:grid-cols-[1fr_150px] gap-2">
            <Textarea
              aria-label={`Round ${interview.roundNumber} feedback`}
              placeholder="Interview feedback (required to complete)"
              value={feedback}
              onChange={(event) => setFeedback(event.target.value)}
              rows={2}
              maxLength={2000}
            />
            <div className="space-y-2">
              <Select value={result} onValueChange={setResult}>
                <SelectTrigger className="min-h-11" aria-label={`Round ${interview.roundNumber} result`}>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {INTERVIEW_RESULTS.map((value) => (
                    <SelectItem key={value} value={value}>{value}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <Button
                type="button"
                size="sm"
                className="w-full min-h-10"
                onClick={() => void saveFeedback()}
                disabled={saving || !feedback.trim()}
              >
                {saving ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <MessageSquarePlus className="h-3.5 w-3.5" />}
                Save Feedback
              </Button>
              {interview.status !== 'COMPLETED' && (
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  className="w-full"
                  onClick={() => void cancelInterview()}
                  disabled={saving}
                >
                  <XCircle className="h-3.5 w-3.5" /> Cancel Round
                </Button>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  )
}

function OfferCard({
  offer,
  referralStatus,
  onChanged,
}: {
  offer: PlacementOffer
  referralStatus: string
  onChanged: () => void
}) {
  const [declineReason, setDeclineReason] = useState('')
  const [busy, setBusy] = useState(false)
  const [uploading, setUploading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const fileInputRef = useRef<HTMLInputElement | null>(null)

  const referralTerminal = TERMINAL_STATUSES.includes(referralStatus)

  async function updateOffer(body: Record<string, unknown>, successTitle: string) {
    setBusy(true)
    setError(null)
    try {
      await placementRequestJson(`/api/placements/offers/${encodeURIComponent(offer.id)}`, {
        method: 'PATCH',
        body: JSON.stringify(body),
      })
      toast({ title: successTitle })
      onChanged()
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Failed to update offer'
      setError(message)
      toast({ title: 'Error', description: message, variant: 'destructive' })
    } finally {
      setBusy(false)
    }
  }

  async function uploadOfferLetter(file: File | null) {
    if (!file) return
    setUploading(true)
    setError(null)
    try {
      const documentId = await uploadPlacementDocument({
        ownerType: 'PLACEMENT_OFFER',
        ownerId: offer.id,
        type: 'OFFER_LETTER',
        file,
      })
      await placementRequestJson(`/api/placements/offers/${encodeURIComponent(offer.id)}`, {
        method: 'PATCH',
        body: JSON.stringify({ offerLetterRef: documentId }),
      })
      toast({ title: 'Offer letter attached', description: file.name })
      onChanged()
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Failed to attach offer letter'
      setError(message)
      toast({ title: 'Error', description: message, variant: 'destructive' })
    } finally {
      setUploading(false)
      if (fileInputRef.current) fileInputRef.current.value = ''
    }
  }

  async function downloadOfferLetter() {
    if (!offer.offerLetterRef) return
    try {
      await downloadOrPreviewStudentDocument(offer.offerLetterRef, 'offer-letter', 'download')
    } catch (err) {
      toast({
        title: 'Error',
        description: err instanceof Error ? err.message : 'Could not download offer letter',
        variant: 'destructive',
      })
    }
  }

  return (
    <div className="rounded-lg border border-border bg-card p-3 space-y-2">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <div className="text-sm font-medium">
            {offer.salaryVisible ? formatInr(offer.annualCtcInr) : 'Compensation restricted'}
          </div>
          <div className="text-xs text-muted-foreground">
            Offer {formatPlacementDate(offer.offerDate)} · Joining {formatPlacementDate(offer.joiningDate)}
          </div>
        </div>
        <div className="text-xs text-right">
          <div className="font-medium">{offer.status}</div>
          {offer.acceptedAt && <div className="text-muted-foreground">Accepted {formatPlacementDate(offer.acceptedAt)}</div>}
          {offer.declinedAt && <div className="text-muted-foreground">Declined {formatPlacementDate(offer.declinedAt)}</div>}
        </div>
      </div>

      {offer.remarks && <p className="text-xs text-muted-foreground">{offer.remarks}</p>}
      {offer.declineReason && (
        <p className="text-xs text-destructive">Decline reason: {offer.declineReason}</p>
      )}
      {offer.actualJoiningDate && (
        <p className="text-xs text-success">
          Joined {formatPlacementDate(offer.actualJoiningDate)}
          {offer.confirmedBy ? ` · Confirmed by ${offer.confirmedBy}` : ''}
        </p>
      )}

      {error && (
        <p role="alert" className="text-xs text-destructive border border-destructive/30 bg-destructive/5 rounded-md px-2 py-1.5">
          {error}
        </p>
      )}

      <div className="flex flex-wrap items-center gap-2">
        {offer.status === 'OFFER_RECEIVED' && !referralTerminal && (
          <>
            <Button type="button" size="sm" onClick={() => void updateOffer({ status: 'OFFER_ACCEPTED' }, 'Offer accepted')} disabled={busy}>
              <ThumbsUp className="h-3.5 w-3.5" /> Accept
            </Button>
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() => void updateOffer({ status: 'OFFER_DECLINED', declineReason: declineReason || null }, 'Offer declined')}
              disabled={busy}
            >
              <ThumbsDown className="h-3.5 w-3.5" /> Decline
            </Button>
          </>
        )}
        {(offer.status === 'OFFER_RECEIVED' || offer.status === 'OFFER_ACCEPTED') && !referralTerminal && (
          <Button type="button" size="sm" variant="ghost" onClick={() => void updateOffer({ status: 'WITHDRAWN' }, 'Offer withdrawn')} disabled={busy}>
            Withdraw
          </Button>
        )}
        {offer.offerLetterRef && (
          <Button type="button" size="sm" variant="outline" onClick={() => void downloadOfferLetter()}>
            <Download className="h-3.5 w-3.5" /> Offer Letter
          </Button>
        )}
        {!referralTerminal && (
          <>
            <Button type="button" size="sm" variant="outline" onClick={() => fileInputRef.current?.click()} disabled={uploading}>
              {uploading ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <FileUp className="h-3.5 w-3.5" />}
              {offer.offerLetterRef ? 'Replace Letter' : 'Attach Offer Letter'}
            </Button>
            <input
              ref={fileInputRef}
              type="file"
              className="sr-only"
              accept=".pdf,.doc,.docx,.png,.jpg,.jpeg,.webp"
              onChange={(event) => void uploadOfferLetter(event.target.files?.[0] ?? null)}
            />
          </>
        )}
      </div>
      {offer.status === 'OFFER_RECEIVED' && !referralTerminal && (
        <Input
          aria-label="Decline reason"
          placeholder="Decline reason (optional)"
          value={declineReason}
          onChange={(event) => setDeclineReason(event.target.value)}
          className="min-h-10"
          maxLength={500}
        />
      )}
    </div>
  )
}

export function PlacementReferralDetailDialog({
  referralId,
  open,
  onOpenChange,
  onChanged,
}: {
  referralId: string | null
  open: boolean
  onOpenChange: (open: boolean) => void
  onChanged: () => void
}) {
  const [referral, setReferral] = useState<PlacementReferral | null>(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [refreshKey, setRefreshKey] = useState(0)
  const [actionError, setActionError] = useState<string | null>(null)
  const [busyAction, setBusyAction] = useState<string | null>(null)

  const [earlyReason, setEarlyReason] = useState('')
  const [rejectionReason, setRejectionReason] = useState('')
  const [withdrawnReason, setWithdrawnReason] = useState('')
  const [interviewAt, setInterviewAt] = useState('')
  const [interviewMode, setInterviewMode] = useState('VIDEO')
  const [interviewer, setInterviewer] = useState('')
  const [roundName, setRoundName] = useState('')
  const [offerCtc, setOfferCtc] = useState('')
  const [offerDate, setOfferDate] = useState(toDateInputValue())
  const [offerJoiningDate, setOfferJoiningDate] = useState('')
  const [offerRemarks, setOfferRemarks] = useState('')
  const [followUpDate, setFollowUpDate] = useState('')
  const [followUpNote, setFollowUpNote] = useState('')
  const [joiningDate, setJoiningDate] = useState(toDateInputValue())

  const refresh = useCallback(() => setRefreshKey((key) => key + 1), [])
  const notifyChanged = useCallback(() => {
    refresh()
    onChanged()
  }, [refresh, onChanged])

  useEffect(() => {
    if (!open || !referralId) return
    let cancelled = false
    async function load() {
      setLoading(true)
      setError(null)
      try {
        const json = await placementRequestJson<{ ok: true; data: PlacementReferral }>(
          `/api/placements/referrals/${encodeURIComponent(referralId ?? '')}`
        )
        if (!cancelled) {
          setReferral(json.data)
          setEarlyReason(json.data.earlyInterviewReason ?? '')
          setRejectionReason(json.data.rejectionReason ?? '')
          setWithdrawnReason(json.data.withdrawnReason ?? '')
        }
      } catch (err) {
        if (!cancelled) setError(err instanceof Error ? err.message : 'Failed to load referral')
      } finally {
        if (!cancelled) setLoading(false)
      }
    }
    void load()
    return () => {
      cancelled = true
    }
  }, [open, referralId, refreshKey])

  async function patchReferral(body: Record<string, unknown>, successTitle: string, actionKey: string) {
    if (!referral) return
    setBusyAction(actionKey)
    setActionError(null)
    try {
      await placementRequestJson(`/api/placements/referrals/${encodeURIComponent(referral.id)}`, {
        method: 'PATCH',
        body: JSON.stringify(body),
      })
      toast({ title: successTitle })
      notifyChanged()
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Failed to update referral'
      setActionError(message)
      toast({ title: 'Error', description: message, variant: 'destructive' })
    } finally {
      setBusyAction(null)
    }
  }

  async function scheduleInterview(event: React.FormEvent) {
    event.preventDefault()
    if (!referral) return
    setBusyAction('schedule-interview')
    setActionError(null)
    try {
      await placementRequestJson(`/api/placements/referrals/${encodeURIComponent(referral.id)}/interviews`, {
        method: 'POST',
        body: JSON.stringify({
          scheduledAt: interviewAt,
          mode: interviewMode,
          interviewer,
          roundName: roundName || null,
        }),
      })
      toast({ title: 'Interview scheduled' })
      setInterviewAt('')
      setInterviewer('')
      setRoundName('')
      notifyChanged()
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Failed to schedule interview'
      setActionError(message)
      toast({ title: 'Error', description: message, variant: 'destructive' })
    } finally {
      setBusyAction(null)
    }
  }

  async function createOffer(event: React.FormEvent) {
    event.preventDefault()
    if (!referral) return
    setBusyAction('create-offer')
    setActionError(null)
    try {
      await placementRequestJson('/api/placements/offers', {
        method: 'POST',
        body: JSON.stringify({
          referralId: referral.id,
          annualCtcInr: offerCtc || null,
          offerDate: offerDate || null,
          joiningDate: offerJoiningDate || null,
          remarks: offerRemarks || null,
        }),
      })
      toast({ title: 'Offer recorded' })
      setOfferCtc('')
      setOfferJoiningDate('')
      setOfferRemarks('')
      notifyChanged()
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Failed to record offer'
      setActionError(message)
      toast({ title: 'Error', description: message, variant: 'destructive' })
    } finally {
      setBusyAction(null)
    }
  }

  async function scheduleFollowUp(event: React.FormEvent) {
    event.preventDefault()
    if (!referral) return
    setBusyAction('create-followup')
    setActionError(null)
    try {
      await placementRequestJson('/api/placements/followups', {
        method: 'POST',
        body: JSON.stringify({
          referralId: referral.id,
          dueAt: followUpDate,
          note: followUpNote || null,
        }),
      })
      toast({ title: 'Follow-up scheduled' })
      setFollowUpDate('')
      setFollowUpNote('')
      notifyChanged()
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Failed to schedule follow-up'
      setActionError(message)
      toast({ title: 'Error', description: message, variant: 'destructive' })
    } finally {
      setBusyAction(null)
    }
  }

  async function completeFollowUp(followUp: PlacementFollowUp) {
    setBusyAction(`followup-${followUp.id}`)
    setActionError(null)
    try {
      await placementRequestJson(`/api/placements/followups/${encodeURIComponent(followUp.id)}`, {
        method: 'PATCH',
        body: JSON.stringify({ completed: true }),
      })
      toast({ title: 'Follow-up completed' })
      notifyChanged()
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Failed to complete follow-up'
      setActionError(message)
      toast({ title: 'Error', description: message, variant: 'destructive' })
    } finally {
      setBusyAction(null)
    }
  }

  const trainingCompleted = Boolean(referral?.student?.trainingCompletedAt)
  const earlyApproved = Boolean(referral?.earlyInterviewApproved || referral?.student?.earlyInterviewApproved)
  const activeOffers = referral?.offers.filter((offer) => offer.status === 'OFFER_RECEIVED') ?? []
  const hasAcceptedOffer = Boolean(referral?.offers.some((offer) => offer.status === 'OFFER_ACCEPTED'))

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-3xl max-h-[92vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="flex flex-wrap items-center gap-2">
            {referral ? candidateName(referral) : 'Placement referral'}
            {referral && (
              <span className={`text-xs font-semibold ${stageTone(referral.status)}`}>
                {referral.status}
              </span>
            )}
          </DialogTitle>
          <DialogDescription>
            {referral
              ? `${candidateCode(referral)} · ${referral.role} at ${referral.companyName}`
              : 'Referral details, interviews, offers and follow-ups'}
          </DialogDescription>
        </DialogHeader>

        {loading && !referral && (
          <div className="p-8 text-center text-muted-foreground">
            <Loader2 className="h-5 w-5 animate-spin mx-auto" aria-hidden="true" />
          </div>
        )}
        {error && (
          <p role="alert" className="text-sm text-destructive border border-destructive/30 bg-destructive/5 rounded-md px-3 py-2">
            {error}
          </p>
        )}
        {actionError && (
          <p role="alert" className="text-sm text-destructive border border-destructive/30 bg-destructive/5 rounded-md px-3 py-2">
            {actionError}
          </p>
        )}

        {referral && (
          <div className="space-y-5 min-w-0">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-sm">
              <div className="rounded-lg border border-border p-3 space-y-1">
                <div className="text-xs uppercase tracking-wide text-muted-foreground">Candidate</div>
                <div className="font-medium">{candidateName(referral)}</div>
                <div className="text-xs text-muted-foreground font-mono">{candidateCode(referral)}</div>
                <div className="text-xs text-muted-foreground">
                  {referral.student ? 'Institute student' : 'External candidate'}
                  {referral.student && !trainingCompleted ? ' · Training not completed' : ''}
                </div>
                {referral.externalCandidate?.resumeDocumentId && (
                  <div className="text-xs text-success">Resume on file</div>
                )}
              </div>
              <div className="rounded-lg border border-border p-3 space-y-1">
                <div className="text-xs uppercase tracking-wide text-muted-foreground">Opportunity</div>
                <div className="font-medium">{referral.role}</div>
                <div className="text-xs text-muted-foreground">
                  {referral.companyName}
                  {referral.jobLocation ? ` · ${referral.jobLocation}` : ''}
                </div>
                <div className="text-xs text-muted-foreground">
                  Referred {formatPlacementDate(referral.referredAt)}
                  {referral.referredBy ? ` by ${referral.referredBy.name}` : ''}
                </div>
                {referral.recruiter && (
                  <div className="text-xs text-muted-foreground">
                    Recruiter: {referral.recruiter.name}
                    {referral.recruiter.email ? ` · ${referral.recruiter.email}` : ''}
                  </div>
                )}
              </div>
            </div>

            {!TERMINAL_STATUSES.includes(referral.status) && (
              <div className="flex flex-wrap gap-2">
                {referral.status === 'REFERRED' && (
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    onClick={() => void patchReferral({ status: 'SHORTLISTED' }, 'Referral shortlisted', 'shortlist')}
                    disabled={busyAction !== null}
                  >
                    <BadgeCheck className="h-3.5 w-3.5" /> Mark Shortlisted
                  </Button>
                )}
                {referral.status === 'INTERVIEWING' && (
                  <span className="text-xs text-muted-foreground self-center">
                    Record interview feedback below to progress to selected.
                  </span>
                )}
              </div>
            )}

            {referral.student && !trainingCompleted && !TERMINAL_STATUSES.includes(referral.status) && (
              <section className="rounded-lg border border-border p-3 space-y-2">
                <div className="flex flex-wrap items-center gap-2">
                  <ShieldCheck className="h-4 w-4 text-primary" />
                  <h3 className="text-sm font-semibold">Early interview approval</h3>
                  <span className={`text-xs ${earlyApproved ? 'text-success' : 'text-amber-700 dark:text-amber-400'}`}>
                    {earlyApproved ? 'Approved' : 'Approval required'}
                  </span>
                </div>
                {referral.earlyInterviewApprovedBy && (
                  <p className="text-xs text-muted-foreground">
                    Approved by {referral.earlyInterviewApprovedBy.name}
                    {referral.earlyInterviewReason ? ` · ${referral.earlyInterviewReason}` : ''}
                  </p>
                )}
                <div className="flex flex-col gap-2 sm:flex-row">
                  <Input
                    aria-label="Early interview approval reason"
                    placeholder="Reason for early interview approval"
                    value={earlyReason}
                    onChange={(event) => setEarlyReason(event.target.value)}
                    maxLength={500}
                    className="min-h-11 flex-1"
                  />
                  {earlyApproved ? (
                    <Button
                      type="button"
                      variant="outline"
                      className="min-h-11"
                      onClick={() => void patchReferral({ earlyInterviewApproved: false, earlyInterviewReason: earlyReason || null }, 'Early interview approval revoked', 'early')}
                      disabled={busyAction !== null}
                    >
                      Revoke Approval
                    </Button>
                  ) : (
                    <Button
                      type="button"
                      className="min-h-11"
                      onClick={() => void patchReferral({ earlyInterviewApproved: true, earlyInterviewReason: earlyReason || null }, 'Early interview approved', 'early')}
                      disabled={busyAction !== null}
                    >
                      Approve Early Interview
                    </Button>
                  )}
                </div>
              </section>
            )}

            {referral.status === 'JOINED' && (
              <section className="rounded-lg border border-success/40 bg-success/5 p-3 space-y-1">
                <h3 className="text-sm font-semibold flex items-center gap-2">
                  <UserCheck className="h-4 w-4 text-success" /> Confirmed joining
                </h3>
                <p className="text-xs text-muted-foreground">
                  Actual joining date: {formatPlacementDate(referral.actualJoiningDate)}
                  {referral.confirmedBy ? ` · Confirmed by ${referral.confirmedBy}` : ''}
                </p>
              </section>
            )}

            <section className="space-y-3">
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-sm font-semibold">Interview rounds ({referral.interviews.length})</h3>
              </div>
              {referral.interviews.length === 0 && (
                <p className="text-xs text-muted-foreground">No interviews scheduled yet.</p>
              )}
              <div className="space-y-2">
                {referral.interviews.map((interview) => (
                  <InterviewRoundCard key={interview.id} interview={interview} onChanged={notifyChanged} />
                ))}
              </div>

              {INTERVIEW_SCHEDULABLE_STATUSES.includes(referral.status) && (
                <form className="rounded-lg border border-dashed border-border p-3 space-y-2" onSubmit={scheduleInterview}>
                  <div className="text-xs font-medium flex items-center gap-2">
                    <CalendarPlus className="h-3.5 w-3.5" /> Schedule next round
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    <div className="space-y-1">
                      <Label htmlFor="interview-at" className="text-xs">Date &amp; time</Label>
                      <Input id="interview-at" type="datetime-local" className="min-h-11" value={interviewAt} onChange={(event) => setInterviewAt(event.target.value)} required />
                    </div>
                    <div className="space-y-1">
                      <Label htmlFor="interview-mode" className="text-xs">Mode</Label>
                      <Select value={interviewMode} onValueChange={setInterviewMode}>
                        <SelectTrigger id="interview-mode" className="min-h-11"><SelectValue /></SelectTrigger>
                        <SelectContent>
                          {INTERVIEW_MODES.map((mode) => <SelectItem key={mode} value={mode}>{mode}</SelectItem>)}
                        </SelectContent>
                      </Select>
                    </div>
                    <div className="space-y-1">
                      <Label htmlFor="interview-interviewer" className="text-xs">Interviewer</Label>
                      <Input id="interview-interviewer" className="min-h-11" value={interviewer} onChange={(event) => setInterviewer(event.target.value)} required maxLength={120} />
                    </div>
                    <div className="space-y-1">
                      <Label htmlFor="interview-round-name" className="text-xs">Round name (optional)</Label>
                      <Input id="interview-round-name" className="min-h-11" value={roundName} onChange={(event) => setRoundName(event.target.value)} maxLength={120} />
                    </div>
                  </div>
                  <Button type="submit" size="sm" className="min-h-10" disabled={busyAction !== null}>
                    {busyAction === 'schedule-interview' && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                    Schedule Interview
                  </Button>
                </form>
              )}
            </section>

            <section className="space-y-3">
              <h3 className="text-sm font-semibold">Offers ({referral.offers.length})</h3>
              {referral.offers.length === 0 && (
                <p className="text-xs text-muted-foreground">No offers recorded yet.</p>
              )}
              <div className="space-y-2">
                {referral.offers.map((offer) => (
                  <OfferCard
                    key={offer.id}
                    offer={offer}
                    referralStatus={referral.status}
                    onChanged={notifyChanged}
                  />
                ))}
              </div>

              {OFFER_CREATABLE_STATUSES.includes(referral.status) && (
                <form className="rounded-lg border border-dashed border-border p-3 space-y-2" onSubmit={createOffer}>
                  <div className="text-xs font-medium">Record offer</div>
                  {activeOffers.length > 0 && (
                    <p className="text-xs text-muted-foreground">
                      An active offer exists. Decline or withdraw it before recording another for this referral.
                    </p>
                  )}
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    <div className="space-y-1">
                      <Label htmlFor="offer-ctc" className="text-xs">Annual CTC (INR)</Label>
                      <Input id="offer-ctc" inputMode="decimal" className="min-h-11" value={offerCtc} onChange={(event) => setOfferCtc(event.target.value)} />
                    </div>
                    <div className="space-y-1">
                      <Label htmlFor="offer-date" className="text-xs">Offer date</Label>
                      <Input id="offer-date" type="date" className="min-h-11" value={offerDate} onChange={(event) => setOfferDate(event.target.value)} />
                    </div>
                    <div className="space-y-1">
                      <Label htmlFor="offer-joining-date" className="text-xs">Expected joining date</Label>
                      <Input id="offer-joining-date" type="date" className="min-h-11" value={offerJoiningDate} onChange={(event) => setOfferJoiningDate(event.target.value)} />
                    </div>
                    <div className="space-y-1 sm:col-span-2">
                      <Label htmlFor="offer-remarks" className="text-xs">Remarks</Label>
                      <Textarea id="offer-remarks" value={offerRemarks} onChange={(event) => setOfferRemarks(event.target.value)} rows={2} maxLength={2000} />
                    </div>
                  </div>
                  <Button type="submit" size="sm" className="min-h-10" disabled={busyAction !== null}>
                    {busyAction === 'create-offer' && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                    Record Offer
                  </Button>
                </form>
              )}
            </section>

            {referral.status === 'OFFER_ACCEPTED' && (
              <section className="rounded-lg border border-border p-3 space-y-2">
                <h3 className="text-sm font-semibold flex items-center gap-2">
                  <CheckCircle2 className="h-4 w-4 text-success" /> Confirm actual joining
                </h3>
                <p className="text-xs text-muted-foreground">
                  Only confirmed actual joining counts as placed. Future dates are rejected.
                </p>
                <div className="flex flex-col gap-2 sm:flex-row sm:items-end">
                  <div className="space-y-1 flex-1">
                    <Label htmlFor="actual-joining-date" className="text-xs">Actual joining date</Label>
                    <Input
                      id="actual-joining-date"
                      type="date"
                      className="min-h-11"
                      max={toDateInputValue()}
                      value={joiningDate}
                      onChange={(event) => setJoiningDate(event.target.value)}
                      required
                    />
                  </div>
                  <Button
                    type="button"
                    className="min-h-11"
                    disabled={busyAction !== null || !hasAcceptedOffer || !joiningDate}
                    onClick={() => void patchReferral({ status: 'JOINED', actualJoiningDate: joiningDate }, 'Joining confirmed', 'joining')}
                  >
                    {busyAction === 'joining' && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                    Confirm Joining
                  </Button>
                </div>
              </section>
            )}

            {!TERMINAL_STATUSES.includes(referral.status) && (
              <section className="rounded-lg border border-border p-3 space-y-3">
                <h3 className="text-sm font-semibold">Follow-ups ({referral.followUps.length})</h3>
                {referral.followUps.length > 0 && (
                  <ul className="space-y-2">
                    {referral.followUps.map((followUp) => (
                      <li key={followUp.id} className="flex flex-wrap items-center justify-between gap-2 text-xs border border-border rounded-md px-2 py-1.5">
                        <div className="min-w-0">
                          <span className="font-medium tabular-nums">{formatPlacementDate(followUp.dueAt)}</span>
                          {followUp.note ? ` · ${followUp.note}` : ''}
                          {followUp.completedAt ? (
                            <span className="text-success"> · Completed {formatPlacementDate(followUp.completedAt)}</span>
                          ) : (
                            <span className="text-muted-foreground"> · Open</span>
                          )}
                        </div>
                        {!followUp.completedAt && (
                          <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            onClick={() => void completeFollowUp(followUp)}
                            disabled={busyAction !== null}
                          >
                            Complete
                          </Button>
                        )}
                      </li>
                    ))}
                  </ul>
                )}
                <form className="space-y-2" onSubmit={scheduleFollowUp}>
                  <div className="grid grid-cols-1 sm:grid-cols-[170px_1fr_auto] gap-2 sm:items-end">
                    <div className="space-y-1">
                      <Label htmlFor="followup-date" className="text-xs">Follow-up date</Label>
                      <Input id="followup-date" type="date" className="min-h-11" value={followUpDate} onChange={(event) => setFollowUpDate(event.target.value)} required />
                    </div>
                    <div className="space-y-1">
                      <Label htmlFor="followup-note" className="text-xs">Internal note</Label>
                      <Input id="followup-note" className="min-h-11" value={followUpNote} onChange={(event) => setFollowUpNote(event.target.value)} maxLength={500} />
                    </div>
                    <Button type="submit" size="sm" variant="outline" className="min-h-11" disabled={busyAction !== null}>
                      {busyAction === 'create-followup' && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                      Add Follow-up
                    </Button>
                  </div>
                </form>
              </section>
            )}

            {REJECTABLE_STATUSES.includes(referral.status) && (
              <section className="rounded-lg border border-border p-3 space-y-2">
                <h3 className="text-sm font-semibold">Reject or withdraw</h3>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  <div className="space-y-1">
                    <Label htmlFor="rejection-reason" className="text-xs">Rejection reason (required)</Label>
                    <Input id="rejection-reason" className="min-h-11" value={rejectionReason} onChange={(event) => setRejectionReason(event.target.value)} maxLength={500} />
                    <Button
                      type="button"
                      size="sm"
                      variant="destructive"
                      className="min-h-10 w-full sm:w-auto"
                      disabled={busyAction !== null || !rejectionReason.trim()}
                      onClick={() => void patchReferral({ status: 'REJECTED', rejectionReason }, 'Referral rejected', 'reject')}
                    >
                      Reject Referral
                    </Button>
                  </div>
                  {WITHDRAWABLE_STATUSES.includes(referral.status) && (
                    <div className="space-y-1">
                      <Label htmlFor="withdrawn-reason" className="text-xs">Withdrawal reason</Label>
                      <Input id="withdrawn-reason" className="min-h-11" value={withdrawnReason} onChange={(event) => setWithdrawnReason(event.target.value)} maxLength={500} />
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        className="min-h-10 w-full sm:w-auto"
                        disabled={busyAction !== null}
                        onClick={() => void patchReferral({ status: 'WITHDRAWN', withdrawnReason: withdrawnReason || null }, 'Referral withdrawn', 'withdraw')}
                      >
                        Withdraw Referral
                      </Button>
                    </div>
                  )}
                </div>
              </section>
            )}

            {referral.remarks && (
              <div className="text-xs text-muted-foreground">
                <span className="font-medium text-foreground">Remarks:</span> {referral.remarks}
              </div>
            )}
          </div>
        )}
      </DialogContent>
    </Dialog>
  )
}
