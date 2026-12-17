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
import { Loader2, Plus, Pencil } from 'lucide-react'
import { STUDENT_STATUSES } from '@/lib/constants'

const addStudentSchema = z.object({
  name: z.string().trim().min(1, 'Name is required').max(120),
  email: z.string().trim().max(120),
  phone: z.string().trim().max(40),
  qualification: z.string().trim().max(120),
  status: z.string().trim().min(1),
  batchId: z.string().trim().min(1),
})

const editStudentSchema = z.object({
  name: z.string().trim().min(1, 'Name is required').max(120),
  phone: z.string().trim().max(40),
  qualification: z.string().trim().max(120),
  status: z.string().trim().min(1),
  batchId: z.string().trim().min(1),
})

type AddStudentValues = z.infer<typeof addStudentSchema>
type EditStudentValues = z.infer<typeof editStudentSchema>

export function AddStudentButton({ batches }: { batches: { id: string; name: string }[] }) {
  const router = useRouter()
  const [open, setOpen] = useState(false)
  const [serverError, setServerError] = useState<string | null>(null)
  const defaultValues: AddStudentValues = { name: '', email: '', phone: '', qualification: '', status: 'ENQUIRY', batchId: 'none' }
  const { register, control, handleSubmit, reset, setError, clearErrors, formState: { errors, isSubmitting } } = useForm<AddStudentValues>({
    resolver: zodResolver(addStudentSchema),
    defaultValues,
  })
  const alertMessage = Object.values(errors)[0]?.message || serverError

  async function onSubmit(values: AddStudentValues) {
    setServerError(null)
    try {
      const res = await fetch('/api/students', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...values, email: values.email || null, batchId: values.batchId === 'none' ? null : values.batchId }),
      })
      const json = await res.json().catch(() => ({}))
      if (!res.ok) {
        const msg = json.error || 'Failed to register student'
        const matched = /^(name|email|phone|qualification|status|batchId):\s*(.+)$/i.exec(msg)
        if (matched) setError(matched[1] as keyof AddStudentValues, { message: matched[2] })
        setServerError(msg)
        return toast({ title: 'Error', description: msg, variant: 'destructive' })
      }
      toast({ title: 'Student registered.' })
      setOpen(false)
      reset(defaultValues)
      router.refresh()
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Failed to register student'
      setServerError(msg)
      toast({ title: 'Error', description: msg, variant: 'destructive' })
    }
  }

  return (
    <Dialog open={open} onOpenChange={(next) => { setOpen(next); setServerError(null); clearErrors(); if (!next) reset(defaultValues) }}>
      <DialogTrigger asChild>
        <Button type="button" className="min-h-11"><Plus className="h-4 w-4 mr-1.5" /> Register Student</Button>
      </DialogTrigger>
      <DialogContent className="sm:max-w-sm max-h-[85vh] overflow-y-auto">
        <DialogHeader><DialogTitle>Register Student</DialogTitle></DialogHeader>
        <form className="space-y-3" onSubmit={handleSubmit(onSubmit, () => { toast({ title: 'Name required', variant: 'destructive' }) })}>
          {alertMessage && (
            <p role="alert" aria-live="polite" className="text-xs text-destructive border border-destructive/30 bg-destructive/5 rounded-md px-3 py-2">
              {alertMessage}
            </p>
          )}
          <div className="space-y-1.5">
            <Label htmlFor="add-student-name">Name *</Label>
            <Input id="add-student-name" autoFocus className="min-h-11" aria-invalid={Boolean(errors.name)} {...register('name')} />
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <Label htmlFor="add-student-email">Contact Email</Label>
              <Input id="add-student-email" type="email" className="min-h-11" {...register('email')} />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="add-student-phone">Phone</Label>
              <Input id="add-student-phone" className="min-h-11" {...register('phone')} />
            </div>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="add-student-qualification">Qualification</Label>
            <Input id="add-student-qualification" className="min-h-11" placeholder="B.E. / B.Com / Diploma..." {...register('qualification')} />
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <Label htmlFor="add-student-status">Status</Label>
              <Controller name="status" control={control} render={({ field }) => (
                <Select value={field.value} onValueChange={field.onChange}>
                  <SelectTrigger id="add-student-status" name="status" className="min-h-11"><SelectValue /></SelectTrigger>
                  <SelectContent>{STUDENT_STATUSES.map((s) => <SelectItem key={s} value={s}>{s.replaceAll('_', ' ')}</SelectItem>)}</SelectContent>
                </Select>
              )} />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="add-student-batch">Enroll in Batch</Label>
              <Controller name="batchId" control={control} render={({ field }) => (
                <Select value={field.value} onValueChange={field.onChange}>
                  <SelectTrigger id="add-student-batch" name="batchId" className="min-h-11"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="none">Not now</SelectItem>
                    {batches.map((b) => <SelectItem key={b.id} value={b.id}>{b.name}</SelectItem>)}
                  </SelectContent>
                </Select>
              )} />
            </div>
          </div>
          <div className="flex justify-end gap-2 pt-1">
            <Button type="button" variant="outline" className="min-h-11" onClick={() => setOpen(false)} disabled={isSubmitting}>Cancel</Button>
            <Button type="submit" disabled={isSubmitting} className="min-h-11">
              {isSubmitting && <Loader2 className="h-4 w-4 animate-spin mr-2" />} Register
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  )
}

