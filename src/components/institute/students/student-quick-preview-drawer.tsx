'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import Link from 'next/link'
import { Check, Copy, ExternalLink, RefreshCw } from 'lucide-react'
import { Button } from '@/components/ui/button'
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetTitle,
} from '@/components/ui/sheet'
import { fmtDate } from '@/lib/constants'
import type { StudentQuickPreviewData } from '@/lib/institute/student-directory'
import { StudentAvatar } from './student-avatar'

function CopyValueButton({
  value,
  label,
}: {
  value: string
  label: string
}) {
  const [copied, setCopied] = useState(false)

  async function handleCopy() {
    try {
      await navigator.clipboard.writeText(value)
      setCopied(true)
      window.setTimeout(() => setCopied(false), 1500)
    } catch {
      // Clipboard unavailable
    }
  }

  return (
    <button
      type="button"
      onClick={() => void handleCopy()}
      aria-label={`Copy ${label}`}
      className="inline-flex h-11 w-11 items-center justify-center rounded-[6px] text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#B45309]/40"
    >
      {copied ? (
        <Check className="h-3.5 w-3.5 text-[#166534] dark:text-green-400" aria-hidden="true" />
      ) : (
        <Copy className="h-3.5 w-3.5" aria-hidden="true" />
      )}
    </button>
  )
}

