import type { MissionDefinition, MissionStepDefinition, TutorialFeatureContext } from '../types'
import { isModuleAllowed } from '../registry'
import { registerFirstEmployeeMission } from './register-first-employee'
import { superAdminFreshStartMission } from './super-admin-fresh-start'
import { roleBasedMissions } from './role-missions'
import { setupAndInstituteMissions } from './setup-missions'

const missionRegistry: MissionDefinition[] = [
  superAdminFreshStartMission,
  registerFirstEmployeeMission,
  ...setupAndInstituteMissions,
  ...roleBasedMissions,
]

export function listMissions(): MissionDefinition[] {
  return missionRegistry.slice()
}

export function getMission(id: string): MissionDefinition | null {
  return missionRegistry.find((mission) => mission.id === id) ?? null
}

export function resolveMissionSteps(
  mission: MissionDefinition,
  role: string
): MissionStepDefinition[] {
  if (!mission.roles.includes(role)) return []
  return mission.steps.filter((step) => !step.roles || step.roles.includes(role))
}

export function getMissionsForRole(role: string): MissionDefinition[] {
  return missionRegistry.filter((mission) => mission.roles.includes(role))
}

/**
 * Returns every interactive mission authorized for the given role, feature flags,
 * and institute scope. Used by the centralized Learning Hub.
 */
export function getMissionsForContext(ctx: TutorialFeatureContext): MissionDefinition[] {
  return missionRegistry.filter(
    (mission) => mission.roles.includes(ctx.role) && isModuleAllowed(mission, ctx)
  )
}
