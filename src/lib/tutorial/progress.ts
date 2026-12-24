import type {
  LearningMode,
  MissionDefinition,
  MissionProgressRecord,
  MissionStatus,
  MissionStepDefinition,
} from './types'

const STORAGE_PREFIX_V2 = 'unihr:tutorial:v2'
const STORAGE_PREFIX_V3 = 'unihr:tutorial:v3'
const MODE_PREF_PREFIX = 'unihr:tutorial:mode:v1'
const VALID_STATUSES: ReadonlySet<string> = new Set(['in_progress', 'paused', 'completed'])
const VALID_MODES: ReadonlySet<string> = new Set(['explore', 'practice'])
const MAX_ID_LENGTH = 128
const MAX_STEP_IDS = 50

export interface StorageLike {
  getItem(key: string): string | null
  setItem(key: string, value: string): void
  removeItem(key: string): void
}

function sanitizeKeyPart(raw: string): string {
  const cleaned = raw.trim().replace(/[^a-zA-Z0-9._,-]/g, '_')
  return cleaned.length > 0 ? cleaned.slice(0, MAX_ID_LENGTH) : 'default'
}

export function isLearningMode(value: unknown): value is LearningMode {
  return typeof value === 'string' && VALID_MODES.has(value)
}

export function buildModePreferenceKey(userId: string, role: string, companyKey: string): string {
  return [
    MODE_PREF_PREFIX,
    sanitizeKeyPart(userId),
    sanitizeKeyPart(role),
    sanitizeKeyPart(companyKey),
  ].join(':')
}

export function loadPreferredLearningMode(
  storage: StorageLike | null,
  userId: string,
  role: string,
  companyKey: string
): LearningMode {
  if (!storage) return 'practice'
  try {
    const raw = storage.getItem(buildModePreferenceKey(userId, role, companyKey))
    return isLearningMode(raw) ? raw : 'practice'
  } catch {
    return 'practice'
  }
}

export function savePreferredLearningMode(
  storage: StorageLike | null,
  userId: string,
  role: string,
  companyKey: string,
  mode: LearningMode
): boolean {
  if (!storage || !isLearningMode(mode)) return false
  try {
    storage.setItem(buildModePreferenceKey(userId, role, companyKey), mode)
    return true
  } catch {
    return false
  }
}

export function buildLegacyMissionStorageKey(
  userId: string,
  role: string,
  companyKey: string,
  missionId: string
): string {
  return [
    STORAGE_PREFIX_V2,
    sanitizeKeyPart(userId),
    sanitizeKeyPart(role),
    sanitizeKeyPart(companyKey),
    sanitizeKeyPart(missionId),
  ].join(':')
}

/**
 * Mode-scoped storage key for TUT-07 v3 records.
 * Keeps legacy 4-arg signature compatible by defaulting mode to 'practice'
 * using the v2 key when called without a mode, or v3 key when mode is provided.
 */
export function buildMissionStorageKey(
  userId: string,
  role: string,
  companyKey: string,
  missionId: string,
  mode?: LearningMode
): string {
  if (!mode) {
    return buildLegacyMissionStorageKey(userId, role, companyKey, missionId)
  }
  return [
    STORAGE_PREFIX_V3,
    sanitizeKeyPart(userId),
    sanitizeKeyPart(role),
    sanitizeKeyPart(companyKey),
    sanitizeKeyPart(missionId),
    mode,
  ].join(':')
}

function isValidStepIdArray(value: unknown): value is string[] {
  return (
    Array.isArray(value) &&
    value.length <= MAX_STEP_IDS &&
    value.every((id) => typeof id === 'string' && id.length > 0 && id.length <= MAX_ID_LENGTH)
  )
}

export function isSafeMissionProgressRecord(
  value: unknown,
  expectedMissionId?: string
): value is MissionProgressRecord {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false
  const record = value as Record<string, unknown>
  const version = record.version
  if (version !== 2 && version !== 3) return false

  const allowedKeys =
    version === 2
      ? new Set(['version', 'missionId', 'status', 'currentStepId', 'completedStepIds', 'updatedAt'])
      : new Set([
          'version',
          'missionId',
          'status',
          'mode',
          'currentStepId',
          'completedStepIds',
          'skippedStepIds',
          'updatedAt',
        ])

  for (const key of Object.keys(record)) {
    if (!allowedKeys.has(key)) return false
  }
  if (
    typeof record.missionId !== 'string' ||
    record.missionId.length === 0 ||
    record.missionId.length > MAX_ID_LENGTH
  ) {
    return false
  }
  if (expectedMissionId && record.missionId !== expectedMissionId) return false
  if (typeof record.status !== 'string' || !VALID_STATUSES.has(record.status)) return false
  if (typeof record.currentStepId !== 'string' || record.currentStepId.length > MAX_ID_LENGTH) {
    return false
  }
  if (!isValidStepIdArray(record.completedStepIds)) return false
  if (version === 3) {
    if (!isLearningMode(record.mode)) return false
    if (!isValidStepIdArray(record.skippedStepIds)) return false
  }
  if (typeof record.updatedAt !== 'string' || Number.isNaN(Date.parse(record.updatedAt))) {
    return false
  }
  return true
}

