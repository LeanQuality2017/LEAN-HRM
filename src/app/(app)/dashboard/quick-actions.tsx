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
    <section aria-labelledby="quick-actions-heading" className="space-y-2">
      <h2 id="quick-actions-heading" className="text-sm font-semibold text-foreground">
        Quick actions
      </h2>
      <div className="flex flex-wrap gap-2">
        {items.map((item) => {
          const Icon = QUICK_ACTION_ICONS[item.icon]
          return (
            <Link
              key={item.href}
              href={item.href}
              className="group inline-flex items-center gap-2 rounded-lg border border-border bg-card px-3.5 py-2.5 min-h-11 text-sm font-medium text-foreground shadow-xs transition-colors hover:bg-primary hover:text-primary-foreground hover:border-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2"
            >
              <span className="inline-flex size-6 items-center justify-center rounded-md bg-primary/15 text-foreground transition-colors group-hover:bg-primary-foreground/10">
                <Icon className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              </span>
              <span>{item.label}</span>
            </Link>
          )
        })}
      </div>
    </section>
  )
}
