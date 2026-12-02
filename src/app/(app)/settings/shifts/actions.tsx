'use client'

import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogTrigger } from '@/components/ui/dialog'
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from '@/components/ui/alert-dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Checkbox } from '@/components/ui/checkbox'
import { toast } from '@/hooks/use-toast'
import { Loader2, Plus, Pencil, Trash2, UserPlus } from 'lucide-react'
import { canDeleteShift, todayInKolkata } from '@/lib/shifts/format'

export interface CompanyOption {
  id: string
  code: string
  name: string
}

export interface EditableShift {
  id: string
  name: string
  startTime: string
  endTime: string
  breakMinutes: number
  graceMinutes: number
  isDefault: boolean
  weekoffMultiplier: string | number
}

interface ShiftFormState {
  companyId: string
  name: string
  startTime: string
  endTime: string
  breakMinutes: string
  graceMinutes: string
  weekoffMultiplier: string
  isDefault: boolean
}

function validateShiftFields(
  form: ShiftFormState,
  requireCompany: boolean
): { error: string } | { payload: {
  companyId: string
  name: string
  startTime: string
  endTime: string
  breakMinutes: number
  graceMinutes: number
  isDefault: boolean
  weekoffMultiplier: number
} } {
  if (requireCompany && !form.companyId) {
    return { error: 'Please select a company.' }
  }
  const trimmedName = form.name.trim()
  if (!trimmedName) {
    return { error: 'Shift name is required.' }
  }
  if (!form.startTime || !form.endTime) {
    return { error: 'Start time and end time are required.' }
  }
  // endTime earlier than startTime is a valid overnight shift, not an error - do not block it.
  if (form.startTime === form.endTime) {
    return { error: 'Start time and end time cannot be the same.' }
  }

  const breakMinutes = Number(form.breakMinutes)
  const graceMinutes = Number(form.graceMinutes)
  if (!Number.isFinite(breakMinutes) || breakMinutes < 0 || !Number.isInteger(breakMinutes)) {
    return { error: 'Break minutes must be 0 or more.' }
  }
  if (!Number.isFinite(graceMinutes) || graceMinutes < 0 || !Number.isInteger(graceMinutes)) {
    return { error: 'Grace period minutes must be 0 or more.' }
  }

  const weekoffMultiplier = Number(form.weekoffMultiplier)
  if (!Number.isFinite(weekoffMultiplier) || weekoffMultiplier < 1 || weekoffMultiplier > 10) {
    return { error: 'Week-off pay multiplier must be between 1 and 10.' }
  }

  return {
    payload: {
      companyId: form.companyId,
      name: trimmedName,
      startTime: form.startTime,
      endTime: form.endTime,
      breakMinutes,
      graceMinutes,
      isDefault: form.isDefault,
      weekoffMultiplier,
    },
  }
}

