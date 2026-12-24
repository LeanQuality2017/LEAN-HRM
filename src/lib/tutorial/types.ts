export type TutorialStepKind = 'spotlight' | 'mission'

export type TutorialPlacement = 'auto' | 'top' | 'bottom' | 'left' | 'right'

export type TutorialCategory =
  | 'onboarding'
  | 'setup'
  | 'employees'
  | 'attendance-leave'
  | 'payroll'
  | 'institute'
  | 'operations'
  | 'account-admin'

export type TutorialModuleFlag = 'payroll' | 'institute' | 'companyMail'

export type TutorialContextualTag = 'manager' | 'shared-employee' | 'institute'

export interface TutorialFeatureContext {
  role: string
  pathname: string
  enabledModules?: {
    payroll?: boolean
    institute?: boolean
    companyMail?: boolean
  }
  hasInstituteScope?: boolean
}

export interface TutorialContext {
  role: string
  pathname: string
  displayName?: string
  greeting?: string
}

export interface TutorialStep {
  id: string
  /** Reserved so future interactive missions can share the same registry and controller. */
  kind?: TutorialStepKind
  title: string
  description: string
  /** Stable data-tour identifier for the primary target element. */
  target: string
  /** Stable data-tour identifier used when the primary target is not visible (for example on mobile). */
  fallbackTarget?: string
  route?: string
  roles?: string[]
  placement?: TutorialPlacement
  isAvailable?: (context: TutorialContext) => boolean
}

export interface TutorialDefinition {
  id: string
  title: string
  description: string
  roles: string[]
  route?: string
  category?: TutorialCategory
  moduleFlag?: TutorialModuleFlag
  requiresInstituteScope?: boolean
  contextualTags?: TutorialContextualTag[]
  emptyStateNote?: string
  prerequisites?: string[]
  steps: TutorialStep[]
}

export interface TutorialResolutionOptions {
  /** Returns false when the step target cannot be resolved in the current layout. */
  isTargetAvailable?: (step: TutorialStep) => boolean
}

export interface TutorialSessionState {
  tutorial: TutorialDefinition
  steps: TutorialStep[]
  index: number
  pathname: string
}

export type MissionActionType =
  | 'navigate'
  | 'click'
  | 'open-dialog'
  | 'field-valid'
  | 'select-option'
  | 'section-complete'
  | 'submit-success'

export interface MissionVerifyContext {
  pathname: string
  role: string
  /** Checks whether a DOM element matching a selector exists and is visible. */
  isVisible: (selector: string) => boolean
  /** Returns the trimmed value of an input/select/textarea element, or empty string. */
  getFieldValue: (selector: string) => string
  /** Returns the trimmed visible text content of an element, or empty string. */
  getText: (selector: string) => string
  /** Returns true when a route matches the current pathname. */
  matchesRoute: (route: string) => boolean
}

export interface MissionStepDefinition {
  id: string
  title: string
  instruction: string
  hint: string
  action: MissionActionType
  /** Primary data-tour target for Show Me spotlight guidance. */
  target: string
  /** Fallback data-tour target (e.g. mobile menu button). */
  fallbackTarget?: string
  /** Expected route for the step, if applicable. */
  route?: string
  /** Roles allowed to see this step. */
  roles?: string[]
  /** Pure state verification predicate. Never advances on click attempt alone. */
  verify: (ctx: MissionVerifyContext) => boolean
}

export interface MissionDefinition {
  id: string
  title: string
  objective: string
  roles: string[]
  startRoute: string
  /** Distinguishes deep field/dialog-level missions from navigation/readiness walkthroughs. */
  depth?: 'interactive' | 'navigation'
  category?: TutorialCategory
  moduleFlag?: TutorialModuleFlag
  requiresInstituteScope?: boolean
  contextualTags?: TutorialContextualTag[]
  emptyStateNote?: string
  prerequisites?: string[]
  completionTitle: string
  completionMessage: string
  steps: MissionStepDefinition[]
}

export type MissionStatus = 'in_progress' | 'paused' | 'completed'

export type LearningMode = 'explore' | 'practice'

/**
 * Safe persistence metadata only. Never stores passwords, salary values,
 * tokens, or personal form input.
 */
export interface MissionProgressRecord {
  version: 2 | 3
  missionId: string
  status: MissionStatus
  mode: LearningMode
  currentStepId: string
  completedStepIds: string[]
  skippedStepIds: string[]
  updatedAt: string
}

export interface MissionSessionState {
  mission: MissionDefinition
  steps: MissionStepDefinition[]
  index: number
  status: MissionStatus
  mode: LearningMode
  completedStepIds: string[]
  skippedStepIds: string[]
  showHint: boolean
  highlightTarget: string | null
  missingTargetNotice: string | null
}
