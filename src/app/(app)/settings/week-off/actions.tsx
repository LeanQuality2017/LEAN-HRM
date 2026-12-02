'use client'

import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from '@/components/ui/dialog'
import { Label } from '@/components/ui/label'
import { Checkbox } from '@/components/ui/checkbox'
import { toast } from '@/hooks/use-toast'
import { Loader2, Pencil } from 'lucide-react'
import { WEEKDAY_OPTIONS, normalizeWeeklyOffDays } from '@/lib/calendar/week-off'

export interface WeekOffCompany {
  id: string
  code: string
  name: string
  weeklyOffDays: number[]
}

export function EditWeekOffButton({ company }: { company: WeekOffCompany }) {
  const router = useRouter()
  const [open, setOpen] = useState(false)
  const [loading, setLoading] = useState(false)
  const [selected, setSelected] = useState<number[]>(() => normalizeWeeklyOffDays(company.weeklyOffDays))
  const [error, setError] = useState('')

  function toggleDay(day: number, checked: boolean) {
    setError('')
    setSelected((prev) => (checked ? [...prev, day] : prev.filter((d) => d !== day)))
  }

  function handleOpenChange(next: boolean) {
    setOpen(next)
    if (next) {
      setSelected(normalizeWeeklyOffDays(company.weeklyOffDays))
      setError('')
    }
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault()
    if (selected.length === 0) {
      setError('Select at least one weekly off day.')
      return
    }
    if (selected.length > 6) {
      setError('At least one working day per week is required.')
      return
    }

    setLoading(true)
    try {
      const res = await fetch('/api/calendar/week-off', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          companyId: company.id,
          weeklyOffDays: [...selected].sort((a, b) => a - b),
        }),
      })
      const json = await res.json().catch(() => ({}))
      if (!res.ok) {
        setError(json.error || 'Something went wrong.')
        return
      }
      toast({ title: 'Week-off policy updated', description: `${company.code} week-off days saved.` })
      setOpen(false)
      router.refresh()
    } finally {
      setLoading(false)
    }
  }

  const errorId = `weekoff-${company.id}-error`

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogTrigger asChild>
        <Button type="button" variant="outline" size="sm" className="min-h-11">
          <Pencil className="h-3.5 w-3.5 mr-1" />
          Edit
        </Button>
      </DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Edit Week-Off Policy ({company.code})</DialogTitle>
          <DialogDescription>
            Select the weekly off days for {company.name}. At least one working day per week is required.
          </DialogDescription>
        </DialogHeader>
        <form onSubmit={submit} className="space-y-4">
          <fieldset className="space-y-2" aria-describedby={error ? errorId : undefined}>
            <legend className="text-sm font-medium">Weekly off days</legend>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
              {WEEKDAY_OPTIONS.map((option) => {
                const id = `weekoff-${company.id}-${option.value}`
                return (
                  <div key={option.value} className="flex items-center gap-2.5 min-h-11 px-2 rounded-md border">
                    <Checkbox
                      id={id}
                      name={`weeklyOffDay-${option.value}`}
                      autoFocus={option.value === WEEKDAY_OPTIONS[0].value}
                      checked={selected.includes(option.value)}
                      onCheckedChange={(checked) => toggleDay(option.value, checked === true)}
                      aria-invalid={Boolean(error)}
                    />
                    <Label htmlFor={id} className="font-normal flex-1 cursor-pointer">
                      {option.label}
                    </Label>
                  </div>
                )
              })}
            </div>
          </fieldset>
          {error && (
            <p id={errorId} role="alert" aria-live="polite" className="text-sm text-destructive">
              {error}
            </p>
          )}
          <div className="flex justify-end gap-2">
            <Button type="button" variant="outline" onClick={() => handleOpenChange(false)} disabled={loading} className="min-h-11">
              Cancel
            </Button>
            <Button type="submit" className="bg-teal-700 hover:bg-teal-800 text-white min-h-11" disabled={loading}>
              {loading && <Loader2 className="h-4 w-4 mr-2 animate-spin" />}
              Save Policy
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  )
}
