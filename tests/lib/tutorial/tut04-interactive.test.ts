import { describe, expect, it, vi } from 'vitest'
import { getMission, getMissionsForContext, listMissions } from '@/lib/tutorial/missions/registry'
import type { MissionVerifyContext } from '@/lib/tutorial/types'

vi.mock('@/lib/feature-gates', () => ({
  isPayrollEnabled: () => true,
  isInstituteEnabled: () => true,
  isCompanyMailEnabled: () => true,
}))

function fakeCtx(overrides: {
  pathname?: string
  role?: string
  visible?: string[]
  fields?: Record<string, string>
  texts?: Record<string, string>
}): MissionVerifyContext {
  const pathname = overrides.pathname ?? '/dashboard'
  const visible = new Set(overrides.visible ?? [])
  const fields = overrides.fields ?? {}
  const texts = overrides.texts ?? {}
  return {
    pathname,
    role: overrides.role ?? 'SUPER_ADMIN',
    isVisible: (sel) => visible.has(sel),
    getFieldValue: (sel) => (fields[sel] ?? '').trim(),
    getText: (sel) => (texts[sel] ?? '').trim(),
    matchesRoute: (route) => pathname.split(/[?#]/)[0] === route,
  }
}

describe('TUT-04 interactive mission depth & verification', () => {
  it('classifies every mission explicitly as interactive or navigation', () => {
    const missions = listMissions()
    expect(missions.length).toBe(19)

    for (const m of missions) {
      expect(['interactive', 'navigation']).toContain(m.depth)
    }

    const interactive = missions.filter((m) => m.depth === 'interactive')
    expect(interactive.length).toBe(13)
    const navigation = missions.filter((m) => m.depth === 'navigation')
    expect(navigation.length).toBe(6)
    for (const m of interactive) {
      const hasActionStep = m.steps.some((s) => s.action !== 'navigate')
      expect(hasActionStep, `${m.id} must have at least one non-navigate step`).toBe(true)
    }
  })

  it('requires real dialog open and valid fields before advancing Leave & Work Report missions', () => {
    const leave = getMission('mission-apply-leave')!
    const leaveDialog = leave.steps.find((s) => s.id === 'lv-open-dialog')!
    const leaveDates = leave.steps.find((s) => s.id === 'lv-select-dates')!

    expect(leaveDialog.verify(fakeCtx({ pathname: '/leaves' }))).toBe(false)
    expect(leaveDialog.verify(fakeCtx({ pathname: '/leaves', visible: ['[data-tour="leave-apply-dialog"]'] }))).toBe(true)

    expect(leaveDates.verify(fakeCtx({ pathname: '/leaves', visible: ['[data-tour="leave-apply-dialog"]'] }))).toBe(false)
    expect(
      leaveDates.verify(
        fakeCtx({
          pathname: '/leaves',
          visible: ['[data-tour="leave-apply-dialog"]'],
          fields: { '#apply-leave-from': '2026-12-28', '#apply-leave-to': '2026-12-29' },
        })
      )
    ).toBe(true)
    expect(
      leaveDates.verify(
        fakeCtx({
          pathname: '/leaves',
          visible: ['[data-tour="leave-apply-dialog"]', '[data-tour="leave-preview-box"]'],
        })
      )
    ).toBe(true)

    const wr = getMission('mission-submit-work-report')!
    const wrTasks = wr.steps.find((s) => s.id === 'wr-fill-tasks')!
    expect(wrTasks.verify(fakeCtx({ pathname: '/work-reports', fields: { '#report-tasks': 'hi' } }))).toBe(false)
    expect(
      wrTasks.verify(fakeCtx({ pathname: '/work-reports', fields: { '#report-tasks': 'Completed daily audit' } }))
    ).toBe(true)
  })

  it('enforces real dialog checks on employment masters, shifts, holidays, courses, and fees', () => {
    const masters = getMission('mission-employment-masters')!
    expect(masters.steps[1].verify(fakeCtx({ pathname: '/settings/employment' }))).toBe(false)
    expect(
      masters.steps[1].verify(fakeCtx({ pathname: '/settings/employment', visible: ['[data-tour="master-dialog"]'] }))
    ).toBe(true)

    const shifts = getMission('mission-shift-holiday-setup')!
    expect(shifts.steps[1].verify(fakeCtx({ pathname: '/settings/shifts' }))).toBe(false)
    expect(
      shifts.steps[1].verify(fakeCtx({ pathname: '/settings/shifts', visible: ['[data-tour="shift-dialog"]'] }))
    ).toBe(true)
    expect(
      shifts.steps[2].verify(fakeCtx({ pathname: '/settings/shifts', fields: { '#new-shift-name': 'Morning' } }))
    ).toBe(true)

    const courses = getMission('mission-course-batch-setup')!
    expect(
      courses.steps[2].verify(
        fakeCtx({ pathname: '/institute/courses', fields: { '#course-name': 'QA', '#course-code': '' } })
      )
    ).toBe(false)
    expect(
      courses.steps[2].verify(
        fakeCtx({ pathname: '/institute/courses', fields: { '#course-name': 'QA', '#course-code': 'QA101' } })
      )
    ).toBe(true)
  })

  it('keeps fee collection and admin setup hidden from unauthorized roles and non-institute scope', () => {
    const full = { payroll: true, institute: true, companyMail: true }

    const hrNoInst = getMissionsForContext({
      role: 'HR',
      pathname: '/dashboard',
      enabledModules: full,
      hasInstituteScope: false,
    }).map((m) => m.id)
    expect(hrNoInst).not.toContain('mission-fee-collection')
    expect(hrNoInst).not.toContain('mission-course-batch-setup')
    expect(hrNoInst).not.toContain('mission-student-registration')
    expect(hrNoInst).not.toContain('mission-accounts-provisioning')

    const hrWithInst = getMissionsForContext({
      role: 'HR',
      pathname: '/dashboard',
      enabledModules: full,
      hasInstituteScope: true,
    }).map((m) => m.id)
    expect(hrWithInst).toContain('mission-course-batch-setup')
    expect(hrWithInst).toContain('mission-student-registration')
    // Fee collection write mission is ADMIN_ROLES only (HR is read-only)
    expect(hrWithInst).not.toContain('mission-fee-collection')

    const emp = getMissionsForContext({
      role: 'EMPLOYEE',
      pathname: '/dashboard',
      enabledModules: full,
      hasInstituteScope: true,
    }).map((m) => m.id)
    expect(emp).not.toContain('mission-employment-masters')
    expect(emp).not.toContain('mission-shift-holiday-setup')
    expect(emp).not.toContain('mission-accounts-provisioning')
    expect(emp).not.toContain('mission-fee-collection')
    expect(emp).toContain('mission-apply-leave')
    expect(emp).toContain('mission-submit-work-report')
  })

  it('documents empty-state guidance on every setup and institute mission', () => {
    for (const m of listMissions()) {
      if (m.category === 'setup' || m.category === 'institute') {
        expect(m.emptyStateNote?.trim().length ?? 0, `${m.id} missing emptyStateNote`).toBeGreaterThan(0)
      }
    }
  })
})
