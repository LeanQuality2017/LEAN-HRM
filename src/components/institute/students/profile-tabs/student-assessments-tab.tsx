'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { AlertCircle, ClipboardCheck, Loader2, RefreshCw } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { fmtDate } from '@/lib/constants'
import type { StudentAssessmentsResponseData } from '@/lib/institute/student-assessments-view'
import { cn } from '@/lib/utils'
import { ProfileEmptyState, ProfileSectionHeading } from './profile-tab-primitives'

function formatPercentage(pct: number | null): string {
  if (pct === null || !Number.isFinite(pct)) return '—'
  return Number.isInteger(pct) ? `${pct}%` : `${pct.toFixed(1)}%`
}

export function StudentAssessmentsTab({
  studentId,
  revision = 0,
}: {
  studentId: string
  revision?: number
}) {
  const [data, setData] = useState<StudentAssessmentsResponseData | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  const abortRef = useRef<AbortController | null>(null)

  const loadAssessments = useCallback(async () => {
    abortRef.current?.abort()
    const controller = new AbortController()
    abortRef.current = controller

    setLoading(true)
    setError(null)
    try {
      const res = await fetch(`/api/students/${encodeURIComponent(studentId)}/assessments`, {
        signal: controller.signal,
        cache: 'no-store',
      })
      const json = (await res.json().catch(() => ({}))) as {
        ok?: boolean
        data?: StudentAssessmentsResponseData
        error?: string
      }
      if (controller.signal.aborted || abortRef.current !== controller) return
      if (!res.ok || !json.data) {
        setError(json.error || 'Could not load student assessments.')
        setData(null)
        return
      }
      setData(json.data)
    } catch (err: unknown) {
      if (controller.signal.aborted || abortRef.current !== controller) return
      setError(err instanceof Error ? err.message : 'Network error loading assessments.')
      setData(null)
    } finally {
      if (abortRef.current === controller) {
        setLoading(false)
      }
    }
  }, [studentId])

  useEffect(() => {
    setData(null)
    void loadAssessments()
    return () => {
      abortRef.current?.abort()
    }
  }, [loadAssessments, revision])

  if (loading) {
    return (
      <div
        role="status"
        aria-busy="true"
        className="py-10 flex items-center justify-center gap-2 text-[14px] text-[#64615D] dark:text-muted-foreground"
      >
        <Loader2 className="h-4 w-4 animate-spin motion-reduce:animate-none" aria-hidden="true" />
        Loading assessments...
      </div>
    )
  }

  if (error || !data) {
    return (
      <div
        role="alert"
        className="flex flex-wrap items-center justify-between gap-3 rounded-[6px] border border-[#B91C1C]/35 bg-[#B91C1C]/5 dark:border-destructive/40 dark:bg-destructive/10 px-4 py-3 text-[13px]"
      >
        <div className="flex items-center gap-2 text-[#B91C1C] dark:text-destructive">
          <AlertCircle className="h-4 w-4 shrink-0" aria-hidden="true" />
          <span>{error || 'Assessments unavailable.'}</span>
        </div>
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={() => void loadAssessments()}
          className="min-h-10 rounded-[6px]"
        >
          <RefreshCw className="h-3.5 w-3.5 mr-1.5" aria-hidden="true" />
          Retry
        </Button>
      </div>
    )
  }

  const { summary, assessments, timeZone } = data

  return (
    <div className="space-y-8">
      {/* Compact Restrained Summary */}
      <section aria-labelledby="assessments-summary-heading" className="space-y-4">
        <ProfileSectionHeading id="assessments-summary-heading" title="Assessment Summary" />

        <dl className="grid grid-cols-2 sm:grid-cols-4 gap-6 pb-2">
          <div className="space-y-1">
            <dt className="text-[12px] font-medium text-[#64615D] dark:text-muted-foreground">
              Completed
            </dt>
            <dd className="text-[20px] font-semibold font-mono tabular-nums text-[#09090B] dark:text-foreground">
              {summary.completedCount}
            </dd>
          </div>

          <div className="space-y-1">
            <dt className="text-[12px] font-medium text-[#64615D] dark:text-muted-foreground">
              Passed
            </dt>
            <dd className="text-[20px] font-semibold text-[#64615D] dark:text-muted-foreground">
              Unavailable
            </dd>
            <p className="text-[12px] text-[#64615D] dark:text-muted-foreground">
              No passing rule configured
            </p>
          </div>

          <div className="space-y-1">
            <dt className="text-[12px] font-medium text-[#64615D] dark:text-muted-foreground">
              Pending
            </dt>
            <dd className="text-[20px] font-semibold font-mono tabular-nums text-[#09090B] dark:text-foreground">
              {summary.pendingCount}
            </dd>
          </div>

          <div className="space-y-1">
            <dt className="text-[12px] font-medium text-[#64615D] dark:text-muted-foreground">
              Overall Score
            </dt>
            <dd
              className={cn(
                'text-[20px] font-semibold',
                summary.overallPercentage !== null
                  ? 'font-mono tabular-nums text-[#09090B] dark:text-foreground'
                  : 'text-[#64615D] dark:text-muted-foreground'
              )}
            >
              {summary.overallPercentage !== null
                ? formatPercentage(summary.overallPercentage)
                : 'Unavailable'}
            </dd>
            {summary.totalObtainedScore !== null && summary.totalMaxScore !== null && (
              <p className="text-[12px] text-[#64615D] dark:text-muted-foreground font-mono tabular-nums">
                {summary.totalObtainedScore} / {summary.totalMaxScore} marks
              </p>
            )}
          </div>
        </dl>
      </section>

      {/* Assessment Records */}
      <section aria-labelledby="assessments-list-heading" className="space-y-3">
        <ProfileSectionHeading
          id="assessments-list-heading"
          title="Assessments"
          count={assessments.length}
        />

        {assessments.length === 0 ? (
          <ProfileEmptyState
            icon={ClipboardCheck}
            title="No assessments yet"
            description="No batch assessments or graded assessment results are recorded for this student."
          />
        ) : (
          <>
            {/* Desktop Table */}
            <div className="hidden md:block overflow-x-auto">
              <table className="w-full text-[13px]">
                <thead className="border-b border-border/70 text-left text-[12px] font-medium text-[#64615D] dark:text-muted-foreground">
                  <tr>
                    <th scope="col" className="py-2.5 pr-4 font-medium">
                      Assessment
                    </th>
                    <th scope="col" className="py-2.5 pr-4 font-medium">
                      Course & Batch
                    </th>
                    <th scope="col" className="py-2.5 pr-4 font-medium">
                      Date
                    </th>
                    <th scope="col" className="py-2.5 pr-4 font-medium">
                      Type
                    </th>
                    <th scope="col" className="py-2.5 pr-4 font-medium text-right">
                      Obtained
                    </th>
                    <th scope="col" className="py-2.5 pr-4 font-medium text-right">
                      Max Marks
                    </th>
                    <th scope="col" className="py-2.5 pr-4 font-medium text-right">
                      Percentage
                    </th>
                    <th scope="col" className="py-2.5 pr-4 font-medium">
                      Result
                    </th>
                    <th scope="col" className="py-2.5 font-medium">
                      Remarks
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border/60">
                  {assessments.map((row) => {
                    const isPending = row.resultStatus === 'PENDING'
                    return (
                      <tr key={row.assessmentId} className="align-top">
                        <td className="py-3 pr-4 font-medium text-[#09090B] dark:text-foreground">
                          {row.title}
                        </td>
                        <td className="py-3 pr-4">
                          <div className="text-[#09090B] dark:text-foreground">
                            {row.course.name}{' '}
                            <span className="font-mono text-[12px] text-[#64615D] dark:text-muted-foreground">
                              ({row.course.code})
                            </span>
                          </div>
                          <div className="text-[12px] text-[#64615D] dark:text-muted-foreground">
                            {row.batch.name}
                          </div>
                        </td>
                        <td className="py-3 pr-4 tabular-nums text-[#09090B] dark:text-foreground whitespace-nowrap">
                          {fmtDate(row.date, timeZone)}
                        </td>
                        <td className="py-3 pr-4 text-[#64615D] dark:text-muted-foreground">
                          {row.assessmentType || '—'}
                        </td>
                        <td className="py-3 pr-4 text-right font-mono tabular-nums font-medium text-[#09090B] dark:text-foreground whitespace-nowrap">
                          {row.obtainedScore !== null ? row.obtainedScore : '—'}
                        </td>
                        <td className="py-3 pr-4 text-right font-mono tabular-nums text-[#64615D] dark:text-muted-foreground whitespace-nowrap">
                          {row.maxScore !== null ? row.maxScore : '—'}
                        </td>
                        <td className="py-3 pr-4 text-right font-mono tabular-nums text-[#09090B] dark:text-foreground whitespace-nowrap">
                          {formatPercentage(row.percentage)}
                        </td>
                        <td className="py-3 pr-4 whitespace-nowrap">
                          <span
                            className={cn(
                              'text-[12px] font-medium',
                              isPending
                                ? 'text-[#92400E] dark:text-amber-400'
                                : 'text-[#065F46] dark:text-[#00BC7D]'
                            )}
                          >
                            {isPending ? 'Pending' : 'Recorded'}
                          </span>
                        </td>
                        <td className="py-3 text-[#64615D] dark:text-muted-foreground break-words max-w-[200px]">
                          {row.remarks || '—'}
                        </td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>

            {/* Mobile Compact List */}
            <ul className="md:hidden divide-y divide-border/60">
              {assessments.map((row) => {
                const isPending = row.resultStatus === 'PENDING'
                return (
                  <li key={row.assessmentId} className="py-4 first:pt-1 last:pb-0 space-y-2">
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0">
                        <p className="text-[14px] font-medium text-[#09090B] dark:text-foreground break-words">
                          {row.title}
                        </p>
                        <p className="text-[12px] text-[#64615D] dark:text-muted-foreground">
                          {row.course.name} ({row.course.code}) · {row.batch.name}
                        </p>
                        <p className="text-[12px] text-[#64615D] dark:text-muted-foreground tabular-nums">
                          {fmtDate(row.date, timeZone)}
                        </p>
                      </div>
                      <div className="text-right shrink-0">
                        <p className="font-mono tabular-nums text-[14px] font-semibold text-[#09090B] dark:text-foreground">
                          {row.obtainedScore !== null && row.maxScore !== null
                            ? `${row.obtainedScore} / ${row.maxScore}`
                            : row.obtainedScore !== null
                              ? String(row.obtainedScore)
                              : '—'}
                        </p>
                        <p className="font-mono tabular-nums text-[12px] text-[#64615D] dark:text-muted-foreground">
                          {row.percentage !== null ? formatPercentage(row.percentage) : 'No score'}
                        </p>
                        <p
                          className={cn(
                            'text-[12px] font-medium',
                            isPending
                              ? 'text-[#92400E] dark:text-amber-400'
                              : 'text-[#065F46] dark:text-[#00BC7D]'
                          )}
                        >
                          {isPending ? 'Pending' : 'Recorded'}
                        </p>
                      </div>
                    </div>

                    {row.remarks && (
                      <p className="text-[12px] text-[#64615D] dark:text-muted-foreground break-words">
                        Remarks: {row.remarks}
                      </p>
                    )}
                  </li>
                )
              })}
            </ul>
          </>
        )}
      </section>
    </div>
  )
}
