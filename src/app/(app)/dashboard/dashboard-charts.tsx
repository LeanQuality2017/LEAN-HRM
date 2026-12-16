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
        className="min-w-0 rounded-xl border border-border bg-card p-5 shadow-xs space-y-4"
      >
        <div className="flex items-start justify-between gap-3">
          <div>
            <p className="text-eyebrow text-muted-foreground">Attendance</p>
            <h2 id="attendance-chart-heading" className="mt-1 text-base font-semibold text-foreground">
              Last 14 days
            </h2>
          </div>
          <span className="inline-flex items-center rounded-md bg-muted px-2.5 py-1 text-xs font-medium text-foreground tabular-nums shrink-0">
            {totalCheckIns > 0 ? `${totalCheckIns} check-ins` : 'No check-ins'}
          </span>
        </div>

        {totalCheckIns === 0 ? (
          <div className="flex h-56 items-center justify-center rounded-lg border border-dashed border-border bg-muted/20 text-sm text-muted-foreground">
            No check-ins recorded in the last 14 days.
          </div>
        ) : (
          <div className="h-56 w-full" role="img" aria-label={`14-day attendance trend totaling ${totalCheckIns} check-ins`}>
            {mounted ? (
              <ResponsiveContainer width="100%" height="100%">
                <AreaChart data={attendanceSeries} margin={{ top: 8, right: 8, left: -12, bottom: 0 }}>
                  <defs>
                    <linearGradient id="attendanceAreaFill" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="0%" stopColor="var(--chart-1)" stopOpacity={0.22} />
                      <stop offset="100%" stopColor="var(--chart-1)" stopOpacity={0.02} />
                    </linearGradient>
                  </defs>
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
                    stroke="var(--chart-1)"
                    strokeWidth={2}
                    fill="url(#attendanceAreaFill)"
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
        className="min-w-0 rounded-xl border border-border bg-card p-5 shadow-xs space-y-4"
      >
        <div className="flex items-start justify-between gap-3">
          <div>
            <p className="text-eyebrow text-muted-foreground">Workforce</p>
            <h2 id="headcount-chart-heading" className="mt-1 text-base font-semibold text-foreground">
              Headcount by company
            </h2>
          </div>
          <span className="inline-flex items-center rounded-md bg-muted px-2.5 py-1 text-xs font-medium text-foreground tabular-nums shrink-0">
            {totalHeadcount > 0 ? `${totalHeadcount} active` : 'No active staff'}
          </span>
        </div>

        {headcountByCompany.length === 0 ? (
          <div className="flex h-56 items-center justify-center rounded-lg border border-dashed border-border bg-muted/20 text-sm text-muted-foreground">
            No active companies in scope.
          </div>
        ) : (
          <div
            className="h-56 w-full"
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
                    tick={{ fontSize: 12, fill: 'var(--foreground)', fontWeight: 500 }}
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
                    fill="var(--chart-1)"
                    radius={[0, 6, 6, 0]}
                    barSize={24}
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
