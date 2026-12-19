'use client'

import dynamic from 'next/dynamic'
import type { AttendanceSeriesPoint } from './attendance-sparkline'

function SparklinePlaceholder() {
  return (
    <div className="mt-1 border-t border-border/60 pt-2" aria-hidden="true">
      <div className="flex items-center justify-between text-[11px] text-muted-foreground mb-1">
        <span>14-day trend</span>
      </div>
      <div className="h-7 w-full" />
    </div>
  )
}

const LazyAttendanceSparkline = dynamic(
  () => import('./attendance-sparkline').then((m) => m.AttendanceSparkline),
  {
    ssr: false,
    loading: () => <SparklinePlaceholder />,
  }
)

export function AttendanceSparkline({ data }: { data: AttendanceSeriesPoint[] }) {
  if (data.length === 0) return null
  return <LazyAttendanceSparkline data={data} />
}
