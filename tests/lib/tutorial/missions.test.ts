import { describe, expect, it } from 'vitest'
import {
  buildMissionStorageKey,
  clearMissionProgress,
  createMissionProgressRecord,
  isSafeMissionProgressRecord,
  loadMissionProgress,
  revalidateMissionResumeState,
  saveMissionProgress,
  type StorageLike,
} from '@/lib/tutorial/progress'
import {
  getMission,
  getMissionsForRole,
  listMissions,
  resolveMissionSteps,
} from '@/lib/tutorial/missions/registry'
import { REGISTER_FIRST_EMPLOYEE_MISSION_ID } from '@/lib/tutorial/missions/register-first-employee'
import type { MissionVerifyContext } from '@/lib/tutorial/types'

function createMemoryStorage(): StorageLike {
  const map = new Map<string, string>()
  return {
    getItem: (key) => map.get(key) ?? null,
    setItem: (key, value) => {
      map.set(key, value)
    },
    removeItem: (key) => {
      map.delete(key)
    },
  }
}

function createFakeCtx(overrides: {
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

describe('TUT-02 mission progress isolation and safety', () => {
  it('isolates storage keys per user, role, company and mission', () => {
    const a = buildMissionStorageKey('user-1', 'SUPER_ADMIN', 'c1,c2', 'register-first-employee')
    const b = buildMissionStorageKey('user-2', 'SUPER_ADMIN', 'c1,c2', 'register-first-employee')
    const c = buildMissionStorageKey('user-1', 'SUPER_ADMIN', 'c1', 'register-first-employee')
    const d = buildMissionStorageKey('user-1', 'HR', 'c1,c2', 'register-first-employee')
    expect(new Set([a, b, c, d]).size).toBe(4)
  })

  it('rejects records containing sensitive or unknown properties', () => {
    const base = createMissionProgressRecord({
      missionId: REGISTER_FIRST_EMPLOYEE_MISSION_ID,
      status: 'in_progress',
      currentStepId: 'open-employees',
      completedStepIds: [],
    })
    expect(isSafeMissionProgressRecord(base)).toBe(true)
    expect(isSafeMissionProgressRecord({ ...base, password: 'secret' })).toBe(false)
    expect(isSafeMissionProgressRecord({ ...base, salary: 50000 })).toBe(false)
    expect(isSafeMissionProgressRecord({ ...base, formValues: { firstName: 'A' } })).toBe(false)
    expect(isSafeMissionProgressRecord({ ...base, version: 1 })).toBe(false)
  })

  it('persists, reloads, clears and prevents cross-account leakage', () => {
    const storage = createMemoryStorage()
    const keyUserA = buildMissionStorageKey('u-a', 'SUPER_ADMIN', 'LQS', REGISTER_FIRST_EMPLOYEE_MISSION_ID)
    const keyUserB = buildMissionStorageKey('u-b', 'SUPER_ADMIN', 'LQS', REGISTER_FIRST_EMPLOYEE_MISSION_ID)

    const record = createMissionProgressRecord({
      missionId: REGISTER_FIRST_EMPLOYEE_MISSION_ID,
      status: 'paused',
      currentStepId: 'complete-contact',
      completedStepIds: ['open-employees', 'open-register', 'complete-personal'],
    })

    expect(saveMissionProgress(storage, keyUserA, record)).toBe(true)
    expect(loadMissionProgress(storage, keyUserA)?.currentStepId).toBe('complete-contact')
    expect(loadMissionProgress(storage, keyUserB)).toBeNull()

    clearMissionProgress(storage, keyUserA)
    expect(loadMissionProgress(storage, keyUserA)).toBeNull()
  })

  it('drops corrupted or unsafe stored records on load', () => {
    const storage = createMemoryStorage()
    const key = buildMissionStorageKey('u-a', 'SUPER_ADMIN', 'LQS', REGISTER_FIRST_EMPLOYEE_MISSION_ID)
    storage.setItem(key, JSON.stringify({ version: 2, missionId: 'x', status: 'in_progress', currentStepId: 's', completedStepIds: [], updatedAt: new Date().toISOString(), salary: '100' }))
    expect(loadMissionProgress(storage, key)).toBeNull()
    expect(storage.getItem(key)).toBeNull()
  })

  it('revalidates live state before resuming after refresh or login', () => {
    const mission = getMission(REGISTER_FIRST_EMPLOYEE_MISSION_ID)
    if (!mission) throw new Error('Missing mission')
    const steps = resolveMissionSteps(mission, 'SUPER_ADMIN')
    const saved = createMissionProgressRecord({
      missionId: mission.id,
      status: 'in_progress',
      currentStepId: 'complete-contact',
      completedStepIds: ['open-employees', 'open-register', 'complete-personal', 'select-company'],
    })

    // User logged back in on /dashboard — earlier steps are no longer satisfied
    const onDashboard = revalidateMissionResumeState(mission, steps, saved, (step) =>
      step.verify(createFakeCtx({ pathname: '/dashboard' }))
    )
    expect(onDashboard.index).toBe(0)
    expect(onDashboard.completedStepIds).toEqual([])
    expect(onDashboard.status).toBe('in_progress')

    // User is on /employees/register at step 2 with valid step 2 fields
    const onStep2 = revalidateMissionResumeState(mission, steps, saved, (step) =>
      step.verify(
        createFakeCtx({
          pathname: '/employees/register',
          visible: ['[data-tour="reg-step-2"]'],
          fields: {
            '#reg-official-email': 'test@company.com',
            '#reg-primary-mobile': '+91 9876543210',
          },
        })
      )
    )
    expect(onStep2.index).toBe(5) // advances to complete-addresses
    expect(onStep2.completedStepIds).toContain('complete-contact')
  })
})

describe('TUT-02 register-first-employee mission verification', () => {
  it('registers mission for SUPER_ADMIN only', () => {
    expect(listMissions().some((m) => m.id === REGISTER_FIRST_EMPLOYEE_MISSION_ID)).toBe(true)
    expect(getMissionsForRole('SUPER_ADMIN').map((m) => m.id)).toContain(REGISTER_FIRST_EMPLOYEE_MISSION_ID)
    expect(getMissionsForRole('HR').map((m) => m.id)).not.toContain(REGISTER_FIRST_EMPLOYEE_MISSION_ID)
    expect(getMissionsForRole('EMPLOYEE').map((m) => m.id)).not.toContain(REGISTER_FIRST_EMPLOYEE_MISSION_ID)
    expect(getMissionsForRole('COMPANY_ADMIN').map((m) => m.id)).not.toContain(REGISTER_FIRST_EMPLOYEE_MISSION_ID)
  })

  it('does not advance past invalid contact, personal, or incomplete review states', () => {
    const mission = getMission(REGISTER_FIRST_EMPLOYEE_MISSION_ID)
    if (!mission) throw new Error('Missing mission')
    const byId = new Map(mission.steps.map((s) => [s.id, s]))

    // Still on dashboard -> cannot complete open-employees
    expect(byId.get('open-employees')!.verify(createFakeCtx({ pathname: '/dashboard' }))).toBe(false)
    expect(byId.get('open-employees')!.verify(createFakeCtx({ pathname: '/employees' }))).toBe(true)

    // Invalid email/mobile in Step 2 -> must NOT advance
    expect(
      byId.get('complete-contact')!.verify(
        createFakeCtx({
          pathname: '/employees/register',
          visible: ['[data-tour="reg-step-2"]'],
          fields: { '#reg-official-email': 'not-an-email', '#reg-primary-mobile': '123' },
        })
      )
    ).toBe(false)
    expect(
      byId.get('complete-contact')!.verify(
        createFakeCtx({
          pathname: '/employees/register',
          visible: ['[data-tour="reg-step-2"]'],
          fields: { '#reg-official-email': 'user@demo.local', '#reg-primary-mobile': '9876543210' },
        })
      )
    ).toBe(true)

    // Missing required fields alert visible on Step 5 -> must NOT advance review
    expect(
      byId.get('review-registration')!.verify(
        createFakeCtx({
          pathname: '/employees/register',
          visible: ['[data-tour="reg-step-5"]', '[data-tour="reg-missing-alert"]'],
        })
      )
    ).toBe(false)
    expect(
      byId.get('review-registration')!.verify(
        createFakeCtx({
          pathname: '/employees/register',
          visible: ['[data-tour="reg-step-5"]'],
        })
      )
    ).toBe(true)

    // Submit step ONLY succeeds when completion panel is visible
    expect(
      byId.get('submit-employee')!.verify(
        createFakeCtx({
          pathname: '/employees/register',
          visible: ['[data-tour="reg-step-5"]'],
        })
      )
    ).toBe(false)
    expect(
      byId.get('submit-employee')!.verify(
        createFakeCtx({
          pathname: '/employees/register',
          visible: ['[data-tour="reg-completed"]'],
        })
      )
    ).toBe(true)
  })

  it('advances select-company once user moves past Step 1 or completes registration', () => {
    const mission = getMission(REGISTER_FIRST_EMPLOYEE_MISSION_ID)
    if (!mission) throw new Error('Missing mission')
    const step = mission.steps.find((s) => s.id === 'select-company')!

    expect(
      step.verify(
        createFakeCtx({
          pathname: '/employees/register',
          visible: ['[data-tour="reg-step-1"]'],
          texts: { '#reg-primary-company': 'LQS · LeanQuality Solutions' },
        })
      )
    ).toBe(false)

    expect(
      step.verify(
        createFakeCtx({
          pathname: '/employees/register',
          visible: ['[data-tour="reg-step-2"]'],
        })
      )
    ).toBe(true)
  })
})
