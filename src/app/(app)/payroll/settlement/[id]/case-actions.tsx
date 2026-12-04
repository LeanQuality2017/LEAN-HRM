'use client'

import { useState, type FormEvent } from 'react'
import { useRouter } from 'next/navigation'
import { Button } from '@/components/ui/button'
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
import { toast } from '@/hooks/use-toast'
import { FULL_AND_FINAL_REASON_MIN, FULL_AND_FINAL_STATUS, fmtMoney } from '@/lib/constants'
import { Loader2 } from 'lucide-react'

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

export interface SettlementOverlapRun {
  id: string
  month: number
  year: number
  status: string
}

export interface CaseActionsProps {
  caseId: string
  status: string
  salaryComputed: boolean
  blockReason: string | null
  overlapRun: SettlementOverlapRun | null
  overlapReviewSatisfied: boolean
  netPayable: string | null
  userEmail: string
  isSuperAdmin: boolean
}

type StatusPayload = {
  status: string
  email?: string
  password?: string
  paymentNote?: string
}

export function CaseActions({
  caseId,
  status,
  salaryComputed,
  blockReason,
  overlapRun,
  overlapReviewSatisfied,
  netPayable,
  userEmail,
  isSuperAdmin,
}: CaseActionsProps) {
  const router = useRouter()

  const [computeLoading, setComputeLoading] = useState(false)
  const [statusLoading, setStatusLoading] = useState(false)
  const [actionError, setActionError] = useState<string | null>(null)

  const [approveOpen, setApproveOpen] = useState(false)

  const [paidOpen, setPaidOpen] = useState(false)
  const [paidPassword, setPaidPassword] = useState('')
  const [paidNote, setPaidNote] = useState('')
  const [paidLoading, setPaidLoading] = useState(false)
  const [paidError, setPaidError] = useState<string | null>(null)

  const [overlapOpen, setOverlapOpen] = useState(false)
  const [overlapNote, setOverlapNote] = useState('')
  const [overlapLoading, setOverlapLoading] = useState(false)
  const [overlapError, setOverlapError] = useState<string | null>(null)

  const isEditable = status === FULL_AND_FINAL_STATUS.DRAFT || status === FULL_AND_FINAL_STATUS.PREPARED
  const canPrepare = salaryComputed && !blockReason
  const canApprove = salaryComputed && !blockReason && overlapReviewSatisfied
  const busy = computeLoading || statusLoading || paidLoading || overlapLoading

  async function computeSalary() {
    setComputeLoading(true)
    setActionError(null)
    try {
      const res = await fetch(`/api/payroll/settlement/${caseId}/compute-salary`, {
        method: 'POST',
      })
      const json = (await res.json()) as { error?: string }
      if (!res.ok) {
        const message = json.error || 'Final salary could not be computed.'
        setActionError(message)
        toast({ title: 'Salary computation blocked', description: message, variant: 'destructive' })
      } else {
        toast({ title: 'Final salary computed', description: 'The settlement totals were refreshed.' })
      }
      router.refresh()
    } catch {
      setActionError('Network error while computing the final salary. Try again.')
    } finally {
      setComputeLoading(false)
    }
  }

  async function changeStatus(payload: StatusPayload): Promise<boolean> {
    setStatusLoading(true)
    setActionError(null)
    try {
      const res = await fetch(`/api/payroll/settlement/${caseId}/status`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      })
      const json = (await res.json()) as { error?: string }
      if (!res.ok) {
        setActionError(json.error || 'The settlement status could not be updated.')
        return false
      }
      router.refresh()
      return true
    } catch {
      setActionError('Network error while updating the settlement status. Try again.')
      return false
    } finally {
      setStatusLoading(false)
    }
  }

  async function prepareCase() {
    const ok = await changeStatus({ status: FULL_AND_FINAL_STATUS.PREPARED })
    if (ok) {
      toast({ title: 'Case prepared', description: 'A Super Admin can now review and approve it.' })
    }
  }

  async function approveCase() {
    const ok = await changeStatus({ status: FULL_AND_FINAL_STATUS.APPROVED })
    if (ok) {
      setApproveOpen(false)
      toast({ title: 'Settlement approved', description: 'Financial components are now locked.' })
    }
  }

  function closePaidDialog() {
    setPaidOpen(false)
    setPaidPassword('')
    setPaidNote('')
    setPaidError(null)
    setPaidLoading(false)
  }

  async function submitPaid(event: FormEvent) {
    event.preventDefault()
    setPaidError(null)

    if (!paidPassword) {
      setPaidError('Enter your Super Admin password to confirm.')
      return
    }

    const submittedPassword = paidPassword
    setPaidPassword('')
    setPaidLoading(true)
    try {
      const res = await fetch(`/api/payroll/settlement/${caseId}/status`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          status: FULL_AND_FINAL_STATUS.PAID,
          email: userEmail,
          password: submittedPassword,
          ...(paidNote.trim() ? { paymentNote: paidNote.trim() } : {}),
        }),
      })
      const json = (await res.json()) as { error?: string }
      if (!res.ok) {
        const message = json.error || 'The payment could not be recorded.'
        setPaidError(message)
        toast({ title: 'Payment not recorded', description: message, variant: 'destructive' })
        return
      }
      closePaidDialog()
      toast({
        title: 'Settlement marked paid',
        description: 'The statement is now available for manual delivery.',
      })
      router.refresh()
    } catch {
      setPaidError('Network error while recording the payment. Try again.')
    } finally {
      setPaidLoading(false)
    }
  }

  function closeOverlapDialog() {
    setOverlapOpen(false)
    setOverlapNote('')
    setOverlapError(null)
    setOverlapLoading(false)
  }

  async function submitOverlapReview(event: FormEvent) {
    event.preventDefault()
    setOverlapError(null)

    const note = overlapNote.trim()
    if (note.length < FULL_AND_FINAL_REASON_MIN) {
      setOverlapError(`Review note must be at least ${FULL_AND_FINAL_REASON_MIN} characters.`)
      return
    }

    setOverlapLoading(true)
    try {
      const res = await fetch(`/api/payroll/settlement/${caseId}/overlap-review`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ note }),
      })
      const json = (await res.json()) as { error?: string }
      if (!res.ok) {
        setOverlapError(json.error || 'The overlap review could not be recorded.')
        return
      }
      closeOverlapDialog()
      toast({
        title: 'Overlap review recorded',
        description: 'Approval and payment can now proceed.',
      })
      router.refresh()
    } catch {
      setOverlapError('Network error while recording the review. Try again.')
    } finally {
      setOverlapLoading(false)
    }
  }

  const showCompute = isSuperAdmin && isEditable
  const showOverlapReview =
    isSuperAdmin && isEditable && overlapRun !== null && !overlapReviewSatisfied
  const showPrepare = !isSuperAdmin && status === FULL_AND_FINAL_STATUS.DRAFT && canPrepare
  const showApprove = isSuperAdmin && status === FULL_AND_FINAL_STATUS.PREPARED && canApprove
  const showApproveBlocked = isSuperAdmin && status === FULL_AND_FINAL_STATUS.PREPARED && !canApprove
  // Payment is only offered while the overlap review still matches the current
  // exit-month run. A run created after approval blocks payment server-side too.
  const showPaid =
    isSuperAdmin && status === FULL_AND_FINAL_STATUS.APPROVED && overlapReviewSatisfied
  const showPaidBlocked =
    isSuperAdmin &&
    status === FULL_AND_FINAL_STATUS.APPROVED &&
    overlapReviewSatisfied === false
  const hasActions = showCompute || showOverlapReview || showPrepare || showApprove || showPaid

  if (!hasActions && !showApproveBlocked && !showPaidBlocked) return null

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center gap-2">
        {showCompute && (
          <Button
            type="button"
            onClick={computeSalary}
            disabled={busy}
            className="min-h-11 bg-teal-700 hover:bg-teal-800 text-white"
          >
            {computeLoading && <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />}
            {salaryComputed ? 'Recompute final salary' : 'Compute final salary'}
          </Button>
        )}

        {showOverlapReview && (
          <Button
            type="button"
            variant="outline"
            onClick={() => {
              setOverlapNote('')
              setOverlapError(null)
              setOverlapOpen(true)
            }}
            disabled={busy}
            className="min-h-11"
          >
            Review payroll overlap
          </Button>
        )}

        {showPrepare && (
          <Button
            type="button"
            onClick={prepareCase}
            disabled={busy}
            className="min-h-11 bg-teal-700 hover:bg-teal-800 text-white"
          >
            {statusLoading && <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />}
            Mark as prepared
          </Button>
        )}

        {showApprove && (
          <Button
            type="button"
            onClick={() => setApproveOpen(true)}
            disabled={busy}
            className="min-h-11 bg-emerald-600 hover:bg-emerald-700 text-white"
          >
            Approve settlement
          </Button>
        )}

        {showPaid && (
          <Button
            type="button"
            onClick={() => {
              setPaidPassword('')
              setPaidNote('')
              setPaidError(null)
              setPaidOpen(true)
            }}
            disabled={busy}
            className="min-h-11 bg-emerald-600 hover:bg-emerald-700 text-white"
          >
            Record external payment
          </Button>
        )}
      </div>

      {showApproveBlocked && (
        <p className="text-xs text-amber-800" role="status">
          {blockReason
            ? 'This case is blocked. Resolve the salary block before approval.'
            : overlapRun && !overlapReviewSatisfied
              ? 'Record the exit-month payroll overlap review before approval.'
              : !salaryComputed
                ? 'Compute the final-period salary before approval.'
                : 'This case cannot be approved yet.'}
        </p>
      )}

      {showPaidBlocked && (
        <p className="text-xs text-amber-800" role="status">
          Payment is blocked because a new exit-month payroll run overlaps this approved case.
          The earlier overlap review no longer applies.
        </p>
      )}

      {!isSuperAdmin && status === FULL_AND_FINAL_STATUS.DRAFT && !canPrepare && (
        <p className="text-xs text-muted-foreground" role="status">
          {blockReason
            ? 'This case is blocked by a salary issue. A Super Admin must resolve it before you can prepare the case.'
            : 'A Super Admin must compute the final-period salary before you can prepare this case.'}
        </p>
      )}

      {actionError && (
        <p role="alert" aria-live="polite" className="text-xs font-medium text-destructive">
          {actionError}
        </p>
      )}

      <Dialog open={approveOpen} onOpenChange={setApproveOpen}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Approve settlement</DialogTitle>
            <DialogDescription>
              Approval locks every financial component of this case.
              {netPayable ? ` Net payable is ${fmtMoney(netPayable)}.` : ''} Payment is still
              recorded separately after it happens outside UniHR.
            </DialogDescription>
          </DialogHeader>
          {actionError && (
            <p role="alert" aria-live="polite" className="text-xs font-medium text-destructive">
              {actionError}
            </p>
          )}
          <DialogFooter className="gap-2">
            <Button
              type="button"
              variant="outline"
              onClick={() => setApproveOpen(false)}
              disabled={statusLoading}
              className="min-h-11"
            >
              Cancel
            </Button>
            <Button
              type="button"
              onClick={approveCase}
              disabled={statusLoading}
              className="min-h-11 bg-emerald-600 hover:bg-emerald-700 text-white"
            >
              {statusLoading && <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />}
              Confirm approval
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog
        open={paidOpen}
        onOpenChange={(next) => {
          if (!next) closePaidDialog()
        }}
      >
        <DialogContent className="sm:max-w-md max-h-[85vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>Record external payment</DialogTitle>
            <DialogDescription>
              This records a payment that was already completed outside UniHR. It does not
              transfer money and it does not email the employee.
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={submitPaid} className="space-y-3">
            <div className="space-y-1.5">
              <Label htmlFor="settlement-paid-email">Super Admin email</Label>
              <Input
                id="settlement-paid-email"
                name="email"
                type="email"
                value={userEmail}
                readOnly
                aria-readonly="true"
                className="min-h-11 bg-muted/40"
              />
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="settlement-paid-password">Password *</Label>
              <Input
                id="settlement-paid-password"
                name="password"
                type="password"
                autoComplete="current-password"
                autoFocus
                value={paidPassword}
                onChange={(event) => {
                  setPaidPassword(event.target.value)
                  if (paidError) setPaidError(null)
                }}
                aria-invalid={Boolean(paidError)}
                aria-describedby={paidError ? 'settlement-paid-error' : undefined}
                placeholder="Enter your password"
                className="min-h-11"
              />
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="settlement-paid-note">Payment reference or note (optional)</Label>
              <Textarea
                id="settlement-paid-note"
                name="paymentNote"
                value={paidNote}
                onChange={(event) => setPaidNote(event.target.value)}
                maxLength={1000}
                placeholder="e.g. NEFT reference, cheque number, or payment date"
                className="min-h-11"
              />
            </div>

            {paidError && (
              <p
                id="settlement-paid-error"
                role="alert"
                aria-live="polite"
                className="text-xs font-medium text-destructive"
              >
                {paidError}
              </p>
            )}

            <DialogFooter className="gap-2">
              <Button
                type="button"
                variant="outline"
                onClick={closePaidDialog}
                disabled={paidLoading}
                className="min-h-11"
              >
                Cancel
              </Button>
              <Button
                type="submit"
                disabled={paidLoading || !paidPassword}
                className="min-h-11 bg-emerald-600 hover:bg-emerald-700 text-white"
              >
                {paidLoading && <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />}
                Confirm paid
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      <Dialog
        open={overlapOpen}
        onOpenChange={(next) => {
          if (!next) closeOverlapDialog()
        }}
      >
        <DialogContent className="sm:max-w-md max-h-[85vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>Review exit-month payroll overlap</DialogTitle>
            <DialogDescription>
              {overlapRun
                ? `${MONTHS[overlapRun.month - 1]} ${overlapRun.year} payroll is ${overlapRun.status}. The final-period salary is excluded from this settlement so the same month is not paid twice. Record what you checked before approval or payment.`
                : 'Record what you checked before approval or payment.'}
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={submitOverlapReview} className="space-y-3">
            <div className="space-y-1.5">
              <Label htmlFor="settlement-overlap-note">
                Review note * (minimum {FULL_AND_FINAL_REASON_MIN} characters)
              </Label>
              <Textarea
                id="settlement-overlap-note"
                name="note"
                autoFocus
                value={overlapNote}
                onChange={(event) => {
                  setOverlapNote(event.target.value)
                  if (overlapError) setOverlapError(null)
                }}
                aria-invalid={Boolean(overlapError)}
                aria-describedby={overlapError ? 'settlement-overlap-error' : undefined}
                placeholder="e.g. Payroll for the exit month already paid the salary, so only manual components are settled here."
                className="min-h-24"
              />
              <p className="text-[11px] text-muted-foreground tabular-nums">
                {overlapNote.trim().length} / {FULL_AND_FINAL_REASON_MIN} characters
              </p>
            </div>

            {overlapError && (
              <p
                id="settlement-overlap-error"
                role="alert"
                aria-live="polite"
                className="text-xs font-medium text-destructive"
              >
                {overlapError}
              </p>
            )}

            <DialogFooter className="gap-2">
              <Button
                type="button"
                variant="outline"
                onClick={closeOverlapDialog}
                disabled={overlapLoading}
                className="min-h-11"
              >
                Cancel
              </Button>
              <Button
                type="submit"
                disabled={overlapLoading || overlapNote.trim().length < FULL_AND_FINAL_REASON_MIN}
                className="min-h-11 bg-teal-700 hover:bg-teal-800 text-white"
              >
                {overlapLoading && <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />}
                Record review
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  )
}
