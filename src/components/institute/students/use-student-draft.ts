'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import type { StudentDraftStep } from '@/lib/constants'
import {
  buildApiPayloadFromFormState,
  createDefaultFormState,
  hasMeaningfulDraftContent,
  mapDraftPayloadToFormState,
  mapFieldToStep,
  validateDraftPayloadClient,
  validateFinalSubmitClient,
  type DraftDocumentItem,
  type FieldErrorMap,
  type RegistrationStepId,
  type StudentRegistrationFormState,
  type SubmittedStudentConfirmation,
} from './registration-types'

export type SaveStatus =
  | 'idle'
  | 'dirty'
  | 'saving'
  | 'saved'
  | 'error'
  | 'conflict'
  | 'offline'

export interface InitialDraftRecord {
  id: string
  companyId: string
  status: string
  currentStep: string
  version: number
  payload: unknown
  updatedAt: string
  updatedBy?: { id: string; name: string; email: string } | null
  convertedStudentId?: string | null
  documents: DraftDocumentItem[]
}

export interface ConflictState {
  message: string
  currentVersion?: number
}

interface SaveResult {
  ok: boolean
  draftId: string | null
  version: number | null
  conflict?: boolean
}

function toApiStep(step: RegistrationStepId): StudentDraftStep {
  return step === 'REVIEW' ? 'DOCUMENTS' : step
}

function toInitialStep(rawStep: string | undefined): RegistrationStepId {
  const validSteps: RegistrationStepId[] = [
    'PERSONAL',
    'CONTACT',
    'EDUCATION',
    'TRAINING',
    'CAREER',
    'SKILLS',
    'DOCUMENTS',
    'REVIEW',
  ]
  return validSteps.includes(rawStep as RegistrationStepId)
    ? (rawStep as RegistrationStepId)
    : 'PERSONAL'
}

