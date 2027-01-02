'use client'

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react'
import dynamic from 'next/dynamic'
import { usePathname, useRouter } from 'next/navigation'
import {
  getTutorial,
  getTutorialsForContext,
  matchesRoute,
  resolveTutorialSteps,
} from '@/lib/tutorial/registry'
import {
  getMission,
  getMissionsForContext,
  resolveMissionSteps,
} from '@/lib/tutorial/missions/registry'
import {
  buildMissionStorageKey,
  clearMissionProgress,
  computeNextStepTransition,
  computeSkipStepTransition,
  createMissionProgressRecord,
  loadMissionProgressForMode,
  loadPreferredLearningMode,
  revalidateMissionResumeState,
  saveMissionProgress,
  savePreferredLearningMode,
} from '@/lib/tutorial/progress'
import {
  dispatchRevealSidebarTarget,
  hasUnsavedFormChanges,
  INITIAL_TUTORIAL_NAV_STATE,
  reconcileRouteArrival,
  resolveStepNavigation,
  type TutorialNavState,
} from '@/lib/tutorial/navigation'
import {
  buildModuleHintDismissedKey,
  buildOnboardingSnoozeKey,
  buildOnboardingStorageKey,
  findModuleTourForRoute,
  getOnboardingContent,
  isEligibleOnboardingRoute,
  isOnboardingStatus,
  type OnboardingStatus,
} from '@/lib/tutorial/onboarding'
import { CircleHelp, X } from 'lucide-react'
import { Button } from '@/components/ui/button'
import type {
  LearningMode,
  MissionDefinition,
  MissionSessionState,
  MissionStatus,
  TutorialDefinition,
  TutorialFeatureContext,
  TutorialSessionState,
} from '@/lib/tutorial/types'
import { hasVisibleTutorialTarget } from './tutorial-dom'
import { createBrowserMissionVerifyContext } from './mission-dom'

const TutorialLayer = dynamic(
  () => import('./tutorial-layer').then((m) => m.TutorialLayer),
  { ssr: false }
)
const MissionPanel = dynamic(
  () => import('./mission-panel').then((m) => m.MissionPanel),
  { ssr: false }
)
const LearningHubDialog = dynamic(
  () => import('./learning-hub-dialog').then((m) => m.LearningHubDialog),
  { ssr: false }
)
const OnboardingDialog = dynamic(
  () => import('./onboarding-dialog').then((m) => m.OnboardingDialog),
  { ssr: false }
)

export interface TutorialController {
  startTutorial: (tutorialId: string) => boolean
  skipTutorial: () => void
  finishTutorial: () => void
  replayTutorial: () => void
  isActive: boolean
  activeTutorialId: string | null
  isCompleted: (tutorialId: string) => boolean
  preferredMode: LearningMode
  setPreferredMode: (mode: LearningMode) => void
  startMission: (missionId: string, mode?: LearningMode) => boolean
  switchMissionMode: (mode: LearningMode) => void
  pauseMission: () => void
  resumeMission: () => void
  skipMissionStep: () => void
  nextMissionStep: () => void
  jumpToMissionStep: (index: number) => void
  exitMission: () => void
  skipMission: () => void
  restartMission: () => void
  activeMissionId: string | null
  getMissionStatus: (missionId: string, mode?: LearningMode) => MissionStatus | null
  openLearningHub: () => void
  closeLearningHub: () => void
  learningHubOpen: boolean
  restartOnboarding: () => void
  hasResumableMission: boolean
}

const TutorialContext = createContext<TutorialController | null>(null)

function scopedCompletionKey(
  userId: string,
  role: string,
  companyKey: string,
  tutorialId: string
): string {
  return `unihr:tutorial:v2:${userId}:${role}:${companyKey}:tour:${tutorialId}`
}

function getSafeStorage(): Storage | null {
  if (typeof window === 'undefined') return null
  try {
    return window.localStorage
  } catch {
    return null
  }
}

function getSafeSessionStorage(): Storage | null {
  if (typeof window === 'undefined') return null
  try {
    return window.sessionStorage
  } catch {
    return null
  }
}

export function useTutorial(): TutorialController {
  const context = useContext(TutorialContext)
  if (!context) {
    throw new Error('useTutorial must be used inside TutorialProvider')
  }
  return context
}

