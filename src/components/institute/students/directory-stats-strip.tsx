'use client'

import { cn } from '@/lib/utils'
import type { StudentDirectoryStats } from '@/lib/institute/student-directory'

export type DirectoryStatMetricKey = 'total' | 'inTraining' | 'placedJoined' | 'resumePending'

interface DirectoryStatsStripProps {
  stats: StudentDirectoryStats
  activeMetric: DirectoryStatMetricKey | null
  onSelectMetric: (metric: DirectoryStatMetricKey) => void
}

const STAT_ITEMS: ReadonlyArray<{
  key: DirectoryStatMetricKey
  label: string
  hint: string
  getValue: (stats: StudentDirectoryStats) => number
}> = [
  {
    key: 'total',
    label: 'Total Students',
    hint: 'Active official records',
    getValue: (s) => s.totalStudents,
  },
  {
    key: 'inTraining',
    label: 'In Training',
    hint: 'Active training status or batch',
    getValue: (s) => s.inTraining,
  },
  {
    key: 'placedJoined',
    label: 'Successfully Placed',
    hint: 'Verified joined outcomes only',
    getValue: (s) => s.placedJoined,
  },
  {
    key: 'resumePending',
    label: 'Resume Pending',
    hint: 'Active students without resume',
    getValue: (s) => s.resumePending,
  },
]

export function DirectoryStatsStrip({
  stats,
  activeMetric,
  onSelectMetric,
}: DirectoryStatsStripProps) {
  return (
    <section
      aria-label="Student directory summary"
      className="rounded-[8px] border border-border/70 bg-card px-4 py-3.5 sm:px-6"
    >
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-x-6 gap-y-4">
        {STAT_ITEMS.map((item) => {
          const value = item.getValue(stats)
          const isActive = activeMetric === item.key
          return (
            <button
              key={item.key}
              type="button"
              onClick={() => onSelectMetric(item.key)}
              aria-pressed={isActive}
              title={item.hint}
              className={cn(
                'group min-h-11 text-left transition-colors duration-150 ease-out motion-reduce:transition-none rounded-[6px] px-2 py-1.5 -mx-2 -my-1.5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#B45309]/40',
                isActive
                  ? 'bg-[#92400E]/[0.06] dark:bg-amber-500/10'
                  : 'hover:bg-muted/50'
              )}
            >
              <span
                className={cn(
                  'block text-[13px] font-medium leading-snug',
                  isActive
                    ? 'text-[#92400E] dark:text-amber-400'
                    : 'text-[#52525B] dark:text-muted-foreground group-hover:text-foreground'
                )}
              >
                {item.label}
              </span>
              <span
                className={cn(
                  'mt-1 block font-mono text-[28px] sm:text-[30px] font-semibold leading-none tracking-tight tabular-nums',
                  isActive
                    ? 'text-[#92400E] dark:text-amber-400'
                    : 'text-[#18181B] dark:text-foreground'
                )}
              >
                {value}
              </span>
            </button>
          )
        })}
      </div>
    </section>
  )
}
