'use client'

import { useState } from 'react'
import { CalendarPlus, Loader2, Pencil, Trash2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Checkbox } from '@/components/ui/checkbox'
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
  SheetTrigger,
} from '@/components/ui/sheet'
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog'
import { toast } from '@/hooks/use-toast'
import type { AffectedLeaveRequest, CalendarHoliday } from './types'

const MONTH_NAMES = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December',
]

export function HolidayDrawer({
  companyId,
  year,
  month,
  holidays,
  canEdit,
  onChanged,
}: {
  companyId: string
  year: number
  month: number
  holidays: CalendarHoliday[]
  canEdit: boolean
  onChanged: () => void
}) {
  const [open, setOpen] = useState(false)
  const [name, setName] = useState('')
  const [date, setDate] = useState('')
  const [isOptional, setIsOptional] = useState(false)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [editing, setEditing] = useState<CalendarHoliday | null>(null)
  const [affected, setAffected] = useState<AffectedLeaveRequest[] | null>(null)
  const [pendingAction, setPendingAction] = useState<(() => void) | null>(null)

  const sorted = [...holidays].sort((a, b) => a.date.localeCompare(b.date))

  function resetForm() {
    setName('')
    setDate('')
    setIsOptional(false)
    setError(null)
    setEditing(null)
  }

  async function submit(acknowledgeAffected = false) {
    if (!date.trim() || !name.trim()) {
      setError('Date and holiday name are required.')
      return
    }
    setSaving(true)
    setError(null)
    try {
      const url = editing ? `/api/holidays/${editing.id}` : '/api/holidays'
      const method = editing ? 'PATCH' : 'POST'
      const res = await fetch(url, {
        method,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          companyId,
          date: date.trim(),
          name: name.trim(),
          isOptional,
          acknowledgeAffected,
        }),
      })
      const json = await res.json().catch(() => ({}))
      if (!res.ok) {
        const msg = json.error || 'Could not save the holiday.'
        const affectedRequests = json.affectedLeaveRequests as AffectedLeaveRequest[] | undefined
        if (res.status === 409 && Array.isArray(affectedRequests) && affectedRequests.length > 0) {
          setAffected(affectedRequests)
          setPendingAction(() => () => void submit(true))
          return
        }
        setError(msg)
        toast({ title: editing ? 'Could not update holiday' : 'Could not add holiday', description: msg, variant: 'destructive' })
        return
      }
      toast({ title: editing ? 'Holiday updated' : 'Holiday added' })
      resetForm()
      onChanged()
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Could not save the holiday.'
      setError(msg)
      toast({ title: 'Could not save holiday', description: msg, variant: 'destructive' })
    } finally {
      setSaving(false)
    }
  }

  async function remove(holiday: CalendarHoliday, acknowledgeAffected = false) {
    setSaving(true)
    try {
      const res = await fetch(`/api/holidays/${holiday.id}`, {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ acknowledgeAffected }),
      })
      const json = await res.json().catch(() => ({}))
      if (!res.ok) {
        const msg = json.error || 'Could not delete the holiday.'
        const affectedRequests = json.affectedLeaveRequests as AffectedLeaveRequest[] | undefined
        if (res.status === 409 && Array.isArray(affectedRequests) && affectedRequests.length > 0) {
          setAffected(affectedRequests)
          setPendingAction(() => () => void remove(holiday, true))
          return
        }
        toast({ title: 'Could not delete holiday', description: msg, variant: 'destructive' })
        return
      }
      toast({ title: 'Holiday deleted' })
      onChanged()
    } finally {
      setSaving(false)
    }
  }

  function startEdit(holiday: CalendarHoliday) {
    setEditing(holiday)
    setDate(holiday.date)
    setName(holiday.name)
    setIsOptional(holiday.isOptional)
    setError(null)
  }

  return (
    <>
      <Sheet open={open} onOpenChange={(next) => { setOpen(next); if (!next) resetForm() }}>
        <SheetTrigger asChild>
          <Button type="button" variant="outline" className="min-h-11">
            <CalendarPlus className="h-4 w-4 mr-1.5" /> Public holidays
          </Button>
        </SheetTrigger>
        <SheetContent side="right" className="w-full sm:max-w-md overflow-y-auto">
          <SheetHeader>
            <SheetTitle>Public holidays</SheetTitle>
            <SheetDescription>
              {MONTH_NAMES[month - 1]} {year} · holidays are deducted from leave only when they fall between leave days.
            </SheetDescription>
          </SheetHeader>

          <div className="px-4 space-y-4">
            <ul className="divide-y divide-border border border-border rounded-lg overflow-hidden">
              {sorted.length === 0 && (
                <li className="p-4 text-sm text-muted-foreground">No public holidays in this month.</li>
              )}
              {sorted.map((holiday) => (
                <li key={holiday.id} className="p-3 flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <p className="text-sm font-medium">{holiday.name}</p>
                    <p className="text-xs text-muted-foreground tabular-nums">
                      {holiday.date}
                      {holiday.isOptional ? ' · optional' : ''}
                    </p>
                  </div>
                  {canEdit && (
                    <div className="flex items-center gap-1">
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon"
                        aria-label={`Edit ${holiday.name}`}
                        className="min-h-11 min-w-11"
                        onClick={() => startEdit(holiday)}
                      >
                        <Pencil className="h-3.5 w-3.5" />
                      </Button>
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon"
                        aria-label={`Delete ${holiday.name}`}
                        className="min-h-11 min-w-11"
                        onClick={() => void remove(holiday)}
                      >
                        <Trash2 className="h-3.5 w-3.5 text-destructive" />
                      </Button>
                    </div>
                  )}
                </li>
              ))}
            </ul>

            {canEdit && (
              <form
                className="space-y-3 border border-border rounded-lg p-3"
                onSubmit={(event) => {
                  event.preventDefault()
                  void submit()
                }}
              >
                <p className="text-sm font-semibold">{editing ? 'Edit holiday' : 'Add holiday'}</p>
                {error && (
                  <p role="alert" aria-live="polite" className="text-xs text-destructive">
                    {error}
                  </p>
                )}
                <div className="space-y-1.5">
                  <Label htmlFor="holiday-drawer-date">Date</Label>
                  <Input
                    id="holiday-drawer-date"
                    type="date"
                    value={date}
                    onChange={(event) => setDate(event.target.value)}
                    className="min-h-11"
                  />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="holiday-drawer-name">Holiday name</Label>
                  <Input
                    id="holiday-drawer-name"
                    value={name}
                    onChange={(event) => setName(event.target.value)}
                    placeholder="Diwali"
                    className="min-h-11"
                  />
                </div>
                <div className="flex items-center gap-2 min-h-11">
                  <Checkbox
                    id="holiday-drawer-optional"
                    checked={isOptional}
                    onCheckedChange={(checked) => setIsOptional(checked === true)}
                  />
                  <Label htmlFor="holiday-drawer-optional" className="text-sm font-normal cursor-pointer">
                    Optional holiday
                  </Label>
                </div>
                <div className="flex gap-2">
                  {editing && (
                    <Button type="button" variant="outline" className="min-h-11" onClick={resetForm}>
                      Cancel
                    </Button>
                  )}
                  <Button type="submit" disabled={saving} className="flex-1 min-h-11">
                    {saving && <Loader2 className="h-4 w-4 animate-spin mr-2" />}
                    {editing ? 'Save changes' : 'Add holiday'}
                  </Button>
                </div>
              </form>
            )}
          </div>
        </SheetContent>
      </Sheet>

      <AlertDialog open={affected !== null} onOpenChange={(next) => !next && setAffected(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>This holiday affects existing leave</AlertDialogTitle>
            <AlertDialogDescription asChild>
              <div className="space-y-2 text-sm text-muted-foreground">
                <p>{affected?.length ?? 0} leave request(s) cover the selected date. Review them before changing the holiday.</p>
                <ul className="max-h-48 overflow-y-auto space-y-1 text-xs">
                  {(affected ?? []).map((request) => (
                    <li key={request.id} className="border border-border rounded-md px-2 py-1">
                      <span className="font-medium text-foreground">{request.employeeName}</span>{' '}
                      <span className="font-mono">{request.employeeCode}</span> · {request.startDate} to {request.endDate} ·{' '}
                      {request.deductibleDays} day(s) · {request.status}
                    </li>
                  ))}
                </ul>
              </div>
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel className="min-h-11">Close</AlertDialogCancel>
            <AlertDialogAction
              className="min-h-11"
              disabled={saving}
              onClick={(event) => {
                event.preventDefault()
                const action = pendingAction
                setAffected(null)
                setPendingAction(null)
                if (action) action()
              }}
            >
              {saving && <Loader2 className="h-4 w-4 animate-spin mr-2" />} Apply anyway
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  )
}
