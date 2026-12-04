'use client'

import { useState, type FormEvent } from 'react'
import { useRouter } from 'next/navigation'
import { Button } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'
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
  DialogTrigger,
} from '@/components/ui/dialog'
import { toast } from '@/hooks/use-toast'
import {
  FULL_AND_FINAL_CATEGORY_OPTIONS,
  FULL_AND_FINAL_LINE_TYPE_LABEL,
  fullAndFinalCategoryLabel,
  fullAndFinalLineTypeLabel,
} from '@/lib/settlement/labels'
import { directionForCategory } from '@/lib/settlement/line-items'
import type { FullAndFinalSerializedLineItem } from '@/lib/settlement/view'
import {
  FULL_AND_FINAL_LINE_TYPE,
  FULL_AND_FINAL_REASON_MIN,
  FULL_AND_FINAL_STATUS,
  fmtDate,
  fmtMoney,
  type FullAndFinalLineCategory,
  type FullAndFinalLineType,
} from '@/lib/constants'
import { Loader2, Lock, Plus, Trash2 } from 'lucide-react'

function isPositiveMoney(value: string): boolean {
  const clean = value.trim()
  if (!/^\d+(\.\d{1,2})?$/.test(clean)) return false
  return clean !== '0' && clean !== '0.0' && clean !== '0.00'
}

