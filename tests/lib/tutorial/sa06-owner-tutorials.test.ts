import { describe, expect, it } from 'vitest'
import { getTutorialsForContext } from '@/lib/tutorial/registry'
import { getMissionsForContext } from '@/lib/tutorial/missions/registry'
import { getOnboardingContent } from '@/lib/tutorial/onboarding'

const FULL_FEATURES = {
  pathname: '/dashboard',
  enabledModules: {
    payroll: true,
    institute: true,
    companyMail: true,
  },
  hasInstituteScope: true,
}

describe('SA-06 Owner tutorials, exclusions, and role isolation', () => {
  it('excludes all personal employee missions and tours from SUPER_ADMIN', () => {
    const ownerMissions = getMissionsForContext({ role: 'SUPER_ADMIN', ...FULL_FEATURES }).map((m) => m.id)
    const ownerTours = getTutorialsForContext({ role: 'SUPER_ADMIN', ...FULL_FEATURES }).map((t) => t.id)

    for (const forbiddenMission of [
      'mission-mark-attendance',
      'mission-apply-leave',
      'mission-submit-work-report',
      'mission-review-salary-zone',
      'mission-update-profile',
    ]) {
      expect(ownerMissions).not.toContain(forbiddenMission)
    }

    for (const forbiddenTour of ['leaves-tour', 'salary-zone-tour']) {
      expect(ownerTours).not.toContain(forbiddenTour)
    }

    // Owner DOES receive executive/admin guides
    expect(ownerTours).toContain('super-admin-dashboard')
    expect(ownerTours).toContain('accounts-tour')
    expect(ownerTours).toContain('company-mail-tour')
    expect(ownerTours).toContain('leave-approvals-tour')
    expect(ownerMissions).toContain('super-admin-fresh-start')
    expect(ownerMissions).toContain('register-first-employee')
    expect(ownerMissions).toContain('mission-leave-approvals')
  })

  it('uses owner-specific onboarding copy without reporting-manager personal wording', () => {
    const ownerOnboarding = getOnboardingContent({
      role: 'SUPER_ADMIN',
      hasInstituteScope: true,
      companyCount: 3,
      displayName: 'Owner',
      greeting: 'Good Morning',
    })

    const combined = [
      ownerOnboarding.title,
      ownerOnboarding.subtitle,
      ...ownerOnboarding.responsibilities,
      ...ownerOnboarding.firstActions,
      ...ownerOnboarding.contextualNotes,
    ].join('\n')

    expect(combined).toContain('Owner Dashboard')
    expect(combined).toContain('Reveal amounts')
    expect(combined).not.toContain('Reporting managers review direct-report work reports')
  })

  it('keeps COMPANY_ADMIN, HR, and EMPLOYEE personal/role missions unaffected', () => {
    for (const role of ['COMPANY_ADMIN', 'HR', 'EMPLOYEE'] as const) {
      const missions = getMissionsForContext({ role, ...FULL_FEATURES }).map((m) => m.id)
      const tours = getTutorialsForContext({ role, ...FULL_FEATURES }).map((t) => t.id)

      expect(missions).toContain('mission-mark-attendance')
      expect(missions).toContain('mission-apply-leave')
      expect(missions).toContain('mission-submit-work-report')
      expect(missions).toContain('mission-review-salary-zone')
      expect(tours).toContain('leaves-tour')
      expect(tours).toContain('salary-zone-tour')
    }
  })

  it('fresh-start setup mission covers Owner Dashboard, registration, accounts, payroll, and audit', () => {
    const freshStart = getMissionsForContext({ role: 'SUPER_ADMIN', ...FULL_FEATURES }).find(
      (m) => m.id === 'super-admin-fresh-start'
    )
    expect(freshStart).toBeDefined()
    const routes = freshStart?.steps.map((s) => s.route) ?? []
    expect(routes).toContain('/dashboard')
    expect(routes).toContain('/companies')
    expect(routes).toContain('/employees/register')
    expect(routes).toContain('/accounts')
    expect(routes).toContain('/settings/payroll')
    expect(routes).toContain('/audit')
  })
})