export function EditStudentButton({ student, batches }: { student: { id: string; name: string; phone: string; qualification: string; status: string; batchId: string | null }; batches: { id: string; name: string }[] }) {
  const router = useRouter()
  const [open, setOpen] = useState(false)
  const [serverError, setServerError] = useState<string | null>(null)
  const initialValues: EditStudentValues = { name: student.name, phone: student.phone, qualification: student.qualification, status: student.status, batchId: student.batchId ?? 'none' }
  const { register, control, handleSubmit, reset, setError, clearErrors, formState: { errors, isSubmitting } } = useForm<EditStudentValues>({
    resolver: zodResolver(editStudentSchema),
    defaultValues: initialValues,
  })
  const alertMessage = Object.values(errors)[0]?.message || serverError

  async function onSubmit(values: EditStudentValues) {
    setServerError(null)
    try {
      const res = await fetch(`/api/students?id=${student.id}`, {
        method: 'PATCH', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: values.name, phone: values.phone, qualification: values.qualification, status: values.status }),
      })
      if (!res.ok) {
        const json = await res.json().catch(() => ({}))
        const msg = json.error || 'Failed to update student'
        const matched = /^(name|phone|qualification|status|batchId):\s*(.+)$/i.exec(msg)
        if (matched) setError(matched[1] as keyof EditStudentValues, { message: matched[2] })
        setServerError(msg)
        return toast({ title: 'Error', description: msg, variant: 'destructive' })
      }
      // batch change = enroll
      if (values.batchId && values.batchId !== 'none' && values.batchId !== student.batchId) {
        await fetch('/api/enroll', {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ studentId: student.id, batchId: values.batchId }),
        }).catch(() => null)
      }
      toast({ title: 'Student updated' })
      setOpen(false)
      router.refresh()
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Failed to update student'
      setServerError(msg)
      toast({ title: 'Error', description: msg, variant: 'destructive' })
    }
  }

  return (
    <Dialog open={open} onOpenChange={(next) => { setOpen(next); setServerError(null); clearErrors(); if (next) reset(initialValues) }}>
      <DialogTrigger asChild>
        <Button type="button" variant="ghost" size="icon" className="min-h-11 min-w-11" aria-label="Edit student"><Pencil className="h-3.5 w-3.5" /></Button>
      </DialogTrigger>
      <DialogContent className="sm:max-w-xs">
        <DialogHeader><DialogTitle>Edit Student</DialogTitle></DialogHeader>
        <form className="space-y-3" onSubmit={handleSubmit(onSubmit)}>
          {alertMessage && (
            <p role="alert" aria-live="polite" className="text-xs text-destructive border border-destructive/30 bg-destructive/5 rounded-md px-3 py-2">
              {alertMessage}
            </p>
          )}
          <div className="space-y-1.5">
            <Label htmlFor={`edit-student-name-${student.id}`}>Name</Label>
            <Input id={`edit-student-name-${student.id}`} autoFocus className="min-h-11" aria-invalid={Boolean(errors.name)} {...register('name')} />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor={`edit-student-phone-${student.id}`}>Phone</Label>
            <Input id={`edit-student-phone-${student.id}`} className="min-h-11" {...register('phone')} />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor={`edit-student-qual-${student.id}`}>Qualification</Label>
            <Input id={`edit-student-qual-${student.id}`} className="min-h-11" {...register('qualification')} />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor={`edit-student-status-${student.id}`}>Status</Label>
            <Controller name="status" control={control} render={({ field }) => (
              <Select value={field.value} onValueChange={field.onChange}>
                <SelectTrigger id={`edit-student-status-${student.id}`} name="status" className="min-h-11"><SelectValue /></SelectTrigger>
                <SelectContent>{STUDENT_STATUSES.map((s) => <SelectItem key={s} value={s}>{s.replaceAll('_', ' ')}</SelectItem>)}</SelectContent>
              </Select>
            )} />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor={`edit-student-batch-${student.id}`}>Batch</Label>
            <Controller name="batchId" control={control} render={({ field }) => (
              <Select value={field.value ?? 'none'} onValueChange={field.onChange}>
                <SelectTrigger id={`edit-student-batch-${student.id}`} name="batchId" className="min-h-11"><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="none">None</SelectItem>
                  {batches.map((b) => <SelectItem key={b.id} value={b.id}>{b.name}</SelectItem>)}
                </SelectContent>
              </Select>
            )} />
          </div>
          <div className="flex justify-end gap-2 pt-1">
            <Button type="button" variant="outline" className="min-h-11" onClick={() => setOpen(false)} disabled={isSubmitting}>Cancel</Button>
            <Button type="submit" disabled={isSubmitting} className="min-h-11">
              {isSubmitting && <Loader2 className="h-4 w-4 animate-spin mr-2" />} Save
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  )
}