export function LineItemsSection({
  caseId,
  status,
  lineItems,
}: {
  caseId: string
  status: string
  lineItems: FullAndFinalSerializedLineItem[]
}) {
  const router = useRouter()
  const editable =
    status === FULL_AND_FINAL_STATUS.DRAFT || status === FULL_AND_FINAL_STATUS.PREPARED

  const [addOpen, setAddOpen] = useState(false)
  const [category, setCategory] = useState<FullAndFinalLineCategory>('LEAVE_ENCASHMENT')
  const [type, setType] = useState<FullAndFinalLineType>(FULL_AND_FINAL_LINE_TYPE.ADDITION)
  const [label, setLabel] = useState('')
  const [amount, setAmount] = useState('')
  const [reason, setReason] = useState('')
  const [addLoading, setAddLoading] = useState(false)
  const [addError, setAddError] = useState<string | null>(null)

  const [deleteTarget, setDeleteTarget] = useState<FullAndFinalSerializedLineItem | null>(null)
  const [deleteLoading, setDeleteLoading] = useState(false)
  const [deleteError, setDeleteError] = useState<string | null>(null)

  const pinnedDirection = directionForCategory(category)

  function resetAddForm() {
    setCategory('LEAVE_ENCASHMENT')
    setType(FULL_AND_FINAL_LINE_TYPE.ADDITION)
    setLabel('')
    setAmount('')
    setReason('')
    setAddError(null)
    setAddLoading(false)
  }

  function openAddDialog() {
    resetAddForm()
    setAddOpen(true)
  }

  function handleCategoryChange(next: FullAndFinalLineCategory) {
    setCategory(next)
    const pinned = directionForCategory(next)
    if (pinned) setType(pinned)
    if (addError) setAddError(null)
  }

  async function submitLineItem(event: FormEvent) {
    event.preventDefault()
    setAddError(null)

    if (label.trim().length < 3) {
      setAddError('Component label must be at least 3 characters.')
      return
    }
    if (!isPositiveMoney(amount)) {
      setAddError('Enter a positive amount with up to 2 decimal places.')
      return
    }
    if (reason.trim().length < FULL_AND_FINAL_REASON_MIN) {
      setAddError(`Reason must be at least ${FULL_AND_FINAL_REASON_MIN} characters.`)
      return
    }

    setAddLoading(true)
    try {
      const res = await fetch(`/api/payroll/settlement/${caseId}/line-items`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          type,
          category,
          label: label.trim(),
          amount: amount.trim(),
          reason: reason.trim(),
        }),
      })
      const json = (await res.json()) as { error?: string }
      if (!res.ok) {
        setAddError(json.error || 'The settlement component could not be saved.')
        return
      }
      setAddOpen(false)
      resetAddForm()
      toast({ title: 'Component added', description: 'Settlement totals were refreshed.' })
      router.refresh()
    } catch {
      setAddError('Network error while saving the component. Try again.')
    } finally {
      setAddLoading(false)
    }
  }

  async function deleteLineItem(event: FormEvent) {
    event.preventDefault()
    if (!deleteTarget) return
    setDeleteError(null)
    setDeleteLoading(true)
    try {
      const res = await fetch(
        `/api/payroll/settlement/${caseId}/line-items/${deleteTarget.id}`,
        { method: 'DELETE' }
      )
      const json = (await res.json()) as { error?: string }
      if (!res.ok) {
        setDeleteError(json.error || 'The component could not be removed.')
        return
      }
      setDeleteTarget(null)
      toast({ title: 'Component removed', description: 'Settlement totals were refreshed.' })
      router.refresh()
    } catch {
      setDeleteError('Network error while removing the component. Try again.')
    } finally {
      setDeleteLoading(false)
    }
  }

  const columnCount = editable ? 7 : 6

  return (
    <Card>
      <CardContent className="p-0">
        <div className="flex flex-wrap items-start justify-between gap-2 p-3 border-b border-border">
          <div>
            <h2 className="text-sm font-semibold">Manual settlement components</h2>
            <p className="text-xs text-muted-foreground">
              Leave encashment, gratuity, bonus, recoveries and other manual entries. Each entry
              needs an explicit direction and reason.
            </p>
          </div>
          {editable ? (
            <Dialog
              open={addOpen}
              onOpenChange={(next) => {
                setAddOpen(next)
                if (!next) resetAddForm()
              }}
            >
              <DialogTrigger asChild>
                <Button
                  type="button"
                  size="sm"
                  onClick={openAddDialog}
                  className="min-h-11 bg-teal-700 hover:bg-teal-800 text-white"
                >
                  <Plus className="h-4 w-4" aria-hidden="true" />
                  Add component
                </Button>
              </DialogTrigger>
              <DialogContent className="sm:max-w-md max-h-[85vh] overflow-y-auto">
                <DialogHeader>
                  <DialogTitle>Add manual settlement component</DialogTitle>
                  <DialogDescription>
                    This amount is entered by a Super Admin. It is never derived from a formula.
                  </DialogDescription>
                </DialogHeader>

                <form onSubmit={submitLineItem} className="space-y-3" noValidate>
                  {addError && (
                    <p
                      id="settlement-line-error"
                      role="alert"
                      aria-live="polite"
                      className="text-xs text-destructive border border-destructive bg-destructive/10 rounded-md px-3 py-2"
                    >
                      {addError}
                    </p>
                  )}

                  <div className="space-y-1.5">
                    <Label htmlFor="settlement-line-category">Component category *</Label>
                    <select
                      id="settlement-line-category"
                      name="category"
                      autoFocus
                      value={category}
                      onChange={(event) =>
                        handleCategoryChange(event.target.value as FullAndFinalLineCategory)
                      }
                      aria-invalid={Boolean(addError)}
                      aria-describedby={addError ? 'settlement-line-error' : undefined}
                      className="min-h-11 w-full rounded-md border border-input bg-background px-3 text-sm"
                    >
                      {FULL_AND_FINAL_CATEGORY_OPTIONS.map((option) => (
                        <option key={option.value} value={option.value}>
                          {option.label}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div className="space-y-1.5">
                    <Label htmlFor="settlement-line-type">Direction *</Label>
                    <select
                      id="settlement-line-type"
                      name="type"
                      value={type}
                      disabled={pinnedDirection !== null}
                      onChange={(event) =>
                        setType(event.target.value as FullAndFinalLineType)
                      }
                      aria-describedby="settlement-line-type-hint"
                      className="min-h-11 w-full rounded-md border border-input bg-background px-3 text-sm disabled:bg-muted/50"
                    >
                      <option value={FULL_AND_FINAL_LINE_TYPE.ADDITION}>
                        {FULL_AND_FINAL_LINE_TYPE_LABEL.ADDITION}
                      </option>
                      <option value={FULL_AND_FINAL_LINE_TYPE.DEDUCTION}>
                        {FULL_AND_FINAL_LINE_TYPE_LABEL.DEDUCTION}
                      </option>
                    </select>
                    <p id="settlement-line-type-hint" className="text-xs text-muted-foreground">
                      {pinnedDirection
                        ? `${fullAndFinalCategoryLabel(category)} is always ${
                            pinnedDirection === FULL_AND_FINAL_LINE_TYPE.ADDITION
                              ? 'an addition'
                              : 'a deduction'
                          }.`
                        : 'Other entries can be either an addition or a deduction.'}
                    </p>
                  </div>

                  <div className="space-y-1.5">
                    <Label htmlFor="settlement-line-label">Component label *</Label>
                    <Input
                      id="settlement-line-label"
                      name="label"
                      value={label}
                      onChange={(event) => {
                        setLabel(event.target.value)
                        if (addError) setAddError(null)
                      }}
                      placeholder="e.g. Unused earned leave"
                      maxLength={120}
                      aria-invalid={Boolean(addError)}
                      aria-describedby={addError ? 'settlement-line-error' : undefined}
                      className="min-h-11"
                    />
                  </div>

                  <div className="space-y-1.5">
                    <Label htmlFor="settlement-line-amount">Amount (₹) *</Label>
                    <Input
                      id="settlement-line-amount"
                      name="amount"
                      type="number"
                      step="0.01"
                      min="0.01"
                      inputMode="decimal"
                      value={amount}
                      onChange={(event) => {
                        setAmount(event.target.value)
                        if (addError) setAddError(null)
                      }}
                      placeholder="e.g. 12500.00"
                      aria-invalid={Boolean(addError)}
                      aria-describedby={addError ? 'settlement-line-error' : undefined}
                      className="min-h-11 tabular-nums"
                    />
                  </div>

                  <div className="space-y-1.5">
                    <Label htmlFor="settlement-line-reason">
                      Reason * (minimum {FULL_AND_FINAL_REASON_MIN} characters)
                    </Label>
                    <Textarea
                      id="settlement-line-reason"
                      name="reason"
                      value={reason}
                      onChange={(event) => {
                        setReason(event.target.value)
                        if (addError) setAddError(null)
                      }}
                      maxLength={1000}
                      aria-invalid={Boolean(addError)}
                      aria-describedby={addError ? 'settlement-line-error' : undefined}
                      placeholder="Explain why this amount is included in the settlement."
                      className="min-h-24"
                    />
                    <p className="text-[11px] text-muted-foreground tabular-nums">
                      {reason.trim().length} / {FULL_AND_FINAL_REASON_MIN} characters
                    </p>
                  </div>

                  <DialogFooter className="gap-2">
                    <Button
                      type="button"
                      variant="outline"
                      onClick={() => setAddOpen(false)}
                      disabled={addLoading}
                      className="min-h-11"
                    >
                      Cancel
                    </Button>
                    <Button
                      type="submit"
                      disabled={addLoading}
                      className="min-h-11 bg-teal-700 hover:bg-teal-800 text-white"
                    >
                      {addLoading && <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />}
                      Add component
                    </Button>
                  </DialogFooter>
                </form>
              </DialogContent>
            </Dialog>
          ) : (
            <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
              <Lock className="h-3.5 w-3.5" aria-hidden="true" />
              Financial components are locked after approval.
            </p>
          )}
        </div>

        <div className="overflow-x-auto max-h-[60vh] overflow-y-auto">
          <table className="w-full text-sm">
            <caption className="sr-only">Manual settlement components</caption>
            <thead className="sticky top-0 bg-muted/80 backdrop-blur z-10 text-left">
              <tr>
                <th scope="col" className="p-3 font-medium">Component</th>
                <th scope="col" className="p-3 font-medium">Direction</th>
                <th scope="col" className="p-3 font-medium text-right">Amount</th>
                <th scope="col" className="p-3 font-medium">Reason</th>
                <th scope="col" className="p-3 font-medium">Added by</th>
                <th scope="col" className="p-3 font-medium text-right">Added on</th>
                {editable && <th scope="col" className="p-3 font-medium text-right">Action</th>}
              </tr>
            </thead>
            <tbody>
              {lineItems.map((item) => (
                <tr key={item.id} className="border-t border-border hover:bg-muted/40">
                  <td className="p-3">
                    <div className="font-medium">{item.label}</div>
                    <div className="text-xs text-muted-foreground">
                      {fullAndFinalCategoryLabel(item.category)}
                    </div>
                  </td>
                  <td className="p-3 text-xs whitespace-nowrap">
                    {fullAndFinalLineTypeLabel(item.type)}
                  </td>
                  <td className="p-3 text-right font-medium tabular-nums">
                    {fmtMoney(item.amount)}
                  </td>
                  <td className="p-3 text-xs max-w-[260px] truncate" title={item.reason}>
                    {item.reason}
                  </td>
                  <td className="p-3 text-xs whitespace-nowrap">{item.createdBy?.name ?? '-'}</td>
                  <td className="p-3 text-right text-xs whitespace-nowrap tabular-nums">
                    {fmtDate(item.createdAt)}
                  </td>
                  {editable && (
                    <td className="p-3 text-right whitespace-nowrap">
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        onClick={() => {
                          setDeleteError(null)
                          setDeleteTarget(item)
                        }}
                        className="min-h-11 px-3 text-xs text-destructive border-destructive/40 hover:bg-destructive/10"
                      >
                        <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                        Remove
                      </Button>
                    </td>
                  )}
                </tr>
              ))}
              {lineItems.length === 0 && (
                <tr>
                  <td colSpan={columnCount} className="p-8 text-center text-muted-foreground">
                    <p className="text-sm font-medium">No manual components recorded</p>
                    <p className="text-xs mt-1">
                      No manual additions or deductions have been recorded for this case.
                    </p>
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </CardContent>

      <Dialog
        open={Boolean(deleteTarget)}
        onOpenChange={(next) => {
          if (!next) {
            setDeleteTarget(null)
            setDeleteError(null)
          }
        }}
      >
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Remove settlement component</DialogTitle>
            <DialogDescription>
              {deleteTarget
                ? `Remove ${deleteTarget.label} (${fullAndFinalLineTypeLabel(deleteTarget.type)}, ${fmtMoney(deleteTarget.amount)}) from this settlement? This changes the settlement totals.`
                : 'Remove this settlement component.'}
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={deleteLineItem} className="space-y-3">
            {deleteError && (
              <p role="alert" aria-live="polite" className="text-xs font-medium text-destructive">
                {deleteError}
              </p>
            )}
            <DialogFooter className="gap-2">
              <Button
                type="button"
                variant="outline"
                onClick={() => setDeleteTarget(null)}
                disabled={deleteLoading}
                className="min-h-11"
              >
                Keep
              </Button>
              <Button type="submit" variant="destructive" disabled={deleteLoading} className="min-h-11">
                {deleteLoading && <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />}
                Remove component
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </Card>
  )
}
