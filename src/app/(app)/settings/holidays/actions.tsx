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
import { Loader2, Plus, Pencil, Trash2 } from 'lucide-react'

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
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [form, setForm] = useState({
    companyId: singleCompanyId,
    date: '',
    name: '',
    isOptional: false,
  })

  function resetForm() {
    setForm({
      companyId: singleCompanyId,
      date: '',
      name: '',
      isOptional: false,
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
    const companyId = form.companyId || singleCompanyId
    if (!companyId) {
      const msg = 'Please select a company.'
      setError(msg)
      return toast({ title: 'Check holiday details', description: msg, variant: 'destructive' })
    }
    if (!form.date) {
      const msg = 'Date is required.'
      setError(msg)
      return toast({ title: 'Check holiday details', description: msg, variant: 'destructive' })
    }
    const trimmedName = form.name.trim()
    if (!trimmedName) {
      const msg = 'Holiday name is required.'
      setError(msg)
      return toast({ title: 'Check holiday details', description: msg, variant: 'destructive' })
    }

    setLoading(true)
    try {
      const res = await fetch('/api/holidays', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          companyId,
          date: form.date,
          name: trimmedName,
          isOptional: form.isOptional,
        }),
      })
      const json = await res.json().catch(() => ({}))
      if (!res.ok) {
        const msg = json.error || 'Something went wrong.'
        setError(msg)
        return toast({
          title: 'Could not add holiday',
          description: msg,
          variant: 'destructive',
        })
      }
      toast({ title: 'Holiday added' })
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
          <Plus className="h-4 w-4 mr-1.5" /> Add Holiday
        </Button>
      </DialogTrigger>
      <DialogContent className="sm:max-w-md max-h-[85vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Add Holiday</DialogTitle>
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
              <Label htmlFor="new-holiday-company">Company *</Label>
              <Select name="companyId" value={form.companyId} onValueChange={(v) => setForm({ ...form, companyId: v })}>
                <SelectTrigger id="new-holiday-company" className="min-h-11 w-full">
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
            <Label htmlFor="new-holiday-date">Date *</Label>
            <Input
              id="new-holiday-date"
              name="date"
              type="date"
              autoFocus
              value={form.date}
              onChange={(e) => setForm({ ...form, date: e.target.value })}
              className="min-h-11"
            />
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="new-holiday-name">Holiday name *</Label>
            <Input
              id="new-holiday-name"
              name="name"
              value={form.name}
              onChange={(e) => setForm({ ...form, name: e.target.value })}
              placeholder="Diwali"
              className="min-h-11"
            />
          </div>

          <div className="flex items-center space-x-2 min-h-11">
            <Checkbox
              id="new-holiday-optional"
              name="isOptional"
              checked={form.isOptional}
              onCheckedChange={(checked) => setForm({ ...form, isOptional: checked === true })}
            />
            <Label htmlFor="new-holiday-optional" className="text-sm font-normal cursor-pointer">
              Optional holiday
            </Label>
          </div>

          <div className="flex gap-2 pt-1">
            <Button type="button" variant="outline" onClick={() => handleOpenChange(false)} disabled={loading} className="min-h-11">
              Cancel
            </Button>
            <Button type="submit" disabled={loading} className="flex-1 bg-teal-700 hover:bg-teal-800 text-white min-h-11">
              {loading && <Loader2 className="h-4 w-4 animate-spin mr-2" />} Add Holiday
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
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [form, setForm] = useState({
    date: holiday.dateInput,
    name: holiday.name,
    isOptional: holiday.isOptional,
  })

  if (!isSuperAdmin) return null

  function handleOpenChange(nextOpen: boolean) {
    setOpen(nextOpen)
    setError('')
    if (nextOpen) {
      setForm({
        date: holiday.dateInput,
        name: holiday.name,
        isOptional: holiday.isOptional,
      })
    }
  }

  async function submit() {
    setError('')
    if (!form.date) {
      const msg = 'Date is required.'
      setError(msg)
      return toast({ title: 'Check holiday details', description: msg, variant: 'destructive' })
    }
    const trimmedName = form.name.trim()
    if (!trimmedName) {
      const msg = 'Holiday name is required.'
      setError(msg)
      return toast({ title: 'Check holiday details', description: msg, variant: 'destructive' })
    }

    setLoading(true)
    try {
      const res = await fetch(`/api/holidays/${holiday.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          date: form.date,
          name: trimmedName,
          isOptional: form.isOptional,
        }),
      })
      const json = await res.json().catch(() => ({}))
      if (!res.ok) {
        const msg = json.error || 'Something went wrong.'
        setError(msg)
        return toast({
          title: 'Could not update holiday',
          description: msg,
          variant: 'destructive',
        })
      }
      toast({ title: 'Holiday updated' })
      setOpen(false)
      router.refresh()
    } finally {
      setLoading(false)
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
              name="date"
              type="date"
              autoFocus
              value={form.date}
              onChange={(e) => setForm({ ...form, date: e.target.value })}
              className="min-h-11"
            />
          </div>

          <div className="space-y-1.5">
            <Label htmlFor={`edit-holiday-name-${holiday.id}`}>Holiday name *</Label>
            <Input
              id={`edit-holiday-name-${holiday.id}`}
              name="name"
              value={form.name}
              onChange={(e) => setForm({ ...form, name: e.target.value })}
              placeholder="Diwali"
              className="min-h-11"
            />
          </div>

          <div className="flex items-center space-x-2 min-h-11">
            <Checkbox
              id={`edit-holiday-optional-${holiday.id}`}
              name="isOptional"
              checked={form.isOptional}
              onCheckedChange={(checked) => setForm({ ...form, isOptional: checked === true })}
            />
            <Label htmlFor={`edit-holiday-optional-${holiday.id}`} className="text-sm font-normal cursor-pointer">
              Optional holiday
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
