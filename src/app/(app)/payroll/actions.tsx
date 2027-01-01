'use client'

import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogTrigger } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { toast } from '@/hooks/use-toast'
import { PAYROLL_PAYMENT_MODES, PAYROLL_STATUS, type PayrollPaymentMode } from '@/lib/constants'
import { Loader2, Wallet, AlertTriangle } from 'lucide-react'
import Link from 'next/link'

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

function getRowPaymentReferenceMeta(mode: PayrollPaymentMode): { label: string; hint: string; placeholder: string } {
  if (mode === 'CASH') {
    return {
      label: 'Cash voucher no.',
      hint: 'Enter the signed cash disbursement voucher number.',
      placeholder: 'e.g. CV-2026-0042',
    }
  }
  if (mode === 'UPI') {
    return {
      label: 'UPI transaction id',
      hint: 'Enter the 12-digit UPI / NPCI transaction reference.',
      placeholder: 'e.g. 432198765432',
    }
  }
  return {
    label: 'Bank UTR / Cheque no.',
    hint: 'Enter the bank UTR, NEFT/RTGS/IMPS ref, or cheque number.',
    placeholder: 'e.g. HDFC261120001234',
  }
}

export function GeneratePayrollButton() {
  const router = useRouter()
  const [open, setOpen] = useState(false)
  const [loading, setLoading] = useState(false)
  const now = new Date()
  const [month, setMonth] = useState(now.getMonth() === 0 ? 12 : now.getMonth())
  const [year, setYear] = useState(now.getFullYear())
  const [error, setError] = useState<string | null>(null)

  const [skippedList, setSkippedList] = useState<
    Array<{ employeeId: string; employeeCode: string; employeeName: string; reason: string }>
  >([])

  async function generate(e?: React.FormEvent) {
    e?.preventDefault()
    setLoading(true)
    setError(null)
    setSkippedList([])
    try {
      const res = await fetch('/api/payroll', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ month, year }),
      })
      const json = await res.json()
      setLoading(false)
      if (!res.ok) {
        const msg = json.error || 'Failed to generate payroll'
        setError(msg)
        return toast({ title: 'Error', description: msg, variant: 'destructive' })
      }

      const skipped = Array.isArray(json.data?.skipped) ? json.data.skipped : []
      if (skipped.length > 0) {
        setSkippedList(skipped)
        toast({
          title: 'Payroll generated with warnings',
          description: `${json.data.created} payslips created, ${skipped.length} employees skipped.`,
          variant: 'destructive',
        })
      } else {
        toast({
          title: 'Payroll generated',
          description: `${json.data.created} payslips created.`,
        })
        setOpen(false)
      }
      router.refresh()
    } catch {
      setLoading(false)
      setError('Network error generating payroll')
      toast({ title: 'Error', description: 'Network error generating payroll', variant: 'destructive' })
    }
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(nextOpen) => {
        setOpen(nextOpen)
        setError(null)
        if (!nextOpen) setSkippedList([])
      }}
    >
      <DialogTrigger asChild>
        <Button type="button" className="min-h-11">
          <Wallet className="h-4 w-4 mr-1.5" /> Generate Payroll
        </Button>
      </DialogTrigger>
      <DialogContent className="sm:max-w-sm">
        <DialogHeader><DialogTitle>Generate Payroll Batch</DialogTitle></DialogHeader>
        <p className="text-xs text-muted-foreground">
          Creates a draft from attendance, leave and the company pay rule. Nothing is paid until a Super Admin marks the run PAID.
        </p>
        <form onSubmit={generate} className="space-y-3">
          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <Label htmlFor="gen-payroll-month">Month</Label>
              <select
                id="gen-payroll-month"
                name="month"
                autoFocus
                value={month}
                onChange={(e) => {
                  setMonth(Number(e.target.value))
                  if (error) setError(null)
                }}
                aria-invalid={Boolean(error)}
                aria-describedby={error ? 'generate-payroll-error' : undefined}
                className="min-h-11 w-full rounded-md border border-input bg-background px-2 text-sm"
              >
                {MONTHS.map((m, i) => <option key={m} value={i + 1}>{m}</option>)}
              </select>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="gen-payroll-year">Year</Label>
              <Input
                id="gen-payroll-year"
                name="year"
                type="number"
                value={year}
                onChange={(e) => {
                  setYear(Number(e.target.value))
                  if (error) setError(null)
                }}
                aria-invalid={Boolean(error)}
                aria-describedby={error ? 'generate-payroll-error' : undefined}
                className="min-h-11"
              />
            </div>
          </div>
          {error && (
            <p id="generate-payroll-error" role="alert" aria-live="polite" className="text-xs font-medium text-destructive">
              {error}
            </p>
          )}
          <div className="flex gap-2">
            <Button type="button" variant="outline" onClick={() => setOpen(false)} disabled={loading} className="min-h-11">
              Cancel
            </Button>
            <Button type="submit" disabled={loading} className="flex-1 min-h-11">
              {loading && <Loader2 className="h-4 w-4 animate-spin mr-2" />} Generate
            </Button>
          </div>
        </form>

        {skippedList.length > 0 && (
          <div className="mt-3 p-3 bg-card border border-border rounded-md text-xs space-y-2">
            <div className="font-semibold flex items-center gap-1.5 text-amber-700">
              <AlertTriangle className="h-4 w-4 shrink-0" />
              {skippedList.length} employee(s) skipped due to calculation errors:
            </div>
            <ul className="divide-y divide-border max-h-40 overflow-y-auto">
              {skippedList.map((s) => (
                <li key={s.employeeId} className="py-1.5 flex items-center justify-between gap-2">
                  <div className="truncate">
                    <span className="font-medium font-mono">{s.employeeCode}</span> ({s.employeeName}): {s.reason}
                  </div>
                  <Link
                    href={`/employees/${s.employeeId}`}
                    className="text-foreground underline font-medium shrink-0 min-h-11 inline-flex items-center"
                  >
                    Fix Profile
                  </Link>
                </li>
              ))}
            </ul>
            <p className="text-[11px] text-muted-foreground">Fix their statutory profile, then re-run payroll generation.</p>
          </div>
        )}
      </DialogContent>
    </Dialog>
  )
}

