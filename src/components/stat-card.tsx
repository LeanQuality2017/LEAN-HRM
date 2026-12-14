import Link from 'next/link'
import { cn } from '@/lib/utils'
import { type LucideIcon } from 'lucide-react'

export type StatCardTone = 'default' | 'warn' | 'good' | 'bad' | 'info' | 'neutral'

export function StatCard({
  title,
  value,
  sub,
  hint,
  icon: Icon,
  tone = 'default',
  href,
}: {
  title: string
  value: string | number
  sub?: string
  hint?: string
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

  const content = (
    <div
      className={cn(
        'rounded-xl border border-border bg-card p-4 shadow-xs flex items-start justify-between gap-3 h-full',
        href && 'transition-colors hover:bg-muted/40 hover:border-secondary/40'
      )}
    >
      <div className="min-w-0">
        <div className="text-xs font-medium text-muted-foreground truncate">{title}</div>
        <div className="text-2xl font-bold tracking-tight text-foreground mt-1 truncate tabular-nums">{value}</div>
        {subtitle && <div className="text-xs text-muted-foreground mt-0.5 truncate tabular-nums">{subtitle}</div>}
      </div>
      {Icon && (
        <div className={cn('rounded-lg p-2 shrink-0', tones[tone])}>
          <Icon className="h-5 w-5" aria-hidden="true" />
        </div>
      )}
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
