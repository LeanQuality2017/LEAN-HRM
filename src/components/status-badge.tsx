import * as React from 'react'
import { AlertTriangle, CheckCircle2, Info, XCircle } from 'lucide-react'
import { cn } from '@/lib/utils'
import { Badge } from '@/components/ui/badge'

export type StatusTone = 'success' | 'warning' | 'destructive' | 'info' | 'neutral'

const STATUS_TONE_MAP: Record<string, StatusTone> = {
  // Success
  PRESENT: 'success',
  APPROVED: 'success',
  PAID: 'success',
  REVIEWED: 'success',
  CONFIRMED: 'success',
  CONNECTED: 'success',
  ACTIVE: 'success',
  COMPLETED: 'success',
  HIRED: 'success',
  JOINED: 'success',
  PLACED: 'success',
  SUCCESS: 'success',
  APPLIED: 'success',
  OPEN: 'success',
  AVAILABLE: 'success',
  ENABLED: 'success',
  SENT: 'success',
  USED: 'success',

  // Warning
  LATE: 'warning',
  HALF_DAY: 'warning',
  PENDING: 'warning',
  PROCESSED: 'warning',
  PREPARED: 'warning',
  ON_HOLD: 'warning',
  SUBMITTED: 'warning',
  INTERVIEW: 'warning',
  OFFER: 'warning',
  SCREENING: 'warning',
  REAUTH_REQUIRED: 'warning',
  ONGOING: 'warning',
  UNDER_REPAIR: 'warning',
  'NO LOGIN': 'warning',
  RETURNED: 'warning',
  EXPIRED: 'warning',

  // Destructive
  ABSENT: 'destructive',
  LOP: 'destructive',
  REJECTED: 'destructive',
  BOUNCED: 'destructive',
  VOID: 'destructive',
  FAILED: 'destructive',
  DROPPED: 'destructive',
  WITHDRAWN: 'destructive',
  DISCONNECTED: 'destructive',
  TERMINATED: 'destructive',
  INACTIVE: 'destructive',
  LOST: 'destructive',
  DISABLED: 'destructive',
  REVOKED: 'destructive',

  // Info
  LEAVE: 'info',
  WFH: 'info',
  HOLIDAY: 'info',
  WEEK_OFF: 'info',
  ISSUED: 'info',
  UPCOMING: 'info',
  NEW: 'info',
  ENQUIRY: 'info',
  ENROLLED: 'info',
  IN_TRAINING: 'info',
  TRAINED: 'info',
  SYNCED: 'info',

  // Neutral
  DRAFT: 'neutral',
  LOCKED: 'neutral',
  CANCELLED: 'neutral',
  CLOSED: 'neutral',
  IDLE: 'neutral',
  RETIRED: 'neutral',
}

const TONE_CLASSES: Record<StatusTone, string> = {
  success: 'border-success/30 bg-success/10 text-success',
  warning: 'border-warning/30 bg-warning/10 text-warning',
  destructive: 'border-destructive/30 bg-destructive/10 text-destructive',
  info: 'border-info/30 bg-info/10 text-info',
  neutral: 'border-transparent bg-muted text-muted-foreground',
}

const TONE_ICONS: Record<
  StatusTone,
  React.ComponentType<{ className?: string; 'aria-hidden'?: boolean }> | null
> = {
  success: CheckCircle2,
  warning: AlertTriangle,
  destructive: XCircle,
  info: Info,
  neutral: null,
}

export interface StatusBadgeProps {
  value: string
  size?: 'sm' | 'default'
  className?: string
}

export function StatusBadge({
  value,
  size = 'default',
  className,
}: StatusBadgeProps) {
  const normalized = typeof value === 'string' ? value.trim().toUpperCase() : ''
  const tone: StatusTone = STATUS_TONE_MAP[normalized] ?? 'neutral'
  const label = normalized ? normalized.replaceAll('_', ' ') : '—'
  const Icon = TONE_ICONS[tone]

  return (
    <Badge
      variant="outline"
      className={cn(
        'font-medium tracking-wide',
        size === 'sm' ? 'px-2 py-0 text-[11px] leading-5' : 'px-2.5 py-0.5 text-xs',
        TONE_CLASSES[tone],
        className
      )}
    >
      {Icon ? <Icon className="h-3 w-3 shrink-0" aria-hidden={true} /> : null}
      {label}
    </Badge>
  )
}
