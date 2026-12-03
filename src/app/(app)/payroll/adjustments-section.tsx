'use client'

import { useState, type FormEvent } from 'react'
import { useRouter } from 'next/navigation'
import { Card, CardContent } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from '@/components/ui/dialog'
import { toast } from '@/hooks/use-toast'
import { fmtMoney } from '@/lib/constants'
import { Loader2, Plus, Wallet } from 'lucide-react'

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

export interface AdjustmentRow {
  id: string
  companyId: string
  companyCode: string
  companyName: string
  employeeId: string
  employeeCode: string
  employeeName: string
  type: string
  amount: string
  reason: string
  status: string
  targetMonth: number
  targetYear: number
  appliedRun?: {
    id: string
    month: number
    year: number
    status: string
  } | null
}

export interface AdjustmentCompanyOption {
  id: string
  code: string
  name: string
}

export interface AdjustmentEmployeeOption {
  id: string
  employeeCode: string
  name: string
  companyIds: string[]
}

function statusText(s: string) {
  const map: Record<string, string> = {
    PENDING: 'text-amber-700 font-medium',
    APPLIED: 'text-emerald-700 font-medium',
    DROPPED: 'text-muted-foreground',
  }
  return <span className={`text-xs ${map[s] ?? 'text-muted-foreground'}`}>{s === 'DROPPED' ? 'CANCELLED' : s}</span>
}

