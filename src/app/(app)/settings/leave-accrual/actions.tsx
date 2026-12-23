'use client'

import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { Controller, useForm, useWatch } from 'react-hook-form'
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
import { Loader2, Play } from 'lucide-react'

const MONTH_OPTIONS = [
  { value: 1, label: '1 — January' },
  { value: 2, label: '2 — February' },
  { value: 3, label: '3 — March' },
  { value: 4, label: '4 — April' },
  { value: 5, label: '5 — May' },
  { value: 6, label: '6 — June' },
  { value: 7, label: '7 — July' },
  { value: 8, label: '8 — August' },
  { value: 9, label: '9 — September' },
  { value: 10, label: '10 — October' },
  { value: 11, label: '11 — November' },
  { value: 12, label: '12 — December' },
] as const

const leaveAccrualSchema = z.object({
  year: z.number().int().min(2000).max(2100),
  month: z.number().int().min(1).max(12),
  dryRun: z.boolean(),
})

type LeaveAccrualValues = z.infer<typeof leaveAccrualSchema>

export interface AccrualCompany {
  id: string
  code: string
  name: string
  timezone: string
}

interface AccrualRunResponseData {
  totalEmployees: number
  processedRecords: number
  creditedRecords: number
  skippedRecords: number
  dryRun: boolean
}

