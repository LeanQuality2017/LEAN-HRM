'use client'

import dynamic from 'next/dynamic'
import type { AttendanceSeriesPoint } from './attendance-sparkline'
import type { CompanyHeadcountPoint } from './dashboard-charts'

function DashboardChartsSkeleton() {
  return (
    <div className="grid gap-6 lg:grid-cols-2" aria-hidden="true">
      <section className="min-w-0 rounded-xl border border-border bg-card p-5 shadow-xs space-y-4">
        <div className="flex items-start justify-between gap-3">
          <div className="space-y-1.5">
            <div className="h-3 w-20 rounded bg-muted" />
            <div className="h-5 w-28 rounded bg-muted" />
          </div>
          <div className="h-6 w-24 rounded-md bg-muted" />
        </div>
        <div className="h-56 w-full rounded-lg bg-muted/40" />
      </section>
      <section className="min-w-0 rounded-xl border border-border bg-card p-5 shadow-xs space-y-4">
        <div className="flex items-start justify-between gap-3">
          <div className="space-y-1.5">
            <div className="h-3 w-20 rounded bg-muted" />
            <div className="h-5 w-36 rounded bg-muted" />
          </div>
          <div className="h-6 w-20 rounded-md bg-muted" />
        </div>
        <div className="h-56 w-full rounded-lg bg-muted/40" />
      </section>
    </div>
  )
}

const LazyDashboardChartsRow = dynamic(
  () => import('./dashboard-charts').then((m) => m.DashboardChartsRow),
  {
    ssr: false,
    loading: () => <DashboardChartsSkeleton />,
  }
)

export function DashboardChartsRow({
  attendanceSeries,
  headcountByCompany,
}: {
  attendanceSeries: AttendanceSeriesPoint[]
  headcountByCompany: CompanyHeadcountPoint[]
}) {
  return (
    <LazyDashboardChartsRow
      attendanceSeries={attendanceSeries}
      headcountByCompany={headcountByCompany}
    />
  )
}