export function PayrollAdjustmentsSection({
  adjustments,
  companies,
  employees,
}: {
  adjustments: AdjustmentRow[]
  companies: AdjustmentCompanyOption[]
  employees: AdjustmentEmployeeOption[]
}) {
  const router = useRouter()
  const now = new Date()
  const defaultCompanyId = companies[0]?.id ?? ''

  // Create dialog state
  const [createOpen, setCreateOpen] = useState(false)
  const [companyId, setCompanyId] = useState(defaultCompanyId)
  const [employeeId, setEmployeeId] = useState('')
  const [type, setType] = useState<'ADDITION' | 'DEDUCTION'>('ADDITION')
  const [amount, setAmount] = useState('')
  const [reason, setReason] = useState('')
  const [targetMonth, setTargetMonth] = useState(now.getMonth() + 1)
  const [targetYear, setTargetYear] = useState(now.getFullYear())
  const [createLoading, setCreateLoading] = useState(false)
  const [createError, setCreateError] = useState<string | null>(null)

  // Cancel dialog state
  const [cancelTarget, setCancelTarget] = useState<AdjustmentRow | null>(null)
  const [cancelReason, setCancelReason] = useState('')
  const [cancelLoading, setCancelLoading] = useState(false)
  const [cancelError, setCancelError] = useState<string | null>(null)

  const eligibleEmployees = employees.filter((e) => !companyId || e.companyIds.includes(companyId))

  function resetCreateForm() {
    setCompanyId(companies[0]?.id ?? '')
    setEmployeeId('')
    setType('ADDITION')
    setAmount('')
    setReason('')
    setTargetMonth(now.getMonth() + 1)
    setTargetYear(now.getFullYear())
    setCreateError(null)
  }

  async function handleCreate(e: FormEvent) {
    e.preventDefault()
    setCreateError(null)

    if (!companyId) {
      setCreateError('Company is required.')
      return
    }
    if (!employeeId) {
      setCreateError('Employee is required.')
      return
    }
    const cleanAmount = amount.trim()
    if (!/^\d+(\.\d{1,2})?$/.test(cleanAmount) || cleanAmount === '0' || cleanAmount === '0.0' || cleanAmount === '0.00') {
      setCreateError('Enter a positive amount with up to 2 decimal places.')
      return
    }
    if (reason.trim().length < 3) {
      setCreateError('Reason must be at least 3 characters.')
      return
    }

    setCreateLoading(true)
    try {
      const res = await fetch('/api/payroll/adjustments', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          companyId,
          employeeId,
          type,
          amount: cleanAmount,
          reason: reason.trim(),
          targetMonth,
          targetYear,
        }),
      })
      const json = await res.json()
      if (!res.ok) {
        const msg = json.error || 'Failed to create adjustment.'
        setCreateError(msg)
        toast({ title: 'Error', description: msg, variant: 'destructive' })
        return
      }
      toast({ title: 'Adjustment created', description: `${type} of ${fmtMoney(cleanAmount)} queued as PENDING.` })
      setCreateOpen(false)
      resetCreateForm()
      router.refresh()
    } catch {
      setCreateError('Network error creating adjustment.')
      toast({ title: 'Error', description: 'Network error creating adjustment.', variant: 'destructive' })
    } finally {
      setCreateLoading(false)
    }
  }

  async function handleCancel(e: FormEvent) {
    e.preventDefault()
    if (!cancelTarget) return
    setCancelError(null)

    if (cancelReason.trim().length < 3) {
      setCancelError('Cancellation reason must be at least 3 characters.')
      return
    }

    setCancelLoading(true)
    try {
      const res = await fetch(`/api/payroll/adjustments/${cancelTarget.id}`, {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ reason: cancelReason.trim() }),
      })
      const json = await res.json()
      if (!res.ok) {
        const msg = json.error || 'Failed to cancel adjustment.'
        setCancelError(msg)
        toast({ title: 'Error', description: msg, variant: 'destructive' })
        return
      }
      toast({ title: 'Adjustment cancelled' })
      setCancelTarget(null)
      setCancelReason('')
      router.refresh()
    } catch {
      setCancelError('Network error cancelling adjustment.')
      toast({ title: 'Error', description: 'Network error cancelling adjustment.', variant: 'destructive' })
    } finally {
      setCancelLoading(false)
    }
  }

  return (
    <section className="space-y-3" aria-label="Payroll Adjustments">
      <div className="flex items-center justify-between flex-wrap gap-2">
        <div>
          <h2 className="text-sm font-semibold text-foreground">Payroll Adjustments</h2>
          <p className="text-xs text-muted-foreground tabular-nums">
            {adjustments.length} record{adjustments.length === 1 ? '' : 's'} · PENDING items apply to the next eligible payroll run
          </p>
        </div>

        <Dialog
          open={createOpen}
          onOpenChange={(next) => {
            setCreateOpen(next)
            if (!next) resetCreateForm()
          }}
        >
          <DialogTrigger asChild>
            <Button type="button" variant="outline" size="sm" className="min-h-11">
              <Plus className="h-4 w-4 mr-1.5" /> Add Adjustment
            </Button>
          </DialogTrigger>
          <DialogContent className="sm:max-w-md max-h-[85vh] overflow-y-auto">
            <DialogHeader>
              <DialogTitle>Add Manual Payroll Adjustment</DialogTitle>
              <DialogDescription>
                Creates a PENDING adjustment that applies once to the next eligible payroll run for the selected employee and company.
              </DialogDescription>
            </DialogHeader>
            <form onSubmit={handleCreate} className="space-y-3">
              {createError && (
                <p
                  id="adj-create-error"
                  role="alert"
                  aria-live="polite"
                  className="text-xs text-destructive border border-destructive bg-destructive/10 rounded-md px-3 py-2"
                >
                  {createError}
                </p>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="space-y-1.5">
                  <Label htmlFor="adj-company">Company *</Label>
                  <select
                    id="adj-company"
                    name="companyId"
                    autoFocus
                    value={companyId}
                    onChange={(e) => {
                      setCompanyId(e.target.value)
                      setEmployeeId('')
                      if (createError) setCreateError(null)
                    }}
                    aria-invalid={Boolean(createError && !companyId)}
                    className="min-h-11 w-full rounded-md border border-input bg-background px-3 text-sm"
                  >
                    <option value="">Select company</option>
                    {companies.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.code} · {c.name}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="space-y-1.5">
                  <Label htmlFor="adj-employee">Employee *</Label>
                  <select
                    id="adj-employee"
                    name="employeeId"
                    value={employeeId}
                    onChange={(e) => {
                      setEmployeeId(e.target.value)
                      if (createError) setCreateError(null)
                    }}
                    aria-invalid={Boolean(createError && !employeeId)}
                    className="min-h-11 w-full rounded-md border border-input bg-background px-3 text-sm"
                  >
                    <option value="">Select employee</option>
                    {eligibleEmployees.map((emp) => (
                      <option key={emp.id} value={emp.id}>
                        {emp.employeeCode} · {emp.name}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="space-y-1.5">
                  <Label htmlFor="adj-type">Adjustment Type *</Label>
                  <select
                    id="adj-type"
                    name="type"
                    value={type}
                    onChange={(e) => setType(e.target.value === 'DEDUCTION' ? 'DEDUCTION' : 'ADDITION')}
                    className="min-h-11 w-full rounded-md border border-input bg-background px-3 text-sm"
                  >
                    <option value="ADDITION">ADDITION</option>
                    <option value="DEDUCTION">DEDUCTION</option>
                  </select>
                </div>

                <div className="space-y-1.5">
                  <Label htmlFor="adj-amount">Amount (₹) *</Label>
                  <Input
                    id="adj-amount"
                    name="amount"
                    type="number"
                    step="0.01"
                    min="0.01"
                    inputMode="decimal"
                    placeholder="e.g. 1500.00"
                    value={amount}
                    onChange={(e) => {
                      setAmount(e.target.value)
                      if (createError) setCreateError(null)
                    }}
                    aria-invalid={Boolean(createError)}
                    aria-describedby={createError ? 'adj-create-error' : undefined}
                    className="min-h-11 tabular-nums"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-1.5">
                  <Label htmlFor="adj-month">Target Month</Label>
                  <select
                    id="adj-month"
                    name="targetMonth"
                    value={targetMonth}
                    onChange={(e) => setTargetMonth(Number(e.target.value))}
                    className="min-h-11 w-full rounded-md border border-input bg-background px-3 text-sm"
                  >
                    {MONTHS.map((m, idx) => (
                      <option key={m} value={idx + 1}>
                        {m}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="space-y-1.5">
                  <Label htmlFor="adj-year">Target Year</Label>
                  <Input
                    id="adj-year"
                    name="targetYear"
                    type="number"
                    min={2000}
                    max={2100}
                    value={targetYear}
                    onChange={(e) => setTargetYear(Number(e.target.value))}
                    className="min-h-11 tabular-nums"
                  />
                </div>
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="adj-reason">Reason *</Label>
                <Input
                  id="adj-reason"
                  name="reason"
                  placeholder="e.g. Bonus / Advance recovery (min 3 chars)"
                  value={reason}
                  onChange={(e) => {
                    setReason(e.target.value)
                    if (createError) setCreateError(null)
                  }}
                  aria-invalid={Boolean(createError)}
                  aria-describedby={createError ? 'adj-create-error' : undefined}
                  className="min-h-11"
                />
              </div>

              <div className="flex gap-2 pt-1">
                <Button type="button" variant="outline" onClick={() => setCreateOpen(false)} className="min-h-11">
                  Cancel
                </Button>
                <Button
                  type="submit"
                  disabled={createLoading}
                  className="flex-1 bg-teal-700 hover:bg-teal-800 text-white min-h-11"
                >
                  {createLoading && <Loader2 className="h-4 w-4 animate-spin mr-2" />}
                  Create Adjustment
                </Button>
              </div>
            </form>
          </DialogContent>
        </Dialog>
      </div>

      <Card>
        <CardContent className="p-0">
          <div className="overflow-x-auto max-h-[70vh] overflow-y-auto">
            <table className="w-full text-sm">
              <thead className="sticky top-0 bg-muted/80 backdrop-blur z-10 text-left">
                <tr>
                  <th scope="col" className="p-3 font-medium">Staff Member</th>
                  <th scope="col" className="p-3 font-medium">Co.</th>
                  <th scope="col" className="p-3 font-medium">Type</th>
                  <th scope="col" className="p-3 font-medium text-right">Amount</th>
                  <th scope="col" className="p-3 font-medium">Target / Run</th>
                  <th scope="col" className="p-3 font-medium">Reason</th>
                  <th scope="col" className="p-3 font-medium">Status</th>
                  <th scope="col" className="p-3 font-medium text-right">Action</th>
                </tr>
              </thead>
              <tbody>
                {adjustments.map((adj) => (
                  <tr key={adj.id} className="border-t border-border hover:bg-muted/40">
                    <td className="p-3">
                      <div className="font-medium">{adj.employeeName}</div>
                      <div className="text-xs text-muted-foreground font-mono">{adj.employeeCode}</div>
                    </td>
                    <td className="p-3 font-mono text-xs">{adj.companyCode}</td>
                    <td className="p-3 text-xs font-medium">{adj.type}</td>
                    <td className="p-3 text-right font-medium tabular-nums">{fmtMoney(adj.amount)}</td>
                    <td className="p-3 text-xs whitespace-nowrap tabular-nums">
                      {MONTHS[adj.targetMonth - 1]} {adj.targetYear}
                      {adj.appliedRun ? (
                        <span className="text-muted-foreground">
                          {' '}· Run {MONTHS[adj.appliedRun.month - 1]} {adj.appliedRun.year} ({adj.appliedRun.status})
                        </span>
                      ) : null}
                    </td>
                    <td className="p-3 max-w-[240px] truncate text-xs" title={adj.reason}>
                      {adj.reason}
                    </td>
                    <td className="p-3">{statusText(adj.status)}</td>
                    <td className="p-3 text-right whitespace-nowrap">
                      {adj.status === 'PENDING' ? (
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          onClick={() => {
                            setCancelTarget(adj)
                            setCancelReason('')
                            setCancelError(null)
                          }}
                          className="min-h-11 px-3 text-xs text-destructive border-destructive/40 hover:bg-destructive/10"
                        >
                          Cancel
                        </Button>
                      ) : (
                        <span className="text-xs text-muted-foreground">-</span>
                      )}
                    </td>
                  </tr>
                ))}
                {!adjustments.length && (
                  <tr>
                    <td colSpan={8} className="p-8 text-center text-muted-foreground">
                      <Wallet className="h-7 w-7 mx-auto mb-2 opacity-40" />
                      No manual or late-punch adjustments recorded.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </CardContent>
      </Card>

      <Dialog
        open={Boolean(cancelTarget)}
        onOpenChange={(open) => {
          if (!open) {
            setCancelTarget(null)
            setCancelReason('')
            setCancelError(null)
          }
        }}
      >
        <DialogContent className="sm:max-w-sm">
          <DialogHeader>
            <DialogTitle>Cancel Adjustment</DialogTitle>
            <DialogDescription>
              Cancelling retains the record as CANCELLED in the ledger and prevents it from applying to future payroll runs.
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={handleCancel} className="space-y-3">
            {cancelError && (
              <p
                id="adj-cancel-error"
                role="alert"
                aria-live="polite"
                className="text-xs text-destructive border border-destructive bg-destructive/10 rounded-md px-3 py-2"
              >
                {cancelError}
              </p>
            )}
            <div className="space-y-1.5">
              <Label htmlFor="adj-cancel-reason">Cancellation Reason *</Label>
              <Input
                id="adj-cancel-reason"
                name="reason"
                autoFocus
                placeholder="Reason for cancellation (min 3 chars)"
                value={cancelReason}
                onChange={(e) => {
                  setCancelReason(e.target.value)
                  if (cancelError) setCancelError(null)
                }}
                aria-invalid={Boolean(cancelError)}
                aria-describedby={cancelError ? 'adj-cancel-error' : undefined}
                className="min-h-11"
              />
            </div>
            <div className="flex gap-2 pt-1">
              <Button
                type="button"
                variant="outline"
                onClick={() => setCancelTarget(null)}
                disabled={cancelLoading}
                className="min-h-11"
              >
                Keep
              </Button>
              <Button
                type="submit"
                variant="destructive"
                disabled={cancelLoading}
                className="flex-1 min-h-11"
              >
                {cancelLoading && <Loader2 className="h-4 w-4 animate-spin mr-2" />}
                Confirm Cancel
              </Button>
            </div>
          </form>
        </DialogContent>
      </Dialog>
    </section>
  )
}
