'use client'

import type { ReactNode } from 'react'
import type { LucideIcon } from 'lucide-react'

export function ProfileSectionHeading({
  id,
  title,
  count,
  action,
}: {
  id: string
  title: string
  count?: number
  action?: ReactNode
}) {
  return (
    <div className="flex items-center justify-between gap-3 pb-2.5 border-b border-border/60">
      <div className="flex items-baseline gap-2.5 min-w-0">
        <h2
          id={id}
          className="text-[14px] font-semibold text-[#09090B] dark:text-foreground truncate"
        >
          {title}
        </h2>
        {typeof count === 'number' && (
          <span className="tabular-nums text-[12px] font-normal text-[#64615D] dark:text-muted-foreground">
            {count}
          </span>
        )}
      </div>
      {action && <div className="shrink-0">{action}</div>}
    </div>
  )
}

export function ProfileFieldRow({
  label,
  value,
  mono = false,
  tabular = false,
  breakAll = false,
}: {
  label: string
  value: ReactNode
  mono?: boolean
  tabular?: boolean
  breakAll?: boolean
}) {
  const isEmpty = value === '—' || value === null || value === undefined || value === ''
  return (
    <div className="py-1.5 flex flex-col gap-0.5 sm:grid sm:grid-cols-[156px_minmax(0,1fr)] sm:items-baseline sm:gap-4">
      <dt className="text-[12px] font-medium text-[#64615D] dark:text-muted-foreground">
        {label}
      </dt>
      <dd
        className={[
          'text-[14px] text-[#09090B] dark:text-foreground min-w-0',
          mono && !isEmpty ? 'font-mono tabular-nums' : '',
          !mono && tabular && !isEmpty ? 'tabular-nums' : '',
          breakAll ? 'break-all' : 'break-words',
          isEmpty ? 'text-muted-foreground' : '',
        ]
          .filter(Boolean)
          .join(' ')}
      >
        {isEmpty ? '—' : value}
      </dd>
    </div>
  )
}

export function ProfileEmptyState({
  icon: Icon,
  title,
  description,
  action,
}: {
  icon: LucideIcon
  title: string
  description: string
  action?: ReactNode
}) {
  return (
    <div className="py-8 px-4 text-center max-w-md mx-auto space-y-2.5">
      <Icon
        className="h-5 w-5 mx-auto text-[#64615D] dark:text-muted-foreground"
        aria-hidden="true"
      />
      <p className="text-[14px] font-medium text-[#09090B] dark:text-foreground">
        {title}
      </p>
      <p className="text-[13px] text-[#64615D] dark:text-muted-foreground leading-relaxed">
        {description}
      </p>
      {action && <div className="pt-1.5">{action}</div>}
    </div>
  )
}
