'use client'

import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { Controller, useForm, useWatch } from 'react-hook-form'
import { zodResolver } from '@hookform/resolvers/zod'
import { z } from 'zod'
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

const nonNegIntString = (msg: string) =>
  z.string().trim().refine((v) => {
    const n = Number(v)
    return v.length > 0 && Number.isFinite(n) && n >= 0 && Number.isInteger(n)
  }, msg)

const shiftBaseSchema = z
  .object({
    name: z.string().trim().min(1, 'Shift name is required.').max(120, 'Shift name cannot exceed 120 characters'),
    startTime: z.string().trim().min(1, 'Start time and end time are required.'),
    endTime: z.string().trim().min(1, 'Start time and end time are required.'),
    breakMinutes: nonNegIntString('Break minutes must be 0 or more.'),
    graceMinutes: nonNegIntString('Grace period minutes must be 0 or more.'),
    weekoffMultiplier: z.string().trim().refine((v) => {
      const n = Number(v)
      return v.length > 0 && Number.isFinite(n) && n >= 1 && n <= 10
    }, 'Week-off pay multiplier must be between 1 and 10.'),
    isDefault: z.boolean(),
  })
  // endTime earlier than startTime is a valid overnight shift, not an error - do not block it.
  .refine((d) => d.startTime !== d.endTime, {
    message: 'Start time and end time cannot be the same.',
    path: ['endTime'],
  })

const createShiftSchema = shiftBaseSchema.safeExtend({
  companyId: z.string().trim().min(1, 'Please select a company.'),
})

const assignShiftSchema = z.object({
  employeeIds: z.array(z.string()).min(1, 'Select at least one employee.'),
  effectiveFrom: z.string().trim().min(1, 'Effective from date is required.'),
  replaceOpenAssignment: z.boolean(),
})

type ShiftBaseValues = z.infer<typeof shiftBaseSchema>
type CreateShiftValues = z.infer<typeof createShiftSchema>
type AssignShiftValues = z.infer<typeof assignShiftSchema>

function toShiftPayload(values: ShiftBaseValues) {
  return {
    name: values.name,
    startTime: values.startTime,
    endTime: values.endTime,
    breakMinutes: Number(values.breakMinutes),
    graceMinutes: Number(values.graceMinutes),
    isDefault: values.isDefault,
    weekoffMultiplier: Number(values.weekoffMultiplier),
  }
}

