import { describe, it, expect } from 'vitest'
import { getVisibleNavItems, isInstituteModuleVisible } from '@/lib/nav'

describe('Sidebar Navigation Visibility (Batch 3A.4 3.d)', () => {
  it('Institute HR (HR with an INSTITUTE company in scope) sees Courses & Batches link', () => {
    const instituteEnabled = isInstituteModuleVisible('HR', [{ type: 'INSTITUTE' }], true)
    expect(instituteEnabled).toBe(true)

    const items = getVisibleNavItems('HR', { payroll: true, institute: instituteEnabled })
    const hrefs = items.map((i) => i.href).filter(Boolean)
    expect(hrefs).toContain('/institute/courses')
    expect(hrefs).toContain('/institute/students')
  })

  it('Normal-company HR (HR with only NORMAL companies in scope) does NOT see Courses & Batches or institute links', () => {
    const instituteEnabled = isInstituteModuleVisible('HR', [{ type: 'NORMAL' }], true)
    expect(instituteEnabled).toBe(false)

    const items = getVisibleNavItems('HR', { payroll: true, institute: instituteEnabled })
    const hrefs = items.map((i) => i.href).filter(Boolean)
    expect(hrefs).not.toContain('/institute/courses')
    expect(hrefs.some((h) => h?.startsWith('/institute'))).toBe(false)
    expect(items.some((i) => !i.href && i.label === 'Institute')).toBe(false)
  })

  it('MANAGER and EMPLOYEE never see Courses & Batches even if assigned to an INSTITUTE company', () => {
    for (const role of ['MANAGER', 'EMPLOYEE']) {
      const items = getVisibleNavItems(role, { payroll: true, institute: true })
      const hrefs = items.map((i) => i.href).filter(Boolean)
      expect(hrefs).not.toContain('/institute/courses')
    }
  })

  it('shows Full & Final only to SUPER_ADMIN and HR while payroll is enabled', () => {
    for (const role of ['SUPER_ADMIN', 'HR']) {
      const hrefs = getVisibleNavItems(role, { payroll: true })
        .map((i) => i.href)
        .filter(Boolean)
      expect(hrefs).toContain('/payroll/settlement')
    }

    for (const role of ['COMPANY_ADMIN', 'MANAGER', 'EMPLOYEE', 'STUDENT']) {
      const hrefs = getVisibleNavItems(role, { payroll: true })
        .map((i) => i.href)
        .filter(Boolean)
      expect(hrefs).not.toContain('/payroll/settlement')
    }
  })

  it('hides payroll and settlement navigation when the payroll gate is off', () => {
    for (const role of ['SUPER_ADMIN', 'HR']) {
      const hrefs = getVisibleNavItems(role, { payroll: false })
        .map((i) => i.href)
        .filter(Boolean)
      expect(hrefs).not.toContain('/payroll')
      expect(hrefs).not.toContain('/payroll/settlement')
      expect(hrefs.some((href) => href?.startsWith('/payroll'))).toBe(false)
    }
  })
})

