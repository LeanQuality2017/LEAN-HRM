'use client'

import { useEffect, useState } from 'react'
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts'
import type { AttendanceSeriesPoint } from './attendance-sparkline'

export interface CompanyHeadcountPoint {
  code: string
  name: string
  count: number
}

export function DashboardChartsRow({
  attendanceSeries,
  headcountByCompany,
}: {
  attendanceSeries: AttendanceSeriesPoint[]
  headcountByCompany: CompanyHeadcountPoint[]
}) {
  const [mounted, setMounted] = useState(false)

  useEffect(() => {
    setMounted(true)
  }, [])

  const totalCheckIns = attendanceSeries.reduce((sum, d) => sum + d.checkIns, 0)
  const totalHeadcount = headcountByCompany.reduce((sum, c) => sum + c.count, 0)

  return (
    <div className="grid gap-6 lg:grid-cols-2">
      <section
        aria-labelledby="attendance-chart-heading"
        className="min-w-0 rounded-xl border border-border bg-card p-4 shadow-xs space-y-3"
      >
        <div className="flex items-baseline justify-between gap-2">
          <h2 id="attendance-chart-heading" className="text-sm font-semibold text-foreground">
            Attendance — last 14 days
          </h2>
          <span className="text-xs text-muted-foreground tabular-nums">
            {totalCheckIns > 0 ? `${totalCheckIns} check-ins` : 'No check-ins recorded'}
          </span>
        </div>

        {totalCheckIns === 0 ? (
          <div className="flex h-52 items-center justify-center rounded-lg border border-dashed border-border text-sm text-muted-foreground">
            No check-ins recorded in the last 14 days.
          </div>
        ) : (
          <div className="h-52 w-full" role="img" aria-label={`14-day attendance trend totaling ${totalCheckIns} check-ins`}>
            {mounted ? (
              <ResponsiveContainer width="100%" height="100%">
                <AreaChart data={attendanceSeries} margin={{ top: 8, right: 8, left: -12, bottom: 0 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke="var(--border)" vertical={false} />
                  <XAxis
                    dataKey="label"
                    tick={{ fontSize: 11, fill: 'var(--muted-foreground)' }}
                    tickLine={false}
                    axisLine={false}
                    minTickGap={20}
                  />
                  <YAxis
                    allowDecimals={false}
                    width={36}
                    tick={{ fontSize: 11, fill: 'var(--muted-foreground)' }}
                    tickLine={false}
                    axisLine={false}
                  />
                  <Tooltip
                    contentStyle={{
                      backgroundColor: 'var(--card)',
                      borderColor: 'var(--border)',
                      borderRadius: '0.5rem',
                      fontSize: '12px',
                      color: 'var(--foreground)',
                    }}
                  />
                  <Area
                    type="monotone"
                    dataKey="checkIns"
                    name="Check-ins"
                    stroke="var(--secondary)"
                    strokeWidth={2}
                    fill="var(--primary)"
                    fillOpacity={0.28}
                    isAnimationActive={false}
                  />
                </AreaChart>
              </ResponsiveContainer>
            ) : (
              <div className="h-full w-full" />
            )}
          </div>
        )}
      </section>

      <section
        aria-labelledby="headcount-chart-heading"
        className="min-w-0 rounded-xl border border-border bg-card p-4 shadow-xs space-y-3"
      >
        <div className="flex items-baseline justify-between gap-2">
          <h2 id="headcount-chart-heading" className="text-sm font-semibold text-foreground">
            Headcount by company
          </h2>
          <span className="text-xs text-muted-foreground tabular-nums">
            {totalHeadcount > 0 ? `${totalHeadcount} active` : 'No active staff'}
          </span>
        </div>

        {headcountByCompany.length === 0 ? (
          <div className="flex h-52 items-center justify-center rounded-lg border border-dashed border-border text-sm text-muted-foreground">
            No active companies in scope.
          </div>
        ) : (
          <div
            className="h-52 w-full"
            role="img"
            aria-label={`Headcount by company: ${headcountByCompany.map((c) => `${c.code} ${c.count}`).join(', ')}`}
          >
            {mounted ? (
              <ResponsiveContainer width="100%" height="100%">
                <BarChart
                  data={headcountByCompany}
                  layout="vertical"
                  margin={{ top: 4, right: 16, left: 0, bottom: 0 }}
                >
                  <CartesianGrid strokeDasharray="3 3" stroke="var(--border)" horizontal={false} />
                  <XAxis
                    type="number"
                    allowDecimals={false}
                    tick={{ fontSize: 11, fill: 'var(--muted-foreground)' }}
                    tickLine={false}
                    axisLine={false}
                  />
                  <YAxis
                    type="category"
                    dataKey="code"
                    width={52}
                    tick={{ fontSize: 12, fill: 'var(--foreground)' }}
                    tickLine={false}
                    axisLine={false}
                  />
                  <Tooltip
                    contentStyle={{
                      backgroundColor: 'var(--card)',
                      borderColor: 'var(--border)',
                      borderRadius: '0.5rem',
                      fontSize: '12px',
                      color: 'var(--foreground)',
                    }}
                  />
                  <Bar
                    dataKey="count"
                    name="Active employees"
                    fill="var(--secondary)"
                    radius={[0, 6, 6, 0]}
                    barSize={22}
                    isAnimationActive={false}
                  />
                </BarChart>
              </ResponsiveContainer>
            ) : (
              <div className="h-full w-full" />
            )}
          </div>
        )}
      </section>
    </div>
  )
}