export function RunLeaveAccrualButton({
  company,
  defaultYear,
  defaultMonth,
}: {
  company: AccrualCompany
  defaultYear: number
  defaultMonth: number
}) {
  const router = useRouter()
  const [open, setOpen] = useState(false)
  const [serverError, setServerError] = useState('')
  const [previewResult, setPreviewResult] = useState<AccrualRunResponseData | null>(null)
  const { register, control, handleSubmit, reset, setError, clearErrors, formState: { errors, isSubmitting } } = useForm<LeaveAccrualValues>({
    resolver: zodResolver(leaveAccrualSchema),
    defaultValues: { year: defaultYear, month: defaultMonth, dryRun: true },
  })
  const [year, month, dryRun] = useWatch({ control, name: ['year', 'month', 'dryRun'] })
  const alertMessage = Object.values(errors)[0]?.message || serverError

  const yearOptions = [defaultYear - 1, defaultYear]

  function handleOpenChange(next: boolean) {
    setOpen(next)
    setServerError('')
    clearErrors()
    if (next) {
      reset({ year: defaultYear, month: defaultMonth, dryRun: true })
      setPreviewResult(null)
    }
  }

  async function onSubmit(values: LeaveAccrualValues) {
    setServerError('')
    try {
      const res = await fetch('/api/leave/accrual', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          companyId: company.id,
          year: Number(values.year),
          month: Number(values.month),
          dryRun: values.dryRun,
        }),
      })
      const json = await res.json().catch(() => ({}))
      if (!res.ok) {
        const msg = json.error || 'Failed to run leave accrual.'
        const matched = /^(year|month|dryRun):\s*(.+)$/i.exec(msg)
        if (matched) setError(matched[1] as keyof LeaveAccrualValues, { message: matched[2] })
        setServerError(msg)
        toast({ title: 'Error', description: msg, variant: 'destructive' })
        return
      }

      const data = json.data as AccrualRunResponseData
      if (data.dryRun) {
        setPreviewResult(data)
        toast({
          title: 'Dry run — nothing was written',
          description: `${company.code} (${values.year}-${String(values.month).padStart(2, '0')}): ${data.totalEmployees} employees, ${data.creditedRecords} would be credited, ${data.skippedRecords} skipped.`,
        })
      } else {
        toast({
          title: 'Leave accrual completed',
          description: `${company.code} (${values.year}-${String(values.month).padStart(2, '0')}): ${data.totalEmployees} employees, ${data.creditedRecords} credited, ${data.skippedRecords} skipped.`,
        })
        setOpen(false)
        router.refresh()
      }
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Failed to run leave accrual.'
      setServerError(msg)
      toast({ title: 'Error', description: msg, variant: 'destructive' })
    }
  }

  const yearId = `accrual-year-${company.id}`
  const monthId = `accrual-month-${company.id}`
  const dryRunId = `accrual-dryrun-${company.id}`
  const errorId = `accrual-error-${company.id}`

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogTrigger asChild>
        <Button type="button" variant="outline" className="w-full min-h-11">
          <Play className="h-4 w-4 mr-2" />
          Run monthly accrual
        </Button>
      </DialogTrigger>
      <DialogContent className="max-w-[calc(100vw-2rem)] sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Run Monthly Leave Accrual ({company.code})</DialogTitle>
          <DialogDescription>
            Idempotent accrual for {company.name} ({company.timezone}). Already-accrued employee leave types for the selected month are skipped.
          </DialogDescription>
        </DialogHeader>
        <form onSubmit={handleSubmit(onSubmit)} className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <Label htmlFor={yearId}>Year</Label>
              <select
                id={yearId}
                {...register('year', {
                  valueAsNumber: true,
                  onChange: () => {
                    setPreviewResult(null)
                    setServerError('')
                  },
                })}
                className="flex h-11 w-full rounded-md border border-input bg-background px-3 py-2 text-sm ring-offset-background focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2"
              >
                {yearOptions.map((y) => (
                  <option key={y} value={y}>
                    {y}
                  </option>
                ))}
              </select>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor={monthId}>Month</Label>
              <select
                id={monthId}
                {...register('month', {
                  valueAsNumber: true,
                  onChange: () => {
                    setPreviewResult(null)
                    setServerError('')
                  },
                })}
                className="flex h-11 w-full rounded-md border border-input bg-background px-3 py-2 text-sm ring-offset-background focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2"
              >
                {MONTH_OPTIONS.map((m) => (
                  <option key={m.value} value={m.value}>
                    {m.label}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="flex items-center gap-2.5 min-h-11 px-3 rounded-md border">
            <Controller name="dryRun" control={control} render={({ field }) => (
              <Checkbox
                id={dryRunId}
                checked={field.value}
                onCheckedChange={(checked) => {
                  field.onChange(checked === true)
                  setPreviewResult(null)
                }}
              />
            )} />
            <Label htmlFor={dryRunId} className="font-normal flex-1 cursor-pointer">
              Dry run first
            </Label>
          </div>

          <div className="rounded-md bg-muted/50 p-3 text-sm space-y-1">
            <p className="font-medium">Run Summary</p>
            <p className="text-muted-foreground">
              Company: <span className="font-mono text-foreground">{company.code}</span> · Period:{' '}
              <span className="font-mono text-foreground">
                {year}-{String(month).padStart(2, '0')}
              </span>
            </p>
            <p className="text-muted-foreground">
              Mode:{' '}
              <span className="text-foreground font-medium">
                {dryRun ? 'Dry run (no database writes)' : 'Live run (credits eligible balances)'}
              </span>
            </p>
          </div>

          {previewResult && (
            <div className="rounded-md border p-3 text-sm space-y-1 bg-muted/30" aria-live="polite">
              <p className="font-medium">Dry run — nothing was written</p>
              <p className="text-muted-foreground tabular-nums">
                Employees: {previewResult.totalEmployees} · Would credit: {previewResult.creditedRecords} · Skipped: {previewResult.skippedRecords}
              </p>
            </div>
          )}

          {alertMessage && (
            <p id={errorId} role="alert" aria-live="polite" className="text-sm text-destructive">
              {alertMessage}
            </p>
          )}

          <div className="flex justify-end gap-2">
            <Button
              type="button"
              variant="outline"
              onClick={() => handleOpenChange(false)}
              disabled={isSubmitting}
              className="min-h-11"
            >
              Cancel
            </Button>
            <Button
              type="submit"
              className="min-h-11"
              disabled={isSubmitting}
            >
              {isSubmitting && <Loader2 className="h-4 w-4 mr-2 animate-spin" />}
              {dryRun ? 'Preview Accrual' : 'Run Accrual'}
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  )
}

export function RunCarryForwardButton({
  company,
  defaultYear,
  defaultMonth,
}: {
  company: AccrualCompany
  defaultYear: number
  defaultMonth: number
}) {
  const router = useRouter()
  const [busy, setBusy] = useState(false)
  const [previewText, setPreviewText] = useState('')

  async function runCf(dryRun: boolean) {
    setBusy(true)
    try {
      const res = await fetch('/api/leave/carry-forward', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          companyId: company.id,
          year: defaultYear,
          month: defaultMonth,
          dryRun,
        }),
      })
      const json = await res.json().catch(() => ({}))
      if (!res.ok) {
        toast({
          title: 'Carry-forward failed',
          description: json.error || 'Could not run carry forward.',
          variant: 'destructive',
        })
        return
      }
      const d = json.data as {
        creditedRecords: number
        skippedRecords: number
        totalDaysCredited: string
        dryRun: boolean
      }
      if (d.dryRun) {
        setPreviewText(
          `Dry run: ${d.creditedRecords} eligible, ${d.totalDaysCredited} day(s) would carry forward.`
        )
      } else {
        setPreviewText('')
        toast({
          title: 'Carry forward completed',
          description: `${company.code}: ${d.creditedRecords} credited (${d.totalDaysCredited} day(s)), ${d.skippedRecords} skipped.`,
        })
        router.refresh()
      }
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="space-y-2 pt-1 border-t">
      <div className="flex gap-2">
        <Button
          type="button"
          variant="outline"
          size="sm"
          className="flex-1 min-h-10"
          disabled={busy}
          onClick={() => void runCf(true)}
        >
          Preview CF (1/mo)
        </Button>
        <Button
          type="button"
          size="sm"
          className="flex-1 min-h-10"
          disabled={busy}
          onClick={() => void runCf(false)}
        >
          Run Carry Forward
        </Button>
      </div>
      {previewText && (
        <p className="text-xs text-muted-foreground">{previewText}</p>
      )}
    </div>
  )
}
