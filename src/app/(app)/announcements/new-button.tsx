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
import { Textarea } from '@/components/ui/textarea'
import { toast } from '@/hooks/use-toast'
import { Loader2, Plus } from 'lucide-react'

const announcementFormSchema = z.object({
  companyId: z.string().trim().max(120),
  title: z.string().trim().min(1, 'Title is required.').max(120, 'Title cannot exceed 120 characters'),
  content: z.string().trim().min(1, 'Content is required.').max(2000, 'Content cannot exceed 2000 characters'),
})

type AnnouncementFormValues = z.infer<typeof announcementFormSchema>

export function NewAnnouncementButton({ companies }: { companies: { id: string; name: string }[] }) {
  const router = useRouter()
  const [open, setOpen] = useState(false)
  const [serverError, setServerError] = useState<string | null>(null)
  const {
    register,
    control,
    handleSubmit,
    reset,
    setError,
    clearErrors,
    formState: { errors, isSubmitting },
  } = useForm<AnnouncementFormValues>({
    resolver: zodResolver(announcementFormSchema),
    defaultValues: { title: '', content: '', companyId: 'all' },
  })

  const alertMessage =
    errors.title?.message || errors.content?.message || errors.companyId?.message || serverError

  async function onSubmit(values: AnnouncementFormValues) {
    setServerError(null)
    const res = await fetch('/api/announcements', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...values, companyId: values.companyId === 'all' ? null : values.companyId }),
    })
    const json = await res.json()
    if (!res.ok) {
      const msg = json.error || 'Failed to publish announcement'
      const matched = /^(title|content|companyId):\s*(.+)$/i.exec(msg)
      if (matched) {
        setError(matched[1] as keyof AnnouncementFormValues, { message: matched[2] })
      } else {
        setServerError(msg)
      }
      return toast({ title: 'Error', description: msg, variant: 'destructive' })
    }
    toast({ title: 'Announcement published', description: 'Relevant users have been notified.' })
    setOpen(false)
    reset({ title: '', content: '', companyId: 'all' })
    router.refresh()
  }

  function onInvalid() {
    setServerError(null)
    toast({ title: 'Title & content required', variant: 'destructive' })
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        setOpen(next)
        setServerError(null)
        clearErrors()
      }}
    >
      <DialogTrigger asChild>
        <Button type="button" className="min-h-11"><Plus className="h-4 w-4 mr-1.5" /> New Announcement</Button>
      </DialogTrigger>
      <DialogContent className="sm:max-w-sm max-h-[85vh] overflow-y-auto">
        <DialogHeader><DialogTitle>New Announcement</DialogTitle></DialogHeader>
        <form className="space-y-3" onSubmit={handleSubmit(onSubmit, onInvalid)}>
          {alertMessage && (
            <p role="alert" aria-live="polite" className="text-xs text-destructive border border-destructive/30 bg-destructive/5 rounded-md px-3 py-2">
              {alertMessage}
            </p>
          )}
          <div className="space-y-1.5">
            <Label htmlFor="ann-audience">Audience</Label>
            <Controller
              name="companyId"
              control={control}
              render={({ field }) => (
                <Select value={field.value} onValueChange={field.onChange} name="companyId">
                  <SelectTrigger id="ann-audience" name="companyId" autoFocus className="min-h-11"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all">Everyone (all companies)</SelectItem>
                    {companies.map((c) => <SelectItem key={c.id} value={c.id}>{c.name}</SelectItem>)}
                  </SelectContent>
                </Select>
              )}
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="ann-title">Title</Label>
            <Input id="ann-title" className="min-h-11" aria-invalid={Boolean(errors.title)} {...register('title')} />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="ann-content">Content</Label>
            <Textarea id="ann-content" rows={4} aria-invalid={Boolean(errors.content)} {...register('content')} />
          </div>
          <div className="flex justify-end gap-2 pt-1">
            <Button type="button" variant="outline" className="min-h-11" onClick={() => setOpen(false)}>Cancel</Button>
            <Button type="submit" disabled={isSubmitting} className="min-h-11">
              {isSubmitting && <Loader2 className="h-4 w-4 animate-spin mr-2" />} Publish
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  )
}
