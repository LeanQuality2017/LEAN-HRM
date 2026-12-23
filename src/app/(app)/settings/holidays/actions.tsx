'use client'

import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { Controller, useForm } from 'react-hook-form'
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
import { Loader2, Plus, Pencil, Trash2 } from 'lucide-react'

const newHolidaySchema = z.object({
  companyId: z.string().trim().min(1, 'Please select a company.'),
  date: z.string().trim().min(1, 'Date is required.'),
  name: z.string().trim().min(1, 'Holiday name is required.').max(120, 'Holiday name cannot exceed 120 characters'),
  isOptional: z.boolean(),
})

const editHolidaySchema = z.object({
  date: z.string().trim().min(1, 'Date is required.'),
  name: z.string().trim().min(1, 'Holiday name is required.').max(120, 'Holiday name cannot exceed 120 characters'),
  isOptional: z.boolean(),
})

type NewHolidayValues = z.infer<typeof newHolidaySchema>
type EditHolidayValues = z.infer<typeof editHolidaySchema>

export interface CompanyOption {
  id: string
  code: string
  name: string
}

export interface EditableHoliday {
  id: string
  name: string
  dateInput: string
  isOptional: boolean
}

export function YearSelector({ year, years }: { year: number; years: number[] }) {
  const router = useRouter()

  return (
    <select
      id="holiday-year-filter"
      name="year"
      aria-label="Filter holidays by year"
      value={year}
      onChange={(e) => router.push(`/settings/holidays?year=${e.target.value}`)}
      className="min-h-11 rounded-md border border-input bg-background px-3 text-sm shadow-xs focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
    >
      {years.map((y) => (
        <option key={y} value={y}>
          {y}
        </option>
      ))}
    </select>
  )
}

