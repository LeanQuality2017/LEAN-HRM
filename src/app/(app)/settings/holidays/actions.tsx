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
      aria-label="Filter holidays by year"
      value={year}
      onChange={(e) => router.push(`/settings/holidays?year=${e.target.value}`)}
      className="h-9 rounded-md border border-input bg-background px-3 text-sm shadow-xs focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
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

  async function submit() {
    const companyId = form.companyId || singleCompanyId
    if (!companyId) {
      return toast({ title: 'Check holiday details', description: 'Please select a company.', variant: 'destructive' })
    }
    if (!form.date) {
      return toast({ title: 'Check holiday details', description: 'Date is required.', variant: 'destructive' })
    }
    const trimmedName = form.name.trim()
    if (!trimmedName) {
      return toast({ title: 'Check holiday details', description: 'Holiday name is required.', variant: 'destructive' })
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
        return toast({
          title: 'Could not add holiday',
          description: json.error || 'Something went wrong.',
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
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button type="button" className="bg-teal-700 hover:bg-teal-800 text-white" disabled={companies.length === 0}>
          <Plus className="h-4 w-4 mr-1.5" /> Add Holiday
        </Button>
      </DialogTrigger>
      <DialogContent className="sm:max-w-md max-h-[85vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Add Holiday</DialogTitle>
        </DialogHeader>
        <div className="space-y-3">
          {companies.length > 1 && (
            <div className="space-y-1.5">
              <Label>Company *</Label>
              <Select value={form.companyId} onValueChange={(v) => setForm({ ...form, companyId: v })}>
                <SelectTrigger>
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
              type="date"
              value={form.date}
              onChange={(e) => setForm({ ...form, date: e.target.value })}
            />
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="new-holiday-name">Holiday name *</Label>
            <Input
              id="new-holiday-name"
              value={form.name}
              onChange={(e) => setForm({ ...form, name: e.target.value })}
              placeholder="Diwali"
            />
          </div>

          <div className="flex items-center space-x-2 pt-1">
            <Checkbox
              id="new-holiday-optional"
              checked={form.isOptional}
              onCheckedChange={(checked) => setForm({ ...form, isOptional: checked === true })}
            />
            <Label htmlFor="new-holiday-optional" className="text-sm font-normal cursor-pointer">
              Optional holiday
            </Label>
          </div>

          <Button onClick={submit} disabled={loading} className="w-full bg-teal-700 hover:bg-teal-800 text-white">
            {loading && <Loader2 className="h-4 w-4 animate-spin mr-2" />} Add Holiday
          </Button>
        </div>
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
  const [form, setForm] = useState({
    date: holiday.dateInput,
    name: holiday.name,
    isOptional: holiday.isOptional,
  })

  if (!isSuperAdmin) return null

  async function submit() {
    if (!form.date) {
      return toast({ title: 'Check holiday details', description: 'Date is required.', variant: 'destructive' })
    }
    const trimmedName = form.name.trim()
    if (!trimmedName) {
      return toast({ title: 'Check holiday details', description: 'Holiday name is required.', variant: 'destructive' })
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
        return toast({
          title: 'Could not update holiday',
          description: json.error || 'Something went wrong.',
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
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button type="button" variant="ghost" size="icon" aria-label={`Edit ${holiday.name}`}>
          <Pencil className="h-3.5 w-3.5" />
        </Button>
      </DialogTrigger>
      <DialogContent className="sm:max-w-md max-h-[85vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Edit Holiday</DialogTitle>
        </DialogHeader>
        <div className="space-y-3">
          {companyLabel && (
            <div className="space-y-1.5">
              <Label>Company</Label>
              <Input value={companyLabel} disabled readOnly />
            </div>
          )}

          <div className="space-y-1.5">
            <Label htmlFor={`edit-holiday-date-${holiday.id}`}>Date *</Label>
            <Input
              id={`edit-holiday-date-${holiday.id}`}
              type="date"
              value={form.date}
              onChange={(e) => setForm({ ...form, date: e.target.value })}
            />
          </div>

          <div className="space-y-1.5">
            <Label htmlFor={`edit-holiday-name-${holiday.id}`}>Holiday name *</Label>
            <Input
              id={`edit-holiday-name-${holiday.id}`}
              value={form.name}
              onChange={(e) => setForm({ ...form, name: e.target.value })}
              placeholder="Diwali"
            />
          </div>

          <div className="flex items-center space-x-2 pt-1">
            <Checkbox
              id={`edit-holiday-optional-${holiday.id}`}
              checked={form.isOptional}
              onCheckedChange={(checked) => setForm({ ...form, isOptional: checked === true })}
            />
            <Label htmlFor={`edit-holiday-optional-${holiday.id}`} className="text-sm font-normal cursor-pointer">
              Optional holiday
            </Label>
          </div>

          <Button onClick={submit} disabled={loading} className="w-full bg-teal-700 hover:bg-teal-800 text-white">
            {loading && <Loader2 className="h-4 w-4 animate-spin mr-2" />} Save Changes
          </Button>
        </div>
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

  if (!isSuperAdmin) return null

  async function onDelete() {
    setLoading(true)
    try {
      const res = await fetch(`/api/holidays/${holiday.id}`, {
        method: 'DELETE',
      })
      const json = await res.json().catch(() => ({}))
      if (!res.ok) {
        return toast({
          title: 'Could not delete holiday',
          description: json.error || 'Something went wrong.',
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
    <AlertDialog open={open} onOpenChange={setOpen}>
      <AlertDialogTrigger asChild>
        <Button type="button" variant="ghost" size="icon" aria-label={`Delete ${holiday.name}`}>
          <Trash2 className="h-3.5 w-3.5 text-destructive" />
        </Button>
      </AlertDialogTrigger>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>Delete &ldquo;{holiday.name}&rdquo;?</AlertDialogTitle>
          <AlertDialogDescription>
            Are you sure you want to delete this holiday? This cannot be undone.
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel disabled={loading}>Cancel</AlertDialogCancel>
          <AlertDialogAction
            onClick={(e) => {
              e.preventDefault()
              void onDelete()
            }}
            disabled={loading}
            className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
          >
            {loading && <Loader2 className="h-4 w-4 animate-spin mr-2" />} Delete Holiday
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}
