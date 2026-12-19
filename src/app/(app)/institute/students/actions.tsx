'use client'

import { useCallback, useEffect, useState } from 'react'
import { useRouter } from 'next/navigation'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogTrigger } from '@/components/ui/dialog'
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from '@/components/ui/alert-dialog'
import { toast } from '@/hooks/use-toast'
import { Archive, Eye, Loader2, RotateCcw } from 'lucide-react'
import { fmtDate, fmtMoney } from '@/lib/constants'

export function ArchiveStudentButton({
  student,
  open: controlledOpen,
  onOpenChange,
  hideTrigger = false,
  onSuccess,
}: {
  student: { id: string; code: string; name: string }
  open?: boolean
  onOpenChange?: (next: boolean) => void
  hideTrigger?: boolean
  onSuccess?: () => void
}) {
  const router = useRouter()
  const [internalOpen, setInternalOpen] = useState(false)
  const open = controlledOpen !== undefined ? controlledOpen : internalOpen
  const setOpen = (next: boolean) => {
    if (controlledOpen === undefined) setInternalOpen(next)
    onOpenChange?.(next)
  }
  const [submitting, setSubmitting] = useState(false)
  const [errorMsg, setErrorMsg] = useState<string | null>(null)

  async function onArchive() {
    setSubmitting(true)
    setErrorMsg(null)
    try {
      const res = await fetch(`/api/students/${student.id}/archive`, { method: 'POST' })
      const json = await res.json().catch(() => ({}))
      if (!res.ok) {
        const msg = json.error || 'Failed to archive student'
        setErrorMsg(msg)
        toast({ title: 'Error', description: msg, variant: 'destructive' })
        return
      }
      toast({ title: 'Student archived', description: `${student.name} (${student.code}) moved to archived records.` })
      setOpen(false)
      onSuccess?.()
      router.refresh()
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Failed to archive student'
      setErrorMsg(msg)
      toast({ title: 'Error', description: msg, variant: 'destructive' })
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <AlertDialog open={open} onOpenChange={(next) => { setOpen(next); if (!next) setErrorMsg(null) }}>
      {!hideTrigger && (
        <AlertDialogTrigger asChild>
          <Button
            type="button"
            variant="ghost"
            size="icon"
            className="min-h-11 min-w-11 text-muted-foreground hover:text-foreground"
            aria-label={`Archive ${student.name}`}
          >
            <Archive className="h-3.5 w-3.5" />
          </Button>
        </AlertDialogTrigger>
      )}
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>Archive Student Record?</AlertDialogTitle>
          <AlertDialogDescription>
            This moves <span className="font-medium text-foreground">{student.name}</span>{' '}
            (<span className="font-mono">{student.code}</span>) to the archived list.
            All fee payments, receipts, enrollments, assessments, placements, and documents remain preserved.
            The Student ID stays reserved and editing is locked until restored.
          </AlertDialogDescription>
        </AlertDialogHeader>
        {errorMsg && (
          <p role="alert" className="text-xs text-destructive border border-destructive/30 bg-destructive/5 rounded-md px-3 py-2">
            {errorMsg}
          </p>
        )}
        <AlertDialogFooter>
          <AlertDialogCancel className="min-h-11" disabled={submitting}>Cancel</AlertDialogCancel>
          <Button type="button" onClick={onArchive} disabled={submitting} className="min-h-11">
            {submitting && <Loader2 className="h-4 w-4 animate-spin mr-2" />} Archive Student
          </Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}

export function RestoreStudentButton({
  student,
  open: controlledOpen,
  onOpenChange,
  hideTrigger = false,
  onSuccess,
}: {
  student: { id: string; code: string; name: string }
  open?: boolean
  onOpenChange?: (next: boolean) => void
  hideTrigger?: boolean
  onSuccess?: () => void
}) {
  const router = useRouter()
  const [internalOpen, setInternalOpen] = useState(false)
  const open = controlledOpen !== undefined ? controlledOpen : internalOpen
  const setOpen = (next: boolean) => {
    if (controlledOpen === undefined) setInternalOpen(next)
    onOpenChange?.(next)
  }
  const [submitting, setSubmitting] = useState(false)
  const [errorMsg, setErrorMsg] = useState<string | null>(null)

  async function onRestore() {
    setSubmitting(true)
    setErrorMsg(null)
    try {
      const res = await fetch(`/api/students/${student.id}/restore`, { method: 'POST' })
      const json = await res.json().catch(() => ({}))
      if (!res.ok) {
        const msg = json.error || 'Failed to restore student'
        setErrorMsg(msg)
        toast({ title: 'Error', description: msg, variant: 'destructive' })
        return
      }
      toast({ title: 'Student restored', description: `${student.name} (${student.code}) is now active.` })
      setOpen(false)
      onSuccess?.()
      router.refresh()
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Failed to restore student'
      setErrorMsg(msg)
      toast({ title: 'Error', description: msg, variant: 'destructive' })
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <AlertDialog open={open} onOpenChange={(next) => { setOpen(next); if (!next) setErrorMsg(null) }}>
      {!hideTrigger && (
        <AlertDialogTrigger asChild>
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="min-h-11 gap-1.5"
            aria-label={`Restore ${student.name}`}
          >
            <RotateCcw className="h-3.5 w-3.5" /> Restore
          </Button>
        </AlertDialogTrigger>
      )}
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>Restore Student Record?</AlertDialogTitle>
          <AlertDialogDescription>
            This returns <span className="font-medium text-foreground">{student.name}</span>{' '}
            (<span className="font-mono">{student.code}</span>) to active students so enrollments,
            fee payments, assessments, placements, and edits are enabled again.
          </AlertDialogDescription>
        </AlertDialogHeader>
        {errorMsg && (
          <p role="alert" className="text-xs text-destructive border border-destructive/30 bg-destructive/5 rounded-md px-3 py-2">
            {errorMsg}
          </p>
        )}
        <AlertDialogFooter>
          <AlertDialogCancel className="min-h-11" disabled={submitting}>Cancel</AlertDialogCancel>
          <Button type="button" onClick={onRestore} disabled={submitting} className="min-h-11">
            {submitting && <Loader2 className="h-4 w-4 animate-spin mr-2" />} Restore Student
          </Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}

type StudentDetailPayload = {
  id: string
  code: string
  name: string
  email: string | null
  phone: string | null
  qualification: string | null
  status: string
  archivedAt: string | null
  archivedBy: { name: string } | null
  company: { code: string; name: string }
  createdAt: string
  enrollments: Array<{
    id: string
    status: string
    enrolledAt: string
    batch: { name: string; course: { name: string; code: string } }
  }>
  payments: Array<{
    id: string
    invoiceNo: string
    kind: string
    status: string
    amount: string
    paidAt: string
  }>
  results: Array<{
    id: string
    score: number
    remarks: string | null
    assessment: { title: string; date: string; maxScore: number }
  }>
  placements: Array<{
    id: string
    companyName: string
    role: string
    salary: string | null
    status: string
    placedAt: string
  }>
}

export function StudentDetailsButton({
  studentId,
  studentName,
  studentCode,
  defaultOpen = false,
  open: controlledOpen,
  onOpenChange,
  hideTrigger = false,
}: {
  studentId: string
  studentName: string
  studentCode: string
  defaultOpen?: boolean
  open?: boolean
  onOpenChange?: (next: boolean) => void
  hideTrigger?: boolean
}) {
  const [internalOpen, setInternalOpen] = useState(defaultOpen)
  const open = controlledOpen !== undefined ? controlledOpen : internalOpen
  const setOpen = (next: boolean) => {
    if (controlledOpen === undefined) setInternalOpen(next)
    onOpenChange?.(next)
  }
  const [loading, setLoading] = useState(false)
  const [errorMsg, setErrorMsg] = useState<string | null>(null)
  const [detail, setDetail] = useState<StudentDetailPayload | null>(null)

  const loadDetails = useCallback(async () => {
    setLoading(true)
    setErrorMsg(null)
    try {
      const res = await fetch(`/api/students?id=${studentId}`)
      const json = await res.json().catch(() => ({}))
      if (!res.ok) {
        setErrorMsg(json.error || 'Failed to load student details')
        return
      }
      setDetail(json.data ?? null)
    } catch (err: unknown) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to load student details')
    } finally {
      setLoading(false)
    }
  }, [studentId])

  useEffect(() => {
    if (defaultOpen || controlledOpen) {
      void loadDetails()
    }
  }, [defaultOpen, controlledOpen, loadDetails])

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        setOpen(next)
        if (next) {
          void loadDetails()
        }
      }}
    >
      {!hideTrigger && (
        <DialogTrigger asChild>
          <Button
            type="button"
            variant="ghost"
            size="icon"
            className="min-h-11 min-w-11"
            aria-label={`View details for ${studentName}`}
          >
            <Eye className="h-3.5 w-3.5" />
          </Button>
        </DialogTrigger>
      )}
      <DialogContent className="sm:max-w-lg max-h-[85vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>
            {studentName} <span className="font-mono text-sm font-normal text-muted-foreground">({studentCode})</span>
          </DialogTitle>
        </DialogHeader>
        {loading && (
          <div className="py-8 flex items-center justify-center text-sm text-muted-foreground gap-2">
            <Loader2 className="h-4 w-4 animate-spin" /> Loading record...
          </div>
        )}
        {errorMsg && (
          <p role="alert" className="text-xs text-destructive border border-destructive/30 bg-destructive/5 rounded-md px-3 py-2">
            {errorMsg}
          </p>
        )}
        {!loading && detail && (
          <div className="space-y-4 text-sm">
            {detail.archivedAt && (
              <div className="rounded-md border border-border bg-muted/40 px-3 py-2 text-xs text-muted-foreground">
                Archived on <span className="tabular-nums">{fmtDate(detail.archivedAt)}</span>
                {detail.archivedBy ? ` by ${detail.archivedBy.name}` : ''}. Editing is locked until restored.
              </div>
            )}
            <div className="grid grid-cols-2 gap-3 text-xs border-b border-border pb-3">
              <div><span className="text-muted-foreground block">Student ID</span><span className="font-mono font-medium">{detail.code}</span></div>
              <div><span className="text-muted-foreground block">Institute</span>{detail.company.code} — {detail.company.name}</div>
              <div><span className="text-muted-foreground block">Status</span>{detail.status.replaceAll('_', ' ')}</div>
              <div><span className="text-muted-foreground block">Qualification</span>{detail.qualification || '—'}</div>
              <div><span className="text-muted-foreground block">Email</span>{detail.email || '—'}</div>
              <div><span className="text-muted-foreground block">Phone</span>{detail.phone || '—'}</div>
            </div>
            <div>
              <h3 className="text-xs font-medium text-muted-foreground mb-1.5">Enrollments ({detail.enrollments.length})</h3>
              {detail.enrollments.length ? (
                <ul className="space-y-1 text-xs">
                  {detail.enrollments.map((en) => (
                    <li key={en.id} className="flex justify-between gap-2">
                      <span>{en.batch.name} · {en.batch.course.name}</span>
                      <span className="text-muted-foreground">{en.status}</span>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="text-xs text-muted-foreground">No batch enrollments.</p>
              )}
            </div>
            <div>
              <h3 className="text-xs font-medium text-muted-foreground mb-1.5">Fee Payments ({detail.payments.length})</h3>
              {detail.payments.length ? (
                <ul className="space-y-1 text-xs">
                  {detail.payments.map((p) => (
                    <li key={p.id} className="flex justify-between gap-2 tabular-nums">
                      <span className="font-mono">{p.invoiceNo} ({p.kind})</span>
                      <span>{fmtMoney(p.amount)} · {p.status}</span>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="text-xs text-muted-foreground">No fee records.</p>
              )}
            </div>
            <div>
              <h3 className="text-xs font-medium text-muted-foreground mb-1.5">Assessments ({detail.results.length})</h3>
              {detail.results.length ? (
                <ul className="space-y-1 text-xs">
                  {detail.results.map((r) => (
                    <li key={r.id} className="flex justify-between gap-2 tabular-nums">
                      <span>{r.assessment.title}</span>
                      <span>{r.score}/{r.assessment.maxScore}</span>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="text-xs text-muted-foreground">No assessment results.</p>
              )}
            </div>
            <div>
              <h3 className="text-xs font-medium text-muted-foreground mb-1.5">Placements ({detail.placements.length})</h3>
              {detail.placements.length ? (
                <ul className="space-y-1 text-xs">
                  {detail.placements.map((pl) => (
                    <li key={pl.id} className="flex justify-between gap-2">
                      <span>{pl.companyName} — {pl.role}</span>
                      <span className="text-muted-foreground">{pl.status}</span>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="text-xs text-muted-foreground">No placement records.</p>
              )}
            </div>
          </div>
        )}
      </DialogContent>
    </Dialog>
  )
}