export function StudentQuickPreviewDrawer({
  studentId,
  open,
  onOpenChange,
  getStudentProfileHref,
}: {
  studentId: string | null
  open: boolean
  onOpenChange: (next: boolean) => void
  getStudentProfileHref?: (studentId: string) => string
}) {
  const [data, setData] = useState<StudentQuickPreviewData | null>(null)
  const [loading, setLoading] = useState(false)
  const [errorMsg, setErrorMsg] = useState<string | null>(null)
  const requestSeqRef = useRef(0)

  const loadPreview = useCallback(async (targetId: string, signal?: AbortSignal) => {
    const seq = ++requestSeqRef.current
    setLoading(true)
    setErrorMsg(null)
    setData(null)
    try {
      const res = await fetch(
        `/api/students/${encodeURIComponent(targetId)}/quick-preview`,
        { signal, cache: 'no-store' }
      )
      const json = (await res.json().catch(() => ({}))) as {
        ok?: boolean
        data?: StudentQuickPreviewData
        error?: string
      }
      if (seq !== requestSeqRef.current) return
      if (!res.ok || !json.data) {
        setErrorMsg(json.error || 'Failed to load student preview')
        return
      }
      setData(json.data)
    } catch (err: unknown) {
      if (signal?.aborted || seq !== requestSeqRef.current) return
      setErrorMsg(err instanceof Error ? err.message : 'Network error loading preview')
    } finally {
      if (seq === requestSeqRef.current) {
        setLoading(false)
      }
    }
  }, [])

  useEffect(() => {
    if (!open || !studentId) {
      requestSeqRef.current++
      setData(null)
      setErrorMsg(null)
      setLoading(false)
      return
    }
    const controller = new AbortController()
    void loadPreview(studentId, controller.signal)
    return () => controller.abort()
  }, [open, studentId, loadPreview])

  const locationText = data
    ? [data.city, data.state].filter(Boolean).join(', ') || '—'
    : '—'

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent
        side="right"
        className="w-full sm:max-w-[480px] flex flex-col p-0 gap-0 overflow-x-hidden data-[state=open]:duration-150 data-[state=closed]:duration-150"
      >
        <SheetHeader className="border-b border-border/70 px-6 py-4 pr-12 text-left">
          <SheetTitle className="text-[18px] font-semibold">Student Preview</SheetTitle>
          <SheetDescription className="text-[13px]">
            Quick overview of registration details and profile readiness.
          </SheetDescription>
        </SheetHeader>

        <div className="flex-1 overflow-y-auto px-6 py-5">
          {loading && (
            <div className="space-y-4" aria-busy="true" aria-label="Loading student preview">
              <div className="flex items-center gap-3">
                <div className="h-12 w-12 rounded-full bg-muted animate-pulse motion-reduce:animate-none" />
                <div className="space-y-2 flex-1">
                  <div className="h-4 w-44 rounded bg-muted animate-pulse motion-reduce:animate-none" />
                  <div className="h-3.5 w-28 rounded bg-muted animate-pulse motion-reduce:animate-none" />
                </div>
              </div>
              <div className="h-20 rounded-[6px] bg-muted/60 animate-pulse motion-reduce:animate-none" />
              <div className="h-36 rounded-[6px] bg-muted/60 animate-pulse motion-reduce:animate-none" />
            </div>
          )}

          {errorMsg && !loading && (
            <div
              role="alert"
              className="rounded-[6px] border border-[#B91C1C]/40 bg-[#B91C1C]/5 dark:border-destructive/40 dark:bg-destructive/10 p-4 space-y-3"
            >
              <p className="text-sm text-[#B91C1C] dark:text-destructive">{errorMsg}</p>
              {studentId && (
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => void loadPreview(studentId)}
                  className="h-10 rounded-[6px]"
                >
                  <RefreshCw className="h-3.5 w-3.5 mr-1.5" aria-hidden="true" />
                  Retry
                </Button>
              )}
            </div>
          )}

          {data && !loading && (
            <div className="space-y-6">
              {data.archivedAt && (
                <div className="rounded-[6px] border border-border bg-muted/50 px-3.5 py-2.5 text-xs text-muted-foreground">
                  Archived on <span className="tabular-nums">{fmtDate(data.archivedAt)}</span>. Restore this student to make edits.
                </div>
              )}

              <div className="flex items-start gap-3.5">
                <StudentAvatar gender={data.gender} name={data.name} size={48} />
                <div className="min-w-0 flex-1">
                  <div className="flex items-center justify-between gap-2">
                    <h2 className="text-[18px] font-semibold leading-snug text-foreground truncate">
                      {data.name}
                    </h2>
                    <span className="shrink-0 text-xs font-medium text-[#52525B] dark:text-muted-foreground">
                      {data.status.replaceAll('_', ' ')}
                    </span>
                  </div>
                  <div className="mt-1 flex items-center gap-1.5">
                    <span className="font-mono text-[13px] text-muted-foreground">
                      {data.code}
                    </span>
                    <CopyValueButton value={data.code} label="Student ID" />
                  </div>
                </div>
              </div>

              <div className="space-y-2">
                <div className="flex items-center justify-between text-[13px]">
                  <span className="font-medium text-foreground">Profile Completion</span>
                  <span className="font-mono tabular-nums font-medium text-foreground">
                    {data.completion.percentage}%
                  </span>
                </div>
                <div
                  className="h-1.5 w-full overflow-hidden rounded-full bg-muted"
                  role="progressbar"
                  aria-valuenow={data.completion.percentage}
                  aria-valuemin={0}
                  aria-valuemax={100}
                  aria-label={`Profile completion ${data.completion.percentage}%`}
                >
                  <div
                    className="h-full bg-[#92400E] dark:bg-amber-500 transition-[width] duration-150 ease-out motion-reduce:transition-none"
                    style={{ width: `${data.completion.percentage}%` }}
                  />
                </div>
                {data.completion.missingDescriptions.length > 0 ? (
                  <p className="text-[12px] text-[#52525B] dark:text-muted-foreground">
                    Missing: {data.completion.missingDescriptions.join(' · ')}
                  </p>
                ) : (
                  <p className="text-[12px] text-[#166534] dark:text-green-400">
                    All applicable profile sections completed.
                  </p>
                )}
              </div>

              <dl className="grid grid-cols-1 sm:grid-cols-2 gap-x-5 gap-y-4 text-[14px]">
                <div>
                  <dt className="text-xs text-muted-foreground">Mobile Number</dt>
                  <dd className="mt-0.5 flex items-center gap-1 font-mono text-[13px]">
                    <span>{data.phone || '—'}</span>
                    {data.phone && <CopyValueButton value={data.phone} label="mobile number" />}
                  </dd>
                </div>

                <div>
                  <dt className="text-xs text-muted-foreground">Email</dt>
                  <dd className="mt-0.5 break-all text-[13px]">{data.email || '—'}</dd>
                </div>

                <div>
                  <dt className="text-xs text-muted-foreground">Course</dt>
                  <dd className="mt-0.5 text-[13px]">{data.courseName || '—'}</dd>
                </div>

                <div>
                  <dt className="text-xs text-muted-foreground">Batch</dt>
                  <dd className="mt-0.5 text-[13px]">{data.batchSummary || '—'}</dd>
                </div>

                <div className="sm:col-span-2">
                  <dt className="text-xs text-muted-foreground">Latest Qualification</dt>
                  <dd className="mt-0.5 text-[13px]">{data.latestEducation || '—'}</dd>
                </div>

                <div>
                  <dt className="text-xs text-muted-foreground">Experience</dt>
                  <dd className="mt-0.5 text-[13px]">
                    {data.experienceType === 'FRESHER'
                      ? 'Fresher'
                      : data.experienceType === 'EXPERIENCED'
                        ? 'Experienced'
                        : '—'}
                  </dd>
                </div>

                <div>
                  <dt className="text-xs text-muted-foreground">Location</dt>
                  <dd className="mt-0.5 text-[13px]">{locationText}</dd>
                </div>

                <div>
                  <dt className="text-xs text-muted-foreground">Resume Status</dt>
                  <dd className="mt-0.5 text-[13px]">
                    {data.hasResume ? (
                      <span className="text-[#166534] dark:text-green-400 font-medium">
                        Uploaded ({data.resumeCount})
                      </span>
                    ) : (
                      <span className="text-[#92400E] dark:text-amber-400">
                        Resume required before placement
                      </span>
                    )}
                  </dd>
                </div>

                <div>
                  <dt className="text-xs text-muted-foreground">Registration Date</dt>
                  <dd className="mt-0.5 tabular-nums text-[13px]">
                    {fmtDate(data.registrationDate)}
                  </dd>
                </div>

                {data.placementOutcome && (
                  <div className="sm:col-span-2">
                    <dt className="text-xs text-muted-foreground">Placement</dt>
                    <dd className="mt-0.5 text-[13px]">{data.placementOutcome}</dd>
                  </div>
                )}
              </dl>

              {data.skills.length > 0 && (
                <div className="space-y-1.5">
                  <p className="text-xs text-muted-foreground">Technical Skills</p>
                  <div className="flex flex-wrap gap-1.5">
                    {data.skills.slice(0, 12).map((skill) => (
                      <span
                        key={skill}
                        className="rounded-[6px] border border-border px-2 py-0.5 text-xs text-foreground"
                      >
                        {skill}
                      </span>
                    ))}
                    {data.skills.length > 12 && (
                      <span className="px-1.5 py-0.5 text-xs text-muted-foreground">
                        +{data.skills.length - 12} more
                      </span>
                    )}
                  </div>
                </div>
              )}

              {data.enrollments.length > 1 && (
                <div className="space-y-1.5">
                  <p className="text-xs text-muted-foreground">
                    All Enrollments ({data.enrollments.length})
                  </p>
                  <ul className="space-y-1 text-xs">
                    {data.enrollments.map((en) => (
                      <li key={en.id} className="flex items-center justify-between gap-2">
                        <span className="truncate">
                          {en.batchName} · {en.courseName}
                        </span>
                        <span className="shrink-0 text-muted-foreground">{en.status}</span>
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </div>
          )}
        </div>

        <SheetFooter className="border-t border-border/70 px-6 py-4 flex-row justify-between gap-3">
          <Button
            type="button"
            variant="outline"
            onClick={() => onOpenChange(false)}
            className="h-11 min-h-11 rounded-[6px]"
          >
            Close
          </Button>
          {data && (
            <Button
              asChild
              className="h-11 min-h-11 rounded-[6px] bg-[#18181B] text-white hover:bg-[#18181B]/90 dark:bg-primary dark:text-primary-foreground px-5"
            >
              <Link
                href={
                  getStudentProfileHref
                    ? getStudentProfileHref(data.id)
                    : `/institute/students/${encodeURIComponent(data.id)}`
                }
                onClick={() => onOpenChange(false)}
              >
                <ExternalLink className="h-3.5 w-3.5 mr-2" aria-hidden="true" />
                View Student
              </Link>
            </Button>
          )}
        </SheetFooter>
      </SheetContent>
    </Sheet>
  )
}
