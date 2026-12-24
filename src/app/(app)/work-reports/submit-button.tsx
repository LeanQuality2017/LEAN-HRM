'use client'

import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { useForm } from 'react-hook-form'
import { zodResolver } from '@hookform/resolvers/zod'
import { z } from 'zod'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogTrigger } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'
import { toast } from '@/hooks/use-toast'
import { Plus, Loader2 } from 'lucide-react'

const workReportSubmitFormSchema = z.object({
  date: z.string().min(1, 'Date is required.'),
  hoursWorked: z.string().refine(
    (v) => v === '' || (!Number.isNaN(Number(v)) && Number(v) >= 0 && Number(v) <= 24),
    'Hours worked must be between 0 and 24'
  ),
  tasks: z.string().trim().min(1, 'Tasks description is required.').max(2000, 'Tasks cannot exceed 2000 characters'),
  blockers: z.string().trim().max(2000, 'Blockers cannot exceed 2000 characters'),
})

export function SubmitReportButton() {
  const router = useRouter()
  const [open, setOpen] = useState(false)
  const [serverError, setServerError] = useState<string | null>(null)
  const { register, handleSubmit, reset, setError, clearErrors, formState: { errors, isSubmitting } } = useForm<z.infer<typeof workReportSubmitFormSchema>>({
    resolver: zodResolver(workReportSubmitFormSchema),
    defaultValues: { date: new Date().toISOString().slice(0, 10), tasks: '', hoursWorked: '8', blockers: '' },
  })
  const alertMessage = errors.date?.message || errors.hoursWorked?.message || errors.tasks?.message || errors.blockers?.message || serverError

  async function onSubmit(values: z.infer<typeof workReportSubmitFormSchema>) {
    setServerError(null)
    const res = await fetch('/api/work-reports', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...values, hoursWorked: Number(values.hoursWorked) || 8 }),
    })
    const json = await res.json()
    if (!res.ok) {
      const msg = json.error || 'Failed to submit report'
      const matched = /^(date|hoursWorked|tasks|blockers):\s*(.+)$/i.exec(msg)
      if (matched) setError(matched[1] as keyof typeof values, { message: matched[2] })
      else setServerError(msg)
      return toast({ title: 'Error', description: msg, variant: 'destructive' })
    }
    toast({ title: 'Report submitted', description: 'Your manager will review it.' })
    reset({ date: new Date().toISOString().slice(0, 10), tasks: '', hoursWorked: '8', blockers: '' })
    setOpen(false)
    router.refresh()
  }

  return (
    <Dialog open={open} onOpenChange={(next) => { setOpen(next); setServerError(null); clearErrors() }}>
      <DialogTrigger asChild>
        <Button type="button" data-tour="work-report-submit-button" className="min-h-11"><Plus className="h-4 w-4 mr-1.5" /> Submit EOD Report</Button>
      </DialogTrigger>
      <DialogContent data-tour="work-report-dialog" className="sm:max-w-md max-h-[85vh] overflow-y-auto">
        <DialogHeader><DialogTitle>Daily Work Report</DialogTitle></DialogHeader>
        <form className="space-y-3" onSubmit={handleSubmit(onSubmit, () => { setServerError(null); toast({ title: 'Tasks required', variant: 'destructive' }) })}>
          {alertMessage && (
            <p role="alert" aria-live="polite" className="text-xs text-destructive border border-destructive/30 bg-destructive/5 rounded-md px-3 py-2">
              {alertMessage}
            </p>
          )}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <Label htmlFor="report-date">Date</Label>
              <Input id="report-date" type="date" autoFocus className="min-h-11 tabular-nums" aria-invalid={Boolean(errors.date)} {...register('date')} />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="report-hours">Hours Worked</Label>
              <Input id="report-hours" type="number" min="1" max="16" step="0.5" className="min-h-11 tabular-nums" aria-invalid={Boolean(errors.hoursWorked)} {...register('hoursWorked')} />
            </div>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="report-tasks">What did you work on today?</Label>
            <Textarea id="report-tasks" rows={4} placeholder="Tasks completed, progress, meetings attended..." aria-invalid={Boolean(errors.tasks)} {...register('tasks')} />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="report-blockers">Blockers (optional)</Label>
            <Input id="report-blockers" className="min-h-11" placeholder="Anything blocking you?" aria-invalid={Boolean(errors.blockers)} {...register('blockers')} />
          </div>
          <div className="flex justify-end gap-2 pt-1">
            <Button type="button" variant="outline" className="min-h-11" onClick={() => setOpen(false)}>Cancel</Button>
            <Button type="submit" disabled={isSubmitting} className="min-h-11">
              {isSubmitting && <Loader2 className="h-4 w-4 animate-spin mr-2" />} Submit Report
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  )
}
