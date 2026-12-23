'use client'

import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { Controller, useForm } from 'react-hook-form'
import { zodResolver } from '@hookform/resolvers/zod'
import { z } from 'zod'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogTrigger } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { toast } from '@/hooks/use-toast'
import { Loader2, Plus, ClipboardEdit } from 'lucide-react'

const newAssessmentSchema = z.object({
  batchId: z.string().trim().min(1, 'Batch and title are required'),
  title: z.string().trim().min(1, 'Batch and title are required').max(120),
  date: z.string().trim().min(1, 'Date is required'),
  maxScore: z.string().trim().min(1),
  passingScore: z.string().trim(),
})

const enterResultsSchema = z.object({
  scores: z.record(z.string(), z.string()),
})

type NewAssessmentValues = z.infer<typeof newAssessmentSchema>
type EnterResultsValues = z.infer<typeof enterResultsSchema>

export function NewAssessmentButton({ batches }: { batches: { id: string; name: string }[] }) {
  const router = useRouter()
  const [open, setOpen] = useState(false)
  const [serverError, setServerError] = useState<string | null>(null)
  const defaultValues = (): NewAssessmentValues => ({ batchId: '', title: '', date: new Date().toISOString().slice(0, 10), maxScore: '100', passingScore: '' })
  const { register, control, handleSubmit, reset, setError, clearErrors, formState: { errors, isSubmitting } } = useForm<NewAssessmentValues>({
    resolver: zodResolver(newAssessmentSchema),
    defaultValues: defaultValues(),
  })
  const alertMessage = Object.values(errors)[0]?.message || serverError

  async function onSubmit(values: NewAssessmentValues) {
    setServerError(null)
    try {
      const payload = {
        batchId: values.batchId,
        title: values.title,
        date: values.date,
        maxScore: values.maxScore,
        ...(values.passingScore !== '' ? { passingScore: Number(values.passingScore) } : {}),
      }
      const res = await fetch('/api/assessments', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) })
      const json = await res.json().catch(() => ({}))
      if (!res.ok) {
        const msg = json.error || 'Failed to create assessment'
        const matched = /^(batchId|title|date|maxScore):\s*(.+)$/i.exec(msg)
        if (matched) setError(matched[1] as keyof NewAssessmentValues, { message: matched[2] })
        setServerError(msg)
        return toast({ title: 'Error', description: msg, variant: 'destructive' })
      }
      toast({ title: 'Assessment created' })
      setOpen(false)
      reset(defaultValues())
      router.refresh()
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Failed to create assessment'
      setServerError(msg)
      toast({ title: 'Error', description: msg, variant: 'destructive' })
    }
  }

  return (
    <Dialog open={open} onOpenChange={(next) => { setOpen(next); setServerError(null); clearErrors(); if (!next) reset(defaultValues()) }}>
      <DialogTrigger asChild><Button type="button" className="min-h-11"><Plus className="h-4 w-4 mr-1.5" /> New Assessment</Button></DialogTrigger>
      <DialogContent className="sm:max-w-xs">
        <DialogHeader><DialogTitle>New Assessment</DialogTitle></DialogHeader>
        <form className="space-y-3" onSubmit={handleSubmit(onSubmit, (errs) => { toast({ title: Object.values(errs)[0]?.message || 'Batch and title are required', variant: 'destructive' }) })}>
          {alertMessage && (
            <p role="alert" aria-live="polite" className="text-xs text-destructive border border-destructive/30 bg-destructive/5 rounded-md px-3 py-2">
              {alertMessage}
            </p>
          )}
          <div className="space-y-1.5">
            <Label htmlFor="assessment-batch">Batch</Label>
            <Controller name="batchId" control={control} render={({ field }) => (
              <Select value={field.value} onValueChange={field.onChange}>
                <SelectTrigger id="assessment-batch" name="batchId" autoFocus className="min-h-11" aria-invalid={Boolean(errors.batchId)}><SelectValue placeholder="Select batch" /></SelectTrigger>
                <SelectContent>{batches.map((b) => <SelectItem key={b.id} value={b.id}>{b.name}</SelectItem>)}</SelectContent>
              </Select>
            )} />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="assessment-title">Title</Label>
            <Input id="assessment-title" className="min-h-11" aria-invalid={Boolean(errors.title)} {...register('title')} />
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div className="space-y-1.5">
              <Label htmlFor="assessment-date">Date</Label>
              <Input id="assessment-date" type="date" className="min-h-11" {...register('date')} />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="assessment-max-score">Max Score</Label>
              <Input id="assessment-max-score" type="number" className="min-h-11" {...register('maxScore')} />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="assessment-passing-score">Pass Marks (Opt.)</Label>
              <Input id="assessment-passing-score" type="number" min="0" step="0.5" placeholder="Optional" className="min-h-11" {...register('passingScore')} />
            </div>
          </div>
          <div className="flex justify-end gap-2 pt-1">
            <Button type="button" variant="outline" className="min-h-11" onClick={() => setOpen(false)} disabled={isSubmitting}>Cancel</Button>
            <Button type="submit" disabled={isSubmitting} className="min-h-11">
              {isSubmitting && <Loader2 className="h-4 w-4 animate-spin mr-2" />} Create
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  )
}