export function TutorialProvider({
  role,
  userId = 'anonymous',
  companyKey = 'default',
  enabledModules,
  hasInstituteScope = false,
  companyCount = 1,
  displayName,
  greeting,
  children,
}: {
  role: string
  userId?: string
  companyKey?: string
  enabledModules?: TutorialFeatureContext['enabledModules']
  hasInstituteScope?: boolean
  companyCount?: number
  displayName?: string
  greeting?: string
  children: React.ReactNode
}) {
  const pathname = usePathname() || '/'
  const router = useRouter()
  const [session, setSession] = useState<TutorialSessionState | null>(null)
  const sessionRef = useRef<TutorialSessionState | null>(null)
  const previousFocusRef = useRef<HTMLElement | null>(null)
  const [completedIds, setCompletedIds] = useState<Set<string>>(() => new Set())

  const [missionSession, setMissionSession] = useState<MissionSessionState | null>(null)
  const missionSessionRef = useRef<MissionSessionState | null>(null)
  const pathnameRef = useRef<string>(pathname)
  const navStateRef = useRef<TutorialNavState>(INITIAL_TUTORIAL_NAV_STATE)
  const pendingTutorialIdRef = useRef<string | null>(null)
  const [preferredMode, setPreferredModeState] = useState<LearningMode>('practice')
  const [missionStatuses, setMissionStatuses] = useState<Record<string, MissionStatus>>({})
  const [learningHubOpen, setLearningHubOpen] = useState(false)
  const [onboardingStatus, setOnboardingStatus] = useState<OnboardingStatus>('completed')
  const [onboardingLoaded, setOnboardingLoaded] = useState(false)
  const [snoozedInSession, setSnoozedInSession] = useState(false)
  const [hasBlockingDialog, setHasBlockingDialog] = useState(false)
  const [dismissedHintIds, setDismissedHintIds] = useState<Set<string>>(() => new Set())
  const [readyToPresent, setReadyToPresent] = useState(false)
  const evalRafRef = useRef<number | null>(null)

  useEffect(() => {
    pathnameRef.current = pathname
    const missionActive = missionSessionRef.current?.status === 'in_progress'
    const { redirectTo, nextState } = reconcileRouteArrival({
      arrivedPathname: pathname,
      missionActive,
      state: navStateRef.current,
      matches: matchesRoute,
    })
    navStateRef.current = nextState
    if (redirectTo) {
      router.push(redirectTo)
    }
  }, [pathname, router])

  const featureContext = useMemo<TutorialFeatureContext>(
    () => ({ role, pathname, enabledModules, hasInstituteScope }),
    [role, pathname, enabledModules, hasInstituteScope]
  )

  const availableTutorials = useMemo(
    () => getTutorialsForContext(featureContext),
    [featureContext]
  )

  const availableMissions = useMemo(
    () => getMissionsForContext(featureContext),
    [featureContext]
  )

  const onboardingContent = useMemo(
    () => getOnboardingContent({ role, hasInstituteScope, companyCount, displayName, greeting }),
    [role, hasInstituteScope, companyCount, displayName, greeting]
  )

  const onboardingKey = useMemo(
    () => buildOnboardingStorageKey(userId, role, companyKey),
    [userId, role, companyKey]
  )

  const onboardingSnoozeKey = useMemo(
    () => buildOnboardingSnoozeKey(userId, role, companyKey),
    [userId, role, companyKey]
  )

  const applySession = useCallback((next: TutorialSessionState | null) => {
    sessionRef.current = next
    setSession(next)
  }, [])

  const applyMissionSession = useCallback((next: MissionSessionState | null) => {
    missionSessionRef.current = next
    setMissionSession(next)
  }, [])

  const statusKeyFor = useCallback(
    (missionId: string, mode: LearningMode) => `${missionId}:${mode}`,
    []
  )

  const storageKeyFor = useCallback(
    (missionId: string, mode: LearningMode) =>
      buildMissionStorageKey(userId, role, companyKey, missionId, mode),
    [companyKey, role, userId]
  )

  const persistMissionState = useCallback(
    (next: MissionSessionState) => {
      const currentStepId = next.steps[next.index]?.id ?? next.steps[next.steps.length - 1]?.id ?? ''
      const record = createMissionProgressRecord({
        missionId: next.mission.id,
        status: next.status,
        mode: next.mode,
        currentStepId,
        completedStepIds: next.completedStepIds,
        skippedStepIds: next.skippedStepIds,
      })
      saveMissionProgress(getSafeStorage(), storageKeyFor(next.mission.id, next.mode), record)
      const sKey = statusKeyFor(next.mission.id, next.mode)
      setMissionStatuses((prev) =>
        prev[sKey] === next.status ? prev : { ...prev, [sKey]: next.status }
      )
    },
    [statusKeyFor, storageKeyFor]
  )

  const setPreferredMode = useCallback(
    (mode: LearningMode) => {
      setPreferredModeState(mode)
      savePreferredLearningMode(getSafeStorage(), userId, role, companyKey, mode)
    },
    [companyKey, role, userId]
  )

  const setOnboardingState = useCallback(
    (next: OnboardingStatus) => {
      setOnboardingStatus(next)
      const storage = getSafeStorage()
      if (!storage) return
      try {
        storage.setItem(onboardingKey, next)
      } catch {
        // Best-effort metadata persistence.
      }
    },
    [onboardingKey]
  )

  const restoreFocus = useCallback(() => {
    const target = previousFocusRef.current
    previousFocusRef.current = null
    if (!target) return
    requestAnimationFrame(() => {
      if (target.isConnected) target.focus({ preventScroll: true })
    })
  }, [])

  // Wait briefly after mount so layout & auth hydration settle before showing onboarding.
  useEffect(() => {
    const timer = window.setTimeout(() => setReadyToPresent(true), 120)
    return () => window.clearTimeout(timer)
  }, [])

  // Load onboarding status per user + role + company and per-session snooze flag.
  useEffect(() => {
    const storage = getSafeStorage()
    const sessionStore = getSafeSessionStorage()
    if (!storage) {
      setOnboardingStatus('completed')
      setOnboardingLoaded(true)
      return
    }
    try {
      const saved = storage.getItem(onboardingKey)
      setOnboardingStatus(isOnboardingStatus(saved) ? saved : 'pending')
      setSnoozedInSession(sessionStore?.getItem(onboardingSnoozeKey) === '1')
    } catch {
      setOnboardingStatus('completed')
    } finally {
      setOnboardingLoaded(true)
    }
  }, [onboardingKey, onboardingSnoozeKey])

  // Clear active tutorial/mission overlays when the authenticated identity changes.
  const identityKeyRef = useRef<string>(`${userId}:${role}:${companyKey}`)
  useEffect(() => {
    const nextIdentity = `${userId}:${role}:${companyKey}`
    if (identityKeyRef.current !== nextIdentity) {
      identityKeyRef.current = nextIdentity
      pendingTutorialIdRef.current = null
      applySession(null)
      applyMissionSession(null)
    }
  }, [applyMissionSession, applySession, companyKey, role, userId])

  // Load completed spotlight tours (strictly scoped by userId + role + companyKey)
  useEffect(() => {
    const next = new Set<string>()
    const storage = getSafeStorage()
    if (storage) {
      for (const tutorial of availableTutorials) {
        try {
          if (storage.getItem(scopedCompletionKey(userId, role, companyKey, tutorial.id))) {
            next.add(tutorial.id)
          }
        } catch {
          // Ignore storage read errors.
        }
      }
    }
    setCompletedIds(next)
  }, [availableTutorials, companyKey, role, userId])

  // Load TUT-07 preferred mode + per-mode mission statuses (migrating legacy v2 records cleanly).
  useEffect(() => {
    const storage = getSafeStorage()
    const savedMode = loadPreferredLearningMode(storage, userId, role, companyKey)
    setPreferredModeState(savedMode)

    const nextStatuses: Record<string, MissionStatus> = {}
    let autoResume: MissionSessionState | null = null

    for (const mission of availableMissions) {
      const steps = resolveMissionSteps(mission, role)
      if (steps.length === 0) continue

      for (const mode of ['explore', 'practice'] as const) {
        const saved = loadMissionProgressForMode(storage, userId, role, companyKey, mission.id, mode)
        if (!saved) continue
        const sKey = statusKeyFor(mission.id, mode)
        nextStatuses[sKey] = saved.status

        if (!autoResume && saved.status === 'in_progress') {
          const ctx = createBrowserMissionVerifyContext(pathnameRef.current, role)
          const revalidated = revalidateMissionResumeState(mission, steps, saved, (s) => s.verify(ctx))
          autoResume = {
            mission,
            steps,
            index: revalidated.index,
            status: revalidated.status,
            mode,
            completedStepIds: revalidated.completedStepIds,
            skippedStepIds: revalidated.skippedStepIds,
            showHint: false,
            highlightTarget: null,
            missingTargetNotice: null,
          }
          nextStatuses[sKey] = revalidated.status
        }
      }
    }

    setMissionStatuses(nextStatuses)
    if (autoResume && !missionSessionRef.current) {
      setPreferredModeState(autoResume.mode)
      applyMissionSession(autoResume)
    }
  }, [availableMissions, userId, role, companyKey, statusKeyFor, applyMissionSession])

  const buildSession = useCallback(
    (tutorialId: string): TutorialSessionState | null => {
      const definition = getTutorial(tutorialId)
      if (!definition) return null
      const resolved = resolveTutorialSteps(definition, {
        role,
        pathname,
        displayName,
        greeting,
      })
      const steps = resolved.filter((step) => hasVisibleTutorialTarget(step))
      if (steps.length === 0) return null
      return { tutorial: definition, steps, index: 0, pathname }
    },
    [pathname, role, displayName, greeting]
  )

  const startTutorial = useCallback(
    (tutorialId: string): boolean => {
      pendingTutorialIdRef.current = null
      const next = buildSession(tutorialId)
      if (!next) return false
      if (missionSessionRef.current && missionSessionRef.current.status === 'in_progress') {
        const paused: MissionSessionState = {
          ...missionSessionRef.current,
          status: 'paused',
          highlightTarget: null,
        }
        persistMissionState(paused)
        applyMissionSession(null)
      }
      setLearningHubOpen(false)
      const active = document.activeElement
      previousFocusRef.current = active instanceof HTMLElement ? active : null
      applySession(next)
      return true
    },
    [applyMissionSession, applySession, buildSession, persistMissionState]
  )

  // Launch a pending spotlight tour once cross-route navigation and target hydration settle.
  useEffect(() => {
    const pendingId = pendingTutorialIdRef.current
    if (!pendingId) return
    const definition = getTutorial(pendingId)
    if (!definition) {
      pendingTutorialIdRef.current = null
      return
    }
    if (!matchesRoute(pathname, definition.route)) return

    let cancelled = false
    let observer: MutationObserver | null = null
    let timeoutId: number | null = null
    let rafId: number | null = null

    const tryLaunch = () => {
      if (cancelled) return false
      if (pendingTutorialIdRef.current !== pendingId) return true
      const resolved = resolveTutorialSteps(definition, {
        role,
        pathname,
        displayName,
        greeting,
      })
      const hasReadyTarget = resolved.some((step) => hasVisibleTutorialTarget(step))
      if (!hasReadyTarget) return false
      pendingTutorialIdRef.current = null
      startTutorial(pendingId)
      return true
    }

    if (!tryLaunch()) {
      observer = new MutationObserver(() => {
        if (rafId !== null) return
        rafId = window.requestAnimationFrame(() => {
          rafId = null
          if (tryLaunch()) {
            observer?.disconnect()
            if (timeoutId !== null) window.clearTimeout(timeoutId)
          }
        })
      })
      observer.observe(document.body, { childList: true, subtree: true, attributes: true })
      timeoutId = window.setTimeout(() => {
        observer?.disconnect()
        if (!cancelled && pendingTutorialIdRef.current === pendingId) {
          pendingTutorialIdRef.current = null
          startTutorial(pendingId)
        }
      }, 2500)
    }

    return () => {
      cancelled = true
      observer?.disconnect()
      if (timeoutId !== null) window.clearTimeout(timeoutId)
      if (rafId !== null) window.cancelAnimationFrame(rafId)
    }
  }, [displayName, greeting, pathname, role, startTutorial])

  const handleStartTutorialFromHub = useCallback(
    (tutorial: TutorialDefinition) => {
      setLearningHubOpen(false)
      if (tutorial.route && !matchesRoute(pathname, tutorial.route)) {
        pendingTutorialIdRef.current = tutorial.id
        router.push(tutorial.route)
        return
      }
      startTutorial(tutorial.id)
    },
    [pathname, router, startTutorial]
  )

  const skipTutorial = useCallback(() => {
    pendingTutorialIdRef.current = null
    applySession(null)
    restoreFocus()
  }, [applySession, restoreFocus])

  const finishTutorial = useCallback(() => {
    const current = sessionRef.current
    if (!current) return
    applySession(null)
    const storage = getSafeStorage()
    const stamp = new Date().toISOString()
    try {
      storage?.setItem(scopedCompletionKey(userId, role, companyKey, current.tutorial.id), stamp)
    } catch {
      // Completion tracking is best effort and never blocks closing the tutorial.
    }
    setCompletedIds((previous) => {
      const next = new Set(previous)
      next.add(current.tutorial.id)
      return next
    })
    if (current.tutorial.id === onboardingContent.recommendedTutorialId) {
      setOnboardingState('completed')
    }
    restoreFocus()
  }, [applySession, companyKey, onboardingContent.recommendedTutorialId, restoreFocus, role, setOnboardingState, userId])

  const nextStep = useCallback(() => {
    const current = sessionRef.current
    if (!current) return
    if (current.index >= current.steps.length - 1) {
      finishTutorial()
      return
    }
    applySession({ ...current, index: current.index + 1 })
  }, [applySession, finishTutorial])

  const backStep = useCallback(() => {
    const current = sessionRef.current
    if (!current || current.index <= 0) return
    applySession({ ...current, index: current.index - 1 })
  }, [applySession])

  const replayTutorial = useCallback(() => {
    const current = sessionRef.current
    if (!current) return
    const next = buildSession(current.tutorial.id)
    if (!next) {
      applySession(null)
      restoreFocus()
      return
    }
    applySession(next)
  }, [applySession, buildSession, restoreFocus])

  const handleMissingStep = useCallback(
    (stepId: string) => {
      const current = sessionRef.current
      if (!current) return
      if (current.steps[current.index]?.id !== stepId) return
      const remaining = current.steps.slice(current.index + 1)
      const nextOffset = remaining.findIndex((step) => hasVisibleTutorialTarget(step))
      if (nextOffset === -1) {
        applySession(null)
        restoreFocus()
        return
      }
      applySession({ ...current, index: current.index + 1 + nextOffset })
    },
    [applySession, restoreFocus]
  )

  useEffect(() => {
    const current = sessionRef.current
    if (current && current.pathname !== pathname) {
      applySession(null)
    }
  }, [applySession, pathname])

  // --- TUT-02 / TUT-03 / TUT-07 Dual-Mode Interactive Mission actions ---

  const navigateSafelyForStep = useCallback(
    (route: string, target?: string) => {
      if (target && target.startsWith('nav-')) {
        dispatchRevealSidebarTarget({ href: route, target })
      }
      const { shouldPush, nextState } = resolveStepNavigation({
        currentPathname: pathnameRef.current,
        targetRoute: route,
        state: navStateRef.current,
        matches: matchesRoute,
      })
      if (!shouldPush) return
      if (hasUnsavedFormChanges()) {
        const proceed = window.confirm(
          'You have unsaved form changes on this page. Leave without saving to open the next tutorial step?'
        )
        if (!proceed) return
      }
      navStateRef.current = nextState
      router.push(route)
    },
    [router]
  )

  const startMission = useCallback(
    (missionId: string, requestedMode?: LearningMode): boolean => {
      const mission = getMission(missionId)
      if (!mission) return false
      const steps = resolveMissionSteps(mission, role)
      if (steps.length === 0) return false
      const mode: LearningMode = requestedMode ?? preferredMode
      setPreferredMode(mode)
      applySession(null)
      setLearningHubOpen(false)

      const storage = getSafeStorage()
      const saved = loadMissionProgressForMode(storage, userId, role, companyKey, mission.id, mode)
      const ctx = createBrowserMissionVerifyContext(pathname, role)

      let next: MissionSessionState
      if (saved && saved.status !== 'completed') {
        const revalidated = revalidateMissionResumeState(mission, steps, saved, (s) => s.verify(ctx))
        next = {
          mission,
          steps,
          index: revalidated.index,
          status: revalidated.status === 'completed' ? 'completed' : 'in_progress',
          mode,
          completedStepIds: revalidated.completedStepIds,
          skippedStepIds: revalidated.skippedStepIds,
          showHint: false,
          highlightTarget: null,
          missingTargetNotice: null,
        }
      } else {
        next = {
          mission,
          steps,
          index: 0,
          status: 'in_progress',
          mode,
          completedStepIds: [],
          skippedStepIds: [],
          showHint: false,
          highlightTarget: null,
          missingTargetNotice: null,
        }
      }

      persistMissionState(next)
      applyMissionSession(next)
      return true
    },
    [
      applyMissionSession,
      applySession,
      companyKey,
      pathname,
      persistMissionState,
      preferredMode,
      role,
      setPreferredMode,
      userId,
    ]
  )

  const switchMissionMode = useCallback(
    (targetMode: LearningMode) => {
      const current = missionSessionRef.current
      if (!current || current.mode === targetMode) {
        setPreferredMode(targetMode)
        return
      }
      // Save current mode progress untouched before switching.
      persistMissionState(current)
      setPreferredMode(targetMode)

      const storage = getSafeStorage()
      const savedTarget = loadMissionProgressForMode(
        storage,
        userId,
        role,
        companyKey,
        current.mission.id,
        targetMode
      )

      // Keep the user at the same step position when switching modes without
      // falsely marking unfinished Practice steps as completed.
      const next: MissionSessionState = {
        mission: current.mission,
        steps: current.steps,
        index: current.index,
        status: current.status === 'completed' && targetMode === 'practice' ? 'in_progress' : current.status,
        mode: targetMode,
        completedStepIds: savedTarget?.completedStepIds ?? [],
        skippedStepIds: savedTarget?.skippedStepIds ?? [],
        showHint: false,
        highlightTarget: null,
        missingTargetNotice: null,
      }
      persistMissionState(next)
      applyMissionSession(next)
    },
    [applyMissionSession, companyKey, persistMissionState, role, setPreferredMode, userId]
  )

  const handleStartMissionFromHub = useCallback(
    (mission: MissionDefinition, mode?: LearningMode) => {
      const started = startMission(mission.id, mode)
      if (started && mission.startRoute && !matchesRoute(pathname, mission.startRoute)) {
        router.push(mission.startRoute)
      }
    },
    [pathname, router, startMission]
  )

  const pauseMission = useCallback(() => {
    navStateRef.current = INITIAL_TUTORIAL_NAV_STATE
    const current = missionSessionRef.current
    if (!current || current.status === 'completed') return
    const next: MissionSessionState = { ...current, status: 'paused', highlightTarget: null }
    persistMissionState(next)
    applyMissionSession(next)
  }, [applyMissionSession, persistMissionState])

  const resumeMission = useCallback(() => {
    const current = missionSessionRef.current
    if (!current || current.status === 'completed') return
    const ctx = createBrowserMissionVerifyContext(pathname, role)
    const saved = createMissionProgressRecord({
      missionId: current.mission.id,
      status: 'in_progress',
      mode: current.mode,
      currentStepId: current.steps[current.index]?.id ?? '',
      completedStepIds: current.completedStepIds,
      skippedStepIds: current.skippedStepIds,
    })
    const revalidated = revalidateMissionResumeState(current.mission, current.steps, saved, (s) =>
      s.verify(ctx)
    )
    const next: MissionSessionState = {
      ...current,
      index: revalidated.index,
      completedStepIds: revalidated.completedStepIds,
      skippedStepIds: revalidated.skippedStepIds,
      status: revalidated.status === 'completed' ? 'completed' : 'in_progress',
      highlightTarget: null,
      missingTargetNotice: null,
    }
    persistMissionState(next)
    applyMissionSession(next)
  }, [applyMissionSession, pathname, persistMissionState, role])

  const exitMission = useCallback(() => {
    navStateRef.current = INITIAL_TUTORIAL_NAV_STATE
    const current = missionSessionRef.current
    if (current && current.status !== 'completed') {
      const paused: MissionSessionState = { ...current, status: 'paused', highlightTarget: null }
      persistMissionState(paused)
    }
    applyMissionSession(null)
  }, [applyMissionSession, persistMissionState])

  const skipMission = exitMission

  const skipMissionStep = useCallback(() => {
    const current = missionSessionRef.current
    if (!current || current.status === 'completed') return
    const transition = computeSkipStepTransition({
      steps: current.steps,
      index: current.index,
      completedStepIds: current.completedStepIds,
      skippedStepIds: current.skippedStepIds,
    })
    const next: MissionSessionState = {
      ...current,
      ...transition,
      showHint: false,
      highlightTarget: null,
      missingTargetNotice: null,
    }
    persistMissionState(next)
    applyMissionSession(next)

    const nextStep = next.steps[next.index]
    if (next.mode === 'explore' && nextStep?.route && next.status !== 'completed') {
      navigateSafelyForStep(nextStep.route, nextStep.target)
    }
  }, [applyMissionSession, navigateSafelyForStep, persistMissionState])

  const nextMissionStep = useCallback(() => {
    const current = missionSessionRef.current
    if (!current || current.status === 'completed') return
    const transition = computeNextStepTransition({
      mode: current.mode,
      steps: current.steps,
      index: current.index,
      completedStepIds: current.completedStepIds,
      skippedStepIds: current.skippedStepIds,
    })
    const next: MissionSessionState = {
      ...current,
      ...transition,
      showHint: false,
      highlightTarget: null,
      missingTargetNotice: null,
    }
    persistMissionState(next)
    applyMissionSession(next)

    const nextStep = next.steps[next.index]
    if (next.mode === 'explore' && nextStep?.route && next.status !== 'completed') {
      navigateSafelyForStep(nextStep.route, nextStep.target)
    }
  }, [applyMissionSession, navigateSafelyForStep, persistMissionState])

  const jumpToMissionStep = useCallback(
    (targetIndex: number) => {
      const current = missionSessionRef.current
      if (!current || targetIndex < 0 || targetIndex >= current.steps.length) return
      const next: MissionSessionState = {
        ...current,
        index: targetIndex,
        status: current.status === 'completed' ? 'in_progress' : current.status,
        showHint: false,
        highlightTarget: null,
        missingTargetNotice: null,
      }
      persistMissionState(next)
      applyMissionSession(next)
      const targetStep = next.steps[targetIndex]
      if (targetStep?.route && next.mode === 'explore') {
        navigateSafelyForStep(targetStep.route, targetStep.target)
      }
    },
    [applyMissionSession, navigateSafelyForStep, persistMissionState]
  )

  const restartMission = useCallback(() => {
    navStateRef.current = INITIAL_TUTORIAL_NAV_STATE
    const current = missionSessionRef.current
    if (!current) return
    clearMissionProgress(getSafeStorage(), storageKeyFor(current.mission.id, current.mode))
    const next: MissionSessionState = {
      mission: current.mission,
      steps: current.steps,
      index: 0,
      status: 'in_progress',
      mode: current.mode,
      completedStepIds: [],
      skippedStepIds: [],
      showHint: false,
      highlightTarget: null,
      missingTargetNotice: null,
    }
    persistMissionState(next)
    applyMissionSession(next)
  }, [applyMissionSession, persistMissionState, storageKeyFor])

  const backMissionStep = useCallback(() => {
    const current = missionSessionRef.current
    if (!current || current.index <= 0 || current.status === 'completed') return
    const next: MissionSessionState = {
      ...current,
      index: current.index - 1,
      showHint: false,
      highlightTarget: null,
      missingTargetNotice: null,
    }
    persistMissionState(next)
    applyMissionSession(next)
    const prevStep = next.steps[next.index]
    if (next.mode === 'explore' && prevStep?.route) {
      navigateSafelyForStep(prevStep.route, prevStep.target)
    }
  }, [applyMissionSession, navigateSafelyForStep, persistMissionState])

  const openStepPage = useCallback(
    (route: string) => {
      const current = missionSessionRef.current
      const currentStep = current?.steps[current.index]
      navigateSafelyForStep(route, currentStep?.target)
      if (currentStep?.target?.startsWith('nav-')) {
        window.setTimeout(() => {
          dispatchRevealSidebarTarget({ href: route, target: currentStep.target })
        }, 200)
      }
    },
    [navigateSafelyForStep]
  )

  const toggleMissionHint = useCallback(() => {
    const current = missionSessionRef.current
    if (!current) return
    applyMissionSession({ ...current, showHint: !current.showHint })
  }, [applyMissionSession])

  const showMeMissionStep = useCallback(() => {
    const current = missionSessionRef.current
    if (!current || current.status !== 'in_progress') return
    const step = current.steps[current.index]
    if (!step) return
    if (step.target.startsWith('nav-')) {
      dispatchRevealSidebarTarget({ href: step.route, target: step.target })
    }
    const found = hasVisibleTutorialTarget({
      id: step.id,
      title: step.title,
      description: step.instruction,
      target: step.target,
      fallbackTarget: step.fallbackTarget,
    })
    applyMissionSession({
      ...current,
      highlightTarget: `${step.id}:${Date.now()}`,
      missingTargetNotice: found
        ? null
        : 'This control is not visible on the current screen. Use the Open button above or Skip Step to continue.',
    })
  }, [applyMissionSession])

  const dismissMissionHighlight = useCallback(() => {
    const current = missionSessionRef.current
    if (!current || !current.highlightTarget) return
    applyMissionSession({ ...current, highlightTarget: null })
  }, [applyMissionSession])

  // Event-driven mission verification. Runs ONLY in Practice Mode while active & unpaused.
  const evaluateMissionProgress = useCallback(() => {
    const current = missionSessionRef.current
    if (!current || current.status !== 'in_progress' || current.mode !== 'practice') return
    const ctx = createBrowserMissionVerifyContext(pathname, role)

    let nextIndex = current.index
    const completed = new Set(current.completedStepIds)
    const skipped = new Set(current.skippedStepIds)
    let advanced = false

    while (nextIndex < current.steps.length) {
      const step = current.steps[nextIndex]
      if (skipped.has(step.id)) break
      if (!step.verify(ctx)) break
      completed.add(step.id)
      skipped.delete(step.id)
      advanced = true
      if (nextIndex === current.steps.length - 1) {
        const doneState: MissionSessionState = {
          ...current,
          index: nextIndex,
          completedStepIds: Array.from(completed),
          skippedStepIds: Array.from(skipped),
          status: 'completed',
          showHint: false,
          highlightTarget: null,
          missingTargetNotice: null,
        }
        persistMissionState(doneState)
        applyMissionSession(doneState)
        if (current.mission.id === onboardingContent.recommendedMissionId) {
          setOnboardingState('completed')
        }
        return
      }
      nextIndex += 1
    }

    if (advanced) {
      const nextState: MissionSessionState = {
        ...current,
        index: nextIndex,
        completedStepIds: Array.from(completed),
        skippedStepIds: Array.from(skipped),
        showHint: false,
        highlightTarget: null,
        missingTargetNotice: null,
      }
      persistMissionState(nextState)
      applyMissionSession(nextState)
    }
  }, [applyMissionSession, onboardingContent.recommendedMissionId, pathname, persistMissionState, role, setOnboardingState])

  const scheduleMissionEvaluation = useCallback(() => {
    if (evalRafRef.current !== null) return
    evalRafRef.current = window.requestAnimationFrame(() => {
      evalRafRef.current = null
      evaluateMissionProgress()
    })
  }, [evaluateMissionProgress])

  const activeMissionRunning =
    missionSession?.status === 'in_progress' && missionSession.mode === 'practice'

  useEffect(() => {
    if (!activeMissionRunning) return
    scheduleMissionEvaluation()

    const handleDomEvent = () => scheduleMissionEvaluation()
    const observer = new MutationObserver(() => scheduleMissionEvaluation())

    document.addEventListener('input', handleDomEvent, true)
    document.addEventListener('change', handleDomEvent, true)
    document.addEventListener('click', handleDomEvent, true)
    document.addEventListener('animationend', handleDomEvent, true)
    document.addEventListener('transitionend', handleDomEvent, true)
    observer.observe(document.body, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ['data-tour', 'aria-current', 'disabled'],
    })

    return () => {
      document.removeEventListener('input', handleDomEvent, true)
      document.removeEventListener('change', handleDomEvent, true)
      document.removeEventListener('click', handleDomEvent, true)
      document.removeEventListener('animationend', handleDomEvent, true)
      document.removeEventListener('transitionend', handleDomEvent, true)
      observer.disconnect()
      if (evalRafRef.current !== null) {
        window.cancelAnimationFrame(evalRafRef.current)
        evalRafRef.current = null
      }
    }
  }, [activeMissionRunning, pathname, scheduleMissionEvaluation])

  const isCompleted = useCallback(
    (tutorialId: string) => completedIds.has(tutorialId),
    [completedIds]
  )

  const getMissionStatus = useCallback(
    (missionId: string, mode?: LearningMode): MissionStatus | null => {
      const targetMode = mode ?? preferredMode
      return missionStatuses[statusKeyFor(missionId, targetMode)] ?? null
    },
    [missionStatuses, preferredMode, statusKeyFor]
  )

  const openLearningHub = useCallback(() => setLearningHubOpen(true), [])
  const closeLearningHub = useCallback(() => setLearningHubOpen(false), [])

  const restartOnboarding = useCallback(() => {
    setLearningHubOpen(false)
    setSnoozedInSession(false)
    try {
      getSafeSessionStorage()?.removeItem(onboardingSnoozeKey)
    } catch {
      // Ignore storage removal errors.
    }
    setOnboardingState('pending')
  }, [onboardingSnoozeKey, setOnboardingState])

  const handleRemindLater = useCallback(() => {
    setSnoozedInSession(true)
    try {
      getSafeSessionStorage()?.setItem(onboardingSnoozeKey, '1')
    } catch {
      // Ignore storage write errors.
    }
  }, [onboardingSnoozeKey])

  const handleStartOnboarding = useCallback(
    (selectedMode: LearningMode) => {
      setOnboardingState('started')
      setPreferredMode(selectedMode)
      setSnoozedInSession(false)
      try {
        getSafeSessionStorage()?.removeItem(onboardingSnoozeKey)
      } catch {
        // Ignore storage errors.
      }

      if (onboardingContent.launchMode === 'mission') {
        const mission = getMission(onboardingContent.recommendedMissionId)
        if (mission && availableMissions.some((m) => m.id === mission.id)) {
          handleStartMissionFromHub(mission, selectedMode)
          return
        }
      }

      const tutorial = getTutorial(onboardingContent.recommendedTutorialId)
      if (tutorial && availableTutorials.some((t) => t.id === tutorial.id)) {
        handleStartTutorialFromHub(tutorial)
        return
      }

      setLearningHubOpen(true)
    },
    [
      availableMissions,
      availableTutorials,
      handleStartMissionFromHub,
      handleStartTutorialFromHub,
      onboardingContent,
      onboardingSnoozeKey,
      setOnboardingState,
      setPreferredMode,
    ]
  )

  const hasResumableMission = useMemo(
    () =>
      availableMissions.some((m) => {
        const exploreStatus = missionStatuses[statusKeyFor(m.id, 'explore')]
        const practiceStatus = missionStatuses[statusKeyFor(m.id, 'practice')]
        return (
          exploreStatus === 'in_progress' ||
          exploreStatus === 'paused' ||
          practiceStatus === 'in_progress' ||
          practiceStatus === 'paused'
        )
      }),
    [availableMissions, missionStatuses, statusKeyFor]
  )

  const onboardingEligibleNow =
    readyToPresent &&
    onboardingLoaded &&
    onboardingStatus === 'pending' &&
    !snoozedInSession &&
    isEligibleOnboardingRoute(pathname) &&
    !session &&
    !missionSession &&
    !learningHubOpen

  const routeModuleTour = useMemo(
    () => findModuleTourForRoute(pathname, availableTutorials),
    [availableTutorials, pathname]
  )

  const moduleHintDismissed = useMemo(() => {
    if (!routeModuleTour) return true
    if (dismissedHintIds.has(routeModuleTour.id)) return true
    try {
      return (
        getSafeSessionStorage()?.getItem(
          buildModuleHintDismissedKey(userId, role, companyKey, routeModuleTour.id)
        ) === '1'
      )
    } catch {
      return false
    }
  }, [companyKey, dismissedHintIds, role, routeModuleTour, userId])

  const moduleSuggestionEligibleNow =
    readyToPresent &&
    onboardingLoaded &&
    !onboardingEligibleNow &&
    !session &&
    !missionSession &&
    !learningHubOpen &&
    routeModuleTour !== null &&
    !completedIds.has(routeModuleTour.id) &&
    !moduleHintDismissed

  // Observe blocking dialogs ONLY when an onboarding or module-guide prompt could actually appear.
  const shouldWatchDialogs = onboardingEligibleNow || moduleSuggestionEligibleNow
  useEffect(() => {
    if (!shouldWatchDialogs) {
      setHasBlockingDialog(false)
      return
    }
    const checkDialogs = () => {
      const openDialog = document.querySelector(
        '[role="dialog"][data-state="open"]:not([data-learning-hub]), [role="alertdialog"][data-state="open"]'
      )
      setHasBlockingDialog(Boolean(openDialog))
    }
    checkDialogs()
    const observer = new MutationObserver(checkDialogs)
    observer.observe(document.body, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ['data-state', 'role'],
    })
    return () => observer.disconnect()
  }, [shouldWatchDialogs])

  const showOnboarding = onboardingEligibleNow && !hasBlockingDialog

  const dismissModuleHint = useCallback(() => {
    if (!routeModuleTour) return
    setDismissedHintIds((prev) => {
      const next = new Set(prev)
      next.add(routeModuleTour.id)
      return next
    })
    try {
      getSafeSessionStorage()?.setItem(
        buildModuleHintDismissedKey(userId, role, companyKey, routeModuleTour.id),
        '1'
      )
    } catch {
      // Ignore storage write errors.
    }
  }, [companyKey, role, routeModuleTour, userId])

  const showModuleSuggestion =
    readyToPresent &&
    onboardingLoaded &&
    !showOnboarding &&
    !session &&
    !missionSession &&
    !learningHubOpen &&
    !hasBlockingDialog &&
    routeModuleTour !== null &&
    !completedIds.has(routeModuleTour.id) &&
    !moduleHintDismissed

  const value = useMemo<TutorialController>(
    () => ({
      startTutorial,
      skipTutorial,
      finishTutorial,
      replayTutorial,
      isActive: session !== null,
      activeTutorialId: session?.tutorial.id ?? null,
      isCompleted,
      preferredMode,
      setPreferredMode,
      startMission,
      switchMissionMode,
      pauseMission,
      resumeMission,
      skipMissionStep,
      nextMissionStep,
      jumpToMissionStep,
      exitMission,
      skipMission,
      restartMission,
      activeMissionId: missionSession?.mission.id ?? null,
      getMissionStatus,
      openLearningHub,
      closeLearningHub,
      learningHubOpen,
      restartOnboarding,
      hasResumableMission,
    }),
    [
      startTutorial,
      skipTutorial,
      finishTutorial,
      replayTutorial,
      session,
      isCompleted,
      preferredMode,
      setPreferredMode,
      startMission,
      switchMissionMode,
      pauseMission,
      resumeMission,
      skipMissionStep,
      nextMissionStep,
      jumpToMissionStep,
      exitMission,
      skipMission,
      restartMission,
      missionSession,
      getMissionStatus,
      openLearningHub,
      closeLearningHub,
      learningHubOpen,
      restartOnboarding,
      hasResumableMission,
    ]
  )

  return (
    <TutorialContext.Provider value={value}>
      {children}
      {session && (
        <TutorialLayer
          session={session}
          onNext={nextStep}
          onBack={backStep}
          onSkip={skipTutorial}
          onReplay={replayTutorial}
          onMissing={handleMissingStep}
        />
      )}
      {missionSession && !session && (
        <MissionPanel
          session={missionSession}
          pathname={pathname}
          onBack={backMissionStep}
          onNext={nextMissionStep}
          onSkipStep={skipMissionStep}
          onJumpToStep={jumpToMissionStep}
          onOpenStepPage={openStepPage}
          onSwitchMode={switchMissionMode}
          onPauseToggle={() => {
            if (missionSession.status === 'paused') resumeMission()
            else pauseMission()
          }}
          onRestart={restartMission}
          onExit={exitMission}
          onToggleHint={toggleMissionHint}
          onShowMe={showMeMissionStep}
          onDismissHighlight={dismissMissionHighlight}
        />
      )}
      {learningHubOpen && (
        <LearningHubDialog
          open={learningHubOpen}
          onOpenChange={setLearningHubOpen}
          role={role}
          preferredMode={preferredMode}
          onPreferredModeChange={setPreferredMode}
          tutorials={availableTutorials}
          missions={availableMissions}
          isTutorialCompleted={isCompleted}
          getMissionStatus={getMissionStatus}
          onStartTutorial={handleStartTutorialFromHub}
          onStartMission={handleStartMissionFromHub}
          onRestartOnboarding={restartOnboarding}
        />
      )}
      {showOnboarding && (
        <OnboardingDialog
          open={showOnboarding}
          content={onboardingContent}
          defaultMode={preferredMode}
          onStartLearning={handleStartOnboarding}
          onSkip={() => setOnboardingState('skipped')}
          onRemindLater={handleRemindLater}
        />
      )}
      {showModuleSuggestion && routeModuleTour && (
        <aside
          data-module-guide-prompt=""
          role="region"
          aria-label={`Guide available for ${routeModuleTour.title}`}
          className="fixed bottom-3 left-3 right-3 sm:right-auto md:left-20 sm:bottom-4 z-[45] flex max-w-[calc(100vw-1.5rem)] items-center gap-2 rounded-xl border border-border bg-card/95 px-3 py-1.5 text-card-foreground shadow-md backdrop-blur transition-[left] duration-200 ease-linear motion-reduce:transition-none"
        >
          <CircleHelp className="h-4 w-4 shrink-0 text-primary" aria-hidden="true" />
          <span className="min-w-0 flex-1 sm:flex-initial truncate text-xs font-medium text-foreground sm:max-w-[220px]">
            {routeModuleTour.title}
          </span>
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="min-h-8 h-8 px-2.5 text-xs shrink-0 transition-transform duration-150 ease-out active:scale-[0.97] motion-reduce:transform-none motion-reduce:transition-none"
            onClick={() => handleStartTutorialFromHub(routeModuleTour)}
          >
            Start Tutorial
          </Button>
          <button
            type="button"
            onClick={dismissModuleHint}
            aria-label="Dismiss module tutorial suggestion"
            className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-md text-muted-foreground transition-colors duration-150 ease-out hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring motion-reduce:transition-none"
          >
            <X className="h-3.5 w-3.5" aria-hidden="true" />
          </button>
        </aside>
      )}
    </TutorialContext.Provider>
  )
}
