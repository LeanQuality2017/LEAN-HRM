import { describe, expect, it } from 'vitest'
import {
  getTutorial,
  listTutorials,
  matchesRoute,
  resolveTutorialSteps,
} from '@/lib/tutorial/registry'
import { SUPER_ADMIN_DASHBOARD_TUTORIAL_ID } from '@/lib/tutorial/definitions/super-admin-dashboard'
import type { TutorialDefinition } from '@/lib/tutorial/types'

describe('tutorial registry resolution', () => {
  it('registers the Super Admin dashboard tutorial with stable step targets', () => {
    const tutorial = getTutorial(SUPER_ADMIN_DASHBOARD_TUTORIAL_ID)
    expect(tutorial).not.toBeNull()
    expect(tutorial?.steps).toHaveLength(8)
    expect(tutorial?.steps.map((step) => step.target)).toEqual([
      'dashboard-welcome',
      'sidebar-nav',
      'dashboard-kpis',
      'dashboard-pending-center',
      'dashboard-company-table',
      'dashboard-analytics',
      'notifications-bell',
      'tutorial-start',
    ])
    expect(new Set(tutorial?.steps.map((step) => step.id)).size).toBe(8)
    expect(listTutorials().some((item) => item.id === SUPER_ADMIN_DASHBOARD_TUTORIAL_ID)).toBe(true)
  })

  it('resolves steps for the matching role and dashboard route', () => {
    const tutorial = getTutorial(SUPER_ADMIN_DASHBOARD_TUTORIAL_ID)
    if (!tutorial) throw new Error('Missing tutorial')
    const steps = resolveTutorialSteps(tutorial, { role: 'SUPER_ADMIN', pathname: '/dashboard' })
    expect(steps).toHaveLength(tutorial.steps.length)
  })

  it('personalizes dashboard tutorial introductions and falls back cleanly without identity', () => {
    const tutorial = getTutorial(SUPER_ADMIN_DASHBOARD_TUTORIAL_ID)
    if (!tutorial) throw new Error('Missing tutorial')

    const generic = resolveTutorialSteps(tutorial, { role: 'SUPER_ADMIN', pathname: '/dashboard' })
    expect(generic[0].title).toBe('Welcome to the Owner Dashboard')

    const personalized = resolveTutorialSteps(tutorial, {
      role: 'SUPER_ADMIN',
      pathname: '/dashboard',
      displayName: 'Asha',
      greeting: 'Good Evening',
    })
    expect(personalized[0].title).toBe('Good Evening, Asha · Welcome to the Owner Dashboard')

    const hr = getTutorial('hr-dashboard')
    if (!hr) throw new Error('Missing HR tutorial')
    const hrSteps = resolveTutorialSteps(hr, {
      role: 'HR',
      pathname: '/dashboard',
      displayName: 'குமார்',
      greeting: 'Good Morning',
    })
    expect(hrSteps[0].title).toBe('Good Morning, குமார் · HR operations hub')
  })

  it('hides tutorials and steps from other roles or routes', () => {
    const tutorial = getTutorial(SUPER_ADMIN_DASHBOARD_TUTORIAL_ID)
    if (!tutorial) throw new Error('Missing tutorial')
    expect(resolveTutorialSteps(tutorial, { role: 'EMPLOYEE', pathname: '/dashboard' })).toEqual([])
    expect(resolveTutorialSteps(tutorial, { role: 'SUPER_ADMIN', pathname: '/employees' })).toEqual([])
    expect(matchesRoute('/dashboard/', '/dashboard')).toBe(true)
    expect(matchesRoute('/dashboard?companyId=1', '/dashboard')).toBe(true)
  })

  it('skips steps whose target is unavailable', () => {
    const tutorial = getTutorial(SUPER_ADMIN_DASHBOARD_TUTORIAL_ID)
    if (!tutorial) throw new Error('Missing tutorial')
    const steps = resolveTutorialSteps(
      tutorial,
      { role: 'SUPER_ADMIN', pathname: '/dashboard' },
      { isTargetAvailable: (step) => step.target !== 'dashboard-analytics' }
    )
    expect(steps.map((step) => step.id)).not.toContain('analytics')
    expect(steps).toHaveLength(tutorial.steps.length - 1)
  })

  it('supports per-step roles, routes, availability and future mission steps', () => {
    const definition: TutorialDefinition = {
      id: 'sample',
      title: 'Sample',
      description: 'Sample tutorial',
      roles: ['SUPER_ADMIN', 'HR'],
      route: '/dashboard',
      steps: [
        {
          id: 'hr-only',
          title: 'HR only',
          description: 'Visible to HR only',
          target: 'sample-target',
          roles: ['HR'],
        },
        {
          id: 'route-scoped',
          title: 'Other route',
          description: 'Only on another page',
          target: 'sample-target',
          route: '/employees',
        },
        {
          id: 'conditional',
          title: 'Conditional',
          description: 'Depends on context',
          target: 'sample-target',
          isAvailable: (context) => context.pathname === '/dashboard',
        },
        {
          id: 'mission',
          kind: 'mission',
          title: 'Future mission',
          description: 'Reserved for TUT-02',
          target: 'sample-target',
        },
      ],
    }

    const hrSteps = resolveTutorialSteps(definition, {
      role: 'HR',
      pathname: '/dashboard',
    })
    expect(hrSteps.map((step) => step.id)).toEqual(['hr-only', 'conditional'])

    const adminSteps = resolveTutorialSteps(definition, {
      role: 'SUPER_ADMIN',
      pathname: '/dashboard',
    })
    expect(adminSteps.map((step) => step.id)).toEqual(['conditional'])
  })
})
