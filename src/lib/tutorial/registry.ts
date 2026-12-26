import type {
  TutorialContext,
  TutorialDefinition,
  TutorialFeatureContext,
  TutorialResolutionOptions,
  TutorialStep,
} from './types'
import { superAdminDashboardTutorial } from './definitions/super-admin-dashboard'
import { roleDashboardTutorials } from './definitions/role-dashboards'
import { moduleSpotlightTutorials } from './definitions/module-tours'

const registry: TutorialDefinition[] = [
  superAdminDashboardTutorial,
  ...roleDashboardTutorials,
  ...moduleSpotlightTutorials,
]

export function listTutorials(): TutorialDefinition[] {
  return registry.slice()
}

export function getTutorial(id: string): TutorialDefinition | null {
  return registry.find((tutorial) => tutorial.id === id) ?? null
}

function normalizePath(pathname: string): string {
  const withoutQuery = pathname.split(/[?#]/)[0] || '/'
  if (withoutQuery.length > 1 && withoutQuery.endsWith('/')) {
    return withoutQuery.slice(0, -1)
  }
  return withoutQuery
}

export function matchesRoute(pathname: string, route?: string): boolean {
  if (!route) return true
  return normalizePath(pathname) === normalizePath(route)
}

function includesRole(roles: string[] | undefined, role: string): boolean {
  return !roles || roles.includes(role)
}

export function isModuleAllowed(
  item: Pick<TutorialDefinition, 'moduleFlag' | 'requiresInstituteScope'>,
  ctx: Pick<TutorialFeatureContext, 'enabledModules' | 'hasInstituteScope' | 'role'>
): boolean {
  if (item.moduleFlag) {
    const enabled = ctx.enabledModules?.[item.moduleFlag] ?? false
    if (!enabled) return false
  }
  if (item.requiresInstituteScope) {
    if (ctx.role !== 'SUPER_ADMIN' && !ctx.hasInstituteScope) return false
  }
  return true
}

/**
 * Returns every spotlight tutorial authorized for the given role, feature flags,
 * and institute scope. Used by the centralized Learning Hub.
 */
export function getTutorialsForContext(ctx: TutorialFeatureContext): TutorialDefinition[] {
  return registry.filter(
    (tutorial) => includesRole(tutorial.roles, ctx.role) && isModuleAllowed(tutorial, ctx)
  )
}

/**
 * Pure resolution of tutorial steps for a role and route. DOM availability is
 * injected through options so registry and eligibility rules stay testable.
 */
export function resolveTutorialSteps(
  definition: TutorialDefinition,
  context: TutorialContext,
  options: TutorialResolutionOptions = {}
): TutorialStep[] {
  if (!includesRole(definition.roles, context.role)) return []
  if (!matchesRoute(context.pathname, definition.route)) return []

  const displayName = context.displayName?.trim() ?? ''
  const greeting = context.greeting?.trim() ?? ''
  const personalizeText = (text: string): string => {
    if (!text.includes('{{')) return text
    if (displayName) {
      const resolvedGreeting = greeting || 'Welcome'
      return text
        .replace(/\{\{greeting\}\}/g, resolvedGreeting)
        .replace(/\{\{displayName\}\}/g, displayName)
    }
    return text.replace(/\{\{greeting\}\},\s*\{\{displayName\}\}\s*[·:\u2014-]\s*/g, '')
  }

  return definition.steps
    .filter((step) => {
      if ((step.kind ?? 'spotlight') !== 'spotlight') return false
      if (step.route && !matchesRoute(context.pathname, step.route)) return false
      if (!includesRole(step.roles, context.role)) return false
      if (step.isAvailable && !step.isAvailable(context)) return false
      if (options.isTargetAvailable && !options.isTargetAvailable(step)) return false
      return true
    })
    .map((step) => ({
      ...step,
      title: personalizeText(step.title),
      description: personalizeText(step.description),
    }))
}
