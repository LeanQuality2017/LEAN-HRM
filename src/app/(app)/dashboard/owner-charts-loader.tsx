'use client'

import dynamic from 'next/dynamic'
import type { MonthlyAttendancePoint } from '@/lib/dashboard/owner-metrics'
import type { OwnerCompanyHeadcountPoint } from './owner-charts'

function OwnerChartsSkeleton() {
  return (
    <div className="grid gap-5 lg:grid-cols-3" aria-hidden="true">
      {[0, 1, 2].map((idx) => (
        <div key={idx} className="min-w-0 rounded-xl border border-border bg-card p-5 space-y-4">
          <div className="space-y-1.5">
            <div className="h-4 w-32 rounded bg-muted" />
            <div className="h-3 w-44 rounded bg-muted" />
          </div>
          <div className="h-52 w-full rounded-lg bg-muted/40" />
        </div>
      ))}
    </div>
  )
}

const LazyOwnerDashboardCharts = dynamic(
  () => import('./owner-charts').then((m) => m.OwnerDashboardCharts),
  {
    ssr: false,
    loading: () => <OwnerChartsSkeleton />,
  }
)

export function OwnerDashboardChartsLoader({
  monthlyAttendanceTrend,
  headcountByCompany,
  payrollEnabled,
  currentMonthLabel,
}: {
  monthlyAttendanceTrend: MonthlyAttendancePoint[]
  headcountByCompany: OwnerCompanyHeadcountPoint[]
  payrollEnabled: boolean
  currentMonthLabel: string
}) {
  return (
    <LazyOwnerDashboardCharts
      monthlyAttendanceTrend={monthlyAttendanceTrend}
      headcountByCompany={headcountByCompany}
      payrollEnabled={payrollEnabled}
      currentMonthLabel={currentMonthLabel}
    />
  )
}
