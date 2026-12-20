'use client'

import { useState, useRef } from 'react'
import { useRouter } from 'next/navigation'
import { AlertTriangle, CheckCircle2, Loader2 } from 'lucide-react'
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetTitle,
  SheetTrigger,
} from '@/components/ui/sheet'
import { Button } from '@/components/ui/button'
import {
  AUTO_OVERTIME_PAYMENT_ALLOWED,
  MONTH_END_CUTOFF_DAY,
  PAYROLL_POLICY_REASON_MIN,
  deriveEffectiveLopDivisor,
  formatCutoffDayLabel,
  formatOtLabel,
  type PolicyValuesSnapshot,
} from '@/lib/payroll/policy'

export interface PolicyDrawerProps {
  company: {
    id: string
    code: string
    name: string
    timezone: string
  }
  activePolicy: PolicyValuesSnapshot | null
  nextSelectableMonth: string
  scheduledMonths: string[]
}

interface ComparisonRow {
  label: string
  currentValue: string
  proposedValue: string
  changed: boolean
}

const INPUT_CLASS =
  'min-h-11 w-full rounded-[6px] border border-border bg-background px-3 py-2 text-sm text-foreground focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-ring'

const LABEL_CLASS = 'block text-xs font-medium text-foreground mb-1.5'

