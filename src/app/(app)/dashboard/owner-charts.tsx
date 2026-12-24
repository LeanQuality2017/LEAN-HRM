'use client'

import { useEffect, useState } from 'react'
import { Eye, Lock } from 'lucide-react'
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
import { Button } from '@/components/ui/button'
import type { MonthlyAttendancePoint } from '@/lib/dashboard/owner-metrics'
import { formatInrDecimal } from '@/lib/dashboard/owner-metrics'
import { useOwnerFinancials } from './owner-financial-context'

export interface OwnerCompanyHeadcountPoint {
  code: string
  name: string
  count: number
}

function formatAxisCompact(val: number): string {
  if (val >= 10_000_000) return `${(val / 10_000_000).toFixed(1)}Cr`
  if (val >= 100_000) return `${(val / 100_000).toFixed(1)}L`
  if (val >= 1_000) return `${(val / 1_000).toFixed(0)}k`
  return String(val)
}

export function OwnerDashboardCharts({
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
  const [mounted, setMounted] = useState(false)
  const { revealed, loading, data, reveal } = useOwnerFinancials()

  useEffect(() => {
    setMounted(true)
  }, [])

  const totalAttendanceEvents = monthlyAttendanceTrend.reduce((sum, p) => sum + p.total, 0)
  const totalHeadcount = headcountByCompany.reduce((sum, c) => sum + c.count, 0)

  // Payroll trend is ONLY constructed after server-authorized reveal.
  // Before reveal, zero financial figures exist in memory, SVG, tooltips, or ARIA.
  const payrollTrendPoints =
    revealed && data?.payroll?.trend
      ? data.payroll.trend.map((p) => ({
          label: p.label,
          grossRaw: p.totalGross,
          grossPlot: Number(p.totalGross), // visual bar height only; formatted strictly from grossRaw string
          runCount: p.runCount,
        }))
      : []

  const hasPayrollData = payrollTrendPoints.some((p) => p.runCount > 0)

  return (
    <section
      aria-labelledby="owner-analytics-heading"
      data-tour="dashboard-analytics"
      className="space-y-4 scroll-mt-24"
    >
      <div className="flex items-baseline justify-between gap-3">
        <div>
          <h2 id="owner-analytics-heading" className="text-base font-semibold text-foreground">
            Business Analytics
          </h2>
          <p className="text-xs text-muted-foreground mt-0.5">
            6-month operational trends and company headcount comparison
          </p>
        </div>
        <span className="text-xs font-mono text-muted-foreground tabular-nums shrink-0">
          Ending {currentMonthLabel}
        </span>
      </div>

      <div className="grid gap-5 lg:grid-cols-3">
        {/* 1. Monthly Attendance Trend */}
        <article
          aria-labelledby="owner-att-chart-heading"
          className="min-w-0 rounded-xl border border-border bg-card p-5 space-y-4"
        >
          <div className="flex items-start justify-between gap-2">
            <div className="min-w-0">
              <h3 id="owner-att-chart-heading" className="text-sm font-semibold text-foreground">
                Monthly attendance trend
              </h3>
              <p className="text-xs text-muted-foreground mt-0.5">
                Recorded present, leave &amp; absent days
              </p>
            </div>
            <span className="font-mono text-xs font-medium text-foreground tabular-nums shrink-0">
              {totalAttendanceEvents}
            </span>
          </div>

          {totalAttendanceEvents === 0 ? (
            <div className="flex h-52 items-center justify-center rounded-lg border border-dashed border-border bg-muted/20 px-4 text-center text-xs text-muted-foreground">
              No attendance records in the last 6 months.
            </div>
          ) : (
            <div
              className="h-52 w-full"
              role="img"
              aria-label={`6-month attendance trend totaling ${totalAttendanceEvents} records`}
            >
              {mounted ? (
                <ResponsiveContainer width="100%" height="100%">
                  <AreaChart
                    data={monthlyAttendanceTrend}
                    margin={{ top: 8, right: 8, left: -16, bottom: 0 }}
                  >
                    <defs>
                      <linearGradient id="ownerAttFill" x1="0" y1="0" x2="0" y2="1">
                        <stop offset="0%" stopColor="var(--primary)" stopOpacity={0.22} />
                        <stop offset="100%" stopColor="var(--primary)" stopOpacity={0.02} />
                      </linearGradient>
                    </defs>
                    <CartesianGrid strokeDasharray="3 3" stroke="var(--border)" vertical={false} />
                    <XAxis
                      dataKey="label"
                      tick={{ fontSize: 11, fill: 'var(--muted-foreground)' }}
                      tickLine={false}
                      axisLine={false}
                    />
                    <YAxis
                      allowDecimals={false}
                      width={38}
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
                      dataKey="present"
                      name="Present"
                      stroke="var(--primary)"
                      strokeWidth={2}
                      fill="url(#ownerAttFill)"
                      isAnimationActive={false}
                    />
                    <Area
                      type="monotone"
                      dataKey="onLeave"
                      name="On leave"
                      stroke="var(--warning)"
                      strokeWidth={1.5}
                      fill="transparent"
                      isAnimationActive={false}
                    />
                    <Area
                      type="monotone"
                      dataKey="absent"
                      name="Absent"
                      stroke="var(--destructive)"
                      strokeWidth={1.5}
                      fill="transparent"
                      isAnimationActive={false}
                    />
                  </AreaChart>
                </ResponsiveContainer>
              ) : (
                <div className="h-full w-full" />
              )}
            </div>
          )}
        </article>

        {/* 2. Monthly Payroll Expense Trend (Strictly masked before reveal) */}
        <article
          aria-labelledby="owner-payroll-chart-heading"
          className="min-w-0 rounded-xl border border-border bg-card p-5 space-y-4"
        >
          <div className="flex items-start justify-between gap-2">
            <div className="min-w-0">
              <h3 id="owner-payroll-chart-heading" className="text-sm font-semibold text-foreground">
                Monthly payroll expense
              </h3>
              <p className="text-xs text-muted-foreground mt-0.5">
                {payrollEnabled
                  ? revealed
                    ? 'Gross payroll run totals'
                    : 'Gross payroll run totals (masked)'
                  : 'Payroll module disabled'}
              </p>
            </div>
            {payrollEnabled && (
              <span className="inline-flex items-center gap-1 rounded bg-muted px-2 py-0.5 text-[11px] font-medium text-muted-foreground shrink-0">
                <Lock className="h-3 w-3" aria-hidden="true" />
                {revealed ? 'Visible' : 'Masked'}
              </span>
            )}
          </div>

          {!payrollEnabled ? (
            <div className="flex h-52 items-center justify-center rounded-lg border border-dashed border-border bg-muted/20 px-4 text-center text-xs text-muted-foreground">
              Payroll module is currently disabled in this environment.
            </div>
          ) : !revealed ? (
            <div
              className="flex h-52 flex-col items-center justify-center gap-3 rounded-lg border border-dashed border-border bg-muted/20 px-4 text-center"
              data-testid="owner-payroll-chart-masked"
            >
              <div className="inline-flex size-9 items-center justify-center rounded-full bg-muted text-muted-foreground">
                <Lock className="h-4 w-4" aria-hidden="true" />
              </div>
              <div className="space-y-1">
                <p className="text-xs font-medium text-foreground">Financial trend masked</p>
                <p className="text-[11px] text-muted-foreground max-w-[220px]">
                  Amounts are withheld from the chart until you reveal them.
                </p>
              </div>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => void reveal()}
                disabled={loading}
                className="min-h-9 gap-1.5 text-xs active:scale-[0.97] transition-transform duration-150"
              >
                <Eye className="h-3.5 w-3.5" aria-hidden="true" />
                {loading ? 'Loading...' : 'Reveal trend'}
              </Button>
            </div>
          ) : !hasPayrollData ? (
            <div className="flex h-52 items-center justify-center rounded-lg border border-dashed border-border bg-muted/20 px-4 text-center text-xs text-muted-foreground">
              No payroll runs recorded in the last 6 months.
            </div>
          ) : (
            <div
              className="h-52 w-full"
              role="img"
              aria-label="6-month gross payroll expense chart"
              data-testid="owner-payroll-chart-revealed"
            >
              {mounted ? (
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart
                    data={payrollTrendPoints}
                    margin={{ top: 8, right: 8, left: -8, bottom: 0 }}
                  >
                    <CartesianGrid strokeDasharray="3 3" stroke="var(--border)" vertical={false} />
                    <XAxis
                      dataKey="label"
                      tick={{ fontSize: 11, fill: 'var(--muted-foreground)' }}
                      tickLine={false}
                      axisLine={false}
                    />
                    <YAxis
                      width={48}
                      tickFormatter={formatAxisCompact}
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
                      formatter={(_value, _name, item) => {
                        const raw = (item?.payload as { grossRaw?: string } | undefined)?.grossRaw
                        return [formatInrDecimal(raw ?? '0.00'), 'Gross payroll']
                      }}
                    />
                    <Bar
                      dataKey="grossPlot"
                      name="Gross payroll"
                      fill="var(--brand-gold)"
                      radius={[4, 4, 0, 0]}
                      maxBarSize={32}
                      isAnimationActive={false}
                    />
                  </BarChart>
                </ResponsiveContainer>
              ) : (
                <div className="h-full w-full" />
              )}
            </div>
          )}
        </article>

        {/* 3. Company-wise Employee Comparison */}
        <article
          aria-labelledby="owner-company-chart-heading"
          className="min-w-0 rounded-xl border border-border bg-card p-5 space-y-4"
        >
          <div className="flex items-start justify-between gap-2">
            <div className="min-w-0">
              <h3 id="owner-company-chart-heading" className="text-sm font-semibold text-foreground">
                Company headcount
              </h3>
              <p className="text-xs text-muted-foreground mt-0.5">
                Active assigned employees per company
              </p>
            </div>
            <span className="font-mono text-xs font-medium text-foreground tabular-nums shrink-0">
              {totalHeadcount}
            </span>
          </div>

          {headcountByCompany.length === 0 ? (
            <div className="flex h-52 items-center justify-center rounded-lg border border-dashed border-border bg-muted/20 px-4 text-center text-xs text-muted-foreground">
              No active companies in scope.
            </div>
          ) : (
            <div
              className="h-52 w-full"
              role="img"
              aria-label={`Employees by company: ${headcountByCompany.map((c) => `${c.code} ${c.count}`).join(', ')}`}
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
                      width={48}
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
                      fill="var(--primary)"
                      radius={[0, 5, 5, 0]}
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
        </article>
      </div>
    </section>
  )
}
