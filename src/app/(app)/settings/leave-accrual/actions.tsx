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
  const [loading, setLoading] = useState(false)
  const [year, setYear] = useState(defaultYear)
  const [month, setMonth] = useState(defaultMonth)
  const [dryRun, setDryRun] = useState(true)
  const [error, setError] = useState('')
  const [previewResult, setPreviewResult] = useState<AccrualRunResponseData | null>(null)

  const yearOptions = [defaultYear - 1, defaultYear]

  function handleOpenChange(next: boolean) {
    setOpen(next)
    if (next) {
      setYear(defaultYear)
      setMonth(defaultMonth)
      setDryRun(true)
      setError('')
      setPreviewResult(null)
    }
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault()
    setError('')
    setLoading(true)
    try {
      const res = await fetch('/api/leave/accrual', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          companyId: company.id,
          year,
          month,
          dryRun,
        }),
      })
      const json = await res.json().catch(() => ({}))
      if (!res.ok) {
        setError(json.error || 'Failed to run leave accrual.')
        return
      }

      const data = json.data as AccrualRunResponseData
      if (data.dryRun) {
        setPreviewResult(data)
        toast({
          title: 'Dry run — nothing was written',
          description: `${company.code} (${year}-${String(month).padStart(2, '0')}): ${data.totalEmployees} employees, ${data.creditedRecords} would be credited, ${data.skippedRecords} skipped.`,
        })
      } else {
        toast({
          title: 'Leave accrual completed',
          description: `${company.code} (${year}-${String(month).padStart(2, '0')}): ${data.totalEmployees} employees, ${data.creditedRecords} credited, ${data.skippedRecords} skipped.`,
        })
        setOpen(false)
        router.refresh()
      }
    } finally {
      setLoading(false)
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
        <form onSubmit={submit} className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <Label htmlFor={yearId}>Year</Label>
              <select
                id={yearId}
                name="year"
                value={year}
                onChange={(e) => {
                  setYear(Number(e.target.value))
                  setPreviewResult(null)
                  setError('')
                }}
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
                name="month"
                value={month}
                onChange={(e) => {
                  setMonth(Number(e.target.value))
                  setPreviewResult(null)
                  setError('')
                }}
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
            <Checkbox
              id={dryRunId}
              checked={dryRun}
              onCheckedChange={(checked) => {
                setDryRun(checked === true)
                setPreviewResult(null)
              }}
            />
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

          {error && (
            <p id={errorId} role="alert" aria-live="polite" className="text-sm text-destructive">
              {error}
            </p>
          )}

          <div className="flex justify-end gap-2">
            <Button
              type="button"
              variant="outline"
              onClick={() => handleOpenChange(false)}
              disabled={loading}
              className="min-h-11"
            >
              Cancel
            </Button>
            <Button
              type="submit"
              className="bg-teal-700 hover:bg-teal-800 text-white min-h-11"
              disabled={loading}
            >
              {loading && <Loader2 className="h-4 w-4 mr-2 animate-spin" />}
              {dryRun ? 'Preview Accrual' : 'Run Accrual'}
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  )
}