function normalizeRecord(raw: MissionProgressRecord): MissionProgressRecord {
  const mode: LearningMode = raw.version === 3 && isLearningMode(raw.mode) ? raw.mode : 'practice'
  const skippedStepIds =
    raw.version === 3 && Array.isArray(raw.skippedStepIds)
      ? Array.from(new Set(raw.skippedStepIds)).slice(0, MAX_STEP_IDS)
      : []
  const completedStepIds = Array.from(new Set(raw.completedStepIds)).slice(0, MAX_STEP_IDS)
  return {
    version: 3,
    missionId: raw.missionId,
    status: raw.status,
    mode,
    currentStepId: raw.currentStepId,
    completedStepIds,
    skippedStepIds: skippedStepIds.filter((id) => !completedStepIds.includes(id)),
    updatedAt: raw.updatedAt,
  }
}

export function createMissionProgressRecord(params: {
  missionId: string
  status: MissionStatus
  mode?: LearningMode
  currentStepId: string
  completedStepIds: string[]
  skippedStepIds?: string[]
  now?: Date
}): MissionProgressRecord {
  const uniqueCompleted = Array.from(new Set(params.completedStepIds)).slice(0, MAX_STEP_IDS)
  const completedSet = new Set(uniqueCompleted)
  const uniqueSkipped = Array.from(new Set(params.skippedStepIds ?? []))
    .filter((id) => !completedSet.has(id))
    .slice(0, MAX_STEP_IDS)
  return {
    version: 3,
    missionId: params.missionId,
    status: params.status,
    mode: params.mode ?? 'practice',
    currentStepId: params.currentStepId,
    completedStepIds: uniqueCompleted,
    skippedStepIds: uniqueSkipped,
    updatedAt: (params.now ?? new Date()).toISOString(),
  }
}

export function loadMissionProgress(
  storage: StorageLike | null,
  key: string,
  expectedMissionId?: string
): MissionProgressRecord | null {
  if (!storage) return null
  try {
    const raw = storage.getItem(key)
    if (!raw) return null
    const parsed: unknown = JSON.parse(raw)
    if (!isSafeMissionProgressRecord(parsed, expectedMissionId)) {
      storage.removeItem(key)
      return null
    }
    return normalizeRecord(parsed)
  } catch {
    return null
  }
}

/**
 * Loads progress for a specific learning mode, transparently migrating
 * legacy v2 practice records into v3 when no v3 record exists yet.
 */
export function loadMissionProgressForMode(
  storage: StorageLike | null,
  userId: string,
  role: string,
  companyKey: string,
  missionId: string,
  mode: LearningMode
): MissionProgressRecord | null {
  if (!storage) return null
  const v3Key = buildMissionStorageKey(userId, role, companyKey, missionId, mode)
  const existing = loadMissionProgress(storage, v3Key, missionId)
  if (existing) return existing

  if (mode === 'practice') {
    const legacyKey = buildLegacyMissionStorageKey(userId, role, companyKey, missionId)
    const legacy = loadMissionProgress(storage, legacyKey, missionId)
    if (legacy) {
      saveMissionProgress(storage, v3Key, legacy)
      return legacy
    }
  }
  return null
}

export function saveMissionProgress(
  storage: StorageLike | null,
  key: string,
  record: MissionProgressRecord
): boolean {
  if (!storage || !isSafeMissionProgressRecord(record)) return false
  try {
    storage.setItem(key, JSON.stringify(normalizeRecord(record)))
    return true
  } catch {
    return false
  }
}

export function clearMissionProgress(storage: StorageLike | null, key: string): void {
  if (!storage) return
  try {
    storage.removeItem(key)
  } catch {
    // Ignore storage removal errors in restricted contexts.
  }
}

/**
 * Revalidates a saved mission position against live application state.
 * In Practice Mode, never blindly jumps past an unsatisfied (and unskipped) step.
 * In Explore Mode, preserves the user's saved position without falsely completing actions.
 */