export function useStudentDraft(options: {
  defaultCompanyId: string
  defaultRegistrationDate?: string
  initialDraft: InitialDraftRecord | null
}) {
  const { defaultCompanyId, defaultRegistrationDate, initialDraft } = options

  const [draftId, setDraftId] = useState<string | null>(initialDraft?.id ?? null)
  const [version, setVersion] = useState<number | null>(initialDraft?.version ?? null)
  const [currentStep, setCurrentStep] = useState<RegistrationStepId>(
    toInitialStep(initialDraft?.currentStep)
  )
  const [formState, setFormState] = useState<StudentRegistrationFormState>(() =>
    initialDraft
      ? mapDraftPayloadToFormState(initialDraft.payload, initialDraft.companyId)
      : createDefaultFormState(defaultCompanyId, defaultRegistrationDate)
  )
  const [documents, setDocuments] = useState<DraftDocumentItem[]>(
    initialDraft?.documents ?? []
  )
  const [fieldErrors, setFieldErrors] = useState<FieldErrorMap>({})
  const [saveStatus, setSaveStatus] = useState<SaveStatus>(
    initialDraft ? 'saved' : 'idle'
  )
  const [lastSavedAt, setLastSavedAt] = useState<Date | null>(
    initialDraft?.updatedAt ? new Date(initialDraft.updatedAt) : null
  )
  const [saveErrorMessage, setSaveErrorMessage] = useState<string | null>(null)
  const [conflict, setConflict] = useState<ConflictState | null>(null)
  const [isSubmitting, setIsSubmitting] = useState(false)
  const [submitError, setSubmitError] = useState<string | null>(null)
  const [submittedConfirmation, setSubmittedConfirmation] =
    useState<SubmittedStudentConfirmation | null>(null)

  const formStateRef = useRef(formState)
  const currentStepRef = useRef(currentStep)
  const draftIdRef = useRef<string | null>(draftId)
  const versionRef = useRef<number | null>(version)
  const isSubmittingRef = useRef(false)
  const conflictRef = useRef<ConflictState | null>(conflict)

  const revisionRef = useRef(0)
  const savedRevisionRef = useRef(0)
  const debounceTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const saveInFlightRef = useRef<Promise<SaveResult> | null>(null)
  const queuedSaveRef = useRef(false)
  const disposedRef = useRef(false)
  const submittedRef = useRef(Boolean(submittedConfirmation))
  const saveStatusRef = useRef<SaveStatus>(saveStatus)
  const saveErrorMessageRef = useRef<string | null>(saveErrorMessage)
  const executeSaveRef = useRef<
    ((mode: 'auto' | 'manual' | 'ensure') => Promise<SaveResult>) | null
  >(null)

  useEffect(() => {
    submittedRef.current = Boolean(submittedConfirmation)
  }, [submittedConfirmation])

  useEffect(() => {
    saveStatusRef.current = saveStatus
  }, [saveStatus])

  useEffect(() => {
    saveErrorMessageRef.current = saveErrorMessage
  }, [saveErrorMessage])

  const clearDebounce = useCallback(() => {
    if (debounceTimerRef.current) {
      clearTimeout(debounceTimerRef.current)
      debounceTimerRef.current = null
    }
  }, [])

  useEffect(() => {
    disposedRef.current = false
    return () => {
      disposedRef.current = true
      clearDebounce()
      // Fallback keepalive flush for browser Back/PopState when navigating away during debounce
      if (
        !submittedRef.current &&
        !isSubmittingRef.current &&
        !conflictRef.current &&
        revisionRef.current > savedRevisionRef.current
      ) {
        void executeSaveRef.current?.('auto')
      }
    }
  }, [clearDebounce])

  // Track browser online / offline status
  useEffect(() => {
    function handleOffline() {
      setSaveStatus((prev) => (prev === 'conflict' ? prev : 'offline'))
    }
    function handleOnline() {
      setSaveStatus((prev) => {
        if (prev !== 'offline') return prev
        return revisionRef.current > savedRevisionRef.current ? 'dirty' : 'saved'
      })
    }
    window.addEventListener('offline', handleOffline)
    window.addEventListener('online', handleOnline)
    return () => {
      window.removeEventListener('offline', handleOffline)
      window.removeEventListener('online', handleOnline)
    }
  }, [])

  // Warn before unloading tab with unsaved changes
  useEffect(() => {
    const hasUnsaved =
      !submittedConfirmation &&
      (saveStatus === 'dirty' ||
        saveStatus === 'saving' ||
        saveStatus === 'error' ||
        saveStatus === 'offline' ||
        saveStatus === 'conflict')

    if (!hasUnsaved) return

    function onBeforeUnload(e: BeforeUnloadEvent) {
      e.preventDefault()
      e.returnValue = ''
    }
    window.addEventListener('beforeunload', onBeforeUnload)
    return () => window.removeEventListener('beforeunload', onBeforeUnload)
  }, [saveStatus, submittedConfirmation])

  const executeSave = useCallback(
    async (mode: 'auto' | 'manual' | 'ensure'): Promise<SaveResult> => {
      if (isSubmittingRef.current || submittedRef.current) {
        return { ok: false, draftId: draftIdRef.current, version: versionRef.current }
      }
      if (conflictRef.current) {
        return {
          ok: false,
          draftId: draftIdRef.current,
          version: versionRef.current,
          conflict: true,
        }
      }
      if (typeof navigator !== 'undefined' && navigator.onLine === false) {
        if (!disposedRef.current) {
          saveStatusRef.current = 'offline'
          setSaveStatus('offline')
          saveErrorMessageRef.current = 'Offline: changes are kept in memory until you reconnect.'
          setSaveErrorMessage('Offline: changes are kept in memory until you reconnect.')
        }
        return { ok: false, draftId: draftIdRef.current, version: versionRef.current }
      }

      if (saveInFlightRef.current) {
        queuedSaveRef.current = true
        return saveInFlightRef.current
      }

      async function runSingleSave(saveMode: 'auto' | 'manual' | 'ensure'): Promise<SaveResult> {
        const snapshotState = formStateRef.current
        const snapshotStep = currentStepRef.current
        const snapshotRevision = revisionRef.current

        if (saveMode === 'auto' && !draftIdRef.current && !hasMeaningfulDraftContent(snapshotState)) {
          return { ok: true, draftId: null, version: null }
        }

        if (saveMode !== 'ensure') {
          const validation = validateDraftPayloadClient(snapshotState)
          if (!validation.valid) {
            if (!disposedRef.current && saveMode === 'manual') {
              setFieldErrors((prev) => ({ ...prev, ...validation.errors }))
              const firstErrField = Object.keys(validation.errors)[0]
              saveStatusRef.current = 'error'
              setSaveStatus('error')
              const msg = firstErrField
                ? validation.errors[firstErrField]
                : 'Fix highlighted fields before saving.'
              saveErrorMessageRef.current = msg
              setSaveErrorMessage(msg)
            }
            return { ok: false, draftId: draftIdRef.current, version: versionRef.current }
          }
        }

        if (!disposedRef.current) {
          saveStatusRef.current = 'saving'
          setSaveStatus('saving')
          saveErrorMessageRef.current = null
          setSaveErrorMessage(null)
        }

        try {
          const payload = buildApiPayloadFromFormState(snapshotState)
          const activeDraftId = draftIdRef.current
          const activeVersion = versionRef.current
          const requestBody = activeDraftId
            ? JSON.stringify({
                ...(activeVersion !== null ? { expectedVersion: activeVersion } : {}),
                currentStep: toApiStep(snapshotStep),
                data: payload,
              })
            : JSON.stringify({
                companyId: snapshotState.companyId || defaultCompanyId,
                currentStep: toApiStep(snapshotStep),
                data: payload,
              })
          const useKeepalive = disposedRef.current && requestBody.length < 60_000

          const response = activeDraftId
            ? await fetch(`/api/student-drafts/${encodeURIComponent(activeDraftId)}`, {
                method: 'PATCH',
                headers: { 'Content-Type': 'application/json' },
                body: requestBody,
                keepalive: useKeepalive,
              })
            : await fetch('/api/student-drafts', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: requestBody,
                keepalive: useKeepalive,
              })

          const json = await response.json().catch(() => ({}))

          if (!response.ok) {
            if (response.status === 409) {
              if (json.field === 'code') {
                const codeMsg = json.error || 'Student ID is already in use'
                if (!disposedRef.current) {
                  setFieldErrors((prev) => ({
                    ...prev,
                    code: codeMsg,
                  }))
                  saveStatusRef.current = 'error'
                  setSaveStatus('error')
                  saveErrorMessageRef.current = codeMsg
                  setSaveErrorMessage(codeMsg)
                }
                return { ok: false, draftId: activeDraftId, version: activeVersion }
              }

              const conflictMsg =
                json.error ||
                'Another user updated this registration draft. Reload latest version or review changes.'
              const nextConflict: ConflictState = {
                message: conflictMsg,
                currentVersion:
                  typeof json.currentVersion === 'number' ? json.currentVersion : undefined,
              }
              conflictRef.current = nextConflict
              if (!disposedRef.current) {
                setConflict(nextConflict)
                saveStatusRef.current = 'conflict'
                setSaveStatus('conflict')
                saveErrorMessageRef.current = conflictMsg
                setSaveErrorMessage(conflictMsg)
              }
              return {
                ok: false,
                draftId: activeDraftId,
                version: activeVersion,
                conflict: true,
              }
            }

            if (!disposedRef.current && json.field && typeof json.field === 'string') {
              setFieldErrors((prev) => ({
                ...prev,
                [json.field]: json.error || 'Invalid value',
              }))
            }
            const errMsg = json.error || 'Could not save draft'
            if (!disposedRef.current) {
              saveStatusRef.current = 'error'
              setSaveStatus('error')
              saveErrorMessageRef.current = errMsg
              setSaveErrorMessage(errMsg)
            }
            return { ok: false, draftId: activeDraftId, version: activeVersion }
          }

          const saved = json.data as {
            id: string
            version: number
            updatedAt?: string
          }

          const wasNew = !draftIdRef.current
          draftIdRef.current = saved.id
          versionRef.current = saved.version
          savedRevisionRef.current = Math.max(savedRevisionRef.current, snapshotRevision)

          if (!disposedRef.current) {
            setDraftId(saved.id)
            setVersion(saved.version)
            setLastSavedAt(saved.updatedAt ? new Date(saved.updatedAt) : new Date())
            if (wasNew && typeof window !== 'undefined') {
              window.history.replaceState(null, '', `/institute/students/drafts/${saved.id}`)
            }
            const nextStatus: SaveStatus =
              revisionRef.current === snapshotRevision ? 'saved' : 'dirty'
            saveStatusRef.current = nextStatus
            setSaveStatus(nextStatus)
          }

          return { ok: true, draftId: saved.id, version: saved.version }
        } catch {
          const errMsg = 'Network error while saving draft. Retry when ready.'
          if (!disposedRef.current) {
            const nextStatus: SaveStatus =
              typeof navigator !== 'undefined' && navigator.onLine === false ? 'offline' : 'error'
            saveStatusRef.current = nextStatus
            setSaveStatus(nextStatus)
            saveErrorMessageRef.current = errMsg
            setSaveErrorMessage(errMsg)
          }
          return { ok: false, draftId: draftIdRef.current, version: versionRef.current }
        }
      }

      const run = (async (): Promise<SaveResult> => {
        try {
          let result = await runSingleSave(mode)
          while (
            queuedSaveRef.current &&
            !isSubmittingRef.current &&
            !conflictRef.current &&
            result.ok &&
            revisionRef.current > savedRevisionRef.current
          ) {
            queuedSaveRef.current = false
            result = await runSingleSave('auto')
          }
          return result
        } finally {
          queuedSaveRef.current = false
          saveInFlightRef.current = null
        }
      })()

      saveInFlightRef.current = run
      return run
    },
    [defaultCompanyId, submittedConfirmation]
  )

  useEffect(() => {
    executeSaveRef.current = executeSave
  }, [executeSave])

  const scheduleAutosave = useCallback(() => {
    clearDebounce()
    if (isSubmittingRef.current || conflictRef.current || submittedConfirmation) return
    debounceTimerRef.current = setTimeout(() => {
      void executeSave('auto')
    }, 1200)
  }, [clearDebounce, executeSave, submittedConfirmation])

  const updateFormState = useCallback(
    (
      updater:
        | StudentRegistrationFormState
        | ((prev: StudentRegistrationFormState) => StudentRegistrationFormState),
      opts: { clearFieldErrors?: string[]; skipAutosave?: boolean } = {}
    ) => {
      setFormState((prev) => {
        const next = typeof updater === 'function' ? updater(prev) : updater
        formStateRef.current = next
        return next
      })
      if (opts.clearFieldErrors && opts.clearFieldErrors.length > 0) {
        setFieldErrors((prev) => {
          const copy = { ...prev }
          let changed = false
          for (const key of opts.clearFieldErrors!) {
            if (key in copy) {
              delete copy[key]
              changed = true
            }
          }
          return changed ? copy : prev
        })
      }
      revisionRef.current += 1
      if (!conflictRef.current) {
        setSaveStatus((prev) => (prev === 'saving' ? prev : 'dirty'))
      }
      setSubmitError(null)
      if (!opts.skipAutosave) {
        scheduleAutosave()
      }
    },
    [scheduleAutosave]
  )

  const setFieldError = useCallback((field: string, message: string | null) => {
    setFieldErrors((prev) => {
      if (!message) {
        if (!(field in prev)) return prev
        const next = { ...prev }
        delete next[field]
        return next
      }
      return { ...prev, [field]: message }
    })
  }, [])

  const hasPendingNavigationWork = useCallback(() => {
    if (submittedRef.current) return false
    if (isSubmittingRef.current) return true
    if (saveInFlightRef.current !== null) return true
    if (conflictRef.current !== null) return true
    if (
      saveStatusRef.current === 'error' ||
      saveStatusRef.current === 'offline' ||
      saveStatusRef.current === 'conflict'
    ) {
      return revisionRef.current > savedRevisionRef.current || Boolean(saveErrorMessageRef.current)
    }
    return (
      revisionRef.current > savedRevisionRef.current &&
      (Boolean(draftIdRef.current) || hasMeaningfulDraftContent(formStateRef.current))
    )
  }, [])

  const flushPendingSaveBeforeNavigate = useCallback(async (): Promise<{
    ok: boolean
    error?: string
  }> => {
    clearDebounce()
    if (submittedRef.current) return { ok: true }
    if (isSubmittingRef.current) {
      return { ok: false, error: 'Registration submission is currently in progress.' }
    }
    if (conflictRef.current) {
      return { ok: false, error: conflictRef.current.message }
    }

    if (saveInFlightRef.current) {
      const inFlightResult = await saveInFlightRef.current
      if (!inFlightResult.ok) {
        return {
          ok: false,
          error:
            saveErrorMessageRef.current ||
            'Could not save draft changes before leaving.',
        }
      }
    }

    for (let pass = 0; pass < 3; pass += 1) {
      const needsSave =
        revisionRef.current > savedRevisionRef.current &&
        (Boolean(draftIdRef.current) || hasMeaningfulDraftContent(formStateRef.current))
      if (!needsSave) break

      const res = await executeSave('manual')
      if (!res.ok) {
        return {
          ok: false,
          error:
            saveErrorMessageRef.current ||
            'Could not save draft changes before leaving.',
        }
      }
    }

    if (revisionRef.current > savedRevisionRef.current && hasMeaningfulDraftContent(formStateRef.current)) {
      return {
        ok: false,
        error: saveErrorMessageRef.current || 'Draft has unsaved changes that could not be persisted.',
      }
    }
    if (
      saveStatusRef.current === 'error' ||
      saveStatusRef.current === 'offline' ||
      saveStatusRef.current === 'conflict'
    ) {
      return {
        ok: false,
        error: saveErrorMessageRef.current || 'Draft changes have not been saved yet.',
      }
    }

    return { ok: true }
  }, [clearDebounce, executeSave])

  const saveDraftNow = useCallback(async () => {
    clearDebounce()
    return executeSave('manual')
  }, [clearDebounce, executeSave])

  const ensureDraftPersisted = useCallback(async (): Promise<string | null> => {
    if (draftIdRef.current) return draftIdRef.current
    clearDebounce()
    const res = await executeSave('ensure')
    return res.ok ? res.draftId : null
  }, [clearDebounce, executeSave])

  const navigateToStep = useCallback(
    (targetStep: RegistrationStepId) => {
      currentStepRef.current = targetStep
      setCurrentStep(targetStep)
      if (
        (draftIdRef.current || hasMeaningfulDraftContent(formStateRef.current)) &&
        revisionRef.current > savedRevisionRef.current &&
        !conflictRef.current
      ) {
        clearDebounce()
        void executeSave('auto')
      }
    },
    [clearDebounce, executeSave]
  )

  const reloadLatestDraft = useCallback(async () => {
    const activeId = draftIdRef.current
    if (!activeId) return
    clearDebounce()
    try {
      const res = await fetch(`/api/student-drafts/${encodeURIComponent(activeId)}`, {
        cache: 'no-store',
      })
      if (disposedRef.current) return
      const json = await res.json().catch(() => ({}))
      if (!res.ok) {
        setSaveErrorMessage(json.error || 'Could not reload draft')
        return
      }
      const d = json.data as InitialDraftRecord
      const mapped = mapDraftPayloadToFormState(d.payload, d.companyId)
      formStateRef.current = mapped
      setFormState(mapped)
      versionRef.current = d.version
      setVersion(d.version)
      setDocuments(Array.isArray(d.documents) ? d.documents : [])
      setConflict(null)
      conflictRef.current = null
      setFieldErrors({})
      saveErrorMessageRef.current = null
      setSaveErrorMessage(null)
      savedRevisionRef.current = revisionRef.current
      saveStatusRef.current = 'saved'
      setSaveStatus('saved')
      setLastSavedAt(d.updatedAt ? new Date(d.updatedAt) : new Date())
    } catch {
      if (!disposedRef.current) {
        setSaveErrorMessage('Network error while reloading draft.')
      }
    }
  }, [clearDebounce])

  const submitRegistration = useCallback(async (): Promise<{
    ok: boolean
    firstInvalidStep?: RegistrationStepId
    firstInvalidField?: string
  }> => {
    if (isSubmittingRef.current || submittedConfirmation) {
      return { ok: false }
    }

    const clientCheck = validateFinalSubmitClient(formStateRef.current)
    if (!clientCheck.valid) {
      setFieldErrors(clientCheck.errors)
      setSubmitError('Please fix the highlighted required fields before submitting.')
      if (clientCheck.firstStep) {
        currentStepRef.current = clientCheck.firstStep
        setCurrentStep(clientCheck.firstStep)
      }
      return {
        ok: false,
        firstInvalidStep: clientCheck.firstStep ?? 'PERSONAL',
        firstInvalidField: clientCheck.firstField ?? undefined,
      }
    }

    isSubmittingRef.current = true
    setIsSubmitting(true)
    setSubmitError(null)
    clearDebounce()

    try {
      // Wait for any in-flight autosave to settle so expectedVersion matches cleanly.
      if (saveInFlightRef.current) {
        await saveInFlightRef.current
      }

      let activeDraftId = draftIdRef.current
      let activeVersion = versionRef.current

      if (!activeDraftId) {
        const created = await fetch('/api/student-drafts', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            companyId: formStateRef.current.companyId || defaultCompanyId,
            currentStep: 'DOCUMENTS',
            data: buildApiPayloadFromFormState(formStateRef.current),
          }),
        })
        const createdJson = await created.json().catch(() => ({}))
        if (!created.ok) {
          if (created.status === 409 && createdJson.field === 'code') {
            setFieldErrors((prev) => ({
              ...prev,
              code: createdJson.error || 'Student ID already exists',
            }))
            currentStepRef.current = 'PERSONAL'
            setCurrentStep('PERSONAL')
            setSubmitError(createdJson.error || 'Student ID already exists')
            return {
              ok: false,
              firstInvalidStep: 'PERSONAL',
              firstInvalidField: 'code',
            }
          }
          setSubmitError(createdJson.error || 'Could not prepare registration draft')
          return { ok: false }
        }
        activeDraftId = createdJson.data.id as string
        activeVersion = createdJson.data.version as number
        draftIdRef.current = activeDraftId
        versionRef.current = activeVersion
        setDraftId(activeDraftId)
        setVersion(activeVersion)
        if (typeof window !== 'undefined' && !disposedRef.current) {
          window.history.replaceState(null, '', `/institute/students/drafts/${activeDraftId}`)
        }
      }

      const payload = buildApiPayloadFromFormState(formStateRef.current)
      const submitRes = await fetch(
        `/api/student-drafts/${encodeURIComponent(activeDraftId)}/submit`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            ...(activeVersion !== null ? { expectedVersion: activeVersion } : {}),
            data: payload,
          }),
        }
      )

      const submitJson = await submitRes.json().catch(() => ({}))
      if (!submitRes.ok) {
        if (submitRes.status === 409) {
          if (submitJson.field === 'code') {
            const msg = submitJson.error || 'Student ID already exists'
            setFieldErrors((prev) => ({ ...prev, code: msg }))
            setSubmitError(msg)
            currentStepRef.current = 'PERSONAL'
            setCurrentStep('PERSONAL')
            return {
              ok: false,
              firstInvalidStep: 'PERSONAL',
              firstInvalidField: 'code',
            }
          }
          if (submitJson.code === 'ALREADY_SUBMITTED') {
            setSubmitError('This registration draft has already been submitted.')
            return { ok: false }
          }
          const conflictMsg =
            submitJson.error ||
            'Draft was modified by another session. Reload the latest draft before submitting.'
          const nextConflict: ConflictState = {
            message: conflictMsg,
            currentVersion:
              typeof submitJson.currentVersion === 'number'
                ? submitJson.currentVersion
                : undefined,
          }
          conflictRef.current = nextConflict
          setConflict(nextConflict)
          setSaveStatus('conflict')
          setSubmitError(conflictMsg)
          return { ok: false }
        }

        if (Array.isArray(submitJson.issues) && submitJson.issues.length > 0) {
          const nextErrors: FieldErrorMap = {}
          let firstField: string | undefined
          for (const issue of submitJson.issues as Array<{ field: string; message: string }>) {
            if (!firstField) firstField = issue.field
            if (!nextErrors[issue.field]) nextErrors[issue.field] = issue.message
          }
          setFieldErrors(nextErrors)
          const step = firstField ? mapFieldToStep(firstField) : 'PERSONAL'
          currentStepRef.current = step
          setCurrentStep(step)
          setSubmitError(submitJson.error || 'Please review the highlighted fields.')
          return { ok: false, firstInvalidStep: step, firstInvalidField: firstField }
        }

        setSubmitError(submitJson.error || 'Failed to register student')
        return { ok: false }
      }

      const studentData = submitJson.data?.student as {
        id: string
        code: string
        name: string
        phone: string | null
        email: string | null
        status: string
        resumeAvailability?: { hasResume?: boolean }
      }

      submittedRef.current = true
      setSubmittedConfirmation({
        draftId: activeDraftId,
        student: {
          id: studentData.id,
          code: studentData.code,
          name: studentData.name,
          phone: studentData.phone,
          email: studentData.email,
          status: studentData.status,
          hasResume: Boolean(studentData.resumeAvailability?.hasResume),
        },
      })
      savedRevisionRef.current = revisionRef.current
      saveStatusRef.current = 'saved'
      setSaveStatus('saved')
      return { ok: true }
    } catch {
      setSubmitError('Network error while submitting registration. Your draft is preserved.')
      return { ok: false }
    } finally {
      isSubmittingRef.current = false
      setIsSubmitting(false)
    }
  }, [clearDebounce, defaultCompanyId, submittedConfirmation])

  const resetForNewStudent = useCallback(() => {
    clearDebounce()
    const fresh = createDefaultFormState(defaultCompanyId, defaultRegistrationDate)
    formStateRef.current = fresh
    setFormState(fresh)
    draftIdRef.current = null
    setDraftId(null)
    versionRef.current = null
    setVersion(null)
    setDocuments([])
    setFieldErrors({})
    setConflict(null)
    conflictRef.current = null
    setSaveStatus('idle')
    setLastSavedAt(null)
    setSaveErrorMessage(null)
    setSubmitError(null)
    setSubmittedConfirmation(null)
    revisionRef.current = 0
    savedRevisionRef.current = 0
    currentStepRef.current = 'PERSONAL'
    setCurrentStep('PERSONAL')
    if (typeof window !== 'undefined') {
      window.history.replaceState(null, '', '/institute/students/new')
    }
  }, [clearDebounce, defaultCompanyId, defaultRegistrationDate])

  return {
    draftId,
    version,
    currentStep,
    formState,
    documents,
    setDocuments,
    fieldErrors,
    setFieldError,
    setFieldErrors,
    saveStatus,
    lastSavedAt,
    saveErrorMessage,
    conflict,
    isSubmitting,
    submitError,
    submittedConfirmation,
    updateFormState,
    navigateToStep,
    saveDraftNow,
    ensureDraftPersisted,
    hasPendingNavigationWork,
    flushPendingSaveBeforeNavigate,
    reloadLatestDraft,
    submitRegistration,
    resetForNewStudent,
  }
}
