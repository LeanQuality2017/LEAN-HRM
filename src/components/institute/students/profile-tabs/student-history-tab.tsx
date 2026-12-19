'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { AlertCircle, History, Loader2, RefreshCw } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { fmtDate, fmtTime } from '@/lib/constants'
import type {
  StudentHistoryItem,
  StudentHistoryResponseData,
} from '@/lib/institute/student-history-view'
import { ProfileEmptyState, ProfileSectionHeading } from './profile-tab-primitives'

const HISTORY_PAGE_SIZE = 20

function formatActorLine(item: StudentHistoryItem): string {
  if (item.actorName) {
    return item.actorRoleLabel
      ? `${item.actorName} (${item.actorRoleLabel})`
      : item.actorName
  }
  if (item.source === 'RECORD') {
    return 'Recorded in ledger (actor not logged)'
  }
  return 'System user'
}

export function StudentHistoryTab({
  studentId,
  revision = 0,
}: {
  studentId: string
  revision?: number
}) {
  const [items, setItems] = useState<StudentHistoryItem[]>([])
  const [timeZone, setTimeZone] = useState('Asia/Kolkata')
  const [page, setPage] = useState(1)
  const [total, setTotal] = useState(0)
  const [hasMore, setHasMore] = useState(false)
  const [loading, setLoading] = useState(true)
  const [loadingMore, setLoadingMore] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const abortRef = useRef<AbortController | null>(null)

  const fetchHistoryPage = useCallback(
    async (targetPage: number, append: boolean) => {
      abortRef.current?.abort()
      const controller = new AbortController()
      abortRef.current = controller

      if (append) setLoadingMore(true)
      else setLoading(true)
      setError(null)

      try {
        const res = await fetch(
          `/api/students/${encodeURIComponent(studentId)}/history?page=${targetPage}&pageSize=${HISTORY_PAGE_SIZE}`,
          {
            signal: controller.signal,
            cache: 'no-store',
          }
        )
        const json = (await res.json().catch(() => ({}))) as {
          ok?: boolean
          data?: StudentHistoryResponseData
          error?: string
        }
        if (controller.signal.aborted) return
        if (!res.ok || !json.data) {
          setError(json.error || 'Could not load student history.')
          if (!append) setItems([])
          return
        }

        const payload = json.data
        setTimeZone(payload.timeZone || 'Asia/Kolkata')
        setPage(payload.page)
        setTotal(payload.total)
        setHasMore(payload.hasMore)
        setItems((prev) => {
          if (!append) return payload.items
          const seen = new Set(prev.map((x) => x.id))
          return [...prev, ...payload.items.filter((x) => !seen.has(x.id))]
        })
      } catch (err: unknown) {
        if (controller.signal.aborted) return
        setError(err instanceof Error ? err.message : 'Network error loading student history.')
        if (!append) setItems([])
      } finally {
        if (!controller.signal.aborted) {
          setLoading(false)
          setLoadingMore(false)
        }
      }
    },
    [studentId]
  )

  useEffect(() => {
    setItems([])
    setPage(1)
    setTotal(0)
    setHasMore(false)
    void fetchHistoryPage(1, false)
    return () => {
      abortRef.current?.abort()
    }
  }, [fetchHistoryPage, revision])

  const groupedByDate = useMemo(() => {
    const groups: Array<{ dateLabel: string; events: StudentHistoryItem[] }> = []
    for (const item of items) {
      const dateLabel = fmtDate(item.occurredAt, timeZone)
      const last = groups[groups.length - 1]
      if (last && last.dateLabel === dateLabel) {
        last.events.push(item)
      } else {
        groups.push({ dateLabel, events: [item] })
      }
    }
    return groups
  }, [items, timeZone])

  if (loading) {
    return (
      <div
        role="status"
        aria-busy="true"
        className="py-10 flex items-center justify-center gap-2 text-[14px] text-[#64615D] dark:text-muted-foreground"
      >
        <Loader2 className="h-4 w-4 animate-spin motion-reduce:animate-none" aria-hidden="true" />
        Loading activity history...
      </div>
    )
  }

  if (error && items.length === 0) {
    return (
      <div
        role="alert"
        className="flex flex-wrap items-center justify-between gap-3 rounded-[6px] border border-[#B91C1C]/35 bg-[#B91C1C]/5 dark:border-destructive/40 dark:bg-destructive/10 px-4 py-3 text-[13px]"
      >
        <div className="flex items-center gap-2 text-[#B91C1C] dark:text-destructive">
          <AlertCircle className="h-4 w-4 shrink-0" aria-hidden="true" />
          <span>{error}</span>
        </div>
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={() => void fetchHistoryPage(1, false)}
          className="min-h-10 rounded-[6px]"
        >
          <RefreshCw className="h-3.5 w-3.5 mr-1.5" aria-hidden="true" />
          Retry
        </Button>
      </div>
    )
  }

  return (
    <section aria-labelledby="history-timeline-heading" className="space-y-6">
      <ProfileSectionHeading
        id="history-timeline-heading"
        title="Activity History"
        count={total}
      />

      {items.length === 0 ? (
        <ProfileEmptyState
          icon={History}
          title="No recorded activity"
          description="No student-specific audit logs or historical enrollment and fee records are available yet."
        />
      ) : (
        <div className="space-y-8">
          {groupedByDate.map((group) => (
            <div key={group.dateLabel} className="space-y-3">
              <h3 className="text-[12px] font-semibold uppercase tracking-wide text-[#64615D] dark:text-muted-foreground tabular-nums">
                {group.dateLabel}
              </h3>

              <ol className="space-y-4 border-l border-border/70 pl-4 ml-1">
                {group.events.map((item) => (
                  <li key={item.id} className="relative flex flex-col gap-1 sm:flex-row sm:items-baseline sm:gap-6">
                    <span
                      aria-hidden="true"
                      className="absolute -left-[21px] top-2 h-2 w-2 rounded-full bg-[#92400E]/75 dark:bg-amber-400/80"
                    />
                    <time
                      dateTime={item.occurredAt}
                      className="w-24 shrink-0 text-[12px] font-mono tabular-nums text-[#64615D] dark:text-muted-foreground"
                    >
                      {fmtTime(item.occurredAt, timeZone)}
                    </time>

                    <div className="min-w-0 flex-1 space-y-0.5">
                      <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5">
                        <p className="text-[14px] font-medium text-[#09090B] dark:text-foreground">
                          {item.title}
                        </p>
                        <span className="text-[12px] text-[#64615D] dark:text-muted-foreground">
                          {item.module}
                        </span>
                      </div>

                      <p className="text-[13px] text-[#64615D] dark:text-muted-foreground break-words">
                        {formatActorLine(item)}
                        {item.summary ? ` · ${item.summary}` : ''}
                      </p>
                    </div>
                  </li>
                ))}
              </ol>
            </div>
          ))}

          {error && (
            <div
              role="alert"
              className="flex flex-wrap items-center justify-between gap-3 rounded-[6px] border border-[#B91C1C]/35 bg-[#B91C1C]/5 px-4 py-3 text-[13px] text-[#B91C1C] dark:text-destructive"
            >
              <span>{error}</span>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => void fetchHistoryPage(page + 1, true)}
                className="min-h-10 rounded-[6px]"
              >
                Retry
              </Button>
            </div>
          )}

          {hasMore && (
            <div className="pt-2">
              <Button
                type="button"
                variant="outline"
                disabled={loadingMore}
                onClick={() => void fetchHistoryPage(page + 1, true)}
                className="min-h-11 rounded-[6px] px-4 text-[13px] font-medium"
              >
                {loadingMore ? (
                  <>
                    <Loader2 className="h-4 w-4 mr-2 animate-spin motion-reduce:animate-none" aria-hidden="true" />
                    Loading more...
                  </>
                ) : (
                  `Load More (${total - items.length} remaining)`
                )}
              </Button>
            </div>
          )}
        </div>
      )}
    </section>
  )
}
