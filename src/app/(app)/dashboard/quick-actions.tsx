import Link from 'next/link'
import {
  Building2,
  CalendarCheck,
  CalendarX,
  GraduationCap,
  KeyRound,
  Megaphone,
  Package,
  Target,
  UserCircle,
  Users,
  Wallet,
  type LucideIcon,
} from 'lucide-react'

export type QuickActionIconKey =
  | 'users'
  | 'calendar-check'
  | 'building'
  | 'key-round'
  | 'package'
  | 'calendar-x'
  | 'wallet'
  | 'graduation-cap'
  | 'megaphone'
  | 'target'
  | 'user-circle'

export interface QuickActionItem {
  label: string
  href: string
  icon: QuickActionIconKey
}

const QUICK_ACTION_ICONS: Record<QuickActionIconKey, LucideIcon> = {
  users: Users,
  'calendar-check': CalendarCheck,
  building: Building2,
  'key-round': KeyRound,
  package: Package,
  'calendar-x': CalendarX,
  wallet: Wallet,
  'graduation-cap': GraduationCap,
  megaphone: Megaphone,
  target: Target,
  'user-circle': UserCircle,
}

export function QuickActions({ items }: { items: QuickActionItem[] }) {
  if (items.length === 0) return null

  return (
    <section aria-labelledby="quick-actions-heading" className="space-y-3">
      <div className="flex items-baseline justify-between gap-2">
        <h2 id="quick-actions-heading" className="text-eyebrow text-muted-foreground">
          Quick actions
        </h2>
      </div>
      <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
        {items.map((item) => {
          const Icon = QUICK_ACTION_ICONS[item.icon]
          return (
            <Link
              key={item.href}
              href={item.href}
              className="group flex h-full items-center gap-3 rounded-xl border border-border bg-card px-3.5 py-3 min-h-12 text-sm font-medium text-foreground shadow-xs transition-colors hover:bg-primary hover:text-primary-foreground hover:border-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2"
            >
              <span className="inline-flex size-8 shrink-0 items-center justify-center rounded-lg bg-muted text-foreground transition-colors group-hover:bg-primary-foreground/15 group-hover:text-primary-foreground">
                <Icon className="h-4 w-4 shrink-0" aria-hidden="true" />
              </span>
              <span className="min-w-0 leading-snug">{item.label}</span>
            </Link>
          )
        })}
      </div>
    </section>
  )
}
