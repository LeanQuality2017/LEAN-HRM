import { describe, expect, it } from 'vitest'
import {
  buildModuleHintDismissedKey,
  buildOnboardingSnoozeKey,
  buildOnboardingStorageKey,
  clearOnboardingSnoozeKeys,
  findModuleTourForRoute,
  getOnboardingContent,
  isEligibleOnboardingRoute,
  isOnboardingStatus,
} from '@/lib/tutorial/onboarding'
import { getMission } from '@/lib/tutorial/missions/registry'
import { SUPER_ADMIN_FRESH_START_MISSION_ID } from '@/lib/tutorial/missions/super-admin-fresh-start'
import { listTutorials } from '@/lib/tutorial/registry'

function makeMemoryStorage(): Storage {
  const store = new Map<string, string>()
  return {
    get length() {
      return store.size
    },
    clear() {
      store.clear()
    },
    getItem(key: string) {
      return store.get(key) ?? null
    },
    key(index: number) {
      return Array.from(store.keys())[index] ?? null
    },
    removeItem(key: string) {
      store.delete(key)
    },
    setItem(key: string, value: string) {
      store.set(key, value)
    },
  }
}

describe('TUT-06 first-login onboarding experience', () => {
  it('shows eligible onboarding only on landing routes (/companies, /dashboard), never auth or deep form routes', () => {
    expect(isEligibleOnboardingRoute('/companies')).toBe(true)
    expect(isEligibleOnboardingRoute('/companies/')).toBe(true)
    expect(isEligibleOnboardingRoute('/dashboard')).toBe(true)
    expect(isEligibleOnboardingRoute('/dashboard?companyId=1')).toBe(true)
    expect(isEligibleOnboardingRoute('/employees')).toBe(false)
    expect(isEligibleOnboardingRoute('/employees/register')).toBe(false)
    expect(isEligibleOnboardingRoute('/settings/employment')).toBe(false)
    expect(isEligibleOnboardingRoute('/login')).toBe(false)
    expect(isEligibleOnboardingRoute('/change-password')).toBe(false)
    expect(isEligibleOnboardingRoute('/api/auth/session')).toBe(false)
    expect(isEligibleOnboardingRoute('/forgot-password')).toBe(false)
    expect(isEligibleOnboardingRoute('/reset-password')).toBe(false)
    expect(isEligibleOnboardingRoute('/')).toBe(false)
  })

  it('configures Super Admin welcome copy and directly targets super-admin-fresh-start on /companies', () => {
    const content = getOnboardingContent({ role: 'SUPER_ADMIN', hasInstituteScope: true, companyCount: 3 })
    expect(content.title).toBe('Welcome to LEAN CUBE!')
    expect(content.subtitle).toBe("Let's set up your organization together.")
    expect(content.primaryActionLabel).toBe('Start Guided Setup')
    expect(content.launchMode).toBe('mission')
    expect(content.recommendedMissionId).toBe(SUPER_ADMIN_FRESH_START_MISSION_ID)

    const mission = getMission(SUPER_ADMIN_FRESH_START_MISSION_ID)
    expect(mission).not.toBeNull()
    expect(mission?.startRoute).toBe('/companies')
  })

  it('personalizes the first-login welcome with timezone greeting and display name', () => {
    const personalized = getOnboardingContent({
      role: 'SUPER_ADMIN',
      hasInstituteScope: true,
      companyCount: 3,
      displayName: 'குமார்',
      greeting: 'Good Morning',
    })
    expect(personalized.title).toBe('Good Morning, குமார்!')
    expect(personalized.subtitle).toContain('Welcome to LEAN CUBE!')
    expect(personalized.subtitle).toContain("Let's set up your organization together.")
    expect(personalized.recommendedMissionId).toBe(SUPER_ADMIN_FRESH_START_MISSION_ID)

    const employee = getOnboardingContent({
      role: 'EMPLOYEE',
      companyCount: 1,
      displayName: 'Asha',
      greeting: 'Welcome back',
    })
    expect(employee.title).toBe('Welcome back, Asha!')
    expect(employee.subtitle).toContain('Welcome to LEAN CUBE!')
  })

  it('provides personalized welcome messages and direct tour launch for all other roles', () => {
    const companyAdmin = getOnboardingContent({ role: 'COMPANY_ADMIN', companyCount: 1 })
    const hr = getOnboardingContent({ role: 'HR', hasInstituteScope: false, companyCount: 1 })
    const employee = getOnboardingContent({ role: 'EMPLOYEE', companyCount: 2 })

    expect(companyAdmin.launchMode).toBe('tutorial')
    expect(companyAdmin.recommendedTutorialId).toBe('company-admin-dashboard')

    expect(hr.launchMode).toBe('tutorial')
    expect(hr.recommendedTutorialId).toBe('hr-dashboard')

    expect(employee.launchMode).toBe('tutorial')
    expect(employee.recommendedTutorialId).toBe('employee-dashboard')
    expect(employee.contextualNotes.some((note) => note.includes('Shared employee'))).toBe(true)
  })

  it('isolates onboarding, snooze, and module hint keys per user, role, and company', () => {
    const keyA = buildOnboardingStorageKey('u1', 'SUPER_ADMIN', 'c1')
    const keyB = buildOnboardingStorageKey('u2', 'SUPER_ADMIN', 'c1')
    const snoozeA = buildOnboardingSnoozeKey('u1', 'SUPER_ADMIN', 'c1')
    const snoozeB = buildOnboardingSnoozeKey('u1', 'HR', 'c1')
    const hintA = buildModuleHintDismissedKey('u1', 'HR', 'c1', 'employees-directory-tour')
    const hintB = buildModuleHintDismissedKey('u2', 'HR', 'c1', 'employees-directory-tour')

    expect(keyA).not.toBe(keyB)
    expect(snoozeA).not.toBe(snoozeB)
    expect(hintA).not.toBe(hintB)
    expect(isOnboardingStatus('pending')).toBe(true)
    expect(isOnboardingStatus('started')).toBe(true)
    expect(isOnboardingStatus('skipped')).toBe(true)
    expect(isOnboardingStatus('completed')).toBe(true)
  })

  it('clears only onboarding snooze keys on next login without deleting skip/completed state', () => {
    const storage = makeMemoryStorage()
    const snoozeSA = buildOnboardingSnoozeKey('u1', 'SUPER_ADMIN', 'c1')
    const snoozeHR = buildOnboardingSnoozeKey('u2', 'HR', 'c1')
    const persistedSkip = buildOnboardingStorageKey('u1', 'SUPER_ADMIN', 'c1')

    storage.setItem(snoozeSA, '1')
    storage.setItem(snoozeHR, '1')
    storage.setItem(persistedSkip, 'skipped')

    clearOnboardingSnoozeKeys(storage)

    expect(storage.getItem(snoozeSA)).toBeNull()
    expect(storage.getItem(snoozeHR)).toBeNull()
    expect(storage.getItem(persistedSkip)).toBe('skipped')
  })

  it('resolves contextual module tours for non-dashboard module routes only', () => {
    const allTours = listTutorials()
    expect(findModuleTourForRoute('/dashboard', allTours)).toBeNull()
    expect(findModuleTourForRoute('/companies', allTours)?.id).toBe('companies-tour')
    expect(findModuleTourForRoute('/employees/', allTours)?.id).toBe('employees-directory-tour')
    expect(findModuleTourForRoute('/settings/shifts', allTours)?.id).toBe('settings-shifts-tour')
    expect(findModuleTourForRoute('/nonexistent-route', allTours)).toBeNull()
  })
})
