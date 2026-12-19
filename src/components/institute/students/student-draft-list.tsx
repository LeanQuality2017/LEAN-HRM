'use client'

import { useEffect, useState } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { FileEdit, Loader2, Trash2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'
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
import { fmtDate, fmtTime } from '@/lib/constants'
import { toast } from '@/hooks/use-toast'
import { REGISTRATION_STEPS } from './registration-types'

export interface StudentDraftRow {
  id: string
  reservedCode: string | null
  fullName: string | null
  primaryMobile: string | null
  email: string | null
  currentStep: string
  updatedAt: string
  updatedByName: string | null
}

function getStepLabel(step: string): string {
  return REGISTRATION_STEPS.find((s) => s.id === step)?.title ?? step
}

function DiscardDraftButton({
  draft,
  onDiscarded,
}: {
  draft: StudentDraftRow
  onDiscarded?: () => void
}) {
  const router = useRouter()
  const [open, setOpen] = useState(false)
  const [submitting, setSubmitting] = useState(false)
  const [errorMsg, setErrorMsg] = useState<string | null>(null)

  async function handleDiscard() {
    setSubmitting(true)
    setErrorMsg(null)
    try {
      const res = await fetch(`/api/student-drafts/${encodeURIComponent(draft.id)}`, {
        method: 'DELETE',
      })
      const json = await res.json().catch(() => ({}))
      if (!res.ok) {
        const msg = json.error || 'Failed to discard draft'
        setErrorMsg(msg)
        toast({ title: 'Error', description: msg, variant: 'destructive' })
        return
      }
      toast({ title: 'Draft discarded' })
      setOpen(false)
      onDiscarded?.()
      router.refresh()
    } catch {
      const msg = 'Network error while discarding draft'
      setErrorMsg(msg)
      toast({ title: 'Error', description: msg, variant: 'destructive' })
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <AlertDialog
      open={open}
      onOpenChange={(next) => {
        setOpen(next)
        if (!next) setErrorMsg(null)
      }}
    >
      <AlertDialogTrigger asChild>
        <Button
          type="button"
          variant="ghost"
          className="min-h-11 px-3 text-xs font-medium text-destructive hover:text-destructive"
          aria-label={`Discard draft ${draft.fullName || draft.reservedCode || draft.id}`}
        >
          <Trash2 className="h-3.5 w-3.5 mr-1.5" aria-hidden="true" />
          Discard Draft
        </Button>
      </AlertDialogTrigger>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>Discard Registration Draft?</AlertDialogTitle>
          <AlertDialogDescription>
            This permanently deletes the incomplete draft
            {draft.fullName ? ` for ${draft.fullName}` : ''}
            {draft.reservedCode ? ` (${draft.reservedCode})` : ''} and any documents attached to it.
            Official student records are not affected.
          </AlertDialogDescription>
        </AlertDialogHeader>
        {errorMsg && (
          <p
            role="alert"
            className="text-xs text-destructive border border-destructive/30 bg-destructive/5 rounded-md px-3 py-2"
          >
            {errorMsg}
          </p>
        )}
        <AlertDialogFooter>
          <AlertDialogCancel className="min-h-11" disabled={submitting}>
            Cancel
          </AlertDialogCancel>
          <Button
            type="button"
            variant="destructive"
            onClick={() => void handleDiscard()}
            disabled={submitting}
            className="min-h-11"
          >
            {submitting && <Loader2 className="h-4 w-4 animate-spin mr-2" aria-hidden="true" />}
            Discard Draft
          </Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}

export function StudentDraftList({
  drafts,
  onDraftDiscarded,
}: {
  drafts: ReadonlyArray<StudentDraftRow>
  onDraftDiscarded?: () => void
}) {
  const [isMobile, setIsMobile] = useState<boolean | null>(null)

  useEffect(() => {
    const mq = window.matchMedia('(max-width: 767px)')
    const sync = () => setIsMobile(mq.matches)
    sync()
    mq.addEventListener('change', sync)
    return () => mq.removeEventListener('change', sync)
  }, [])

  return (
    <Card>
      <CardContent className="p-0">
        {/* Mobile stacked draft rows */}
        {isMobile === true && (
          <div className="md:hidden divide-y divide-border/70">
            {drafts.map((draft) => (
              <div key={draft.id} className="p-4 space-y-2.5">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <p className="font-medium text-sm text-foreground truncate">
                      {draft.fullName || (
                        <span className="text-muted-foreground font-normal">Untitled draft</span>
                      )}
                    </p>
                    <p className="text-xs text-muted-foreground mt-0.5">
                      <span className="font-mono">
                        {draft.reservedCode || 'Unassigned ID'}
                      </span>
                      {draft.primaryMobile ? ` · ${draft.primaryMobile}` : ''}
                    </p>
                  </div>
                  <span className="shrink-0 text-xs text-muted-foreground">
                    {getStepLabel(draft.currentStep)}
                  </span>
                </div>
                <div className="text-xs text-muted-foreground flex flex-wrap gap-x-2">
                  <span className="tabular-nums">
                    {fmtDate(draft.updatedAt)} · {fmtTime(draft.updatedAt)}
                  </span>
                  {draft.updatedByName && <span>by {draft.updatedByName}</span>}
                </div>
                <div className="flex flex-wrap items-center gap-2 pt-1">
                  <Button asChild variant="outline" size="sm" className="min-h-11 flex-1">
                    <Link href={`/institute/students/drafts/${encodeURIComponent(draft.id)}`}>
                      Continue Registration
                    </Link>
                  </Button>
                  <DiscardDraftButton draft={draft} onDiscarded={onDraftDiscarded} />
                </div>
              </div>
            ))}
            {drafts.length === 0 && (
              <div className="p-10 text-center text-muted-foreground text-sm">
                <FileEdit className="h-8 w-8 mx-auto mb-2 opacity-40" aria-hidden="true" />
                No saved registration drafts.
              </div>
            )}
          </div>
        )}

        {isMobile !== true && (
          <div className="overflow-x-auto max-h-[70vh] overflow-y-auto">
            <table className="w-full text-sm">
              <thead className="sticky top-0 bg-muted/80 backdrop-blur z-10 text-left">
                <tr>
                  <th scope="col" className="p-3 font-medium">Student ID</th>
                  <th scope="col" className="p-3 font-medium">Name</th>
                  <th scope="col" className="p-3 font-medium">Mobile</th>
                  <th scope="col" className="p-3 font-medium">Last Saved Step</th>
                  <th scope="col" className="p-3 font-medium">Updated By</th>
                  <th scope="col" className="p-3 font-medium text-right">Last Updated</th>
                  <th scope="col" className="p-3 font-medium text-right">
                    <span className="sr-only">Actions</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {drafts.map((draft) => (
                  <tr key={draft.id} className="border-t border-border hover:bg-muted/40">
                    <td className="p-3 font-mono text-xs">
                      {draft.reservedCode || <span className="text-muted-foreground font-sans">Unassigned</span>}
                    </td>
                    <td className="p-3 font-medium">
                      {draft.fullName || <span className="text-muted-foreground font-normal">Untitled draft</span>}
                    </td>
                    <td className="p-3 text-xs font-mono">
                      {draft.primaryMobile || <span className="text-muted-foreground font-sans">—</span>}
                    </td>
                    <td className="p-3 text-xs text-muted-foreground">
                      {getStepLabel(draft.currentStep)}
                    </td>
                    <td className="p-3 text-xs">
                      {draft.updatedByName || <span className="text-muted-foreground">—</span>}
                    </td>
                    <td className="p-3 text-right text-xs text-muted-foreground tabular-nums whitespace-nowrap">
                      {fmtDate(draft.updatedAt)} · {fmtTime(draft.updatedAt)}
                    </td>
                    <td className="p-3 text-right whitespace-nowrap">
                      <div className="inline-flex items-center justify-end gap-1.5">
                        <Button asChild variant="outline" size="sm" className="min-h-11">
                          <Link href={`/institute/students/drafts/${encodeURIComponent(draft.id)}`}>
                            Continue Registration
                          </Link>
                        </Button>
                        <DiscardDraftButton draft={draft} onDiscarded={onDraftDiscarded} />
                      </div>
                    </td>
                  </tr>
                ))}
                {drafts.length === 0 && (
                  <tr>
                    <td colSpan={7} className="p-10 text-center text-muted-foreground">
                      <FileEdit className="h-8 w-8 mx-auto mb-2 opacity-40" aria-hidden="true" />
                      No saved registration drafts.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        )}
      </CardContent>
    </Card>
  )
}
