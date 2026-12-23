'use client'

import { useState } from 'react'
import { CalendarClock, MessageSquare, Plus, ShieldCheck, Wallet } from 'lucide-react'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'
import {
  FEE_CATEGORY_LABELS,
  FEE_GST_MODES,
  FEE_GST_RATE_PRESETS,
  FEE_OPTIONAL_CATEGORIES,
  FEE_REASON_MIN,
  fmtDate,
  fmtMoney,
  todayISO,
  type FeeCategory,
} from '@/lib/constants'
import { buildWhatsAppReminderPreview } from '@/lib/institute/fee-calculations'
import type {
  StudentFeeAccountView,
  StudentFeeReminderView,
} from '@/lib/institute/student-fees-view'
import type { StudentProfileCourseSummary } from '@/lib/institute/student-profile-view'
import { toast } from '@/hooks/use-toast'
import { cn } from '@/lib/utils'

interface DraftInstallment {
  label: string
  amount: string
  dueDate: string
}

export function StudentFeeAccountsPanel({
  studentId,
  studentName,
  studentCode,
  studentPhone,
  instituteName,
  timeZone,
  courses,
  feeAccounts,
  reminders,
  canManageFees,
  canSettleFees,
  onChanged,
}: {
  studentId: string
  studentName: string
  studentCode: string
  studentPhone: string | null
  instituteName: string
  timeZone: string
  courses: ReadonlyArray<StudentProfileCourseSummary>
  feeAccounts: ReadonlyArray<StudentFeeAccountView>
  reminders: ReadonlyArray<StudentFeeReminderView>
  canManageFees: boolean
  canSettleFees: boolean
  onChanged: () => void
}) {
  // Configure fee modal
  const [configOpen, setConfigOpen] = useState(false)
  const [cfgCourseId, setCfgCourseId] = useState(courses[0]?.id ?? '')
  const [cfgBaseFee, setCfgBaseFee] = useState('')
  const [cfgDiscountType, setCfgDiscountType] = useState<'' | 'FIXED' | 'PERCENT'>('')
  const [cfgDiscountValue, setCfgDiscountValue] = useState('')
  const [cfgDiscountReason, setCfgDiscountReason] = useState('')
  const [cfgGstMode, setCfgGstMode] = useState<'NONE' | 'EXCLUSIVE' | 'INCLUSIVE'>('NONE')
  const [cfgGstRate, setCfgGstRate] = useState('0')
  const [cfgPlan, setCfgPlan] = useState<'FULL' | 'INSTALLMENT'>('FULL')
  const [cfgBusy, setCfgBusy] = useState(false)
  const [cfgError, setCfgError] = useState<string | null>(null)

  // Charge modal
  const [chargeAccountId, setChargeAccountId] = useState<string | null>(null)
  const [chCategory, setChCategory] = useState<string>('EXAMINATION')
  const [chLabel, setChLabel] = useState('')
  const [chAmount, setChAmount] = useState('')
  const [chGstMode, setChGstMode] = useState<'NONE' | 'EXCLUSIVE' | 'INCLUSIVE'>('NONE')
  const [chGstRate, setChGstRate] = useState('0')
  const [chBusy, setChBusy] = useState(false)

  // Installment schedule modal
  const [instAccount, setInstAccount] = useState<StudentFeeAccountView | null>(null)
  const [instRows, setInstRows] = useState<DraftInstallment[]>([])
  const [instBusy, setInstBusy] = useState(false)

  // Reschedule modal
  const [reschedTarget, setReschedTarget] = useState<{ accountId: string; installmentId: string; currentDue: string } | null>(null)
  const [reschedDate, setReschedDate] = useState('')
  const [reschedReason, setReschedReason] = useState('')
  const [reschedBusy, setReschedBusy] = useState(false)

  // Settle modal (SUPER_ADMIN only)
  const [settleAccount, setSettleAccount] = useState<StudentFeeAccountView | null>(null)
  const [settleReason, setSettleReason] = useState('')
  const [settleBusy, setSettleBusy] = useState(false)

  // Reminder modal
  const [remOpen, setRemOpen] = useState(false)
  const [remChannel, setRemChannel] = useState<'INTERNAL' | 'WHATSAPP_MANUAL'>('WHATSAPP_MANUAL')
  const [remDate, setRemDate] = useState(() => todayISO(timeZone))
  const [remMsg, setRemMsg] = useState('')
  const [remBusy, setRemBusy] = useState(false)

  function openConfigure(existing?: StudentFeeAccountView) {
    setCfgError(null)
    if (existing) {
      setCfgCourseId(existing.courseId)
      setCfgBaseFee(existing.baseFee)
      setCfgDiscountType((existing.discountType as '' | 'FIXED' | 'PERCENT') ?? '')
      setCfgDiscountValue(existing.discountValue !== '0.00' ? existing.discountValue : '')
      setCfgDiscountReason(existing.discountReason ?? '')
      setCfgGstMode(existing.gstMode as 'NONE' | 'EXCLUSIVE' | 'INCLUSIVE')
      setCfgGstRate(existing.gstRate)
      setCfgPlan(existing.paymentPlan as 'FULL' | 'INSTALLMENT')
    } else {
      const first = courses[0]
      setCfgCourseId(first?.id ?? '')
      setCfgBaseFee(first?.fee ?? '')
      setCfgDiscountType('')
      setCfgDiscountValue('')
      setCfgDiscountReason('')
      setCfgGstMode('NONE')
      setCfgGstRate('0')
      setCfgPlan('FULL')
    }
    setConfigOpen(true)
  }

  async function saveFeeConfig() {
    setCfgBusy(true)
    setCfgError(null)
    try {
      const res = await fetch(`/api/students/${encodeURIComponent(studentId)}/fee-accounts`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          courseId: cfgCourseId,
          baseFee: cfgBaseFee,
          discountType: cfgDiscountType || null,
          discountValue: cfgDiscountType ? cfgDiscountValue || '0' : '0',
          discountReason: cfgDiscountReason.trim() || null,
          gstMode: cfgGstMode,
          gstRate: cfgGstMode === 'NONE' ? '0' : cfgGstRate || '0',
          paymentPlan: cfgPlan,
        }),
      })
      const json = await res.json().catch(() => ({}))
      if (!res.ok) {
        setCfgError(json.error || 'Could not save fee configuration')
        return
      }
      toast({ title: 'Fee configuration saved' })
      setConfigOpen(false)
      onChanged()
    } finally {
      setCfgBusy(false)
    }
  }

  async function addCharge() {
    if (!chargeAccountId) return
    setChBusy(true)
    try {
      const res = await fetch(
        `/api/students/${encodeURIComponent(studentId)}/fee-accounts/${encodeURIComponent(chargeAccountId)}/charges`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            category: chCategory,
            label: chLabel,
            amount: chAmount,
            gstMode: chGstMode,
            gstRate: chGstMode === 'NONE' ? '0' : chGstRate || '0',
          }),
        }
      )
      const json = await res.json().catch(() => ({}))
      if (!res.ok) {
        toast({ title: 'Error', description: json.error || 'Could not add charge', variant: 'destructive' })
        return
      }
      toast({ title: 'Optional charge added' })
      setChargeAccountId(null)
      setChLabel('')
      setChAmount('')
      onChanged()
    } finally {
      setChBusy(false)
    }
  }

  async function saveInstallments() {
    if (!instAccount) return
    setInstBusy(true)
    try {
      const res = await fetch(
        `/api/students/${encodeURIComponent(studentId)}/fee-accounts/${encodeURIComponent(instAccount.id)}/installments`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            installments: instRows.map((r) => ({
              label: r.label || null,
              amount: r.amount,
              dueDate: r.dueDate,
            })),
          }),
        }
      )
      const json = await res.json().catch(() => ({}))
      if (!res.ok) {
        toast({ title: 'Error', description: json.error || 'Could not save installments', variant: 'destructive' })
        return
      }
      toast({ title: 'Installment schedule saved' })
      setInstAccount(null)
      onChanged()
    } finally {
      setInstBusy(false)
    }
  }

  async function saveReschedule() {
    if (!reschedTarget) return
    setReschedBusy(true)
    try {
      const res = await fetch(
        `/api/students/${encodeURIComponent(studentId)}/fee-accounts/${encodeURIComponent(reschedTarget.accountId)}/installments/${encodeURIComponent(reschedTarget.installmentId)}`,
        {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ dueDate: reschedDate, reason: reschedReason }),
        }
      )
      const json = await res.json().catch(() => ({}))
      if (!res.ok) {
        toast({ title: 'Error', description: json.error || 'Could not reschedule installment', variant: 'destructive' })
        return
      }
      toast({ title: 'Installment rescheduled' })
      setReschedTarget(null)
      setReschedReason('')
      onChanged()
    } finally {
      setReschedBusy(false)
    }
  }

  async function confirmSettle() {
    if (!settleAccount) return
    setSettleBusy(true)
    try {
      const res = await fetch(
        `/api/students/${encodeURIComponent(studentId)}/fee-accounts/${encodeURIComponent(settleAccount.id)}/settle`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ reason: settleReason }),
        }
      )
      const json = await res.json().catch(() => ({}))
      if (!res.ok) {
        toast({ title: 'Error', description: json.error || 'Settlement failed', variant: 'destructive' })
        return
      }
      toast({ title: 'Account settled' })
      setSettleAccount(null)
      setSettleReason('')
      onChanged()
    } finally {
      setSettleBusy(false)
    }
  }

  async function saveReminder() {
    setRemBusy(true)
    try {
      const res = await fetch(`/api/students/${encodeURIComponent(studentId)}/fee-reminders`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          channel: remChannel,
          followUpDate: remDate,
          message: remMsg,
        }),
      })
      const json = await res.json().catch(() => ({}))
      if (!res.ok) {
        toast({ title: 'Error', description: json.error || 'Could not save reminder', variant: 'destructive' })
        return
      }
      toast({ title: 'Follow-up reminder saved' })
      setRemOpen(false)
      onChanged()
    } finally {
      setRemBusy(false)
    }
  }

  const firstDueAccount = feeAccounts.find((a) => a.outstanding !== '0.00' && a.status !== 'SETTLED')
  const waPreview = firstDueAccount
    ? buildWhatsAppReminderPreview({
        instituteName,
        studentName,
        studentCode,
        courseName: firstDueAccount.course.name,
        amountDue: firstDueAccount.outstanding,
        dueDateLabel: firstDueAccount.installments.find((i) => i.remainingAmount !== '0.00')?.dueDate ?? null,
        phone: studentPhone,
      })
    : null

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between gap-2 flex-wrap">
        <h3 className="text-[15px] font-semibold text-[#09090B] dark:text-foreground">
          Configured Course Fee Accounts
        </h3>
        {canManageFees && (
          <div className="flex gap-2 flex-wrap">
            {courses.length > 0 && (
              <Button type="button" size="sm" variant="outline" className="min-h-9" onClick={() => openConfigure()}>
                <Wallet className="h-3.5 w-3.5 mr-1.5" /> Configure Course Fee
              </Button>
            )}
            <Button
              type="button"
              size="sm"
              variant="outline"
              className="min-h-9"
              onClick={() => {
                setRemMsg(waPreview?.message ?? `Fee follow-up for ${studentName} (${studentCode}).`)
                setRemOpen(true)
              }}
            >
              <MessageSquare className="h-3.5 w-3.5 mr-1.5" /> Log Reminder
            </Button>
          </div>
        )}
      </div>

      {feeAccounts.length === 0 ? (
        <p className="text-[13px] text-muted-foreground rounded-md border border-dashed border-border p-4">
          No individual fee account configured yet. Legacy payments remain preserved below; configure a course fee to track discounts, GST, installments, and outstanding balances.
        </p>
      ) : (
        <div className="space-y-4">
          {feeAccounts.map((acc) => (
            <div key={acc.id} className="rounded-[8px] border border-border bg-card p-4 space-y-4">
              <div className="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-2">
                <div>
                  <div className="font-semibold text-[15px]">
                    {acc.course.name} <span className="font-mono text-xs text-muted-foreground">({acc.course.code})</span>
                  </div>
                  <div className="text-xs text-muted-foreground">
                    Plan: {acc.paymentPlan} · Status: <span className="font-medium text-foreground">{acc.status}</span>
                    {acc.gstMode !== 'NONE' && ` · GST ${acc.gstMode} ${acc.gstRate}% (CA confirmation)`}
                  </div>
                </div>
                {canManageFees && acc.status !== 'SETTLED' && (
                  <div className="flex gap-1.5 flex-wrap">
                    <Button type="button" size="sm" variant="outline" className="h-8 text-xs" onClick={() => openConfigure(acc)}>
                      Edit Fee
                    </Button>
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      className="h-8 text-xs"
                      onClick={() => {
                        setChargeAccountId(acc.id)
                        setChCategory('EXAMINATION')
                        setChLabel('')
                        setChAmount('')
                      }}
                    >
                      <Plus className="h-3 w-3 mr-1" /> Charge
                    </Button>
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      className="h-8 text-xs"
                      onClick={() => {
                        setInstAccount(acc)
                        setInstRows(
                          acc.installments.length > 0
                            ? acc.installments
                                .filter((i) => i.status !== 'CANCELLED')
                                .map((i) => ({ label: i.label ?? '', amount: i.amount, dueDate: i.dueDate }))
                            : [{ label: 'Full Payment', amount: acc.totalPayable, dueDate: todayISO(timeZone) }]
                        )
                      }}
                    >
                      <CalendarClock className="h-3 w-3 mr-1" /> Installments
                    </Button>
                    {canSettleFees && (
                      <Button type="button" size="sm" variant="destructive" className="h-8 text-xs" onClick={() => setSettleAccount(acc)}>
                        <ShieldCheck className="h-3 w-3 mr-1" /> Settle
                      </Button>
                    )}
                  </div>
                )}
              </div>

              <dl className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs border-y border-border/60 py-3">
                <div>
                  <dt className="text-muted-foreground">Base Fee</dt>
                  <dd className="font-mono font-medium tabular-nums">{fmtMoney(acc.baseFee)}</dd>
                </div>
                <div>
                  <dt className="text-muted-foreground">Discount</dt>
                  <dd className="font-mono font-medium tabular-nums">-{fmtMoney(acc.discountAmount)}</dd>
                </div>
                <div>
                  <dt className="text-muted-foreground">Total Payable</dt>
                  <dd className="font-mono font-semibold tabular-nums">{fmtMoney(acc.totalPayable)}</dd>
                </div>
                <div>
                  <dt className="text-muted-foreground">Outstanding</dt>
                  <dd className={cn('font-mono font-semibold tabular-nums', acc.outstanding !== '0.00' ? 'text-destructive' : 'text-success')}>
                    {fmtMoney(acc.outstanding)}
                  </dd>
                </div>
              </dl>

              {acc.status === 'SETTLED' && (
                <p className="text-xs rounded-md bg-muted/60 px-3 py-2">
                  Settled {acc.settledAt ? fmtDate(acc.settledAt, timeZone) : ''} · Waived: <span className="font-mono font-medium">{fmtMoney(acc.settlementWaivedAmount ?? '0.00')}</span> · Reason: {acc.settlementReason}
                </p>
              )}

              {/* Optional Charges */}
              {acc.charges.length > 0 && (
                <div className="space-y-1.5">
                  <div className="text-xs font-medium text-muted-foreground">Optional Charges</div>
                  <div className="divide-y divide-border/50 text-xs">
                    {acc.charges.map((ch) => (
                      <div key={ch.id} className="flex items-center justify-between py-1.5 gap-2">
                        <span className={ch.isVoided ? 'line-through text-muted-foreground' : ''}>
                          {ch.label} ({FEE_CATEGORY_LABELS[ch.category as FeeCategory] ?? ch.category})
                        </span>
                        <span className="font-mono tabular-nums">{fmtMoney(ch.totalAmount)}</span>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* Installments */}
              {acc.installments.filter((i) => i.status !== 'CANCELLED').length > 0 && (
                <div className="space-y-1.5">
                  <div className="text-xs font-medium text-muted-foreground">Installment Timeline</div>
                  <div className="divide-y divide-border/50 text-xs">
                    {acc.installments
                      .filter((i) => i.status !== 'CANCELLED')
                      .map((inst) => (
                        <div key={inst.id} className="flex items-center justify-between gap-2 py-2 flex-wrap">
                          <div>
                            <span className="font-medium">{inst.label ?? `Installment ${inst.sequenceNo}`}</span>
                            <span className="ml-2 text-muted-foreground tabular-nums">Due: {fmtDate(inst.dueDate, timeZone)}</span>
                            {Array.isArray(inst.rescheduleHistory) && inst.rescheduleHistory.length > 0 && (
                              <span className="ml-2 text-[11px] text-amber-700 dark:text-amber-400">
                                (Rescheduled {inst.rescheduleHistory.length}x)
                              </span>
                            )}
                          </div>
                          <div className="flex items-center gap-2.5">
                            <span className="font-mono tabular-nums">
                              {fmtMoney(inst.paidAmount)} / {fmtMoney(inst.amount)}
                            </span>
                            <span
                              className={cn(
                                'font-semibold',
                                inst.status === 'PAID'
                                  ? 'text-success'
                                  : inst.isOverdue
                                    ? 'text-destructive'
                                    : 'text-amber-700 dark:text-amber-400'
                              )}
                            >
                              {inst.status}
                            </span>
                            {canManageFees && acc.status !== 'SETTLED' && inst.status !== 'PAID' && (
                              <Button
                                type="button"
                                size="sm"
                                variant="ghost"
                                className="h-7 text-[11px]"
                                onClick={() => {
                                  setReschedTarget({ accountId: acc.id, installmentId: inst.id, currentDue: inst.dueDate })
                                  setReschedDate(inst.dueDate)
                                }}
                              >
                                Reschedule
                              </Button>
                            )}
                          </div>
                        </div>
                      ))}
                  </div>
                </div>
              )}
            </div>
          ))}
        </div>
      )}

      {/* Reminders */}
      {reminders.length > 0 && (
        <div className="space-y-2">
          <h4 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Follow-Up Reminders</h4>
          <div className="divide-y divide-border/60 rounded-md border border-border text-xs">
            {reminders.map((r) => (
              <div key={r.id} className="p-3 flex items-start justify-between gap-2">
                <div className="space-y-0.5 min-w-0">
                  <div className="font-medium">
                    {r.channel === 'WHATSAPP_MANUAL' ? 'Manual WhatsApp Preview' : 'Internal Reminder'} · {fmtDate(r.followUpDate, timeZone)}
                  </div>
                  <p className="text-muted-foreground break-words">{r.message}</p>
                </div>
                <span className="shrink-0 font-medium">{r.status}</span>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Configure Fee Dialog */}
      <Dialog open={configOpen} onOpenChange={setConfigOpen}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Configure Student Course Fee</DialogTitle>
            <DialogDescription>GST rates are configurable and subject to CA confirmation. No statutory rates are assumed.</DialogDescription>
          </DialogHeader>
          <div className="space-y-3">
            {cfgError && <p role="alert" className="text-xs text-destructive">{cfgError}</p>}
            <div className="space-y-1">
              <Label htmlFor="cfg-course">Course</Label>
              <select id="cfg-course" value={cfgCourseId} onChange={(e) => setCfgCourseId(e.target.value)} className="w-full min-h-10 rounded-md border border-input bg-background px-2 text-sm">
                {courses.map((c) => <option key={c.id} value={c.id}>{c.code} · {c.name}</option>)}
              </select>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1">
                <Label htmlFor="cfg-base">Base Fee (INR)</Label>
                <Input id="cfg-base" inputMode="decimal" value={cfgBaseFee} onChange={(e) => setCfgBaseFee(e.target.value)} />
              </div>
              <div className="space-y-1">
                <Label htmlFor="cfg-plan">Payment Plan</Label>
                <select id="cfg-plan" value={cfgPlan} onChange={(e) => setCfgPlan(e.target.value as 'FULL' | 'INSTALLMENT')} className="w-full min-h-10 rounded-md border border-input bg-background px-2 text-sm">
                  <option value="FULL">Full Payment</option>
                  <option value="INSTALLMENT">Installments</option>
                </select>
              </div>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1">
                <Label htmlFor="cfg-disc-type">Discount Type</Label>
                <select id="cfg-disc-type" value={cfgDiscountType} onChange={(e) => setCfgDiscountType(e.target.value as '' | 'FIXED' | 'PERCENT')} className="w-full min-h-10 rounded-md border border-input bg-background px-2 text-sm">
                  <option value="">None</option>
                  <option value="FIXED">Fixed Amount</option>
                  <option value="PERCENT">Percentage (%)</option>
                </select>
              </div>
              <div className="space-y-1">
                <Label htmlFor="cfg-disc-val">Discount Value</Label>
                <Input id="cfg-disc-val" inputMode="decimal" disabled={!cfgDiscountType} value={cfgDiscountValue} onChange={(e) => setCfgDiscountValue(e.target.value)} />
              </div>
            </div>
            {cfgDiscountType && (
              <div className="space-y-1">
                <Label htmlFor="cfg-disc-reason">Discount Reason (Optional)</Label>
                <Input id="cfg-disc-reason" value={cfgDiscountReason} onChange={(e) => setCfgDiscountReason(e.target.value)} />
              </div>
            )}
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1">
                <Label htmlFor="cfg-gst-mode">GST Mode</Label>
                <select id="cfg-gst-mode" value={cfgGstMode} onChange={(e) => setCfgGstMode(e.target.value as 'NONE' | 'EXCLUSIVE' | 'INCLUSIVE')} className="w-full min-h-10 rounded-md border border-input bg-background px-2 text-sm">
                  {FEE_GST_MODES.map((m) => <option key={m} value={m}>{m}</option>)}
                </select>
              </div>
              <div className="space-y-1">
                <Label htmlFor="cfg-gst-rate">GST Rate % (Manual)</Label>
                <Input id="cfg-gst-rate" list="gst-presets" inputMode="decimal" disabled={cfgGstMode === 'NONE'} value={cfgGstRate} onChange={(e) => setCfgGstRate(e.target.value)} />
                <datalist id="gst-presets">
                  {FEE_GST_RATE_PRESETS.map((r) => <option key={r} value={r} />)}
                </datalist>
              </div>
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <Button type="button" variant="outline" onClick={() => setConfigOpen(false)}>Cancel</Button>
              <Button type="button" disabled={cfgBusy} onClick={() => void saveFeeConfig()}>Save Fee</Button>
            </div>
          </div>
        </DialogContent>
      </Dialog>

      {/* Optional Charge Dialog */}
      <Dialog open={Boolean(chargeAccountId)} onOpenChange={(o) => !o && setChargeAccountId(null)}>
        <DialogContent className="sm:max-w-sm">
          <DialogHeader>
            <DialogTitle>Add Optional Charge</DialogTitle>
          </DialogHeader>
          <div className="space-y-3">
            <select aria-label="Charge Category" value={chCategory} onChange={(e) => setChCategory(e.target.value)} className="w-full min-h-10 rounded-md border border-input bg-background px-2 text-sm">
              {FEE_OPTIONAL_CATEGORIES.map((c) => <option key={c} value={c}>{FEE_CATEGORY_LABELS[c]}</option>)}
            </select>
            <Input placeholder="Charge label" value={chLabel} onChange={(e) => setChLabel(e.target.value)} />
            <Input placeholder="Amount (INR)" inputMode="decimal" value={chAmount} onChange={(e) => setChAmount(e.target.value)} />
            <div className="grid grid-cols-2 gap-2">
              <select aria-label="Charge GST Mode" value={chGstMode} onChange={(e) => setChGstMode(e.target.value as 'NONE' | 'EXCLUSIVE' | 'INCLUSIVE')} className="w-full min-h-10 rounded-md border border-input bg-background px-2 text-sm">
                {FEE_GST_MODES.map((m) => <option key={m} value={m}>{m}</option>)}
              </select>
              <Input placeholder="GST %" disabled={chGstMode === 'NONE'} value={chGstRate} onChange={(e) => setChGstRate(e.target.value)} />
            </div>
            <div className="flex justify-end gap-2">
              <Button type="button" variant="outline" onClick={() => setChargeAccountId(null)}>Cancel</Button>
              <Button type="button" disabled={chBusy || !chLabel || !chAmount} onClick={() => void addCharge()}>Add</Button>
            </div>
          </div>
        </DialogContent>
      </Dialog>

      {/* Installments Dialog */}
      <Dialog open={Boolean(instAccount)} onOpenChange={(o) => !o && setInstAccount(null)}>
        <DialogContent className="sm:max-w-lg max-h-[85vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>Installment Schedule</DialogTitle>
            <DialogDescription>Total Payable: {instAccount ? fmtMoney(instAccount.totalPayable) : '—'}</DialogDescription>
          </DialogHeader>
          <div className="space-y-2">
            {instRows.map((row, idx) => (
              <div key={idx} className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                <Input placeholder="Label" value={row.label} onChange={(e) => setInstRows((prev) => prev.map((r, i) => i === idx ? { ...r, label: e.target.value } : r))} />
                <Input placeholder="Amount" inputMode="decimal" value={row.amount} onChange={(e) => setInstRows((prev) => prev.map((r, i) => i === idx ? { ...r, amount: e.target.value } : r))} />
                <Input type="date" value={row.dueDate} onChange={(e) => setInstRows((prev) => prev.map((r, i) => i === idx ? { ...r, dueDate: e.target.value } : r))} />
              </div>
            ))}
            <Button type="button" size="sm" variant="outline" onClick={() => setInstRows((prev) => [...prev, { label: `Installment ${prev.length + 1}`, amount: '', dueDate: todayISO(timeZone) }])}>
              <Plus className="h-3.5 w-3.5 mr-1" /> Add Row
            </Button>
            <div className="flex justify-end gap-2 pt-2">
              <Button type="button" variant="outline" onClick={() => setInstAccount(null)}>Cancel</Button>
              <Button type="button" disabled={instBusy} onClick={() => void saveInstallments()}>Save Schedule</Button>
            </div>
          </div>
        </DialogContent>
      </Dialog>

      {/* Reschedule Dialog */}
      <Dialog open={Boolean(reschedTarget)} onOpenChange={(o) => !o && setReschedTarget(null)}>
        <DialogContent className="sm:max-w-sm">
          <DialogHeader><DialogTitle>Reschedule Installment</DialogTitle></DialogHeader>
          <div className="space-y-3">
            <Input type="date" value={reschedDate} onChange={(e) => setReschedDate(e.target.value)} />
            <Textarea placeholder="Reason for rescheduling (min 5 chars)" value={reschedReason} onChange={(e) => setReschedReason(e.target.value)} />
            <div className="flex justify-end gap-2">
              <Button type="button" variant="outline" onClick={() => setReschedTarget(null)}>Cancel</Button>
              <Button type="button" disabled={reschedBusy || reschedReason.trim().length < 5} onClick={() => void saveReschedule()}>Save</Button>
            </div>
          </div>
        </DialogContent>
      </Dialog>

      {/* Super Admin Settle Dialog */}
      <Dialog open={Boolean(settleAccount)} onOpenChange={(o) => !o && setSettleAccount(null)}>
        <DialogContent className="sm:max-w-sm">
          <DialogHeader>
            <DialogTitle>Manual Dropout / Fee Settlement</DialogTitle>
            <DialogDescription>
              Super Admin only. Pending balance ({settleAccount ? fmtMoney(settleAccount.outstanding) : ''}) will be recorded as settled/waived with audit history. All payments stay preserved.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-3">
            <Textarea placeholder={`Mandatory settlement reason (min ${FEE_REASON_MIN} chars)`} value={settleReason} onChange={(e) => setSettleReason(e.target.value)} />
            <div className="flex justify-end gap-2">
              <Button type="button" variant="outline" onClick={() => setSettleAccount(null)}>Cancel</Button>
              <Button type="button" variant="destructive" disabled={settleBusy || settleReason.trim().length < FEE_REASON_MIN} onClick={() => void confirmSettle()}>Confirm Settlement</Button>
            </div>
          </div>
        </DialogContent>
      </Dialog>

      {/* Reminder Dialog */}
      <Dialog open={remOpen} onOpenChange={setRemOpen}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Fee Follow-Up Reminder</DialogTitle>
            <DialogDescription>No automatic sending is enabled. Copy or open WhatsApp manually if needed.</DialogDescription>
          </DialogHeader>
          <div className="space-y-3">
            <div className="grid grid-cols-2 gap-2">
              <select aria-label="Reminder Channel" value={remChannel} onChange={(e) => setRemChannel(e.target.value as 'INTERNAL' | 'WHATSAPP_MANUAL')} className="min-h-10 rounded-md border border-input bg-background px-2 text-sm">
                <option value="WHATSAPP_MANUAL">WhatsApp (Manual)</option>
                <option value="INTERNAL">Internal Note</option>
              </select>
              <Input type="date" value={remDate} onChange={(e) => setRemDate(e.target.value)} />
            </div>
            <Textarea rows={4} value={remMsg} onChange={(e) => setRemMsg(e.target.value)} />
            {remChannel === 'WHATSAPP_MANUAL' && waPreview?.whatsappUrl && (
              <a href={waPreview.whatsappUrl} target="_blank" rel="noopener noreferrer" className="text-xs underline text-primary">
                Open WhatsApp Preview Link (Manual Send)
              </a>
            )}
            <div className="flex justify-end gap-2">
              <Button type="button" variant="outline" onClick={() => setRemOpen(false)}>Cancel</Button>
              <Button type="button" disabled={remBusy || remMsg.trim().length < 3} onClick={() => void saveReminder()}>Save Reminder</Button>
            </div>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  )
}
