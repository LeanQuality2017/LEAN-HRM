import { describe, expect, it, vi } from 'vitest'
import {
  buildLegacyMissionStorageKey,
  buildMissionStorageKey,
  computeNextStepTransition,
  computeSkipStepTransition,
  createMissionProgressRecord,
  isSafeMissionProgressRecord,
  loadMissionProgressForMode,
  loadPreferredLearningMode,
  revalidateMissionResumeState,
  saveMissionProgress,
  savePreferredLearningMode,
  type StorageLike,
} from '@/lib/tutorial/progress'
import { getActionLabelForRoute } from '@/lib/tutorial/navigation'
import { getMission } from '@/lib/tutorial/missions/registry'
import { SUPER_ADMIN_FRESH_START_MISSION_ID } from '@/lib/tutorial/missions/super-admin-fresh-start'
import { listTutorials } from '@/lib/tutorial/registry'
import type { MissionVerifyContext } from '@/lib/tutorial/types'

vi.mock('@/lib/feature-gates', () => ({
  isPayrollEnabled: () => true,
  isInstituteEnabled: () => true,
  isCompanyMailEnabled: () => true,
}))

import { checkPageAccess } from '@/lib/page-guard'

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

function fakeCtx(pathname: string): MissionVerifyContext {
  return {
    pathname,
    role: 'SUPER_ADMIN',
    isVisible: () => false,
    getFieldValue: () => '',
    getText: () => '',
    matchesRoute: (route) => pathname.split(/[?#]/)[0] === route,
  }
}

describe('TUT-07 dual learning modes, step skipping, and v2->v3 migration', () => {
  it('isolates Explore and Practice progress separately per user, role, company, and mission', () => {
    const storage = createMemoryStorage()
    const exploreKey = buildMissionStorageKey('u1', 'SUPER_ADMIN', 'LQS,LKE,YBW', SUPER_ADMIN_FRESH_START_MISSION_ID, 'explore')
    const practiceKey = buildMissionStorageKey('u1', 'SUPER_ADMIN', 'LQS,LKE,YBW', SUPER_ADMIN_FRESH_START_MISSION_ID, 'practice')
    expect(exploreKey).not.toBe(practiceKey)

    saveMissionProgress(
      storage,
      exploreKey,
      createMissionProgressRecord({
        missionId: SUPER_ADMIN_FRESH_START_MISSION_ID,
        status: 'in_progress',
        mode: 'explore',
        currentStepId: 'fs-leave-types',
        completedStepIds: ['fs-companies', 'fs-employment-masters', 'fs-shifts'],
        skippedStepIds: ['fs-holidays'],
      })
    )

    saveMissionProgress(
      storage,
      practiceKey,
      createMissionProgressRecord({
        missionId: SUPER_ADMIN_FRESH_START_MISSION_ID,
        status: 'in_progress',
        mode: 'practice',
        currentStepId: 'fs-companies',
        completedStepIds: [],
        skippedStepIds: [],
      })
    )

    const loadedExplore = loadMissionProgressForMode(storage, 'u1', 'SUPER_ADMIN', 'LQS,LKE,YBW', SUPER_ADMIN_FRESH_START_MISSION_ID, 'explore')
    const loadedPractice = loadMissionProgressForMode(storage, 'u1', 'SUPER_ADMIN', 'LQS,LKE,YBW', SUPER_ADMIN_FRESH_START_MISSION_ID, 'practice')

    expect(loadedExplore?.mode).toBe('explore')
    expect(loadedExplore?.skippedStepIds).toEqual(['fs-holidays'])
    expect(loadedExplore?.completedStepIds.length).toBe(3)
    expect(loadedPractice?.mode).toBe('practice')
    expect(loadedPractice?.completedStepIds).toEqual([])
    expect(loadedPractice?.skippedStepIds).toEqual([])
  })

  it('migrates legacy v2 progress transparently into Practice mode v3', () => {
    const storage = createMemoryStorage()
    const legacyKey = buildLegacyMissionStorageKey('u1', 'SUPER_ADMIN', 'LQS', 'register-first-employee')
    storage.setItem(
      legacyKey,
      JSON.stringify({
        version: 2,
        missionId: 'register-first-employee',
        status: 'paused',
        currentStepId: 'complete-contact',
        completedStepIds: ['open-employees', 'open-register'],
        updatedAt: new Date().toISOString(),
      })
    )

    const migrated = loadMissionProgressForMode(storage, 'u1', 'SUPER_ADMIN', 'LQS', 'register-first-employee', 'practice')
    expect(migrated?.version).toBe(3)
    expect(migrated?.mode).toBe('practice')
    expect(migrated?.status).toBe('paused')
    expect(migrated?.currentStepId).toBe('complete-contact')
    expect(migrated?.completedStepIds).toEqual(['open-employees', 'open-register'])
    expect(migrated?.skippedStepIds).toEqual([])

    // Explore mode stays completely separate and unpolluted by migrated practice data.
    expect(loadMissionProgressForMode(storage, 'u1', 'SUPER_ADMIN', 'LQS', 'register-first-employee', 'explore')).toBeNull()
  })

  it('rejects v3 records with unsafe or sensitive fields', () => {
    const valid = createMissionProgressRecord({
      missionId: SUPER_ADMIN_FRESH_START_MISSION_ID,
      status: 'in_progress',
      mode: 'explore',
      currentStepId: 'fs-leave-types',
      completedStepIds: ['fs-companies'],
      skippedStepIds: ['fs-holidays'],
    })
    expect(isSafeMissionProgressRecord(valid)).toBe(true)
    expect(isSafeMissionProgressRecord({ ...valid, salary: 100000 })).toBe(false)
    expect(isSafeMissionProgressRecord({ ...valid, password: 'secret' })).toBe(false)
    expect(isSafeMissionProgressRecord({ ...valid, mode: 'invalid' })).toBe(false)
  })

  it('skips only the individual current step without terminating the whole mission', () => {
    const mission = getMission(SUPER_ADMIN_FRESH_START_MISSION_ID)!
    const transition = computeSkipStepTransition({
      steps: mission.steps,
      index: 5, // Holidays (shifted +1 by fs-owner-dashboard)
      completedStepIds: ['fs-companies', 'fs-employment-masters'],
      skippedStepIds: [],
    })
    expect(transition.status).toBe('in_progress')
    expect(transition.index).toBe(6) // Advances to Leave Types
    expect(transition.skippedStepIds).toEqual(['fs-holidays'])
    expect(transition.completedStepIds).not.toContain('fs-holidays')
  })

  it('never falsely marks unperformed actions as completed when pressing Next in Practice Mode', () => {
    const mission = getMission(SUPER_ADMIN_FRESH_START_MISSION_ID)!
    const practiceNext = computeNextStepTransition({
      mode: 'practice',
      steps: mission.steps,
      index: 6, // Leave Types (shifted +1 by fs-owner-dashboard)
      completedStepIds: [],
      skippedStepIds: [],
    })
    expect(practiceNext.index).toBe(7)
    expect(practiceNext.completedStepIds).toEqual([])
    expect(practiceNext.status).toBe('in_progress')

    const exploreNext = computeNextStepTransition({
      mode: 'explore',
      steps: mission.steps,
      index: 6,
      completedStepIds: [],
      skippedStepIds: [],
    })
    expect(exploreNext.index).toBe(7)
    expect(exploreNext.completedStepIds).toEqual(['fs-leave-types'])
  })

  it('preserves position in Explore mode without revalidating form actions on reload', () => {
    const mission = getMission(SUPER_ADMIN_FRESH_START_MISSION_ID)!
    const saved = createMissionProgressRecord({
      missionId: mission.id,
      status: 'in_progress',
      mode: 'explore',
      currentStepId: 'fs-leave-types',
      completedStepIds: ['fs-companies', 'fs-shifts'],
      skippedStepIds: ['fs-holidays'],
    })
    const resumed = revalidateMissionResumeState(mission, mission.steps, saved, (s) =>
      s.verify(fakeCtx('/companies'))
    )
    expect(resumed.index).toBe(6)
    expect(resumed.skippedStepIds).toEqual(['fs-holidays'])
    expect(resumed.completedStepIds).toEqual(['fs-companies', 'fs-shifts'])
  })

  it('persists preferred learning mode per user, role, and company', () => {
    const storage = createMemoryStorage()
    expect(loadPreferredLearningMode(storage, 'u1', 'SUPER_ADMIN', 'LQS')).toBe('practice')
    savePreferredLearningMode(storage, 'u1', 'SUPER_ADMIN', 'LQS', 'explore')
    expect(loadPreferredLearningMode(storage, 'u1', 'SUPER_ADMIN', 'LQS')).toBe('explore')
    expect(loadPreferredLearningMode(storage, 'u2', 'SUPER_ADMIN', 'LQS')).toBe('practice')
  })

  it('provides accurate context-aware action labels and keeps Leave Types restricted to SUPER_ADMIN', () => {
    expect(getActionLabelForRoute('/settings/leave-types')).toBe('Open Leave Types')
    expect(getActionLabelForRoute('/employees/register')).toBe('Open Employee Registration')
    expect(getActionLabelForRoute('/settings/payroll/salary-structures')).toBe('Open Salary Settings')
    expect(getActionLabelForRoute('/institute/students/new')).toBe('Open Student Registration')
    expect(getActionLabelForRoute('/attendance')).toBe('Open Attendance')
    expect(getActionLabelForRoute('/work-reports')).toBe('Open Reports')

    expect(checkPageAccess('SUPER_ADMIN', '/settings/leave-types')).toBeNull()
    expect(checkPageAccess('COMPANY_ADMIN', '/settings/leave-types')).toBe('/dashboard')
    expect(checkPageAccess('HR', '/settings/leave-types')).toBe('/dashboard')
    expect(checkPageAccess('EMPLOYEE', '/settings/leave-types')).toBe('/dashboard')
  })

  it('uses neutral leave type wording without hardcoded CL/SL/PL assumptions', () => {
    const freshStart = getMission(SUPER_ADMIN_FRESH_START_MISSION_ID)!
    const leaveStep = freshStart.steps.find((s) => s.id === 'fs-leave-types')!
    expect(leaveStep.instruction).not.toMatch(/\b(CL|SL|PL)\b/)
    expect(freshStart.steps.find((s) => s.id === 'fs-week-off')?.target).toBe('nav-week-off-policy')

    const leaveTour = listTutorials().find((t) => t.id === 'settings-leave-types-tour')!
    expect(leaveTour.description).not.toMatch(/\b(CL|SL|PL)\b/)
  })
})
