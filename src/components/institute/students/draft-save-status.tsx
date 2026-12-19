'use client'

import { AlertTriangle, Check, CloudOff, Loader2, RefreshCw } from 'lucide-react'
import { fmtTime } from '@/lib/constants'
import type { SaveStatus } from './use-student-draft'

export function DraftSaveStatus({
  status,
  lastSavedAt,
  errorMessage,
  onRetry,
}: {
  status: SaveStatus
  lastSavedAt: Date | null
  errorMessage: string | null
  onRetry: () => void
}) {
  if (status === 'idle') {
    return (
      <span className="text-[13px] font-normal text-[#52525B] dark:text-muted-foreground">
        Not saved yet
      </span>
    )
  }

  if (status === 'saving') {
    return (
      <span
        role="status"
        aria-live="polite"
        className="inline-flex items-center gap-1.5 text-[13px] font-normal text-[#52525B] dark:text-muted-foreground"
      >
        <Loader2 className="h-3.5 w-3.5 animate-spin motion-reduce:animate-none" aria-hidden="true" />
        Saving…
      </span>
    )
  }

  if (status === 'saved' && lastSavedAt) {
    return (
      <span
        role="status"
        aria-live="polite"
        className="inline-flex items-center gap-1.5 text-[13px] font-normal text-[#166534] dark:text-success tabular-nums"
      >
        <Check className="h-3.5 w-3.5" aria-hidden="true" />
        Saved at {fmtTime(lastSavedAt)}
      </span>
    )
  }

  if (status === 'dirty') {
    return (
      <span
        role="status"
        aria-live="polite"
        className="text-[13px] font-normal text-[#92400E] dark:text-amber-400"
      >
        Unsaved changes
      </span>
    )
  }

  if (status === 'offline') {
    return (
      <span
        role="status"
        aria-live="polite"
        className="inline-flex items-center gap-1.5 text-[13px] font-normal text-[#B91C1C] dark:text-destructive"
      >
        <CloudOff className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
        Offline — Changes not saved
      </span>
    )
  }

  if (status === 'conflict') {
    return (
      <span
        role="alert"
        className="inline-flex items-center gap-1.5 text-[13px] font-medium text-[#B91C1C] dark:text-destructive"
      >
        <AlertTriangle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
        Draft conflict detected
      </span>
    )
  }

  return (
    <span role="alert" className="inline-flex items-center gap-2 text-[13px] font-normal text-[#B91C1C] dark:text-destructive">
      <span title={errorMessage ?? undefined}>Save failed</span>
      <button
        type="button"
        onClick={onRetry}
        className="inline-flex items-center gap-1 font-medium underline underline-offset-2 hover:opacity-80 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#B45309] min-h-8 px-1"
      >
        <RefreshCw className="h-3 w-3" aria-hidden="true" />
        Retry
      </button>
    </span>
  )
}