export function EditPayrollPolicyDrawer({
  company,
  activePolicy,
  nextSelectableMonth,
  scheduledMonths,
}: PolicyDrawerProps) {
  const router = useRouter()
  const submitLockRef = useRef(false)

  const [open, setOpen] = useState(false)
  const [step, setStep] = useState<'edit' | 'review'>('edit')
  const [submitting, setSubmitting] = useState(false)
  const [errorMsg, setErrorMsg] = useState<string | null>(null)
  const [successMsg, setSuccessMsg] = useState<string | null>(null)

  // Initial values reflect current policy if configured, or leave cutoff/regularisation unconfirmed
  const [workingDaysBasis, setWorkingDaysBasis] = useState(
    activePolicy?.workingDaysBasis ?? 'FIXED_30'
  )
  const [lopDeductionMode, setLopDeductionMode] = useState(
    activePolicy?.lopDeductionMode ?? 'BASIC'
  )
  const [otMultiplier, setOtMultiplier] = useState(
    AUTO_OVERTIME_PAYMENT_ALLOWED ? (activePolicy?.otMultiplier ?? '0.00') : '0.00'
  )
  const [cutoffMode, setCutoffMode] = useState<'MONTH_END' | 'DAY' | ''>(
    activePolicy
      ? activePolicy.payrollCutoffDay === MONTH_END_CUTOFF_DAY
        ? 'MONTH_END'
        : 'DAY'
      : ''
  )
  const [cutoffDay, setCutoffDay] = useState(
    activePolicy && activePolicy.payrollCutoffDay !== MONTH_END_CUTOFF_DAY
      ? String(activePolicy.payrollCutoffDay)
      : ''
  )
  const [regularisationWindowDays, setRegularisationWindowDays] = useState(
    activePolicy ? String(activePolicy.regularisationWindowDays) : ''
  )
  const [currency, setCurrency] = useState(activePolicy?.currency ?? 'INR')
  const [timezone, setTimezone] = useState(activePolicy?.timezone ?? company.timezone ?? 'Asia/Kolkata')
  const [effectiveMonth, setEffectiveMonth] = useState(nextSelectableMonth)
  const [changeReason, setChangeReason] = useState('')

  function resetFormToCurrent() {
    setWorkingDaysBasis(activePolicy?.workingDaysBasis ?? 'FIXED_30')
    setLopDeductionMode(activePolicy?.lopDeductionMode ?? 'BASIC')
    setOtMultiplier(
      AUTO_OVERTIME_PAYMENT_ALLOWED ? (activePolicy?.otMultiplier ?? '0.00') : '0.00'
    )
    setCutoffMode(
      activePolicy
        ? activePolicy.payrollCutoffDay === MONTH_END_CUTOFF_DAY
          ? 'MONTH_END'
          : 'DAY'
        : ''
    )
    setCutoffDay(
      activePolicy && activePolicy.payrollCutoffDay !== MONTH_END_CUTOFF_DAY
        ? String(activePolicy.payrollCutoffDay)
        : ''
    )
    setRegularisationWindowDays(
      activePolicy ? String(activePolicy.regularisationWindowDays) : ''
    )
    setCurrency(activePolicy?.currency ?? 'INR')
    setTimezone(activePolicy?.timezone ?? company.timezone ?? 'Asia/Kolkata')
    setEffectiveMonth(nextSelectableMonth)
    setChangeReason('')
    setStep('edit')
    setErrorMsg(null)
    setSuccessMsg(null)
  }

  function handleOpenChange(nextOpen: boolean) {
    setOpen(nextOpen)
    if (nextOpen) {
      resetFormToCurrent()
    }
  }

  function getResolvedCutoffDay(): number | null {
    if (cutoffMode === 'MONTH_END') return MONTH_END_CUTOFF_DAY
    if (cutoffMode === 'DAY') {
      const parsed = Number.parseInt(cutoffDay, 10)
      if (Number.isInteger(parsed) && parsed >= 1 && parsed <= 27) return parsed
    }
    return null
  }

  function validateBeforeReview(): string | null {
    if (!/^\d+(\.\d{1,2})?$/.test(otMultiplier.trim())) {
      return 'OT multiplier must be a decimal with up to 2 decimal places (e.g. 0.00).'
    }
    const resolvedCutoff = getResolvedCutoffDay()
    if (resolvedCutoff === null) {
      return 'Please select Month-end or enter a cutoff day between 1 and 27.'
    }
    const regDays = Number.parseInt(regularisationWindowDays, 10)
    if (!Number.isInteger(regDays) || regDays < 1 || regDays > 90) {
      return 'Regularisation window must be a whole number between 1 and 90 days.'
    }
    if (!effectiveMonth || effectiveMonth < nextSelectableMonth) {
      return `Effective period must be ${nextSelectableMonth} or later.`
    }
    if (scheduledMonths.includes(effectiveMonth)) {
      return `A payroll policy is already scheduled for ${effectiveMonth}. Select a different month.`
    }
    if (changeReason.trim().length < PAYROLL_POLICY_REASON_MIN) {
      return `Change reason must be at least ${PAYROLL_POLICY_REASON_MIN} characters.`
    }
    if (!timezone.trim()) {
      return 'Timezone is required.'
    }
    return null
  }

  function handleReviewClick() {
    const err = validateBeforeReview()
    if (err) {
      setErrorMsg(err)
      return
    }
    setErrorMsg(null)
    setStep('review')
  }

  async function handleScheduleSubmit() {
    if (submitLockRef.current || submitting) return
    const resolvedCutoff = getResolvedCutoffDay()
    if (resolvedCutoff === null) {
      setErrorMsg('Please select a valid payroll cutoff option.')
      setStep('edit')
      return
    }

    submitLockRef.current = true
    setSubmitting(true)
    setErrorMsg(null)

    try {
      const res = await fetch('/api/settings/payroll', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          companyId: company.id,
          workingDaysBasis,
          lopDeductionMode,
          lopDivisor: null,
          otMultiplier: otMultiplier.trim(),
          payrollCutoffDay: resolvedCutoff,
          regularisationWindowDays: Number.parseInt(regularisationWindowDays, 10),
          currency,
          timezone: timezone.trim(),
          effectiveMonth,
          changeReason: changeReason.trim(),
        }),
      })

      const data = (await res.json().catch(() => null)) as { ok?: boolean; error?: string } | null
      if (!res.ok || !data?.ok) {
        // Preserve unsaved inputs on failure
        setErrorMsg(data?.error || 'Could not schedule payroll policy. Please review your inputs.')
        setStep('edit')
        return
      }

      setSuccessMsg(`Policy scheduled for ${effectiveMonth}.`)
      router.refresh()
      setOpen(false)
    } catch {
      setErrorMsg('Network error while scheduling policy. Your inputs have been preserved.')
      setStep('edit')
    } finally {
      setSubmitting(false)
      submitLockRef.current = false
    }
  }

  const proposedCutoffDay = getResolvedCutoffDay()
  const proposedDivisor = deriveEffectiveLopDivisor(workingDaysBasis, null)

  const comparisonRows: ComparisonRow[] = [
    {
      label: 'Working Days Basis',
      currentValue: activePolicy?.workingDaysBasis ?? 'Not configured',
      proposedValue: workingDaysBasis,
      changed: (activePolicy?.workingDaysBasis ?? '') !== workingDaysBasis,
    },
    {
      label: 'LOP Deduction Basis',
      currentValue: activePolicy?.lopDeductionMode ?? 'Not configured',
      proposedValue: lopDeductionMode,
      changed: (activePolicy?.lopDeductionMode ?? '') !== lopDeductionMode,
    },
    {
      label: 'Effective Divisor',
      currentValue: activePolicy
        ? activePolicy.effectiveLopDivisor === 'CALENDAR'
          ? 'Calendar days'
          : `${activePolicy.effectiveLopDivisor} days`
        : 'Not configured',
      proposedValue: proposedDivisor === 'CALENDAR' ? 'Calendar days' : `${proposedDivisor} days`,
      changed: (activePolicy?.effectiveLopDivisor ?? '') !== proposedDivisor,
    },
    {
      label: 'Automatic Overtime',
      currentValue: activePolicy ? formatOtLabel(activePolicy.otMultiplier) : 'Not configured',
      proposedValue: formatOtLabel(otMultiplier),
      changed: (activePolicy?.otMultiplier ?? '') !== otMultiplier.trim(),
    },
    {
      label: 'Payroll Cutoff',
      currentValue: activePolicy ? formatCutoffDayLabel(activePolicy.payrollCutoffDay) : 'Not configured',
      proposedValue: proposedCutoffDay ? formatCutoffDayLabel(proposedCutoffDay) : 'Not selected',
      changed: activePolicy?.payrollCutoffDay !== proposedCutoffDay,
    },
    {
      label: 'Regularisation Window',
      currentValue: activePolicy ? `${activePolicy.regularisationWindowDays} days` : 'Not configured',
      proposedValue: `${regularisationWindowDays} days`,
      changed: String(activePolicy?.regularisationWindowDays ?? '') !== regularisationWindowDays,
    },
    {
      label: 'Currency',
      currentValue: activePolicy?.currency ?? 'Not configured',
      proposedValue: currency,
      changed: (activePolicy?.currency ?? '') !== currency,
    },
    {
      label: 'Time Zone',
      currentValue: activePolicy?.timezone ?? 'Not configured',
      proposedValue: timezone.trim(),
      changed: (activePolicy?.timezone ?? '') !== timezone.trim(),
    },
  ]

  return (
    <Sheet open={open} onOpenChange={handleOpenChange}>
      <SheetTrigger asChild>
        <Button className="min-h-11 rounded-[6px] bg-foreground text-background hover:bg-foreground/90">
          Edit Payroll Policy
        </Button>
      </SheetTrigger>

      <SheetContent
        side="right"
        className="w-full overflow-y-auto p-0 sm:max-w-[520px] transition-transform duration-150 motion-reduce:transition-none"
      >
        <SheetHeader className="border-b border-border px-6 py-5">
          <SheetTitle className="text-lg font-semibold text-foreground">
            {step === 'edit' ? 'Edit Payroll Policy' : 'Review Scheduled Policy'}
          </SheetTitle>
          <SheetDescription className="text-sm text-muted-foreground">
            {company.code} · {company.name}. Changes apply only to the selected future payroll month.
          </SheetDescription>
        </SheetHeader>

        <div className="flex-1 space-y-5 px-6 py-5">
          {errorMsg && (
            <div
              role="alert"
              className="flex items-start gap-2.5 rounded-[6px] border border-destructive/40 bg-destructive/5 px-3.5 py-3 text-sm text-destructive"
            >
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
              <span>{errorMsg}</span>
            </div>
          )}

          {successMsg && (
            <div
              role="status"
              className="flex items-start gap-2.5 rounded-[6px] border border-success/40 px-3.5 py-3 text-sm text-success"
            >
              <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
              <span>{successMsg}</span>
            </div>
          )}

          {step === 'edit' ? (
            <div className="space-y-4">
              <div>
                <label htmlFor="policy-effective-month" className={LABEL_CLASS}>
                  Effective Payroll Period (Future Month)
                </label>
                <input
                  id="policy-effective-month"
                  type="month"
                  min={nextSelectableMonth}
                  value={effectiveMonth}
                  onChange={(e) => setEffectiveMonth(e.target.value)}
                  className={`${INPUT_CLASS} font-mono`}
                />
                <p className="mt-1 text-xs text-muted-foreground">
                  Applies from the 1st of the selected month. Minimum selectable:{' '}
                  <span className="font-mono">{nextSelectableMonth}</span>.
                </p>
              </div>

              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div>
                  <label htmlFor="policy-working-days-basis" className={LABEL_CLASS}>
                    Working Days Basis
                  </label>
                  <select
                    id="policy-working-days-basis"
                    value={workingDaysBasis}
                    onChange={(e) => setWorkingDaysBasis(e.target.value)}
                    className={INPUT_CLASS}
                  >
                    <option value="FIXED_30">FIXED_30 (Approved)</option>
                    <option value="FIXED_26">FIXED_26</option>
                    <option value="CALENDAR">CALENDAR</option>
                  </select>
                </div>

                <div>
                  <label htmlFor="policy-lop-mode" className={LABEL_CLASS}>
                    LOP Deduction Basis
                  </label>
                  <select
                    id="policy-lop-mode"
                    value={lopDeductionMode}
                    onChange={(e) => setLopDeductionMode(e.target.value)}
                    className={INPUT_CLASS}
                  >
                    <option value="BASIC">BASIC (Approved)</option>
                    <option value="GROSS">GROSS</option>
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div>
                  <label htmlFor="policy-effective-divisor" className={LABEL_CLASS}>
                    Effective Divisor
                  </label>
                  <input
                    id="policy-effective-divisor"
                    type="text"
                    readOnly
                    value={
                      proposedDivisor === 'CALENDAR'
                        ? 'Calendar days'
                        : `${proposedDivisor} days (derived)`
                    }
                    className={`${INPUT_CLASS} bg-muted/50 font-mono text-muted-foreground`}
                  />
                </div>

                <div>
                  <label htmlFor="policy-ot-multiplier" className={LABEL_CLASS}>
                    Automatic Overtime
                  </label>
                  <input
                    id="policy-ot-multiplier"
                    type="text"
                    readOnly={!AUTO_OVERTIME_PAYMENT_ALLOWED}
                    inputMode="decimal"
                    value={AUTO_OVERTIME_PAYMENT_ALLOWED ? otMultiplier : 'Disabled (0.00)'}
                    onChange={(e) => {
                      if (AUTO_OVERTIME_PAYMENT_ALLOWED) setOtMultiplier(e.target.value)
                    }}
                    placeholder="0.00"
                    className={`${INPUT_CLASS} font-mono ${!AUTO_OVERTIME_PAYMENT_ALLOWED ? 'bg-muted/50 text-muted-foreground' : ''}`}
                  />
                  <p className="mt-1 text-xs text-muted-foreground">
                    {AUTO_OVERTIME_PAYMENT_ALLOWED
                      ? '0.00 disables auto OT pay. Worked hours stay preserved.'
                      : 'Disabled by approved policy (multiplier 0.00). Worked hours remain tracked.'}
                  </p>
                </div>
              </div>

              <div>
                <span className={LABEL_CLASS}>Payroll Cutoff</span>
                <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                  <button
                    type="button"
                    onClick={() => {
                      setCutoffMode('MONTH_END')
                      setCutoffDay('')
                    }}
                    className={`min-h-11 rounded-[6px] border px-3 text-left text-sm transition-colors duration-150 motion-reduce:transition-none ${
                      cutoffMode === 'MONTH_END'
                        ? 'border-foreground bg-foreground/5 font-medium text-foreground'
                        : 'border-border bg-background text-muted-foreground hover:text-foreground'
                    }`}
                  >
                    Month-end (Approved)
                  </button>
                  <button
                    type="button"
                    onClick={() => setCutoffMode('DAY')}
                    className={`min-h-11 rounded-[6px] border px-3 text-left text-sm transition-colors duration-150 motion-reduce:transition-none ${
                      cutoffMode === 'DAY'
                        ? 'border-foreground bg-foreground/5 font-medium text-foreground'
                        : 'border-border bg-background text-muted-foreground hover:text-foreground'
                    }`}
                  >
                    Mid-month cutoff (1–27)
                  </button>
                </div>
                {cutoffMode === 'DAY' && (
                  <div className="mt-2">
                    <label htmlFor="policy-cutoff-day" className="sr-only">
                      Cutoff day of month
                    </label>
                    <input
                      id="policy-cutoff-day"
                      type="number"
                      min={1}
                      max={27}
                      value={cutoffDay}
                      onChange={(e) => setCutoffDay(e.target.value)}
                      placeholder="e.g. 25"
                      className={`${INPUT_CLASS} font-mono`}
                    />
                  </div>
                )}
              </div>

              <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
                <div>
                  <label htmlFor="policy-reg-window" className={LABEL_CLASS}>
                    Regularisation (days)
                  </label>
                  <input
                    id="policy-reg-window"
                    type="number"
                    min={1}
                    max={90}
                    value={regularisationWindowDays}
                    onChange={(e) => setRegularisationWindowDays(e.target.value)}
                    placeholder="e.g. 30"
                    className={`${INPUT_CLASS} font-mono`}
                  />
                </div>
                <div>
                  <label htmlFor="policy-currency" className={LABEL_CLASS}>
                    Currency
                  </label>
                  <select
                    id="policy-currency"
                    value={currency}
                    onChange={(e) => setCurrency(e.target.value)}
                    className={`${INPUT_CLASS} font-mono`}
                  >
                    <option value="INR">INR</option>
                  </select>
                </div>
                <div>
                  <label htmlFor="policy-timezone" className={LABEL_CLASS}>
                    Time Zone
                  </label>
                  <input
                    id="policy-timezone"
                    type="text"
                    value={timezone}
                    onChange={(e) => setTimezone(e.target.value)}
                    className={`${INPUT_CLASS} font-mono`}
                  />
                </div>
              </div>

              <div>
                <label htmlFor="policy-change-reason" className={LABEL_CLASS}>
                  Change Reason (required, min {PAYROLL_POLICY_REASON_MIN} characters)
                </label>
                <textarea
                  id="policy-change-reason"
                  rows={3}
                  value={changeReason}
                  onChange={(e) => setChangeReason(e.target.value)}
                  placeholder="Describe why this future-effective payroll policy is being scheduled..."
                  className={`${INPUT_CLASS} min-h-[88px] resize-y`}
                />
              </div>
            </div>
          ) : (
            <div className="space-y-4">
              <div className="rounded-[6px] border border-border bg-muted/40 px-4 py-3 text-sm">
                <div className="text-xs text-muted-foreground">Effective Payroll Period</div>
                <div className="mt-0.5 font-mono text-base font-semibold text-foreground">
                  {effectiveMonth}-01
                </div>
              </div>

              <div className="rounded-[6px] border border-warning/40 px-3.5 py-3 text-xs text-foreground">
                <div className="flex items-start gap-2">
                  <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-warning" aria-hidden="true" />
                  <p>
                    Scheduling this future policy will <strong>not</strong> modify historical payroll,
                    current-period runs, or previously locked/processed/paid records.
                  </p>
                </div>
              </div>

              <div className="divide-y divide-border border-y border-border">
                <div className="grid grid-cols-12 gap-2 py-2 text-xs font-medium text-muted-foreground">
                  <span className="col-span-4">Field</span>
                  <span className="col-span-4">Current Value</span>
                  <span className="col-span-4">Proposed Value</span>
                </div>
                {comparisonRows.map((row) => (
                  <div key={row.label} className="grid grid-cols-12 gap-2 py-2.5 text-xs">
                    <span className="col-span-4 font-medium text-foreground">{row.label}</span>
                    <span className="col-span-4 font-mono text-muted-foreground">
                      {row.currentValue}
                    </span>
                    <span
                      className={`col-span-4 font-mono ${
                        row.changed ? 'font-semibold text-foreground' : 'text-muted-foreground'
                      }`}
                    >
                      {row.proposedValue}
                    </span>
                  </div>
                ))}
              </div>

              <div className="text-xs">
                <div className="font-medium text-foreground">Change Reason</div>
                <p className="mt-1 text-muted-foreground">{changeReason.trim()}</p>
              </div>
            </div>
          )}
        </div>

        <SheetFooter className="border-t border-border bg-card px-6 py-4 sm:flex-row sm:justify-end sm:gap-2">
          {step === 'edit' ? (
            <>
              <Button
                type="button"
                variant="outline"
                onClick={() => setOpen(false)}
                className="min-h-11 rounded-[6px]"
              >
                Cancel
              </Button>
              <Button
                type="button"
                onClick={handleReviewClick}
                className="min-h-11 rounded-[6px] bg-foreground text-background hover:bg-foreground/90"
              >
                Review Changes
              </Button>
            </>
          ) : (
            <>
              <Button
                type="button"
                variant="outline"
                disabled={submitting}
                onClick={() => setStep('edit')}
                className="min-h-11 rounded-[6px]"
              >
                Cancel
              </Button>
              <Button
                type="button"
                disabled={submitting}
                onClick={handleScheduleSubmit}
                className="min-h-11 rounded-[6px] bg-foreground text-background hover:bg-foreground/90"
              >
                {submitting && (
                  <Loader2
                    className="mr-2 h-4 w-4 animate-spin motion-reduce:animate-none"
                    aria-hidden="true"
                  />
                )}
                Schedule Policy
              </Button>
            </>
          )}
        </SheetFooter>
      </SheetContent>
    </Sheet>
  )
}
