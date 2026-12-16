import { describe, it, expect, vi } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'

vi.mock('@/app/(app)/dashboard/attendance-sparkline', () => ({
  AttendanceSparkline: () => null,
}))

import { KpiStrip, type KpiItem } from '@/app/(app)/dashboard/kpi-strip'
import { QuickActions, type QuickActionItem } from '@/app/(app)/dashboard/quick-actions'

describe('Dashboard responsive layout components', () => {
  it('renders KPI labels without truncation and avoids 4-column squeeze at lg (1024px)', () => {
    const items: KpiItem[] = [
      {
        label: 'Active Headcount',
        value: 24,
        icon: 'users',
        href: '/employees',
      },
      {
        label: 'Today Check-ins',
        value: 18,
        hint: '18 of 24 active',
        icon: 'user-check',
        href: '/attendance',
      },
      {
        label: 'Team Leave Queue',
        value: 0,
        emptyLabel: 'All clear',
        icon: 'calendar-clock',
      },
      {
        label: 'Reports in Review',
        value: 3,
        icon: 'file-text',
        tone: 'warn',
      },
    ]

    const html = renderToStaticMarkup(KpiStrip({ items }))

    expect(html).toContain('grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4')
    expect(html).not.toContain('lg:grid-cols-4')
    expect(html).not.toContain('truncate')
    expect(html).toContain('leading-snug!')
    expect(html).toContain('Active Headcount')
    expect(html).toContain('Today Check-ins')
    expect(html).toContain('Team Leave Queue')
    expect(html).toContain('Reports in Review')
    expect(html).toContain('18 of 24 active')
    expect(html).toContain('href="/employees"')
    expect(html).toContain('href="/attendance"')
  })

  it('renders Quick Actions with full readable labels and 1-column mobile layout', () => {
    const items: QuickActionItem[] = [
      { label: 'Staff Directory', href: '/employees', icon: 'users' },
      { label: 'Check-in Register', href: '/attendance', icon: 'calendar-check' },
      { label: 'Company Directory', href: '/companies', icon: 'building' },
      { label: 'Login Provisioning', href: '/accounts', icon: 'key-round' },
      { label: 'Student Directory', href: '/institute/students', icon: 'graduation-cap' },
    ]

    const html = renderToStaticMarkup(QuickActions({ items }))

    expect(html).toContain('grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4')
    expect(html).not.toContain('grid-cols-2 gap-2.5 sm:grid-cols-3')
    expect(html).not.toContain('xl:grid-cols-5')
    expect(html).not.toContain('truncate')
    expect(html).toContain('min-h-12')
    expect(html).toContain('leading-snug')
    for (const item of items) {
      expect(html).toContain(item.label)
      expect(html).toContain(`href="${item.href}"`)
    }
  })
})
