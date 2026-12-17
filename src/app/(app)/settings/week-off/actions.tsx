'use client'

import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { Controller, useForm } from 'react-hook-form'
import { zodResolver } from '@hookform/resolvers/zod'
import { z } from 'zod'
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

const weekOffSchema = z.object({
  weeklyOffDays: z
    .array(z.number().int().min(0).max(6))
    .min(1, 'Select at least one weekly off day.')
    .max(6, 'At least one working day per week is required.'),
})

type WeekOffFormValues = z.infer<typeof weekOffSchema>

export interface WeekOffCompany {
  id: string
  code: string
  name: string
  weeklyOffDays: number[]
}

export function EditWeekOffButton({ company }: { company: WeekOffCompany }) {
  const router = useRouter()
  const [open, setOpen] = useState(false)
  const [serverError, setServerError] = useState<string | null>(null)
  const {
    control,
    handleSubmit,
    reset,
    setError,
    clearErrors,
    formState: { errors, isSubmitting },
  } = useForm<WeekOffFormValues>({
    resolver: zodResolver(weekOffSchema),
    defaultValues: { weeklyOffDays: normalizeWeeklyOffDays(company.weeklyOffDays) },
  })
  const alertMessage = errors.weeklyOffDays?.message || serverError

  function handleOpenChange(next: boolean) {
    setOpen(next)
    setServerError(null)
    clearErrors()
    if (next) {
      reset({ weeklyOffDays: normalizeWeeklyOffDays(company.weeklyOffDays) })
    }
  }

  async function onSubmit(values: WeekOffFormValues) {
    setServerError(null)
    try {
      const res = await fetch('/api/calendar/week-off', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          companyId: company.id,
          weeklyOffDays: [...values.weeklyOffDays].sort((a, b) => a - b),
        }),
      })
      const json = await res.json().catch(() => ({}))
      if (!res.ok) {
        const msg = json.error || 'Something went wrong.'
        setError('weeklyOffDays', { message: msg })
        setServerError(msg)
        toast({ title: 'Error', description: msg, variant: 'destructive' })
        return
      }
      toast({ title: 'Week-off policy updated', description: `${company.code} week-off days saved.` })
      setOpen(false)
      router.refresh()
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Something went wrong.'
      setServerError(msg)
      toast({ title: 'Error', description: msg, variant: 'destructive' })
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
        <form onSubmit={handleSubmit(onSubmit)} className="space-y-4">
          <Controller
            name="weeklyOffDays"
            control={control}
            render={({ field }) => (
              <fieldset className="space-y-2" aria-describedby={alertMessage ? errorId : undefined}>
                <legend className="text-sm font-medium">Weekly off days</legend>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
                  {WEEKDAY_OPTIONS.map((option) => {
                    const id = `weekoff-${company.id}-${option.value}`
                    const isChecked = field.value.includes(option.value)
                    return (
                      <div key={option.value} className="flex items-center gap-2.5 min-h-11 px-2 rounded-md border">
                        <Checkbox
                          id={id}
                          name={`weeklyOffDay-${option.value}`}
                          autoFocus={option.value === WEEKDAY_OPTIONS[0].value}
                          checked={isChecked}
                          onCheckedChange={(checked) => {
                            setServerError(null)
                            const next = checked === true
                              ? [...field.value, option.value]
                              : field.value.filter((d) => d !== option.value)
                            field.onChange(next)
                          }}
                          aria-invalid={Boolean(alertMessage)}
                        />
                        <Label htmlFor={id} className="font-normal flex-1 cursor-pointer">
                          {option.label}
                        </Label>
                      </div>
                    )
                  })}
                </div>
              </fieldset>
            )}
          />
          {alertMessage && (
            <p id={errorId} role="alert" aria-live="polite" className="text-sm text-destructive">
              {alertMessage}
            </p>
          )}
          <div className="flex justify-end gap-2">
            <Button type="button" variant="outline" onClick={() => handleOpenChange(false)} disabled={isSubmitting} className="min-h-11">
              Cancel
            </Button>
            <Button type="submit" className="min-h-11" disabled={isSubmitting}>
              {isSubmitting && <Loader2 className="h-4 w-4 mr-2 animate-spin" />}
              Save Policy
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  )
}
