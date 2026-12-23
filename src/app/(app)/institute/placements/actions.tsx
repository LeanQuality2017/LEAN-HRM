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
import { Loader2, Plus } from 'lucide-react'

const placementSchema = z.object({
  studentId: z.string().trim().min(1, 'Student, company and role are required'),
  companyName: z.string().trim().min(1, 'Student, company and role are required').max(120),
  role: z.string().trim().min(1, 'Student, company and role are required').max(120),
  salary: z.string().trim(),
  placedAt: z.string().trim(),
})

type PlacementValues = z.infer<typeof placementSchema>

export function RecordPlacementButton({ students }: { students: { id: string; name: string; code: string }[] }) {
  const router = useRouter()
  const [open, setOpen] = useState(false)
  const [serverError, setServerError] = useState<string | null>(null)
  const defaultValues = (): PlacementValues => ({ studentId: '', companyName: '', role: '', salary: '', placedAt: new Date().toISOString().slice(0, 10) })
  const { register, control, handleSubmit, reset, setError, clearErrors, formState: { errors, isSubmitting } } = useForm<PlacementValues>({
    resolver: zodResolver(placementSchema),
    defaultValues: defaultValues(),
  })
  const alertMessage = Object.values(errors)[0]?.message || serverError

  async function onSubmit(values: PlacementValues) {
    setServerError(null)
    try {
      const res = await fetch('/api/placements', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(values) })
      const json = await res.json().catch(() => ({}))
      if (!res.ok) {
        const msg = json.error || 'Failed to record placement'
        const matched = /^(studentId|companyName|role|salary|placedAt):\s*(.+)$/i.exec(msg)
        if (matched) setError(matched[1] as keyof PlacementValues, { message: matched[2] })
        setServerError(msg)
        return toast({ title: 'Error', description: msg, variant: 'destructive' })
      }
      toast({ title: 'Placement recorded', description: 'Record saved. Only a confirmed joining counts as placed.' })
      setOpen(false)
      reset(defaultValues())
      router.refresh()
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Failed to record placement'
      setServerError(msg)
      toast({ title: 'Error', description: msg, variant: 'destructive' })
    }
  }

  return (
    <Dialog open={open} onOpenChange={(next) => { setOpen(next); setServerError(null); clearErrors(); if (!next) reset(defaultValues()) }}>
      <DialogTrigger asChild>
        <Button type="button" className="min-h-11"><Plus className="h-4 w-4 mr-1.5" /> Record Placement</Button>
      </DialogTrigger>
      <DialogContent className="sm:max-w-xs">
        <DialogHeader><DialogTitle>Record Placement</DialogTitle></DialogHeader>
        <form className="space-y-3" onSubmit={handleSubmit(onSubmit, (errs) => { toast({ title: Object.values(errs)[0]?.message || 'Student, company and role are required', variant: 'destructive' }) })}>
          {alertMessage && (
            <p role="alert" aria-live="polite" className="text-xs text-destructive border border-destructive/30 bg-destructive/5 rounded-md px-3 py-2">
              {alertMessage}
            </p>
          )}
          <div className="space-y-1.5">
            <Label htmlFor="placement-student">Student</Label>
            <Controller name="studentId" control={control} render={({ field }) => (
              <Select value={field.value} onValueChange={field.onChange}>
                <SelectTrigger id="placement-student" name="studentId" autoFocus className="min-h-11" aria-invalid={Boolean(errors.studentId)}><SelectValue placeholder="Select student" /></SelectTrigger>
                <SelectContent>{students.map((s) => <SelectItem key={s.id} value={s.id}>{s.code} · {s.name}</SelectItem>)}</SelectContent>
              </Select>
            )} />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="placement-company">Company</Label>
            <Input id="placement-company" className="min-h-11" aria-invalid={Boolean(errors.companyName)} {...register('companyName')} />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="placement-role">Role</Label>
            <Input id="placement-role" className="min-h-11" aria-invalid={Boolean(errors.role)} {...register('role')} />
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <Label htmlFor="placement-salary">Annual CTC (₹)</Label>
              <Input id="placement-salary" inputMode="decimal" className="min-h-11" {...register('salary')} />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="placement-date">Placed On</Label>
              <Input id="placement-date" type="date" className="min-h-11" {...register('placedAt')} />
            </div>
          </div>
          <div className="flex justify-end gap-2 pt-1">
            <Button type="button" variant="outline" className="min-h-11" onClick={() => setOpen(false)} disabled={isSubmitting}>Cancel</Button>
            <Button type="submit" disabled={isSubmitting} className="min-h-11">
              {isSubmitting && <Loader2 className="h-4 w-4 animate-spin mr-2" />} Save Placement
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  )
}