export function NewHolidayButton({ companies }: { companies: CompanyOption[] }) {
  const router = useRouter()
  const singleCompanyId = companies.length === 1 ? companies[0].id : ''
  const [open, setOpen] = useState(false)
  const [serverError, setServerError] = useState('')
  const { register, control, handleSubmit, reset, setError, clearErrors, formState: { errors, isSubmitting } } = useForm<NewHolidayValues>({
    resolver: zodResolver(newHolidaySchema),
    defaultValues: { companyId: singleCompanyId, date: '', name: '', isOptional: false },
  })
  const alertMessage = Object.values(errors)[0]?.message || serverError

  function handleOpenChange(nextOpen: boolean) {
    setOpen(nextOpen)
    setServerError('')
    clearErrors()
    if (!nextOpen) {
      reset({ companyId: singleCompanyId, date: '', name: '', isOptional: false })
    }
  }

  async function onSubmit(values: NewHolidayValues) {
    setServerError('')
    try {
      const res = await fetch('/api/holidays', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          companyId: values.companyId || singleCompanyId,
          date: values.date,
          name: values.name,
          isOptional: values.isOptional,
        }),
      })
      const json = await res.json().catch(() => ({}))
      if (!res.ok) {
        const msg = json.error || 'Something went wrong.'
        const matched = /^(companyId|date|name|isOptional):\s*(.+)$/i.exec(msg)
        if (matched) setError(matched[1] as keyof NewHolidayValues, { message: matched[2] })
        setServerError(msg)
        toast({ title: 'Could not add holiday', description: msg, variant: 'destructive' })
        return
      }
      toast({ title: 'Holiday added' })
      setOpen(false)
      reset({ companyId: singleCompanyId, date: '', name: '', isOptional: false })
      router.refresh()
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Something went wrong.'
      setServerError(msg)
      toast({ title: 'Could not add holiday', description: msg, variant: 'destructive' })
    }
  }

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogTrigger asChild>
        <Button type="button" data-tour="holiday-add-button" className="min-h-11" disabled={companies.length === 0}>
          <Plus className="h-4 w-4 mr-1.5" /> Add Holiday
        </Button>
      </DialogTrigger>
      <DialogContent data-tour="holiday-dialog" className="sm:max-w-md max-h-[85vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Add Holiday</DialogTitle>
        </DialogHeader>
        <form
          onSubmit={handleSubmit(onSubmit, (errs) => {
            const msg = Object.values(errs)[0]?.message || 'Please check holiday details.'
            toast({ title: 'Check holiday details', description: msg, variant: 'destructive' })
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
              <Label htmlFor="new-holiday-company">Company *</Label>
              <Controller name="companyId" control={control} render={({ field }) => (
                <Select name="companyId" value={field.value} onValueChange={field.onChange}>
                  <SelectTrigger id="new-holiday-company" className="min-h-11 w-full" aria-invalid={Boolean(errors.companyId)}>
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
            <Label htmlFor="new-holiday-date">Date *</Label>
            <Input
              id="new-holiday-date"
              type="date"
              autoFocus
              aria-invalid={Boolean(errors.date)}
              className="min-h-11"
              {...register('date')}
            />
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="new-holiday-name">Holiday name *</Label>
            <Input
              id="new-holiday-name"
              placeholder="Diwali"
              aria-invalid={Boolean(errors.name)}
              className="min-h-11"
              {...register('name')}
            />
          </div>

          <div className="flex items-center space-x-2 min-h-11">
            <Controller name="isOptional" control={control} render={({ field }) => (
              <Checkbox
                id="new-holiday-optional"
                name="isOptional"
                checked={field.value}
                onCheckedChange={(checked) => field.onChange(checked === true)}
              />
            )} />
            <Label htmlFor="new-holiday-optional" className="text-sm font-normal cursor-pointer">
              Optional holiday
            </Label>
          </div>

          <div className="flex gap-2 pt-1">
            <Button type="button" variant="outline" onClick={() => handleOpenChange(false)} disabled={isSubmitting} className="min-h-11">
              Cancel
            </Button>
            <Button type="submit" data-tour="holiday-submit-button" disabled={isSubmitting} className="flex-1 min-h-11">
              {isSubmitting && <Loader2 className="h-4 w-4 animate-spin mr-2" />} Add Holiday
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  )
}

export function EditHolidayButton({
  holiday,
  companyLabel,
  isSuperAdmin,
}: {
  holiday: EditableHoliday
  companyLabel?: string
  isSuperAdmin: boolean
}) {
  const router = useRouter()
  const [open, setOpen] = useState(false)
  const [serverError, setServerError] = useState('')
  const { register, control, handleSubmit, reset, setError, clearErrors, formState: { errors, isSubmitting } } = useForm<EditHolidayValues>({
    resolver: zodResolver(editHolidaySchema),
    defaultValues: { date: holiday.dateInput, name: holiday.name, isOptional: holiday.isOptional },
  })
  const alertMessage = Object.values(errors)[0]?.message || serverError

  if (!isSuperAdmin) return null

  function handleOpenChange(nextOpen: boolean) {
    setOpen(nextOpen)
    setServerError('')
    clearErrors()
    if (nextOpen) {
      reset({ date: holiday.dateInput, name: holiday.name, isOptional: holiday.isOptional })
    }
  }

  async function onSubmit(values: EditHolidayValues) {
    setServerError('')
    try {
      const res = await fetch(`/api/holidays/${holiday.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          date: values.date,
          name: values.name,
          isOptional: values.isOptional,
        }),
      })
      const json = await res.json().catch(() => ({}))
      if (!res.ok) {
        const msg = json.error || 'Something went wrong.'
        const matched = /^(date|name|isOptional):\s*(.+)$/i.exec(msg)
        if (matched) setError(matched[1] as keyof EditHolidayValues, { message: matched[2] })
        setServerError(msg)
        toast({ title: 'Could not update holiday', description: msg, variant: 'destructive' })
        return
      }
      toast({ title: 'Holiday updated' })
      setOpen(false)
      router.refresh()
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Something went wrong.'
      setServerError(msg)
      toast({ title: 'Could not update holiday', description: msg, variant: 'destructive' })
    }
  }

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogTrigger asChild>
        <Button type="button" variant="ghost" size="icon" aria-label={`Edit ${holiday.name}`} className="min-h-11 min-w-11">
          <Pencil className="h-3.5 w-3.5" />
        </Button>
      </DialogTrigger>
      <DialogContent className="sm:max-w-md max-h-[85vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Edit Holiday</DialogTitle>
        </DialogHeader>
        <form
          onSubmit={handleSubmit(onSubmit, (errs) => {
            const msg = Object.values(errs)[0]?.message || 'Please check holiday details.'
            toast({ title: 'Check holiday details', description: msg, variant: 'destructive' })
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
              <Label htmlFor={`edit-holiday-company-${holiday.id}`}>Company</Label>
              <Input
                id={`edit-holiday-company-${holiday.id}`}
                name="company"
                value={companyLabel}
                disabled
                readOnly
                className="min-h-11"
              />
            </div>
          )}

          <div className="space-y-1.5">
            <Label htmlFor={`edit-holiday-date-${holiday.id}`}>Date *</Label>
            <Input
              id={`edit-holiday-date-${holiday.id}`}
              type="date"
              autoFocus
              aria-invalid={Boolean(errors.date)}
              className="min-h-11"
              {...register('date')}
            />
          </div>

          <div className="space-y-1.5">
            <Label htmlFor={`edit-holiday-name-${holiday.id}`}>Holiday name *</Label>
            <Input
              id={`edit-holiday-name-${holiday.id}`}
              placeholder="Diwali"
              aria-invalid={Boolean(errors.name)}
              className="min-h-11"
              {...register('name')}
            />
          </div>

          <div className="flex items-center space-x-2 min-h-11">
            <Controller name="isOptional" control={control} render={({ field }) => (
              <Checkbox
                id={`edit-holiday-optional-${holiday.id}`}
                name="isOptional"
                checked={field.value}
                onCheckedChange={(checked) => field.onChange(checked === true)}
              />
            )} />
            <Label htmlFor={`edit-holiday-optional-${holiday.id}`} className="text-sm font-normal cursor-pointer">
              Optional holiday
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

export function DeleteHolidayButton({
  holiday,
  isSuperAdmin,
}: {
  holiday: { id: string; name: string }
  isSuperAdmin: boolean
}) {
  const router = useRouter()
  const [open, setOpen] = useState(false)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')

  if (!isSuperAdmin) return null

  async function onDelete() {
    setError('')
    setLoading(true)
    try {
      const res = await fetch(`/api/holidays/${holiday.id}`, {
        method: 'DELETE',
      })
      const json = await res.json().catch(() => ({}))
      if (!res.ok) {
        const msg = json.error || 'Something went wrong.'
        setError(msg)
        return toast({
          title: 'Could not delete holiday',
          description: msg,
          variant: 'destructive',
        })
      }
      toast({ title: 'Holiday deleted' })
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
        <Button type="button" variant="ghost" size="icon" aria-label={`Delete ${holiday.name}`} className="min-h-11 min-w-11">
          <Trash2 className="h-3.5 w-3.5 text-destructive" />
        </Button>
      </AlertDialogTrigger>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>Delete &ldquo;{holiday.name}&rdquo;?</AlertDialogTitle>
          <AlertDialogDescription asChild>
            <div className="space-y-2 text-sm text-muted-foreground">
              <p>Are you sure you want to delete this holiday? This cannot be undone.</p>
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
            disabled={loading}
            className="bg-destructive text-destructive-foreground hover:bg-destructive/90 min-h-11"
          >
            {loading && <Loader2 className="h-4 w-4 animate-spin mr-2" />} Delete Holiday
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}
