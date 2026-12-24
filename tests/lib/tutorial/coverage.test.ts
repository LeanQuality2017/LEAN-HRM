import { describe, expect, it, vi } from 'vitest'
import { listTutorials, getTutorialsForContext } from '@/lib/tutorial/registry'
import { listMissions, getMissionsForContext } from '@/lib/tutorial/missions/registry'
import {
  buildOnboardingStorageKey,
  getOnboardingContent,
  isOnboardingStatus,
} from '@/lib/tutorial/onboarding'
import { SUPER_ADMIN_FRESH_START_MISSION_ID } from '@/lib/tutorial/missions/super-admin-fresh-start'

vi.mock('@/lib/feature-gates', () => ({
  isPayrollEnabled: () => true,
  isInstituteEnabled: () => true,
  isCompanyMailEnabled: () => true,
}))

import { checkPageAccess } from '@/lib/page-guard'

const ROLES = ['SUPER_ADMIN', 'COMPANY_ADMIN', 'HR', 'EMPLOYEE'] as const
const FULL_MODULES = { payroll: true, institute: true, companyMail: true }

describe('TUT-03 tutorial and mission registry integrity', () => {
  it('assigns unique IDs and non-empty steps across all tutorials and missions', () => {
    const tutorials = listTutorials()
    const missions = listMissions()

    expect(new Set(tutorials.map((t) => t.id)).size).toBe(tutorials.length)
    expect(new Set(missions.map((m) => m.id)).size).toBe(missions.length)

    for (const t of tutorials) {
      expect(t.steps.length).toBeGreaterThan(0)
      expect(t.roles.length).toBeGreaterThan(0)
      expect(new Set(t.steps.map((s) => s.id)).size).toBe(t.steps.length)
    }

    for (const m of missions) {
      expect(m.steps.length).toBeGreaterThan(0)
      expect(m.roles.length).toBeGreaterThan(0)
      expect(new Set(m.steps.map((s) => s.id)).size).toBe(m.steps.length)
    }
  })

  it('guarantees every role in every tutorial/mission passes checkPageAccess for its route', () => {
    for (const t of listTutorials()) {
      if (!t.route) continue
      for (const role of t.roles) {
        expect(checkPageAccess(role, t.route), `tutorial=${t.id} role=${role} route=${t.route}`).toBeNull()
      }
    }

    for (const m of listMissions()) {
      for (const role of m.roles) {
        for (const step of m.steps) {
          if (!step.route) continue
          expect(checkPageAccess(role, step.route), `mission=${m.id} step=${step.id} role=${role} route=${step.route}`).toBeNull()
        }
      }
    }
  })

  it('provides both spotlight tours and interactive missions for all four system roles', () => {
    for (const role of ROLES) {
      const tours = getTutorialsForContext({
        role,
        pathname: '/dashboard',
        enabledModules: FULL_MODULES,
        hasInstituteScope: role !== 'EMPLOYEE',
      })
      const missions = getMissionsForContext({
        role,
        pathname: '/dashboard',
        enabledModules: FULL_MODULES,
        hasInstituteScope: role !== 'EMPLOYEE',
      })
      expect(tours.length, `tours for ${role}`).toBeGreaterThan(0)
      expect(missions.length, `missions for ${role}`).toBeGreaterThan(0)
    }
  })

  it('strictly hides feature-gated modules when disabled', () => {
    const disabled = { payroll: false, institute: false, companyMail: false }
    const saTours = getTutorialsForContext({
      role: 'SUPER_ADMIN',
      pathname: '/dashboard',
      enabledModules: disabled,
      hasInstituteScope: false,
    })
    const saMissions = getMissionsForContext({
      role: 'SUPER_ADMIN',
      pathname: '/dashboard',
      enabledModules: disabled,
      hasInstituteScope: false,
    })

    expect(saTours.some((t) => t.moduleFlag === 'payroll')).toBe(false)
    expect(saTours.some((t) => t.moduleFlag === 'institute')).toBe(false)
    expect(saTours.some((t) => t.moduleFlag === 'companyMail')).toBe(false)
    expect(saMissions.some((m) => m.moduleFlag === 'payroll')).toBe(false)
    expect(saMissions.some((m) => m.moduleFlag === 'institute')).toBe(false)
  })

  it('restricts YBW institute tours and missions to authorized institute scope', () => {
    const hrWithoutInst = getTutorialsForContext({
      role: 'HR',
      pathname: '/dashboard',
      enabledModules: FULL_MODULES,
      hasInstituteScope: false,
    })
    const hrWithInst = getTutorialsForContext({
      role: 'HR',
      pathname: '/dashboard',
      enabledModules: FULL_MODULES,
      hasInstituteScope: true,
    })
    const empWithFlag = getTutorialsForContext({
      role: 'EMPLOYEE',
      pathname: '/dashboard',
      enabledModules: FULL_MODULES,
      hasInstituteScope: true,
    })

    expect(hrWithoutInst.some((t) => t.requiresInstituteScope)).toBe(false)
    expect(hrWithInst.filter((t) => t.requiresInstituteScope).length).toBe(5)
    expect(empWithFlag.some((t) => t.requiresInstituteScope)).toBe(false)
  })

  it('orders the Super Admin Fresh Start Journey from companies through audit log', () => {
    const freshStart = listMissions().find((m) => m.id === SUPER_ADMIN_FRESH_START_MISSION_ID)
    expect(freshStart).toBeDefined()
    expect(freshStart?.roles).toEqual(['SUPER_ADMIN'])
    expect(freshStart?.steps.map((s) => s.route)).toEqual([
      '/dashboard',
      '/companies',
      '/settings/employment',
      '/settings/shifts',
      '/settings/week-off',
      '/settings/holidays',
      '/settings/leave-types',
      '/settings/leave-accrual',
      '/employees/register',
      '/accounts',
      '/settings/payroll',
      '/audit',
    ])
  })
})

describe('TUT-03 first-login onboarding', () => {
  it('isolates onboarding storage keys per user, role, and company', () => {
    const a = buildOnboardingStorageKey('u1', 'SUPER_ADMIN', 'LQS,LKE')
    const b = buildOnboardingStorageKey('u2', 'SUPER_ADMIN', 'LQS,LKE')
    const c = buildOnboardingStorageKey('u1', 'HR', 'LQS,LKE')
    expect(new Set([a, b, c]).size).toBe(3)
    expect(isOnboardingStatus('pending')).toBe(true)
    expect(isOnboardingStatus('skipped')).toBe(true)
    expect(isOnboardingStatus('invalid')).toBe(false)
  })

  it('includes accurate role and contextual notes for HR institute and shared employees', () => {
    const hrInst = getOnboardingContent({ role: 'HR', hasInstituteScope: true, companyCount: 1 })
    expect(hrInst.contextualNotes.some((n) => n.toLowerCase().includes('read-only'))).toBe(true)

    const sharedEmp = getOnboardingContent({ role: 'EMPLOYEE', hasInstituteScope: false, companyCount: 2 })
    expect(sharedEmp.contextualNotes.some((n) => n.toLowerCase().includes('shared employee'))).toBe(true)
  })
})
