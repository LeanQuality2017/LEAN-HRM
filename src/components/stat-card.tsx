import Link from 'next/link'
import { cn } from '@/lib/utils'
import { type LucideIcon } from 'lucide-react'

export type StatCardTone = 'default' | 'warn' | 'good' | 'bad' | 'info' | 'neutral'

export function StatCard({
  title,
  value,
  sub,
  hint,
  emptyLabel,
  footer,
  icon: Icon,
  tone = 'default',
  href,
}: {
  title: string
  value: string | number
  sub?: string
  hint?: string
  emptyLabel?: string
  footer?: React.ReactNode
  icon?: LucideIcon
  tone?: StatCardTone
  href?: string
}) {
  const tones: Record<StatCardTone, string> = {
    default: 'bg-primary/15 text-foreground',
    warn: 'bg-warning/10 text-warning',
    good: 'bg-success/10 text-success',
    bad: 'bg-destructive/10 text-destructive',
    info: 'bg-info/10 text-info',
    neutral: 'bg-muted text-muted-foreground',
  }
  const subtitle = sub ?? hint
  const isZero = value === 0 || value === '0'

  const content = (
    <div
      className={cn(
        'rounded-xl border border-border bg-card p-4 shadow-xs flex flex-col justify-between gap-2 h-full',
        href && 'transition-colors hover:bg-muted/40 hover:border-secondary/40'
      )}
    >
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="text-xs font-medium text-muted-foreground truncate">{title}</div>
          <div className="mt-1 flex flex-wrap items-baseline gap-2">
            <span className="text-2xl font-bold tracking-tight text-foreground tabular-nums">{value}</span>
            {isZero && emptyLabel && (
              <span
                className={cn(
                  'inline-flex items-center rounded-full px-2 py-0.5 text-[11px] font-medium shrink-0',
                  emptyLabel === 'All clear'
                    ? 'bg-success/10 text-success'
                    : 'bg-muted text-muted-foreground'
                )}
              >
                {emptyLabel}
              </span>
            )}
          </div>
          {subtitle && <div className="text-xs text-muted-foreground mt-0.5 truncate tabular-nums">{subtitle}</div>}
        </div>
        {Icon && (
          <div className={cn('rounded-lg p-2 shrink-0', tones[tone])}>
            <Icon className="h-5 w-5" aria-hidden="true" />
          </div>
        )}
      </div>
      {footer}
    </div>
  )

  if (href) {
    return (
      <Link
        href={href}
        className="block h-full rounded-xl focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2"
      >
        {content}
      </Link>
    )
  }

  return content
}