export function NewShiftButton({ companies }: { companies: CompanyOption[] }) {
  const router = useRouter()
  const singleCompanyId = companies.length === 1 ? companies[0].id : ''
  const [open, setOpen] = useState(false)
  const [serverError, setServerError] = useState('')
  const defaultValues: CreateShiftValues = {
    companyId: singleCompanyId,
    name: '',
    startTime: '09:30',
    endTime: '18:30',
    breakMinutes: '60',
    graceMinutes: '15',
    weekoffMultiplier: '2',
    isDefault: false,
  }
  const { register, control, handleSubmit, reset, setError, clearErrors, formState: { errors, isSubmitting } } = useForm<CreateShiftValues>({
    resolver: zodResolver(createShiftSchema),
    defaultValues,
  })
  const alertMessage = Object.values(errors)[0]?.message || serverError

  function handleOpenChange(nextOpen: boolean) {
    setOpen(nextOpen)
    setServerError('')
    clearErrors()
    if (!nextOpen) {
      reset(defaultValues)
    }
  }

  async function onSubmit(values: CreateShiftValues) {
    setServerError('')
    try {
      const res = await fetch('/api/shifts', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ companyId: values.companyId || singleCompanyId, ...toShiftPayload(values) }),
      })
      const json = await res.json().catch(() => ({}))
      if (!res.ok) {
        const msg = json.error || 'Something went wrong.'
        const matched = /^(companyId|name|startTime|endTime|breakMinutes|graceMinutes|weekoffMultiplier|isDefault):\s*(.+)$/i.exec(msg)
        if (matched) setError(matched[1] as keyof CreateShiftValues, { message: matched[2] })
        setServerError(msg)
        toast({ title: 'Could not create shift', description: msg, variant: 'destructive' })
        return
      }
      toast({ title: 'Shift created' })
      setOpen(false)
      reset(defaultValues)
      router.refresh()
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Something went wrong.'
      setServerError(msg)
      toast({ title: 'Could not create shift', description: msg, variant: 'destructive' })
    }
  }

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogTrigger asChild>
        <Button type="button" data-tour="shift-add-button" className="min-h-11" disabled={companies.length === 0}>
          <Plus className="h-4 w-4 mr-1.5" /> New Shift
        </Button>
      </DialogTrigger>
      <DialogContent data-tour="shift-dialog" className="sm:max-w-md max-h-[85vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>New Shift</DialogTitle>
        </DialogHeader>
        <form
          onSubmit={handleSubmit(onSubmit, (errs) => {
            const msg = Object.values(errs)[0]?.message || 'Please check shift details.'
            toast({ title: 'Check shift details', description: msg, variant: 'destructive' })
          })}
          className="space-y-3"
        >
          {alertMessage && (
            <p role="alert" aria-live="polite" className="text-sm text-destructive">
              {alertMessage}
            </p>
          )}
          {companies.length > 1 && (
            <div className="space-y-1.5">
              <Label htmlFor="new-shift-company">Company *</Label>
              <Controller name="companyId" control={control} render={({ field }) => (
                <Select name="companyId" value={field.value} onValueChange={field.onChange}>
                  <SelectTrigger id="new-shift-company" className="min-h-11 w-full" aria-invalid={Boolean(errors.companyId)}>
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
              )} />
            </div>
          )}

          <div className="space-y-1.5">
            <Label htmlFor="new-shift-name">Shift name *</Label>
            <Input id="new-shift-name" autoFocus placeholder="General Shift" className="min-h-11" aria-invalid={Boolean(errors.name)} {...register('name')} />
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <Label htmlFor="new-shift-start">Start time *</Label>
              <Input id="new-shift-start" type="time" step={60} className="min-h-11" aria-invalid={Boolean(errors.startTime)} {...register('startTime')} />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="new-shift-end">End time *</Label>
              <Input id="new-shift-end" type="time" step={60} className="min-h-11" aria-invalid={Boolean(errors.endTime)} {...register('endTime')} />
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <Label htmlFor="new-shift-break">Break (minutes)</Label>
              <Input id="new-shift-break" type="number" min={0} className="min-h-11" aria-invalid={Boolean(errors.breakMinutes)} {...register('breakMinutes')} />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="new-shift-grace">Grace period (minutes)</Label>
              <Input id="new-shift-grace" type="number" min={0} className="min-h-11" aria-invalid={Boolean(errors.graceMinutes)} {...register('graceMinutes')} />
            </div>
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="new-shift-multiplier">Week-off pay multiplier</Label>
            <Input id="new-shift-multiplier" type="number" min={1} max={10} step={0.25} className="min-h-11" aria-invalid={Boolean(errors.weekoffMultiplier)} {...register('weekoffMultiplier')} />
          </div>

          <div className="flex items-center space-x-2 min-h-11">
            <Controller name="isDefault" control={control} render={({ field }) => (
              <Checkbox id="new-shift-default" name="isDefault" checked={field.value} onCheckedChange={(checked) => field.onChange(checked === true)} />
            )} />
            <Label htmlFor="new-shift-default" className="text-sm font-normal cursor-pointer">
              Make this the default shift for this company
            </Label>
          </div>

          <div className="flex gap-2 pt-1">
            <Button type="button" variant="outline" onClick={() => handleOpenChange(false)} disabled={isSubmitting} className="min-h-11">
              Cancel
            </Button>
            <Button type="submit" data-tour="shift-submit-button" disabled={isSubmitting} className="flex-1 min-h-11">
              {isSubmitting && <Loader2 className="h-4 w-4 animate-spin mr-2" />} Create Shift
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
  const [serverError, setServerError] = useState('')
  const initialValues: ShiftBaseValues = {
    name: shift.name,
    startTime: shift.startTime,
    endTime: shift.endTime,
    breakMinutes: String(shift.breakMinutes),
    graceMinutes: String(shift.graceMinutes),
    weekoffMultiplier: String(shift.weekoffMultiplier),
    isDefault: shift.isDefault,
  }
  const { register, control, handleSubmit, reset, setError, clearErrors, formState: { errors, isSubmitting } } = useForm<ShiftBaseValues>({
    resolver: zodResolver(shiftBaseSchema),
    defaultValues: initialValues,
  })
  const alertMessage = Object.values(errors)[0]?.message || serverError

  function handleOpenChange(nextOpen: boolean) {
    setOpen(nextOpen)
    setServerError('')
    clearErrors()
    if (nextOpen) {
      reset(initialValues)
    }
  }

  async function onSubmit(values: ShiftBaseValues) {
    setServerError('')
    try {
      const res = await fetch(`/api/shifts/${shift.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(toShiftPayload(values)),
      })
      const json = await res.json().catch(() => ({}))
      if (!res.ok) {
        const msg = json.error || 'Something went wrong.'
        const matched = /^(name|startTime|endTime|breakMinutes|graceMinutes|weekoffMultiplier|isDefault):\s*(.+)$/i.exec(msg)
        if (matched) setError(matched[1] as keyof ShiftBaseValues, { message: matched[2] })
        setServerError(msg)
        toast({ title: 'Could not update shift', description: msg, variant: 'destructive' })
        return
      }
      toast({ title: 'Shift updated' })
      setOpen(false)
      router.refresh()
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Something went wrong.'
      setServerError(msg)
      toast({ title: 'Could not update shift', description: msg, variant: 'destructive' })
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
          onSubmit={handleSubmit(onSubmit, (errs) => {
            const msg = Object.values(errs)[0]?.message || 'Please check shift details.'
            toast({ title: 'Check shift details', description: msg, variant: 'destructive' })
          })}
          className="space-y-3"
        >
          {alertMessage && (
            <p role="alert" aria-live="polite" className="text-sm text-destructive">
              {alertMessage}
            </p>
          )}
          {companyLabel && (
            <div className="space-y-1.5">
              <Label htmlFor={`edit-shift-company-${shift.id}`}>Company</Label>
              <Input id={`edit-shift-company-${shift.id}`} name="company" value={companyLabel} disabled readOnly className="min-h-11" />
            </div>
          )}

          <div className="space-y-1.5">
            <Label htmlFor={`edit-shift-name-${shift.id}`}>Shift name *</Label>
            <Input id={`edit-shift-name-${shift.id}`} autoFocus placeholder="General Shift" className="min-h-11" aria-invalid={Boolean(errors.name)} {...register('name')} />
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <Label htmlFor={`edit-shift-start-${shift.id}`}>Start time *</Label>
              <Input id={`edit-shift-start-${shift.id}`} type="time" step={60} className="min-h-11" aria-invalid={Boolean(errors.startTime)} {...register('startTime')} />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor={`edit-shift-end-${shift.id}`}>End time *</Label>
              <Input id={`edit-shift-end-${shift.id}`} type="time" step={60} className="min-h-11" aria-invalid={Boolean(errors.endTime)} {...register('endTime')} />
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <Label htmlFor={`edit-shift-break-${shift.id}`}>Break (minutes)</Label>
              <Input id={`edit-shift-break-${shift.id}`} type="number" min={0} className="min-h-11" aria-invalid={Boolean(errors.breakMinutes)} {...register('breakMinutes')} />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor={`edit-shift-grace-${shift.id}`}>Grace period (minutes)</Label>
              <Input id={`edit-shift-grace-${shift.id}`} type="number" min={0} className="min-h-11" aria-invalid={Boolean(errors.graceMinutes)} {...register('graceMinutes')} />
            </div>
          </div>

          <div className="space-y-1.5">
            <Label htmlFor={`edit-shift-multiplier-${shift.id}`}>Week-off pay multiplier</Label>
            <Input id={`edit-shift-multiplier-${shift.id}`} type="number" min={1} max={10} step={0.25} className="min-h-11" aria-invalid={Boolean(errors.weekoffMultiplier)} {...register('weekoffMultiplier')} />
          </div>

          <div className="flex items-center space-x-2 min-h-11">
            <Controller name="isDefault" control={control} render={({ field }) => (
              <Checkbox id={`edit-shift-default-${shift.id}`} name="isDefault" checked={field.value} onCheckedChange={(checked) => field.onChange(checked === true)} />
            )} />
            <Label htmlFor={`edit-shift-default-${shift.id}`} className="text-sm font-normal cursor-pointer">
              Make this the default shift for this company
            </Label>
          </div>

          <div className="flex gap-2 pt-1">
            <Button type="button" variant="outline" onClick={() => handleOpenChange(false)} disabled={isSubmitting} className="min-h-11">
              Cancel
            </Button>
            <Button type="submit" disabled={isSubmitting} className="flex-1 min-h-11">
              {isSubmitting && <Loader2 className="h-4 w-4 animate-spin mr-2" />} Save Changes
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
  const [serverError, setServerError] = useState('')
  const [search, setSearch] = useState('')
  const [skippedEntries, setSkippedEntries] = useState<Array<{ employeeId: string; reason: string }>>([])
  const { register, control, handleSubmit, setValue, setError, clearErrors, formState: { errors, isSubmitting } } = useForm<AssignShiftValues>({
    resolver: zodResolver(assignShiftSchema),
    defaultValues: { employeeIds: [], effectiveFrom: todayInKolkata(), replaceOpenAssignment: true },
  })
  const selectedIds = useWatch({ control, name: 'employeeIds' })
  const alertMessage = Object.values(errors)[0]?.message || serverError

  const q = search.trim().toLowerCase()
  const visibleEmployees = q
    ? employees.filter((e) => e.name.toLowerCase().includes(q) || e.code.toLowerCase().includes(q))
    : employees

  function toggleEmployee(id: string) {
    const next = selectedIds.includes(id)
      ? selectedIds.filter((item) => item !== id)
      : [...selectedIds, id]
    setValue('employeeIds', next, { shouldValidate: true })
  }

  function selectAllShown() {
    const shownIds = visibleEmployees.map((e) => e.id)
    setValue('employeeIds', Array.from(new Set([...selectedIds, ...shownIds])), { shouldValidate: true })
  }

  function clearSelection() {
    setValue('employeeIds', [])
  }

  async function onSubmit(values: AssignShiftValues) {
    setServerError('')
    setSkippedEntries([])
    try {
      const res = await fetch('/api/shift-assignments', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          shiftId: shift.id,
          employeeIds: values.employeeIds,
          effectiveFrom: values.effectiveFrom,
          replaceOpenAssignment: values.replaceOpenAssignment,
        }),
      })
      const json = await res.json().catch(() => ({}))
      if (!res.ok) {
        const msg = json.error || 'Something went wrong.'
        const matched = /^(employeeIds|effectiveFrom|replaceOpenAssignment):\s*(.+)$/i.exec(msg)
        if (matched) setError(matched[1] as keyof AssignShiftValues, { message: matched[2] })
        setServerError(msg)
        toast({ title: 'Could not assign shift', description: msg, variant: 'destructive' })
        return
      }

      const assignedCount = Number(json.data?.assigned ?? 0)
      const skipped: Array<{ employeeId: string; reason: string }> = Array.isArray(json.data?.skipped) ? json.data.skipped : []
      const baseMsg = `Shift assigned to ${assignedCount} employee(s).`
      const fullMsg = skipped.length > 0 ? `${baseMsg} ${skipped.length} employee(s) were skipped.` : baseMsg
      toast({ title: 'Shift assignment complete', description: fullMsg })

      router.refresh()
      if (skipped.length > 0) {
        setSkippedEntries(skipped)
        setValue('employeeIds', [])
      } else {
        setOpen(false)
        setValue('employeeIds', [])
        setSearch('')
      }
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Something went wrong.'
      setServerError(msg)
      toast({ title: 'Could not assign shift', description: msg, variant: 'destructive' })
    }
  }

  const employeeNameById = new Map(employees.map((e) => [e.id, `${e.name} (${e.code})`]))

  function handleOpenChange(nextOpen: boolean) {
    setOpen(nextOpen)
    setServerError('')
    clearErrors()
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
          onSubmit={handleSubmit(onSubmit, (errs) => {
            const msg = Object.values(errs)[0]?.message || 'Please check details.'
            toast({ title: 'Check details', description: msg, variant: 'destructive' })
          })}
          className="space-y-3"
        >
          {alertMessage && (
            <p role="alert" aria-live="polite" className="text-sm text-destructive">
              {alertMessage}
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
              type="date"
              className="min-h-11"
              aria-invalid={Boolean(errors.effectiveFrom)}
              {...register('effectiveFrom')}
            />
          </div>

          <div className="space-y-1">
            <div className="flex items-center space-x-2 min-h-11">
              <Controller name="replaceOpenAssignment" control={control} render={({ field }) => (
                <Checkbox
                  id={`assign-replace-${shift.id}`}
                  name="replaceOpenAssignment"
                  checked={field.value}
                  onCheckedChange={(checked) => field.onChange(checked === true)}
                />
              )} />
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
            <Button type="button" variant="outline" onClick={() => handleOpenChange(false)} disabled={isSubmitting} className="min-h-11">
              Cancel
            </Button>
            <Button
              type="submit"
              disabled={selectedIds.length === 0 || isSubmitting}
              className="flex-1 min-h-11"
            >
              {isSubmitting && <Loader2 className="h-4 w-4 animate-spin mr-2" />} Assign Shift
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  )
}