export function PayrollRowActions({
  id,
  status,
  basic,
  allowances,
  deductions,
  canFinalize = true,
  userEmail = '',
}: {
  id: string
  status: string
  basic: string | number
  allowances: string | number
  deductions: string | number
  canFinalize?: boolean
  userEmail?: string
}) {
  const router = useRouter()
  const [loading, setLoading] = useState(false)
  const [open, setOpen] = useState(false)
  const [confirmPaid, setConfirmPaid] = useState(false)
  const [paidPassword, setPaidPassword] = useState('')
  const [paidPaymentMode, setPaidPaymentMode] = useState<PayrollPaymentMode>('BANK_TRANSFER')
  const [paidPaymentReference, setPaidPaymentReference] = useState('')
  const [paidError, setPaidError] = useState<string | null>(null)
  const [rowError, setRowError] = useState<string | null>(null)
  const [form, setForm] = useState({ basic: String(basic), allowances: String(allowances), deductions: String(deductions) })

  function resetDialogState() {
    setConfirmPaid(false)
    setPaidPassword('')
    setPaidPaymentMode('BANK_TRANSFER')
    setPaidPaymentReference('')
    setPaidError(null)
    setRowError(null)
  }

  const isDraft = status === PAYROLL_STATUS.DRAFT

  async function save(nextStatus?: string, password?: string) {
    setLoading(true)
    setRowError(null)
    if (nextStatus === PAYROLL_STATUS.PAID) setPaidError(null)
    const includeAmounts = isDraft && !nextStatus
    const res = await fetch(`/api/payroll?id=${id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        ...(includeAmounts
          ? {
              basic: form.basic.trim(),
              allowances: form.allowances.trim(),
              deductions: form.deductions.trim(),
            }
          : {}),
        ...(nextStatus ? { status: nextStatus } : {}),
        ...(nextStatus === PAYROLL_STATUS.PAID
          ? {
              paymentMode: paidPaymentMode,
              paymentReference: paidPaymentReference.trim(),
              email: userEmail,
              password: password || '',
            }
          : {}),
      }),
    })
    const json = await res.json()
    setLoading(false)
    setPaidPassword('')
    if (!res.ok) {
      const msg = json.error || 'Update failed'
      if (nextStatus === 'PAID') {
        setPaidError(json.error || 'Finalization failed')
      } else {
        setRowError(msg)
      }
      return toast({ title: 'Error', description: msg, variant: 'destructive' })
    }
    toast({ title: nextStatus === 'PAID' ? 'Marked as paid' : 'Payslip updated' })
    resetDialogState()
    setOpen(false)
    router.refresh()
  }

  if (status === 'PAID') return <span className="text-xs text-muted-foreground">-</span>

  return (
    <Dialog
      open={open}
      onOpenChange={(nextOpen) => {
        setOpen(nextOpen)
        if (nextOpen) {
          setForm({ basic: String(basic), allowances: String(allowances), deductions: String(deductions) })
          setRowError(null)
        } else {
          resetDialogState()
        }
      }}
    >
      <DialogTrigger asChild>
        <Button type="button" size="sm" variant="outline" className="min-h-11">Edit / Pay</Button>
      </DialogTrigger>
      <DialogContent className="sm:max-w-xs">
        <DialogHeader><DialogTitle>{confirmPaid ? 'Confirm with password' : 'Update Payslip'}</DialogTitle></DialogHeader>
        {confirmPaid ? (
          <form
            onSubmit={(e) => {
              e.preventDefault()
              save('PAID', paidPassword)
            }}
            className="space-y-3"
          >
            {userEmail && <p className="text-xs text-muted-foreground">Signing as {userEmail}</p>}
            <div className="space-y-1.5">
              <Label htmlFor={`row-paid-mode-${id}`}>Payment mode</Label>
              <select
                id={`row-paid-mode-${id}`}
                name="paymentMode"
                value={paidPaymentMode}
                onChange={(e) => {
                  setPaidPaymentMode(e.target.value as PayrollPaymentMode)
                  if (paidError) setPaidError(null)
                }}
                className="flex h-11 w-full rounded-md border border-input bg-background px-3 py-2 text-sm ring-offset-background focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2"
              >
                {PAYROLL_PAYMENT_MODES.map((mode) => (
                  <option key={mode} value={mode}>
                    {mode}
                  </option>
                ))}
              </select>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor={`row-paid-ref-${id}`}>
                {getRowPaymentReferenceMeta(paidPaymentMode).label}
              </Label>
              <Input
                id={`row-paid-ref-${id}`}
                name="paymentReference"
                type="text"
                autoCorrect="off"
                autoCapitalize="none"
                spellCheck={false}
                required
                maxLength={120}
                value={paidPaymentReference}
                onChange={(e) => {
                  setPaidPaymentReference(e.target.value)
                  if (paidError) setPaidError(null)
                }}
                aria-describedby={`row-paid-ref-hint-${id}`}
                placeholder={getRowPaymentReferenceMeta(paidPaymentMode).placeholder}
                className="min-h-11"
              />
              <p id={`row-paid-ref-hint-${id}`} className="text-[11px] text-muted-foreground">
                {getRowPaymentReferenceMeta(paidPaymentMode).hint}
              </p>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor={`row-paid-pw-${id}`}>Password</Label>
              <Input
                id={`row-paid-pw-${id}`}
                name="password"
                type="password"
                autoComplete="current-password"
                autoFocus
                required
                value={paidPassword}
                onChange={(e) => {
                  setPaidPassword(e.target.value)
                  if (paidError) setPaidError(null)
                }}
                aria-invalid={Boolean(paidError)}
                aria-describedby={paidError ? `row-paid-err-${id}` : undefined}
                className="min-h-11"
              />
            </div>
            {paidError && (
              <p id={`row-paid-err-${id}`} role="alert" aria-live="polite" className="text-xs font-medium text-destructive">
                {paidError}
              </p>
            )}
            <div className="flex gap-2">
              <Button type="button" variant="outline" className="flex-1 min-h-11" disabled={loading} onClick={resetDialogState}>
                Back
              </Button>
              <Button type="submit" disabled={loading || !paidPassword || !paidPaymentMode || !paidPaymentReference.trim()} className="flex-1 bg-success text-success-foreground hover:bg-success/90 min-h-11">
                {loading && <Loader2 className="h-3.5 w-3.5 animate-spin mr-1" />}
                Confirm Paid
              </Button>
            </div>
          </form>
        ) : (
          <div className="space-y-3">
            {!isDraft && (
              <p className="text-xs text-muted-foreground">
                Amounts can only be edited while payroll is in {PAYROLL_STATUS.DRAFT} status.
              </p>
            )}
            {(['basic', 'allowances', 'deductions'] as const).map((f) => (
              <div key={f} className="space-y-1.5">
                <Label htmlFor={`row-${f}-${id}`} className="capitalize">{f}</Label>
                <Input
                  id={`row-${f}-${id}`}
                  name={f}
                  type="number"
                  autoFocus={isDraft && f === 'basic'}
                  disabled={!isDraft || loading}
                  value={form[f]}
                  onChange={(e) => setForm({ ...form, [f]: e.target.value })}
                  className="min-h-11"
                />
              </div>
            ))}
            {rowError && (
              <p role="alert" aria-live="polite" className="text-xs font-medium text-destructive">
                {rowError}
              </p>
            )}
            <div className="flex flex-wrap gap-2">
              <Button type="button" variant="outline" onClick={() => setOpen(false)} disabled={loading} className="min-h-11">
                Cancel
              </Button>
              {isDraft && (
                <Button type="button" onClick={() => save()} disabled={loading} variant="outline" className="flex-1 min-h-11">
                  {loading && <Loader2 className="h-3.5 w-3.5 animate-spin mr-1" />} Save
                </Button>
              )}
              {status === 'DRAFT' && (
                <Button type="button" onClick={() => save('LOCKED')} disabled={loading} className="flex-1 min-h-11">
                  {loading && <Loader2 className="h-3.5 w-3.5 animate-spin mr-1" />} Lock
                </Button>
              )}
              {status === 'LOCKED' && (
                <Button type="button" onClick={() => save('PROCESSED')} disabled={loading} className="flex-1 min-h-11">
                  {loading && <Loader2 className="h-3.5 w-3.5 animate-spin mr-1" />} Process
                </Button>
              )}
              {status === 'PROCESSED' && canFinalize && (
                <Button
                  type="button"
                  onClick={() => {
                    setPaidPassword('')
                    setPaidError(null)
                    setConfirmPaid(true)
                  }}
                  disabled={loading}
                  className="flex-1 min-h-11"
                >
                  Mark Paid
                </Button>
              )}
            </div>
          </div>
        )}
      </DialogContent>
    </Dialog>
  )
}