export function revalidateMissionResumeState(
  mission: MissionDefinition,
  steps: MissionStepDefinition[],
  record: MissionProgressRecord,
  isStepSatisfied: (step: MissionStepDefinition) => boolean
): {
  index: number
  completedStepIds: string[]
  skippedStepIds: string[]
  status: MissionStatus
} {
  if (steps.length === 0) {
    return { index: 0, completedStepIds: [], skippedStepIds: [], status: 'completed' }
  }
  const mode: LearningMode = record.mode ?? 'practice'
  const validStepIds = new Set(steps.map((s) => s.id))
  const savedSkipped = new Set<string>(
    (record.skippedStepIds ?? []).filter((id) => validStepIds.has(id))
  )

  if (record.status === 'completed') {
    const completed = steps
      .map((s) => s.id)
      .filter((id) => !savedSkipped.has(id))
    return {
      index: steps.length - 1,
      completedStepIds: completed,
      skippedStepIds: Array.from(savedSkipped),
      status: 'completed',
    }
  }

  const savedIndex = steps.findIndex((s) => s.id === record.currentStepId)
  const targetIndex = savedIndex >= 0 ? savedIndex : 0
  const verifiedCompleted = new Set<string>(
    record.completedStepIds.filter((id) => validStepIds.has(id) && !savedSkipped.has(id))
  )

  // Explore Mode preserves position strictly without revalidating form actions.
  if (mode === 'explore') {
    return {
      index: targetIndex,
      completedStepIds: Array.from(verifiedCompleted),
      skippedStepIds: Array.from(savedSkipped),
      status: record.status === 'paused' ? 'paused' : 'in_progress',
    }
  }

  for (let i = 0; i < targetIndex; i++) {
    const step = steps[i]
    if (savedSkipped.has(step.id)) continue
    if (!isStepSatisfied(step)) {
      return {
        index: i,
        completedStepIds: steps
          .slice(0, i)
          .map((s) => s.id)
          .filter((id) => !savedSkipped.has(id)),
        skippedStepIds: Array.from(savedSkipped),
        status: record.status === 'paused' ? 'paused' : 'in_progress',
      }
    }
    verifiedCompleted.add(step.id)
  }

  let nextIndex = targetIndex
  while (nextIndex < steps.length && !savedSkipped.has(steps[nextIndex].id) && isStepSatisfied(steps[nextIndex])) {
    verifiedCompleted.add(steps[nextIndex].id)
    if (nextIndex === steps.length - 1) {
      return {
        index: steps.length - 1,
        completedStepIds: Array.from(verifiedCompleted),
        skippedStepIds: Array.from(savedSkipped),
        status: 'completed',
      }
    }
    nextIndex += 1
  }

  return {
    index: nextIndex,
    completedStepIds: Array.from(verifiedCompleted),
    skippedStepIds: Array.from(savedSkipped),
    status: record.status === 'paused' ? 'paused' : 'in_progress',
  }
}

/**
 * Pure helper to skip only the current step and advance without terminating
 * the whole mission or marking the skipped step as completed.
 */
export function computeSkipStepTransition(params: {
  steps: MissionStepDefinition[]
  index: number
  completedStepIds: string[]
  skippedStepIds: string[]
}): {
  index: number
  completedStepIds: string[]
  skippedStepIds: string[]
  status: MissionStatus
} {
  const { steps, index } = params
  if (steps.length === 0) {
    return { index: 0, completedStepIds: [], skippedStepIds: [], status: 'completed' }
  }
  const currentStep = steps[index]
  const skipped = new Set(params.skippedStepIds)
  const completed = new Set(params.completedStepIds)
  if (currentStep && !completed.has(currentStep.id)) {
    skipped.add(currentStep.id)
  }
  const nextIndex = index < steps.length - 1 ? index + 1 : index
  const allVisited = steps.every((s) => completed.has(s.id) || skipped.has(s.id))
  return {
    index: nextIndex,
    completedStepIds: Array.from(completed),
    skippedStepIds: Array.from(skipped),
    status: index === steps.length - 1 && allVisited ? 'completed' : 'in_progress',
  }
}

/**
 * Pure helper for advancing in Explore vs Practice mode.
 * Explore marks the viewed step as completed in Explore progress.
 * Practice NEVER marks an unperformed step as completed.
 */
export function computeNextStepTransition(params: {
  mode: LearningMode
  steps: MissionStepDefinition[]
  index: number
  completedStepIds: string[]
  skippedStepIds: string[]
}): {
  index: number
  completedStepIds: string[]
  skippedStepIds: string[]
  status: MissionStatus
} {
  const { mode, steps, index } = params
  if (steps.length === 0) {
    return { index: 0, completedStepIds: [], skippedStepIds: [], status: 'completed' }
  }
  const currentStep = steps[index]
  const completed = new Set(params.completedStepIds)
  const skipped = new Set(params.skippedStepIds)

  if (mode === 'explore' && currentStep) {
    completed.add(currentStep.id)
    skipped.delete(currentStep.id)
  }

  if (index >= steps.length - 1) {
    if (mode === 'explore') {
      return {
        index,
        completedStepIds: Array.from(completed),
        skippedStepIds: Array.from(skipped),
        status: 'completed',
      }
    }
    const allCompleted = steps.every((s) => completed.has(s.id))
    return {
      index,
      completedStepIds: Array.from(completed),
      skippedStepIds: Array.from(skipped),
      status: allCompleted ? 'completed' : 'in_progress',
    }
  }

  return {
    index: index + 1,
    completedStepIds: Array.from(completed),
    skippedStepIds: Array.from(skipped),
    status: 'in_progress',
  }
}
