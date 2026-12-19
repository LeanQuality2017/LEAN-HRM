import Link from 'next/link'
import {
  Briefcase,
  CalendarClock,
  FileText,
  GraduationCap,
  Target,
  UserCheck,
  Users,
  Wallet,
  type LucideIcon,
} from 'lucide-react'
import { cn } from '@/lib/utils'
import { type StatCardTone } from '@/components/stat-card'
import { AttendanceSparkline } from './attendance-sparkline-loader'
import type { AttendanceSeriesPoint } from './attendance-sparkline'

export type KpiIconKey =
  | 'users'
  | 'user-check'
  | 'calendar-clock'
  | 'briefcase'
  | 'file-text'
  | 'wallet'
  | 'target'
  | 'graduation-cap'

export interface KpiItem {
  label: string
  value: string | number
  hint?: string
  emptyLabel?: string
  sparkline?: AttendanceSeriesPoint[]
  icon: KpiIconKey
  tone?: StatCardTone
  href?: string
}

const KPI_ICONS: Record<KpiIconKey, LucideIcon> = {
  users: Users,
  'user-check': UserCheck,
  'calendar-clock': CalendarClock,
  briefcase: Briefcase,
  'file-text': FileText,
  wallet: Wallet,
  target: Target,
  'graduation-cap': GraduationCap,
}

const TONE_CLASSES: Record<StatCardTone, string> = {
  default: 'bg-muted text-foreground',
  warn: 'bg-warning/10 text-warning',
  good: 'bg-success/10 text-success',
  bad: 'bg-destructive/10 text-destructive',
  info: 'bg-info/10 text-info',
  neutral: 'bg-muted text-muted-foreground',
}

export function KpiStrip({ items }: { items: KpiItem[] }) {
  if (items.length === 0) return null

  return (
    <section aria-label="Key metrics">
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
        {items.map((item) => {
          const Icon = KPI_ICONS[item.icon]
          const tone = item.tone ?? 'default'
          const isZero = item.value === 0 || item.value === '0'

          const card = (
            <div
              className={cn(
                'flex h-full flex-col justify-between gap-3 rounded-xl border border-border bg-card p-5 shadow-xs transition-colors',
                item.href && 'hover:border-foreground/25 hover:bg-muted/25'
              )}
            >
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0 space-y-1.5">
                  <div className="text-eyebrow leading-snug! text-muted-foreground">
                    {item.label}
                  </div>
                  <div className="flex flex-wrap items-baseline gap-2">
                    <span className="font-mono font-semibold text-3xl sm:text-4xl tracking-tight text-foreground tabular-nums">
                      {item.value}
                    </span>
                    {isZero && item.emptyLabel && (
                      <span
                        className={cn(
                          'inline-flex items-center rounded-full px-2 py-0.5 text-[11px] font-medium shrink-0',
                          item.emptyLabel === 'All clear'
                            ? 'bg-success/10 text-success'
                            : 'bg-muted text-muted-foreground'
                        )}
                      >
                        {item.emptyLabel}
                      </span>
                    )}
                  </div>
                </div>
                <div className={cn('inline-flex size-9 shrink-0 items-center justify-center rounded-lg', TONE_CLASSES[tone])}>
                  <Icon className="h-4 w-4" aria-hidden="true" />
                </div>
              </div>

              {item.hint && (
                <div className="text-xs leading-snug text-muted-foreground tabular-nums">
                  {item.hint}
                </div>
              )}

              {item.sparkline && <AttendanceSparkline data={item.sparkline} />}
            </div>
          )

          if (item.href) {
            return (
              <Link
                key={item.label}
                href={item.href}
                className="block h-full rounded-xl focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2"
              >
                {card}
              </Link>
            )
          }

          return <div key={item.label}>{card}</div>
        })}
      </div>
    </section>
  )
}