export function NewShiftButton({ companies }: { companies: CompanyOption[] }) {
  const router = useRouter()
  const singleCompanyId = companies.length === 1 ? companies[0].id : ''
  const [open, setOpen] = useState(false)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [form, setForm] = useState<ShiftFormState>({
    companyId: singleCompanyId,
    name: '',
    startTime: '09:30',
    endTime: '18:30',
    breakMinutes: '60',
    graceMinutes: '15',
    weekoffMultiplier: '2',
    isDefault: false,
  })

  function resetForm() {
    setForm({
      companyId: singleCompanyId,
      name: '',
      startTime: '09:30',
      endTime: '18:30',
      breakMinutes: '60',
      graceMinutes: '15',
      weekoffMultiplier: '2',
      isDefault: false,
    })
  }

  function handleOpenChange(nextOpen: boolean) {
    setOpen(nextOpen)
    setError('')
    if (!nextOpen) {
      resetForm()
    }
  }

  async function submit() {
    setError('')
    const validated = validateShiftFields(
      { ...form, companyId: form.companyId || singleCompanyId },
      true
    )
    if ('error' in validated) {
      setError(validated.error)
      return toast({ title: 'Check shift details', description: validated.error, variant: 'destructive' })
    }

    setLoading(true)
    try {
      const res = await fetch('/api/shifts', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(validated.payload),
      })
      const json = await res.json().catch(() => ({}))
      if (!res.ok) {
        const msg = json.error || 'Something went wrong.'
        setError(msg)
        return toast({
          title: 'Could not create shift',
          description: msg,
          variant: 'destructive',
        })
      }
      toast({ title: 'Shift created' })
      setOpen(false)
      resetForm()
      router.refresh()
    } finally {
      setLoading(false)
    }
  }

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogTrigger asChild>
        <Button type="button" className="bg-teal-700 hover:bg-teal-800 text-white min-h-11" disabled={companies.length === 0}>
          <Plus className="h-4 w-4 mr-1.5" /> New Shift
        </Button>
      </DialogTrigger>
      <DialogContent className="sm:max-w-md max-h-[85vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>New Shift</DialogTitle>
        </DialogHeader>
        <form
          onSubmit={(e) => {
            e.preventDefault()
            void submit()
          }}
          className="space-y-3"
        >
          {error && (
            <p role="alert" aria-live="polite" className="text-sm text-destructive">
              {error}
            </p>
          )}
          {companies.length > 1 && (
            <div className="space-y-1.5">
              <Label htmlFor="new-shift-company">Company *</Label>
              <Select name="companyId" value={form.companyId} onValueChange={(v) => setForm({ ...form, companyId: v })}>
                <SelectTrigger id="new-shift-company" className="min-h-11 w-full">
                  <SelectValue placeholder="Select a company" />
                </SelectTrigger>
                <SelectContent>
                  {companies.map((c) => (
                    <SelectItem key={c.id} value={c.id}>
                      {c.code} · {c.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          )}

          <div className="space-y-1.5">
            <Label htmlFor="new-shift-name">Shift name *</Label>
            <Input
              id="new-shift-name"
              name="name"
              autoFocus
              value={form.name}
              onChange={(e) => setForm({ ...form, name: e.target.value })}
              placeholder="General Shift"
              className="min-h-11"
            />
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <Label htmlFor="new-shift-start">Start time *</Label>
              <Input
                id="new-shift-start"
                name="startTime"
                type="time"
                step={60}
                value={form.startTime}
                onChange={(e) => setForm({ ...form, startTime: e.target.value })}
                className="min-h-11"
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="new-shift-end">End time *</Label>
              <Input
                id="new-shift-end"
                name="endTime"
                type="time"
                step={60}
                value={form.endTime}
                onChange={(e) => setForm({ ...form, endTime: e.target.value })}
                className="min-h-11"
              />
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <Label htmlFor="new-shift-break">Break (minutes)</Label>
              <Input
                id="new-shift-break"
                name="breakMinutes"
                type="number"
                min={0}
                value={form.breakMinutes}
                onChange={(e) => setForm({ ...form, breakMinutes: e.target.value })}
                className="min-h-11"
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="new-shift-grace">Grace period (minutes)</Label>
              <Input
                id="new-shift-grace"
                name="graceMinutes"
                type="number"
                min={0}
                value={form.graceMinutes}
                onChange={(e) => setForm({ ...form, graceMinutes: e.target.value })}
                className="min-h-11"
              />
            </div>
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="new-shift-multiplier">Week-off pay multiplier</Label>
            <Input
              id="new-shift-multiplier"
              name="weekoffMultiplier"
              type="number"
              min={1}
              max={10}
              step={0.25}
              value={form.weekoffMultiplier}
              onChange={(e) => setForm({ ...form, weekoffMultiplier: e.target.value })}
              className="min-h-11"
            />
          </div>

          <div className="flex items-center space-x-2 min-h-11">
            <Checkbox
              id="new-shift-default"
              name="isDefault"
              checked={form.isDefault}
              onCheckedChange={(checked) => setForm({ ...form, isDefault: checked === true })}
            />
            <Label htmlFor="new-shift-default" className="text-sm font-normal cursor-pointer">
              Make this the default shift for this company
            </Label>
          </div>

          <div className="flex gap-2 pt-1">
            <Button type="button" variant="outline" onClick={() => handleOpenChange(false)} disabled={loading} className="min-h-11">
              Cancel
            </Button>
            <Button type="submit" disabled={loading} className="flex-1 bg-teal-700 hover:bg-teal-800 text-white min-h-11">
              {loading && <Loader2 className="h-4 w-4 animate-spin mr-2" />} Create Shift
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  )
}

export function EditShiftButton({
  shift,
  companyLabel,
}: {
  shift: EditableShift
  companyLabel?: string
}) {
  const router = useRouter()
  const [open, setOpen] = useState(false)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [form, setForm] = useState<ShiftFormState>({
    companyId: '',
    name: shift.name,
    startTime: shift.startTime,
    endTime: shift.endTime,
    breakMinutes: String(shift.breakMinutes),
    graceMinutes: String(shift.graceMinutes),
    weekoffMultiplier: String(shift.weekoffMultiplier),
    isDefault: shift.isDefault,
  })

  function handleOpenChange(nextOpen: boolean) {
    setOpen(nextOpen)
    setError('')
    if (nextOpen) {
      setForm({
        companyId: '',
        name: shift.name,
        startTime: shift.startTime,
        endTime: shift.endTime,
        breakMinutes: String(shift.breakMinutes),
        graceMinutes: String(shift.graceMinutes),
        weekoffMultiplier: String(shift.weekoffMultiplier),
        isDefault: shift.isDefault,
      })
    }
  }

  async function submit() {
    setError('')
    const validated = validateShiftFields(form, false)
    if ('error' in validated) {
      setError(validated.error)
      return toast({ title: 'Check shift details', description: validated.error, variant: 'destructive' })
    }

    const { companyId: _ignoredCompanyId, ...updatePayload } = validated.payload
    setLoading(true)
    try {
      const res = await fetch(`/api/shifts/${shift.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(updatePayload),
      })
      const json = await res.json().catch(() => ({}))
      if (!res.ok) {
        const msg = json.error || 'Something went wrong.'
        setError(msg)
        return toast({
          title: 'Could not update shift',
          description: msg,
          variant: 'destructive',
        })
      }
      toast({ title: 'Shift updated' })
      setOpen(false)
      router.refresh()
    } finally {
      setLoading(false)
    }
  }

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogTrigger asChild>
        <Button type="button" variant="ghost" size="icon" aria-label={`Edit ${shift.name}`} className="min-h-11 min-w-11">
          <Pencil className="h-3.5 w-3.5" />
        </Button>
      </DialogTrigger>
      <DialogContent className="sm:max-w-md max-h-[85vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Edit Shift</DialogTitle>
        </DialogHeader>
        <form
          onSubmit={(e) => {
            e.preventDefault()
            void submit()
          }}
          className="space-y-3"
        >
          {error && (
            <p role="alert" aria-live="polite" className="text-sm text-destructive">
              {error}
            </p>
          )}
          {companyLabel && (
            <div className="space-y-1.5">
              <Label htmlFor={`edit-shift-company-${shift.id}`}>Company</Label>
              <Input
                id={`edit-shift-company-${shift.id}`}
                name="company"
                value={companyLabel}
                disabled
                readOnly
                className="min-h-11"
              />
            </div>
          )}

          <div className="space-y-1.5">
            <Label htmlFor={`edit-shift-name-${shift.id}`}>Shift name *</Label>
            <Input
              id={`edit-shift-name-${shift.id}`}
              name="name"
              autoFocus
              value={form.name}
              onChange={(e) => setForm({ ...form, name: e.target.value })}
              placeholder="General Shift"
              className="min-h-11"
            />
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <Label htmlFor={`edit-shift-start-${shift.id}`}>Start time *</Label>
              <Input
                id={`edit-shift-start-${shift.id}`}
                name="startTime"
                type="time"
                step={60}
                value={form.startTime}
                onChange={(e) => setForm({ ...form, startTime: e.target.value })}
                className="min-h-11"
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor={`edit-shift-end-${shift.id}`}>End time *</Label>
              <Input
                id={`edit-shift-end-${shift.id}`}
                name="endTime"
                type="time"
                step={60}
                value={form.endTime}
                onChange={(e) => setForm({ ...form, endTime: e.target.value })}
                className="min-h-11"
              />
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <Label htmlFor={`edit-shift-break-${shift.id}`}>Break (minutes)</Label>
              <Input
                id={`edit-shift-break-${shift.id}`}
                name="breakMinutes"
                type="number"
                min={0}
                value={form.breakMinutes}
                onChange={(e) => setForm({ ...form, breakMinutes: e.target.value })}
                className="min-h-11"
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor={`edit-shift-grace-${shift.id}`}>Grace period (minutes)</Label>
              <Input
                id={`edit-shift-grace-${shift.id}`}
                name="graceMinutes"
                type="number"
                min={0}
                value={form.graceMinutes}
                onChange={(e) => setForm({ ...form, graceMinutes: e.target.value })}
                className="min-h-11"
              />
            </div>
          </div>

          <div className="space-y-1.5">
            <Label htmlFor={`edit-shift-multiplier-${shift.id}`}>Week-off pay multiplier</Label>
            <Input
              id={`edit-shift-multiplier-${shift.id}`}
              name="weekoffMultiplier"
              type="number"
              min={1}
              max={10}
              step={0.25}
              value={form.weekoffMultiplier}
              onChange={(e) => setForm({ ...form, weekoffMultiplier: e.target.value })}
              className="min-h-11"
            />
          </div>

          <div className="flex items-center space-x-2 min-h-11">
            <Checkbox
              id={`edit-shift-default-${shift.id}`}
              name="isDefault"
              checked={form.isDefault}
              onCheckedChange={(checked) => setForm({ ...form, isDefault: checked === true })}
            />
            <Label htmlFor={`edit-shift-default-${shift.id}`} className="text-sm font-normal cursor-pointer">
              Make this the default shift for this company
            </Label>
          </div>

          <div className="flex gap-2 pt-1">
            <Button type="button" variant="outline" onClick={() => handleOpenChange(false)} disabled={loading} className="min-h-11">
              Cancel
            </Button>
            <Button type="submit" disabled={loading} className="flex-1 bg-teal-700 hover:bg-teal-800 text-white min-h-11">
              {loading && <Loader2 className="h-4 w-4 animate-spin mr-2" />} Save Changes
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  )
}

export function DeleteShiftButton({
  shift,
}: {
  shift: { id: string; name: string; _count: { assignments: number } }
}) {
  const router = useRouter()
  const [open, setOpen] = useState(false)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const assignmentCount = shift._count.assignments
  const deletable = canDeleteShift(assignmentCount)

  async function onDelete() {
    if (!deletable) return
    setError('')
    setLoading(true)
    try {
      const res = await fetch(`/api/shifts/${shift.id}`, {
        method: 'DELETE',
      })
      const json = await res.json().catch(() => ({}))
      if (!res.ok) {
        const msg = json.error || 'Something went wrong.'
        setError(msg)
        return toast({
          title: 'Could not delete shift',
          description: msg,
          variant: 'destructive',
        })
      }
      toast({ title: 'Shift deleted' })
      setOpen(false)
      router.refresh()
    } finally {
      setLoading(false)
    }
  }

  return (
    <AlertDialog
      open={open}
      onOpenChange={(nextOpen) => {
        setOpen(nextOpen)
        setError('')
      }}
    >
      <AlertDialogTrigger asChild>
        <Button type="button" variant="ghost" size="icon" aria-label={`Delete ${shift.name}`} className="min-h-11 min-w-11">
          <Trash2 className="h-3.5 w-3.5 text-destructive" />
        </Button>
      </AlertDialogTrigger>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>Delete &ldquo;{shift.name}&rdquo;?</AlertDialogTitle>
          <AlertDialogDescription asChild>
            <div className="space-y-2 text-sm text-muted-foreground">
              <p>Are you sure you want to delete this shift? This cannot be undone.</p>
              {!deletable && (
                <p className="font-medium text-destructive">
                  This shift is assigned to {assignmentCount} employee(s). It cannot be deleted until they are moved to another shift.
                </p>
              )}
              {error && (
                <p role="alert" aria-live="polite" className="font-medium text-destructive">
                  {error}
                </p>
              )}
            </div>
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel disabled={loading} className="min-h-11">Cancel</AlertDialogCancel>
          <AlertDialogAction
            onClick={(e) => {
              e.preventDefault()
              void onDelete()
            }}
            disabled={!deletable || loading}
            className="bg-destructive text-destructive-foreground hover:bg-destructive/90 min-h-11"
          >
            {loading && <Loader2 className="h-4 w-4 animate-spin mr-2" />} Delete Shift
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}

export interface AssignableEmployee {
  id: string
  name: string
  code: string
  companyCode: string
}

export function AssignShiftButton({
  shift,
  employees,
}: {
  shift: { id: string; name: string }
  employees: AssignableEmployee[]
}) {
  const router = useRouter()
  const [open, setOpen] = useState(false)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [search, setSearch] = useState('')
  const [selectedIds, setSelectedIds] = useState<string[]>([])
  const [effectiveFrom, setEffectiveFrom] = useState(() => todayInKolkata())
  const [replaceOpenAssignment, setReplaceOpenAssignment] = useState(true)
  const [skippedEntries, setSkippedEntries] = useState<Array<{ employeeId: string; reason: string }>>([])

  const q = search.trim().toLowerCase()
  const visibleEmployees = q
    ? employees.filter(
        (e) => e.name.toLowerCase().includes(q) || e.code.toLowerCase().includes(q)
      )
    : employees

  function toggleEmployee(id: string) {
    setSelectedIds((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]
    )
  }

  function selectAllShown() {
    const shownIds = visibleEmployees.map((e) => e.id)
    setSelectedIds((prev) => Array.from(new Set([...prev, ...shownIds])))
  }

  function clearSelection() {
    setSelectedIds([])
  }

  async function submit() {
    if (selectedIds.length === 0) return
    setError('')
    if (!effectiveFrom) {
      const msg = 'Effective from date is required.'
      setError(msg)
      return toast({ title: 'Check details', description: msg, variant: 'destructive' })
    }

    setLoading(true)
    setSkippedEntries([])
    try {
      const res = await fetch('/api/shift-assignments', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          shiftId: shift.id,
          employeeIds: selectedIds,
          effectiveFrom,
          replaceOpenAssignment,
        }),
      })
      const json = await res.json().catch(() => ({}))
      if (!res.ok) {
        const msg = json.error || 'Something went wrong.'
        setError(msg)
        return toast({
          title: 'Could not assign shift',
          description: msg,
          variant: 'destructive',
        })
      }

      const assignedCount = Number(json.data?.assigned ?? 0)
      const skipped: Array<{ employeeId: string; reason: string }> = Array.isArray(json.data?.skipped)
        ? json.data.skipped
        : []

      const baseMsg = `Shift assigned to ${assignedCount} employee(s).`
      const fullMsg = skipped.length > 0 ? `${baseMsg} ${skipped.length} employee(s) were skipped.` : baseMsg
      toast({ title: 'Shift assignment complete', description: fullMsg })

      router.refresh()
      if (skipped.length > 0) {
        setSkippedEntries(skipped)
        setSelectedIds([])
      } else {
        setOpen(false)
        setSelectedIds([])
        setSearch('')
      }
    } finally {
      setLoading(false)
    }
  }

  const employeeNameById = new Map(employees.map((e) => [e.id, `${e.name} (${e.code})`]))

  function handleOpenChange(nextOpen: boolean) {
    setOpen(nextOpen)
    setError('')
    if (!nextOpen) {
      setSkippedEntries([])
    }
  }

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogTrigger asChild>
        <Button type="button" variant="outline" size="sm" aria-label={`Assign ${shift.name}`} className="min-h-11">
          <UserPlus className="h-3.5 w-3.5 mr-1" /> Assign
        </Button>
      </DialogTrigger>
      <DialogContent className="sm:max-w-md max-h-[85vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Assign &ldquo;{shift.name}&rdquo;</DialogTitle>
        </DialogHeader>
        <form
          onSubmit={(e) => {
            e.preventDefault()
            void submit()
          }}
          className="space-y-3"
        >
          {error && (
            <p role="alert" aria-live="polite" className="text-sm text-destructive">
              {error}
            </p>
          )}
          <div className="space-y-1.5">
            <Label htmlFor={`assign-search-${shift.id}`}>Search employees</Label>
            <Input
              id={`assign-search-${shift.id}`}
              name="search"
              autoFocus
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search by name or employee code"
              className="min-h-11"
            />
          </div>

          <div className="flex items-center justify-between gap-2 text-xs">
            <span className="text-muted-foreground">{selectedIds.length} selected</span>
            <div className="flex items-center gap-2">
              <Button type="button" variant="ghost" size="sm" onClick={selectAllShown} disabled={visibleEmployees.length === 0} className="min-h-11">
                Select all shown
              </Button>
              <Button type="button" variant="ghost" size="sm" onClick={clearSelection} disabled={selectedIds.length === 0} className="min-h-11">
                Clear
              </Button>
            </div>
          </div>

          <div className="max-h-56 overflow-y-auto rounded-md border divide-y">
            {visibleEmployees.map((emp) => {
              const checked = selectedIds.includes(emp.id)
              return (
                <label
                  key={emp.id}
                  htmlFor={`assign-emp-${shift.id}-${emp.id}`}
                  className="flex items-center justify-between gap-2 p-2.5 min-h-11 text-sm cursor-pointer hover:bg-muted/40"
                >
                  <span className="flex items-center gap-2.5 min-w-0">
                    <Checkbox
                      id={`assign-emp-${shift.id}-${emp.id}`}
                      name={`employee-${emp.id}`}
                      checked={checked}
                      onCheckedChange={() => toggleEmployee(emp.id)}
                    />
                    <span className="truncate font-medium">{emp.name}</span>
                  </span>
                  <span className="text-xs text-muted-foreground whitespace-nowrap">
                    <span className="font-mono">{emp.code}</span> · {emp.companyCode}
                  </span>
                </label>
              )
            })}
            {visibleEmployees.length === 0 && (
              <div className="p-4 text-center text-xs text-muted-foreground">
                No matching employees.
              </div>
            )}
          </div>

          <div className="space-y-1.5">
            <Label htmlFor={`assign-effective-${shift.id}`}>Effective from *</Label>
            <Input
              id={`assign-effective-${shift.id}`}
              name="effectiveFrom"
              type="date"
              value={effectiveFrom}
              onChange={(e) => setEffectiveFrom(e.target.value)}
              className="min-h-11"
            />
          </div>

          <div className="space-y-1">
            <div className="flex items-center space-x-2 min-h-11">
              <Checkbox
                id={`assign-replace-${shift.id}`}
                name="replaceOpenAssignment"
                checked={replaceOpenAssignment}
                onCheckedChange={(checked) => setReplaceOpenAssignment(checked === true)}
              />
              <Label htmlFor={`assign-replace-${shift.id}`} className="text-sm font-normal cursor-pointer">
                Move employees from their current shift
              </Label>
            </div>
            <p className="text-xs text-muted-foreground pl-6">
              Their previous shift record is kept as history.
            </p>
          </div>

          {skippedEntries.length > 0 && (
            <details className="rounded-md border p-2.5 text-xs bg-muted/40">
              <summary className="cursor-pointer font-medium">
                {skippedEntries.length} employee(s) were skipped (view reasons)
              </summary>
              <ul className="mt-2 space-y-1 text-muted-foreground">
                {skippedEntries.map((s) => (
                  <li key={s.employeeId}>
                    {employeeNameById.get(s.employeeId) ?? s.employeeId}: {s.reason}
                  </li>
                ))}
              </ul>
            </details>
          )}

          <div className="flex gap-2 pt-1">
            <Button type="button" variant="outline" onClick={() => handleOpenChange(false)} disabled={loading} className="min-h-11">
              Cancel
            </Button>
            <Button
              type="submit"
              disabled={selectedIds.length === 0 || loading}
              className="flex-1 bg-teal-700 hover:bg-teal-800 text-white min-h-11"
            >
              {loading && <Loader2 className="h-4 w-4 animate-spin mr-2" />} Assign Shift
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  )
}