export function EnterResultsButton({ assessment, students }: {
  assessment: { id: string; title: string; maxScore: number }
  students: { id: string; name: string; code: string }[]
}) {
  const router = useRouter()
  const [open, setOpen] = useState(false)
  const [serverError, setServerError] = useState<string | null>(null)
  const { register, handleSubmit, clearErrors, formState: { isSubmitting } } = useForm<EnterResultsValues>({
    resolver: zodResolver(enterResultsSchema),
    defaultValues: { scores: {} },
  })

  async function onSubmit(values: EnterResultsValues) {
    setServerError(null)
    try {
      const results = Object.entries(values.scores)
        .filter(([, v]) => v !== '' && v !== undefined)
        .map(([studentId, score]) => ({ studentId, score: Number(score) }))
      const res = await fetch(`/api/assessments?id=${assessment.id}`, {
        method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ results }),
      })
      if (!res.ok) {
        const json = await res.json().catch(() => ({}))
        const msg = json.error || 'Failed to save results'
        setServerError(msg)
        return toast({ title: 'Error', description: msg, variant: 'destructive' })
      }
      toast({ title: 'Results saved' })
      setOpen(false)
      router.refresh()
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Failed to save results'
      setServerError(msg)
      toast({ title: 'Error', description: msg, variant: 'destructive' })
    }
  }

  return (
    <Dialog open={open} onOpenChange={(next) => { setOpen(next); setServerError(null); clearErrors() }}>
      <DialogTrigger asChild>
        <Button type="button" size="sm" variant="outline" className="min-h-11"><ClipboardEdit className="h-3.5 w-3.5 mr-1" /> Enter Results</Button>
      </DialogTrigger>
      <DialogContent className="sm:max-w-sm max-h-[80vh] overflow-y-auto">
        <DialogHeader><DialogTitle>Results: {assessment.title} <span className="text-muted-foreground font-normal">(max {assessment.maxScore})</span></DialogTitle></DialogHeader>
        <form className="space-y-2" onSubmit={handleSubmit(onSubmit)}>
          {serverError && (
            <p role="alert" aria-live="polite" className="text-xs text-destructive border border-destructive/30 bg-destructive/5 rounded-md px-3 py-2">
              {serverError}
            </p>
          )}
          {students.map((s, idx) => (
            <div key={s.id} className="flex items-center gap-2">
              <Label htmlFor={`score-${assessment.id}-${s.id}`} className="text-sm font-normal flex-1 truncate">
                {s.name} <span className="text-xs font-mono text-muted-foreground">{s.code}</span>
              </Label>
              <Input
                id={`score-${assessment.id}-${s.id}`}
                type="number"
                autoFocus={idx === 0}
                className="w-20 min-h-11 tabular-nums"
                min="0"
                max={assessment.maxScore}
                {...register(`scores.${s.id}`)}
              />
            </div>
          ))}
          {!students.length && <p className="text-sm text-muted-foreground text-center py-2">No students enrolled in this batch.</p>}
          <div className="flex justify-end gap-2 pt-2">
            <Button type="button" variant="outline" className="min-h-11" onClick={() => setOpen(false)} disabled={isSubmitting}>Cancel</Button>
            <Button type="submit" disabled={isSubmitting || !students.length} className="min-h-11">
              {isSubmitting && <Loader2 className="h-4 w-4 animate-spin mr-2" />} Save Results
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  )
}
