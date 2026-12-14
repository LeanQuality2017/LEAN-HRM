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
import { StatCard, type StatCardTone } from '@/components/stat-card'
import { AttendanceSparkline, type AttendanceSeriesPoint } from './attendance-sparkline'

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

export function KpiStrip({ items }: { items: KpiItem[] }) {
  if (items.length === 0) return null

  return (
    <section aria-label="Key metrics">
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
        {items.map((item) => (
          <StatCard
            key={item.label}
            title={item.label}
            value={item.value}
            hint={item.hint}
            emptyLabel={item.emptyLabel}
            footer={item.sparkline ? <AttendanceSparkline data={item.sparkline} /> : undefined}
            icon={KPI_ICONS[item.icon]}
            tone={item.tone}
            href={item.href}
          />
        ))}
      </div>
    </section>
  )
}
