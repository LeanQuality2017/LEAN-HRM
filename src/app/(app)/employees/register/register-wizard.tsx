'use client'

import { useCallback, useEffect, useMemo, useRef, useState, type ChangeEvent } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import {
  AlertCircle,
  Check,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  ImagePlus,
  Loader2,
  Plus,
  RefreshCw,
  Save,
  Trash2,
  UserCheck,
} from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { toast } from '@/hooks/use-toast'
import {
  EMPLOYEE_BLOOD_GROUPS,
  EMPLOYEE_GENDER_LABELS,
  EMPLOYEE_GENDERS,
  EMPLOYEE_MARITAL_STATUS_LABELS,
  EMPLOYEE_MARITAL_STATUSES,
  fmtDate,
} from '@/lib/constants'
import {
  calculateAge,
  copyAddress,
  getInitials,
  getMissingRequiredFields,
  REGISTRATION_STEPS,
  type EmergencyContactInput,
  type EmployeeAddress,
  type EmployeeRegistrationPayload,
} from '@/lib/employees/registration'

export interface CompanyOption {
  id: string
  code: string
  name: string
}

export interface OpenDraftSummary {
  id: string
  currentStep: number
  reservedCode: string | null
  displayName: string | null
  officialEmail: string | null
  version: number
  updatedAt: string
}

export interface ResumeDraftData {
  id: string
  currentStep: number
  payload: EmployeeRegistrationPayload
  version: number
  hasPhoto: boolean
  updatedAt: string
}

type SaveState = 'idle' | 'dirty' | 'saving' | 'saved' | 'error' | 'conflict'

const EMPTY_ADDRESS: EmployeeAddress = {
  line1: '',
  line2: '',
  city: '',
  district: '',
  state: '',
  postalCode: '',
  country: 'India',
}

function normalizeInitialPayload(
  raw: EmployeeRegistrationPayload | undefined,
  defaultCompanyId: string
): EmployeeRegistrationPayload {
  const perm = { ...EMPTY_ADDRESS, ...(raw?.permanentAddress ?? {}) }
  const same = Boolean(raw?.sameAsPermanent)
  const curr = same ? copyAddress(perm) : { ...EMPTY_ADDRESS, ...(raw?.currentAddress ?? {}) }
  const contacts =
    raw?.emergencyContacts && raw.emergencyContacts.length > 0
      ? raw.emergencyContacts.map((c) => ({
          name: c.name ?? '',
          relationship: c.relationship ?? '',
          mobile: c.mobile ?? '',
        }))
      : [{ name: '', relationship: '', mobile: '' }]

  return {
    employeeCode: raw?.employeeCode ?? '',
    firstName: raw?.firstName ?? '',
    middleName: raw?.middleName ?? '',
    lastName: raw?.lastName ?? '',
    preferredName: raw?.preferredName ?? '',
    dateOfBirth: raw?.dateOfBirth ?? '',
    gender: raw?.gender ?? '',
    maritalStatus: raw?.maritalStatus ?? '',
    bloodGroup: raw?.bloodGroup ?? '',
    primaryCompanyId: raw?.primaryCompanyId || defaultCompanyId,
    companyIds: raw?.companyIds ?? (defaultCompanyId ? [defaultCompanyId] : []),
    officialEmail: raw?.officialEmail ?? '',
    primaryMobile: raw?.primaryMobile ?? '',
    personalEmail: raw?.personalEmail ?? '',
    alternateMobile: raw?.alternateMobile ?? '',
    permanentAddress: perm,
    currentAddress: curr,
    sameAsPermanent: same,
    emergencyContacts: contacts,
  }
}

export function RegisterEmployeeWizard({
  companies,
  openDrafts: initialOpenDrafts,
  initialDraft,
}: {
  companies: CompanyOption[]
  openDrafts: OpenDraftSummary[]
  initialDraft: ResumeDraftData | null
}) {
  const router = useRouter()
  const defaultCompanyId = companies[0]?.id ?? ''

  const [draftId, setDraftId] = useState<string | null>(initialDraft?.id ?? null)
  const [version, setVersion] = useState<number>(initialDraft?.version ?? 0)
  const [step, setStep] = useState<number>(
    Math.min(5, Math.max(1, initialDraft?.currentStep ?? 1))
  )
  const [form, setForm] = useState<EmployeeRegistrationPayload>(() =>
    normalizeInitialPayload(initialDraft?.payload, defaultCompanyId)
  )
  const [hasPhoto, setHasPhoto] = useState<boolean>(initialDraft?.hasPhoto ?? false)
  const [photoCacheKey, setPhotoCacheKey] = useState<number>(0)
  const [photoBusy, setPhotoBusy] = useState<boolean>(false)

  const [saveState, setSaveState] = useState<SaveState>(initialDraft ? 'saved' : 'idle')
  const [saveError, setSaveError] = useState<string | null>(null)
  const [lastSavedAt, setLastSavedAt] = useState<string | null>(initialDraft?.updatedAt ?? null)
  const [openDrafts, setOpenDrafts] = useState<OpenDraftSummary[]>(initialOpenDrafts)

  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({})
  const [formError, setFormError] = useState<string | null>(null)
  const [submitting, setSubmitting] = useState<boolean>(false)
  const [draftLoading, setDraftLoading] = useState<boolean>(false)
  const [draftLoadError, setDraftLoadError] = useState<string | null>(null)
  const [pendingDraftId, setPendingDraftId] = useState<string | null>(null)
  const [completed, setCompleted] = useState<{
    employeeId: string
    employeeCode: string
    displayName: string
  } | null>(null)

  const saveInFlightRef = useRef<Promise<{ id: string; version: number } | null> | null>(null)
  const draftSessionRef = useRef(0)
  const draftLoadingRef = useRef(false)
  const draftLoadBlockedRef = useRef(false)
  const pendingDraftIdRef = useRef<string | null>(null)
  const latestFormRef = useRef(form)
  const latestStepRef = useRef(step)
  const draftIdRef = useRef(draftId)
  const versionRef = useRef(version)
  const dirtySeqRef = useRef(0)
  const savedSeqRef = useRef(0)
  const autosaveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const conflictRef = useRef(false)
  const fileInputRef = useRef<HTMLInputElement | null>(null)
  const persistDraftRef = useRef<((opts?: { manual?: boolean }) => Promise<{ id: string; version: number } | null>) | null>(null)

  useEffect(() => {
    latestFormRef.current = form
    latestStepRef.current = step
    draftIdRef.current = draftId
    versionRef.current = version
  }, [form, step, draftId, version])

  const draftLoadBlocked = draftLoading || draftLoadError !== null
  const derivedAge = useMemo(() => calculateAge(form.dateOfBirth), [form.dateOfBirth])
  const missingFields = useMemo(() => getMissingRequiredFields(form), [form])
  const initials = useMemo(
    () => getInitials(form.firstName, form.lastName, form.employeeCode),
    [form.firstName, form.lastName, form.employeeCode]
  )

  const hasUnsavedDraftChanges = useCallback(() => {
    return (
      !completed &&
      (draftLoading ||
        draftLoadError !== null ||
        saveState === 'dirty' ||
        saveState === 'saving' ||
        saveState === 'error' ||
        saveState === 'conflict' ||
        conflictRef.current ||
        dirtySeqRef.current > savedSeqRef.current ||
        saveInFlightRef.current !== null)
    )
  }, [completed, draftLoadError, draftLoading, saveState])

  // Warn before accidental navigation/unload when dirty, saving or conflicted
  useEffect(() => {
    function handleBeforeUnload(e: BeforeUnloadEvent) {
      if (hasUnsavedDraftChanges()) {
        e.preventDefault()
        e.returnValue = ''
      }
    }
    window.addEventListener('beforeunload', handleBeforeUnload)
    return () => window.removeEventListener('beforeunload', handleBeforeUnload)
  }, [hasUnsavedDraftChanges])

  // Warn before internal app-link navigation when unsaved changes exist
  useEffect(() => {
    if (completed) return
    function handleInternalLinkClick(e: MouseEvent) {
      if (
        e.defaultPrevented ||
        e.button !== 0 ||
        e.metaKey ||
        e.ctrlKey ||
        e.shiftKey ||
        e.altKey
      ) {
        return
      }
      const target = e.target
      if (!(target instanceof Element)) return
      const anchor = target.closest('a[href]')
      if (!(anchor instanceof HTMLAnchorElement)) return
      if (anchor.target === '_blank' || anchor.hasAttribute('download')) return
      const href = anchor.getAttribute('href')
      if (
        !href ||
        href.startsWith('#') ||
        href.startsWith('javascript:') ||
        href.startsWith('mailto:') ||
        href.startsWith('tel:')
      ) {
        return
      }
      let url: URL
      try {
        url = new URL(anchor.href, window.location.href)
      } catch {
        return
      }
      if (url.origin !== window.location.origin) return
      if (url.pathname === window.location.pathname && url.search === window.location.search) return
      if (!hasUnsavedDraftChanges()) return
      if (!window.confirm('You have unsaved changes. Leave this page and discard unsaved edits?')) {
        e.preventDefault()
        e.stopPropagation()
      }
    }
    document.addEventListener('click', handleInternalLinkClick, true)
    return () => document.removeEventListener('click', handleInternalLinkClick, true)
  }, [completed, hasUnsavedDraftChanges])

  // Clear pending timer on unmount
  useEffect(() => {
    return () => {
      if (autosaveTimerRef.current) clearTimeout(autosaveTimerRef.current)
    }
  }, [])

  const persistDraft = useCallback(
    async (opts?: { manual?: boolean }): Promise<{ id: string; version: number } | null> => {
      if (draftLoadBlockedRef.current || conflictRef.current) return null

      if (autosaveTimerRef.current) {
        clearTimeout(autosaveTimerRef.current)
        autosaveTimerRef.current = null
      }

      // Serialize in-flight saves so stale requests cannot race ahead of newer ones
      if (saveInFlightRef.current) {
        return saveInFlightRef.current
      }

      const sessionAtStart = draftSessionRef.current
      const seqAtStart = dirtySeqRef.current
      const payloadSnapshot = latestFormRef.current
      const stepSnapshot = latestStepRef.current
      const currentDraftId = draftIdRef.current
      const expectedVersion = versionRef.current

      const runner: Promise<{ id: string; version: number } | null> = (async (): Promise<{
        id: string
        version: number
      } | null> => {
        setSaveState('saving')
        setSaveError(null)
        try {
          let res: Response
          if (!currentDraftId) {
            res = await fetch('/api/employee-drafts', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                currentStep: stepSnapshot,
                data: payloadSnapshot,
              }),
            })
          } else {
            res = await fetch(`/api/employee-drafts/${currentDraftId}`, {
              method: 'PATCH',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                currentStep: stepSnapshot,
                expectedVersion,
                data: payloadSnapshot,
              }),
            })
          }

          const json = (await res.json().catch(() => ({}))) as {
            error?: string
            code?: string
            data?: { id: string; version: number; updatedAt: string }
          }

          if (draftSessionRef.current !== sessionAtStart) return null

          if (res.status === 409) {
            conflictRef.current = true
            setSaveState('conflict')
            setSaveError(
              json.error || 'Draft was updated in another session. Reload latest before saving.'
            )
            return null
          }

          if (!res.ok || !json.data) {
            setSaveState('error')
            setSaveError(json.error || 'Failed to save draft.')
            return null
          }

          const nextId = json.data.id
          const nextVer = json.data.version
          draftIdRef.current = nextId
          versionRef.current = nextVer
          setDraftId(nextId)
          setVersion(nextVer)
          setLastSavedAt(json.data.updatedAt)
          savedSeqRef.current = seqAtStart

          if (!currentDraftId && typeof window !== 'undefined') {
            window.history.replaceState(null, '', `/employees/register?draftId=${encodeURIComponent(nextId)}`)
          }

          // Update local open drafts summary
          setOpenDrafts((prev) => {
            const summary: OpenDraftSummary = {
              id: nextId,
              currentStep: stepSnapshot,
              reservedCode: payloadSnapshot.employeeCode?.trim().toUpperCase() || null,
              displayName:
                [payloadSnapshot.firstName, payloadSnapshot.middleName, payloadSnapshot.lastName]
                  .map((s) => (s ?? '').trim())
                  .filter(Boolean)
                  .join(' ') || null,
              officialEmail: payloadSnapshot.officialEmail?.trim().toLowerCase() || null,
              version: nextVer,
              updatedAt: json.data?.updatedAt || new Date().toISOString(),
            }
            const rest = prev.filter((d) => d.id !== nextId)
            return [summary, ...rest]
          })

          if (dirtySeqRef.current > seqAtStart) {
            setSaveState('dirty')
          } else {
            setSaveState('saved')
          }
          if (opts?.manual) {
            toast({ title: 'Draft saved' })
          }
          return { id: nextId, version: nextVer }
        } catch {
          if (draftSessionRef.current !== sessionAtStart) return null
          setSaveState('error')
          setSaveError('Network error while saving draft.')
          return null
        }
      })()

      saveInFlightRef.current = runner
      let result: { id: string; version: number } | null = null
      try {
        result = await runner
      } finally {
        if (saveInFlightRef.current === runner) {
          saveInFlightRef.current = null
        }
      }
      if (draftSessionRef.current !== sessionAtStart) return null

      // If user kept typing while save was in flight, schedule one follow-up save
      if (result && dirtySeqRef.current > savedSeqRef.current && !conflictRef.current) {
        if (autosaveTimerRef.current) clearTimeout(autosaveTimerRef.current)
        autosaveTimerRef.current = setTimeout(() => {
          void persistDraftRef.current?.()
        }, 600)
      }
      return result
    },
    []
  )

  useEffect(() => {
    persistDraftRef.current = persistDraft
  }, [persistDraft])

  function cancelPendingAutosave() {
    if (autosaveTimerRef.current) {
      clearTimeout(autosaveTimerRef.current)
      autosaveTimerRef.current = null
    }
  }

  function clearDraftLoadState() {
    draftLoadingRef.current = false
    draftLoadBlockedRef.current = false
    pendingDraftIdRef.current = null
    setDraftLoading(false)
    setDraftLoadError(null)
    setPendingDraftId(null)
  }

  function invalidateDraftRequests(): number {
    draftSessionRef.current += 1
    cancelPendingAutosave()
    saveInFlightRef.current = null
    setPhotoBusy(false)
    clearDraftLoadState()
    return draftSessionRef.current
  }

  function applyLoadedDraft(data: ResumeDraftData) {
    const normalized = normalizeInitialPayload(data.payload, defaultCompanyId)
    const nextStep = Math.min(5, Math.max(1, data.currentStep))
    clearDraftLoadState()
    conflictRef.current = false
    draftIdRef.current = data.id
    versionRef.current = data.version
    latestFormRef.current = normalized
    latestStepRef.current = nextStep
    dirtySeqRef.current = 0
    savedSeqRef.current = 0
    setDraftId(data.id)
    setVersion(data.version)
    setStep(nextStep)
    setForm(normalized)
    setHasPhoto(data.hasPhoto)
    setPhotoCacheKey((k) => k + 1)
    setLastSavedAt(data.updatedAt)
    setSaveState('saved')
    setSaveError(null)
    setFieldErrors({})
    setFormError(null)
    setCompleted(null)
  }

  const scheduleAutosave = useCallback(() => {
    if (draftLoadBlockedRef.current) return
    dirtySeqRef.current += 1
    if (conflictRef.current) return
    setSaveState('dirty')
    if (autosaveTimerRef.current) clearTimeout(autosaveTimerRef.current)
    autosaveTimerRef.current = setTimeout(() => {
      void persistDraft()
    }, 1000)
  }, [persistDraft])

  function updateField<K extends keyof EmployeeRegistrationPayload>(
    key: K,
    value: EmployeeRegistrationPayload[K]
  ) {
    if (draftLoadBlockedRef.current) return
    setForm((prev) => ({ ...prev, [key]: value }))
    setFieldErrors((prev) => {
      if (!prev[key]) return prev
      const next = { ...prev }
      delete next[key]
      return next
    })
    scheduleAutosave()
  }

  function updateAddress(kind: 'permanentAddress' | 'currentAddress', key: keyof EmployeeAddress, value: string) {
    if (draftLoadBlockedRef.current) return
    setForm((prev) => {
      const nextAddr = { ...(prev[kind] ?? EMPTY_ADDRESS), [key]: value }
      if (kind === 'permanentAddress' && prev.sameAsPermanent) {
        return {
          ...prev,
          permanentAddress: nextAddr,
          currentAddress: copyAddress(nextAddr),
        }
      }
      return { ...prev, [kind]: nextAddr }
    })
    const errKey = `${kind}.${key}`
    setFieldErrors((prev) => {
      if (!prev[errKey]) return prev
      const next = { ...prev }
      delete next[errKey]
      return next
    })
    scheduleAutosave()
  }

  function toggleSameAsPermanent(checked: boolean) {
    if (draftLoadBlockedRef.current) return
    setForm((prev) => ({
      ...prev,
      sameAsPermanent: checked,
      currentAddress: checked ? copyAddress(prev.permanentAddress) : copyAddress(prev.currentAddress),
    }))
    setFieldErrors((prev) => {
      const next = { ...prev }
      for (const k of Object.keys(next)) {
        if (k.startsWith('currentAddress.')) delete next[k]
      }
      return next
    })
    scheduleAutosave()
  }

  function updateEmergencyContact(index: number, key: keyof EmergencyContactInput, value: string) {
    if (draftLoadBlockedRef.current) return
    setForm((prev) => {
      const list = [...(prev.emergencyContacts ?? [])]
      list[index] = { ...(list[index] ?? {}), [key]: value }
      return { ...prev, emergencyContacts: list }
    })
    setFieldErrors((prev) => {
      const next = { ...prev }
      delete next[`emergencyContacts.${index}.${key}`]
      delete next.emergencyContacts
      return next
    })
    scheduleAutosave()
  }

  function addEmergencyContact() {
    if (draftLoadBlockedRef.current) return
    setForm((prev) => {
      const list = [...(prev.emergencyContacts ?? [])]
      if (list.length >= 5) return prev
      return { ...prev, emergencyContacts: [...list, { name: '', relationship: '', mobile: '' }] }
    })
    scheduleAutosave()
  }

  function removeEmergencyContact(index: number) {
    if (draftLoadBlockedRef.current) return
    setForm((prev) => {
      const list = [...(prev.emergencyContacts ?? [])]
      if (list.length <= 1) return prev
      list.splice(index, 1)
      return { ...prev, emergencyContacts: list }
    })
    scheduleAutosave()
  }

  function toggleAdditionalCompany(companyId: string, checked: boolean) {
    if (draftLoadBlockedRef.current) return
    setForm((prev) => {
      const current = new Set(prev.companyIds ?? [])
      if (checked) current.add(companyId)
      else if (companyId !== prev.primaryCompanyId) current.delete(companyId)
      return { ...prev, companyIds: Array.from(current) }
    })
    scheduleAutosave()
  }

  function changePrimaryCompany(companyId: string) {
    if (draftLoadBlockedRef.current) return
    setForm((prev) => {
      const current = new Set(prev.companyIds ?? [])
      current.add(companyId)
      return { ...prev, primaryCompanyId: companyId, companyIds: Array.from(current) }
    })
    scheduleAutosave()
  }

  async function handlePhotoChange(e: ChangeEvent<HTMLInputElement>) {
    if (draftLoadBlockedRef.current) return
    const file = e.target.files?.[0]
    e.target.value = ''
    if (!file) return

    setFormError(null)
    if (file.size > 2 * 1024 * 1024) {
      setFormError('Profile photo must be 2 MB or smaller.')
      return
    }

    setPhotoBusy(true)
    const sessionAtStart = draftSessionRef.current
    try {
      let targetDraftId = draftIdRef.current
      let targetVersion = versionRef.current
      if (!targetDraftId || dirtySeqRef.current > savedSeqRef.current || saveInFlightRef.current) {
        const saved = await persistDraft()
        if (draftSessionRef.current !== sessionAtStart) return
        if (!saved) {
          setFormError(
            conflictRef.current
              ? 'Draft was updated in another session. Reload latest before uploading photo.'
              : 'Could not save draft before uploading photo.'
          )
          return
        }
        targetDraftId = saved.id
        targetVersion = saved.version
      }

      const fd = new FormData()
      fd.append('file', file)
      fd.append('expectedVersion', String(targetVersion))
      const res = await fetch(`/api/employee-drafts/${targetDraftId}/photo`, {
        method: 'POST',
        body: fd,
      })
      const json = (await res.json().catch(() => ({}))) as {
        error?: string
        code?: string
        data?: { version?: number }
      }
      if (draftSessionRef.current !== sessionAtStart || draftIdRef.current !== targetDraftId) return
      if (res.status === 409) {
        conflictRef.current = true
        setSaveState('conflict')
        setSaveError(json.error || 'Draft was updated in another session. Reload latest before uploading photo.')
        return
      }
      if (!res.ok) {
        setFormError(json.error || 'Failed to upload photo.')
        return
      }
      if (typeof json.data?.version === 'number') {
        versionRef.current = json.data.version
        setVersion(json.data.version)
      }
      setHasPhoto(true)
      setPhotoCacheKey((k) => k + 1)
      toast({ title: 'Photo uploaded' })
    } catch {
      if (draftSessionRef.current === sessionAtStart) {
        setFormError('Network error while uploading photo.')
      }
    } finally {
      if (draftSessionRef.current === sessionAtStart) {
        setPhotoBusy(false)
      }
    }
  }

  async function handleRemovePhoto() {
    if (draftLoadBlockedRef.current) return
    const targetDraftId = draftIdRef.current
    if (!targetDraftId) return
    setPhotoBusy(true)
    const sessionAtStart = draftSessionRef.current
    try {
      let targetVersion = versionRef.current
      if (dirtySeqRef.current > savedSeqRef.current || saveInFlightRef.current) {
        const saved = await persistDraft()
        if (draftSessionRef.current !== sessionAtStart) return
        if (!saved) {
          setFormError(
            conflictRef.current
              ? 'Draft was updated in another session. Reload latest before removing photo.'
              : 'Could not save draft before removing photo.'
          )
          return
        }
        targetVersion = saved.version
      }
      const res = await fetch(
        `/api/employee-drafts/${targetDraftId}/photo?expectedVersion=${encodeURIComponent(String(targetVersion))}`,
        { method: 'DELETE' }
      )
      const json = (await res.json().catch(() => ({}))) as {
        error?: string
        data?: { version?: number }
      }
      if (draftSessionRef.current !== sessionAtStart || draftIdRef.current !== targetDraftId) return
      if (res.status === 409) {
        conflictRef.current = true
        setSaveState('conflict')
        setSaveError(json.error || 'Draft was updated in another session. Reload latest before removing photo.')
        return
      }
      if (!res.ok) {
        setFormError(json.error || 'Failed to remove photo.')
        return
      }
      if (typeof json.data?.version === 'number') {
        versionRef.current = json.data.version
        setVersion(json.data.version)
      }
      setHasPhoto(false)
      setPhotoCacheKey((k) => k + 1)
    } catch {
      if (draftSessionRef.current === sessionAtStart) {
        setFormError('Network error while removing photo.')
      }
    } finally {
      if (draftSessionRef.current === sessionAtStart) {
        setPhotoBusy(false)
      }
    }
  }

  async function reloadLatestDraft() {
    if (draftLoadBlockedRef.current) return
    const targetDraftId = draftIdRef.current
    if (!targetDraftId) return
    const session = invalidateDraftRequests()
    setSaveState('saving')
    setSaveError(null)
    try {
      const res = await fetch(`/api/employee-drafts/${targetDraftId}`, { cache: 'no-store' })
      const json = (await res.json().catch(() => ({}))) as {
        error?: string
        data?: ResumeDraftData
      }
      if (draftSessionRef.current !== session || draftIdRef.current !== targetDraftId) return
      if (!res.ok || !json.data) {
        setSaveState(conflictRef.current ? 'conflict' : 'error')
        setSaveError(json.error || 'Failed to reload latest draft.')
        return
      }
      applyLoadedDraft(json.data)
      toast({ title: 'Loaded latest draft version' })
    } catch {
      if (draftSessionRef.current !== session) return
      setSaveState(conflictRef.current ? 'conflict' : 'error')
      setSaveError('Network error while reloading draft.')
    }
  }

  function goToStep(target: number) {
    if (draftLoadBlockedRef.current) return
    const clamped = Math.min(5, Math.max(1, target))
    setStep(clamped)
    latestStepRef.current = clamped
    setFormError(null)
    if (draftIdRef.current) {
      scheduleAutosave()
    }
  }

  async function handleFinalSubmit() {
    if (submitting || draftLoadBlockedRef.current) return
    const sessionAtStart = draftSessionRef.current
    setFormError(null)
    setFieldErrors({})

    setSubmitting(true)
    try {
      // Ensure latest form state is saved (including rapid edits during an in-flight save)
      let saved: { id: string; version: number } | null = null
      for (let attempt = 0; attempt < 3; attempt++) {
        saved = await persistDraft()
        if (draftSessionRef.current !== sessionAtStart) return
        if (!saved) break
        if (
          dirtySeqRef.current <= savedSeqRef.current &&
          !saveInFlightRef.current &&
          !conflictRef.current
        ) {
          break
        }
      }
      if (draftSessionRef.current !== sessionAtStart) return
      const unresolvedEdits =
        dirtySeqRef.current > savedSeqRef.current || saveInFlightRef.current !== null
      if (!saved || conflictRef.current || unresolvedEdits) {
        setFormError(
          conflictRef.current
            ? 'This draft has a newer version on the server. Reload latest before registering.'
            : saved && unresolvedEdits
              ? 'You have unsaved changes that could not be saved. Retry before registering.'
              : 'Please save draft changes before completing registration.'
        )
        return
      }

      if (draftSessionRef.current !== sessionAtStart) return
      cancelPendingAutosave()
      const res = await fetch(`/api/employee-drafts/${saved.id}/submit`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          expectedVersion: saved.version,
          data: latestFormRef.current,
        }),
      })
      const json = (await res.json().catch(() => ({}))) as {
        error?: string
        code?: string
        fieldErrors?: Record<string, string>
        data?: {
          employeeId: string
          employeeCode: string
          displayName: string
        }
      }
      if (draftSessionRef.current !== sessionAtStart || draftIdRef.current !== saved.id) return

      if (!res.ok || !json.data) {
        if (json.fieldErrors) {
          setFieldErrors(json.fieldErrors)
          const firstKey = Object.keys(json.fieldErrors)[0]
          if (firstKey?.startsWith('employeeCode') || firstKey?.startsWith('firstName') || firstKey?.startsWith('lastName') || firstKey?.startsWith('dateOfBirth') || firstKey?.startsWith('gender')) {
            setStep(1)
          } else if (firstKey?.startsWith('officialEmail') || firstKey?.startsWith('primaryMobile') || firstKey?.startsWith('personalEmail') || firstKey?.startsWith('alternateMobile')) {
            setStep(2)
          } else if (firstKey?.startsWith('permanentAddress') || firstKey?.startsWith('currentAddress')) {
            setStep(3)
          } else if (firstKey?.startsWith('emergencyContacts')) {
            setStep(4)
          }
        }
        if (res.status === 409 && json.code === 'STALE_DRAFT') {
          conflictRef.current = true
          setSaveState('conflict')
        }
        setFormError(json.error || 'Registration failed.')
        return
      }

      setCompleted(json.data)
      cancelPendingAutosave()
      setSaveState('saved')
      setOpenDrafts((prev) => prev.filter((d) => d.id !== saved.id))
      toast({ title: 'Employee registered' })
    } catch {
      if (draftSessionRef.current === sessionAtStart) {
        setFormError('Network error while registering employee.')
      }
    } finally {
      setSubmitting(false)
    }
  }

  async function loadDraftForSwitch(id: string) {
    const session = invalidateDraftRequests()
    draftLoadingRef.current = true
    draftLoadBlockedRef.current = true
    pendingDraftIdRef.current = id
    setDraftLoading(true)
    setDraftLoadError(null)
    setPendingDraftId(id)
    try {
      const res = await fetch(`/api/employee-drafts/${id}`, { cache: 'no-store' })
      const json = (await res.json().catch(() => ({}))) as {
        error?: string
        data?: ResumeDraftData
      }
      if (draftSessionRef.current !== session || pendingDraftIdRef.current !== id) return
      if (res.ok && json.data) {
        applyLoadedDraft(json.data)
        router.push(`/employees/register?draftId=${encodeURIComponent(id)}`)
        router.refresh()
        return
      }
      draftLoadingRef.current = false
      setDraftLoading(false)
      setDraftLoadError(json.error || 'Could not load the selected draft. Retry loading it.')
    } catch {
      if (draftSessionRef.current !== session || pendingDraftIdRef.current !== id) return
      draftLoadingRef.current = false
      setDraftLoading(false)
      setDraftLoadError('Network error while loading the selected draft. Retry loading it.')
    }
  }

  async function handleResumeDraft(id: string) {
    if (id === draftIdRef.current || submitting || draftLoadBlockedRef.current) return
    if (
      hasUnsavedDraftChanges() &&
      typeof window !== 'undefined' &&
      !window.confirm('You have unsaved changes. Switch drafts and discard unsaved edits?')
    ) {
      return
    }
    await loadDraftForSwitch(id)
  }

  async function retryPendingDraftLoad() {
    const id = pendingDraftIdRef.current
    if (!id || submitting || draftLoadingRef.current) return
    await loadDraftForSwitch(id)
  }

  function cancelPendingDraftLoad() {
    if (draftLoadingRef.current) return
    clearDraftLoadState()
    setSaveState(
      conflictRef.current
        ? 'conflict'
        : dirtySeqRef.current > savedSeqRef.current
          ? 'dirty'
          : versionRef.current > 0
            ? 'saved'
            : 'idle'
    )
  }

  if (completed) {
    return (
      <div
        data-tour="reg-completed"
        className="max-w-2xl rounded-xl border border-border bg-card p-6 sm:p-8 space-y-5"
      >
        <div className="flex items-start gap-3">
          <div className="inline-flex size-10 shrink-0 items-center justify-center rounded-lg bg-success/10 text-success">
            <UserCheck className="h-5 w-5" aria-hidden="true" />
          </div>
          <div className="space-y-1">
            <h2 className="text-xl font-bold tracking-tight text-foreground">
              Employee registered
            </h2>
            <p className="text-sm text-muted-foreground">
              <span className="font-medium text-foreground">{completed.displayName}</span> (
              <span className="font-mono text-foreground">{completed.employeeCode}</span>) has been
              saved. Their login account remains inactive and unprovisioned until an activation
              request is approved or you send a direct invitation.
            </p>
          </div>
        </div>

        <div className="flex flex-wrap gap-2 pt-3 border-t border-border">
          <Button asChild className="min-h-11">
            <Link href={`/employees/${completed.employeeId}`}>View Employee Details</Link>
          </Button>
          <Button asChild variant="outline" className="min-h-11">
            <Link href="/employees/activation-requests">Activation Requests</Link>
          </Button>
          <Button
            type="button"
            variant="outline"
            className="min-h-11"
            onClick={() => {
              invalidateDraftRequests()
              const freshForm = normalizeInitialPayload(undefined, defaultCompanyId)
              conflictRef.current = false
              draftIdRef.current = null
              versionRef.current = 0
              latestStepRef.current = 1
              latestFormRef.current = freshForm
              dirtySeqRef.current = 0
              savedSeqRef.current = 0
              setCompleted(null)
              setDraftId(null)
              setVersion(0)
              setStep(1)
              setForm(freshForm)
              setHasPhoto(false)
              setPhotoCacheKey(0)
              setSaveState('idle')
              setSaveError(null)
              setFieldErrors({})
              setFormError(null)
              router.replace('/employees/register')
            }}
          >
            Register Another
          </Button>
        </div>
      </div>
    )
  }

  return (
    <div className="space-y-5">
      {/* Saved drafts resume strip */}
      {openDrafts.length > 0 && (
        <div className="flex flex-col gap-2 border-b border-border pb-4">
          <p className="text-xs font-medium text-muted-foreground">Saved drafts</p>
          <div className="flex flex-wrap gap-2">
            {openDrafts.slice(0, 6).map((d) => {
              const isCurrent = d.id === draftId
              const label = d.displayName || d.reservedCode || d.officialEmail || 'Untitled draft'
              return (
                <button
                  key={d.id}
                  type="button"
                  disabled={draftLoadBlocked}
                  onClick={() => void handleResumeDraft(d.id)}
                  className={`min-h-11 inline-flex items-center gap-2 rounded-lg border px-3 py-1.5 text-xs transition-colors disabled:opacity-60 disabled:cursor-not-allowed ${
                    isCurrent
                      ? 'border-primary bg-accent text-foreground font-medium'
                      : 'border-border bg-card text-muted-foreground hover:text-foreground hover:border-foreground/30'
                  }`}
                >
                  <span className="truncate max-w-[160px]">{label}</span>
                  <span className="font-mono text-[11px] opacity-75">S{d.currentStep}</span>
                </button>
              )
            })}
          </div>
        </div>
      )}

      {/* Responsive 5-step indicator + live save status */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between border-b border-border pb-4">
        <nav aria-label="Registration steps" className="overflow-x-auto">
          <ol className="flex items-center gap-1.5 sm:gap-2 min-w-max">
            {REGISTRATION_STEPS.map((s) => {
              const active = step === s.step
              const done = step > s.step
              return (
                <li key={s.step}>
                  <button
                    type="button"
                    disabled={draftLoadBlocked}
                    aria-current={active ? 'step' : undefined}
                    onClick={() => goToStep(s.step)}
                    className={`min-h-11 inline-flex items-center gap-2 rounded-lg px-2.5 sm:px-3 py-1.5 text-xs transition-colors disabled:opacity-60 disabled:cursor-not-allowed ${
                      active
                        ? 'bg-primary text-primary-foreground font-medium'
                        : done
                          ? 'bg-card border border-border text-foreground hover:border-foreground/30'
                          : 'text-muted-foreground hover:text-foreground'
                    }`}
                  >
                    <span
                      className={`inline-flex size-5 items-center justify-center rounded-full font-mono text-[11px] tabular-nums ${
                        active
                          ? 'bg-[var(--brand-gold)] text-[#09090B] font-semibold'
                          : done
                            ? 'bg-success/15 text-success'
                            : 'border border-border text-muted-foreground'
                      }`}
                    >
                      {done ? <Check className="h-3 w-3" aria-hidden="true" /> : s.step}
                    </span>
                    <span className="hidden md:inline">{s.label}</span>
                    <span className="md:hidden">{active ? s.shortLabel : ''}</span>
                  </button>
                </li>
              )
            })}
          </ol>
        </nav>

        <div className="flex items-center gap-2 text-xs shrink-0" aria-live="polite">
          {draftLoading && (
            <span className="inline-flex items-center gap-1.5 text-muted-foreground">
              <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
              Loading draft…
            </span>
          )}
          {!draftLoadBlocked && saveState === 'saving' && (
            <span className="inline-flex items-center gap-1.5 text-muted-foreground">
              <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
              Saving…
            </span>
          )}
          {!draftLoadBlocked && saveState === 'saved' && (
            <span className="inline-flex items-center gap-1.5 text-success">
              <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
              Saved{version > 0 ? ` · v${version}` : ''}
            </span>
          )}
          {!draftLoadBlocked && saveState === 'dirty' && (
            <span className="text-muted-foreground">Unsaved changes</span>
          )}
          {!draftLoadBlocked && saveState === 'error' && (
            <button
              type="button"
              onClick={() => void persistDraft({ manual: true })}
              className="inline-flex items-center gap-1.5 text-destructive underline-offset-2 hover:underline"
            >
              <AlertCircle className="h-3.5 w-3.5" aria-hidden="true" />
              Save failed · Retry
            </button>
          )}
          {!draftLoadBlocked && saveState === 'conflict' && (
            <button
              type="button"
              onClick={() => void reloadLatestDraft()}
              className="inline-flex items-center gap-1.5 text-warning font-medium underline-offset-2 hover:underline"
            >
              <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
              Conflict · Reload latest
            </button>
          )}
        </div>
      </div>

      {/* Draft load failure is distinct from save failures and never retries a save */}
      {draftLoadError && pendingDraftId && (
        <div
          role="alert"
          className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 rounded-lg border border-destructive bg-destructive/10 p-3 text-xs text-destructive"
        >
          <div className="flex items-start gap-2">
            <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" aria-hidden="true" />
            <span>{draftLoadError}</span>
          </div>
          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={draftLoading}
              className="min-h-11 shrink-0"
              onClick={() => void retryPendingDraftLoad()}
            >
              <RefreshCw className="h-3.5 w-3.5 mr-1.5" aria-hidden="true" />
              Retry Loading Draft
            </Button>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              disabled={draftLoading}
              className="min-h-11 shrink-0"
              onClick={cancelPendingDraftLoad}
            >
              Cancel
            </Button>
          </div>
        </div>
      )}

      {/* Global save/form alerts */}
      {!draftLoadBlocked && (formError || saveError) && (
        <div
          role="alert"
          className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 rounded-lg border border-destructive bg-destructive/10 p-3 text-xs text-destructive"
        >
          <div className="flex items-start gap-2">
            <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" aria-hidden="true" />
            <span>{formError || saveError}</span>
          </div>
          {saveState === 'conflict' && (
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="min-h-11 shrink-0"
              onClick={() => void reloadLatestDraft()}
            >
              <RefreshCw className="h-3.5 w-3.5 mr-1.5" aria-hidden="true" />
              Reload Latest
            </Button>
          )}
          {saveState === 'error' && !formError && (
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="min-h-11 shrink-0"
              onClick={() => void persistDraft({ manual: true })}
            >
              Retry Save
            </Button>
          )}
        </div>
      )}

      {/* Main form surface */}
      <fieldset
        disabled={draftLoadBlocked}
        aria-busy={draftLoading || undefined}
        className="min-w-0 rounded-xl border border-border bg-card p-5 sm:p-6 space-y-6"
      >
        {step === 1 && (
          <section
            aria-labelledby="step-1-heading"
            data-tour="reg-step-1"
            className="space-y-5"
          >
            <div>
              <h2 id="step-1-heading" className="text-lg font-semibold text-foreground">
                Basic & Personal Information
              </h2>
              <p className="text-xs text-muted-foreground">
                Enter a unique manual Employee ID and core personal details.
              </p>
            </div>

            {/* Optional photo + initials fallback */}
            <div className="flex flex-wrap items-center gap-4 pb-4 border-b border-border">
              <div className="relative size-16 rounded-full border border-border bg-muted flex items-center justify-center overflow-hidden shrink-0">
                {hasPhoto && draftId ? (
                  <img
                    src={`/api/employee-drafts/${draftId}/photo?v=${photoCacheKey}`}
                    alt="Employee profile preview"
                    width={64}
                    height={64}
                    decoding="async"
                    className="h-full w-full object-cover"
                  />
                ) : (
                  <span className="font-mono text-base font-semibold text-foreground">{initials}</span>
                )}
              </div>
              <div className="space-y-1.5">
                <input
                  ref={fileInputRef}
                  type="file"
                  accept="image/png,image/jpeg,image/webp"
                  className="hidden"
                  onChange={(e) => void handlePhotoChange(e)}
                />
                <div className="flex flex-wrap gap-2">
                  <Button
                    type="button"
                    variant="outline"
                    disabled={photoBusy}
                    className="min-h-11"
                    onClick={() => fileInputRef.current?.click()}
                  >
                    {photoBusy ? (
                      <Loader2 className="h-4 w-4 animate-spin mr-2" aria-hidden="true" />
                    ) : (
                      <ImagePlus className="h-4 w-4 mr-2" aria-hidden="true" />
                    )}
                    {hasPhoto ? 'Change Photo' : 'Upload Photo'}
                  </Button>
                  {hasPhoto && (
                    <Button
                      type="button"
                      variant="outline"
                      disabled={photoBusy}
                      className="min-h-11"
                      onClick={() => void handleRemovePhoto()}
                    >
                      <Trash2 className="h-4 w-4 mr-2" aria-hidden="true" />
                      Remove
                    </Button>
                  )}
                </div>
                <p className="text-[11px] text-muted-foreground">
                  Optional · PNG, JPEG, or WebP up to 2 MB · initials shown when empty
                </p>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
              <div className="space-y-1.5">
                <Label htmlFor="reg-employee-code">Employee ID *</Label>
                <Input
                  id="reg-employee-code"
                  value={form.employeeCode ?? ''}
                  onChange={(e) => updateField('employeeCode', e.target.value)}
                  placeholder="e.g. LQS-042"
                  className="min-h-11 font-mono"
                  aria-invalid={Boolean(fieldErrors.employeeCode) || undefined}
                />
                {fieldErrors.employeeCode && (
                  <p role="alert" className="text-xs text-destructive">{fieldErrors.employeeCode}</p>
                )}
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="reg-first-name">First name *</Label>
                <Input
                  id="reg-first-name"
                  value={form.firstName ?? ''}
                  onChange={(e) => updateField('firstName', e.target.value)}
                  className="min-h-11"
                  aria-invalid={Boolean(fieldErrors.firstName) || undefined}
                />
                {fieldErrors.firstName && (
                  <p role="alert" className="text-xs text-destructive">{fieldErrors.firstName}</p>
                )}
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="reg-middle-name">Middle name</Label>
                <Input
                  id="reg-middle-name"
                  value={form.middleName ?? ''}
                  onChange={(e) => updateField('middleName', e.target.value)}
                  className="min-h-11"
                />
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="reg-last-name">Last name *</Label>
                <Input
                  id="reg-last-name"
                  value={form.lastName ?? ''}
                  onChange={(e) => updateField('lastName', e.target.value)}
                  className="min-h-11"
                  aria-invalid={Boolean(fieldErrors.lastName) || undefined}
                />
                {fieldErrors.lastName && (
                  <p role="alert" className="text-xs text-destructive">{fieldErrors.lastName}</p>
                )}
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="reg-preferred-name">Preferred name</Label>
                <Input
                  id="reg-preferred-name"
                  value={form.preferredName ?? ''}
                  onChange={(e) => updateField('preferredName', e.target.value)}
                  className="min-h-11"
                />
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="reg-dob">
                  Date of birth *{' '}
                  {derivedAge !== null && (
                    <span className="font-mono text-xs text-muted-foreground ml-1 tabular-nums">
                      ({derivedAge} yrs)
                    </span>
                  )}
                </Label>
                <Input
                  id="reg-dob"
                  type="date"
                  value={form.dateOfBirth ?? ''}
                  onChange={(e) => updateField('dateOfBirth', e.target.value)}
                  className="min-h-11 font-mono"
                  aria-invalid={Boolean(fieldErrors.dateOfBirth) || undefined}
                />
                {fieldErrors.dateOfBirth && (
                  <p role="alert" className="text-xs text-destructive">{fieldErrors.dateOfBirth}</p>
                )}
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="reg-gender">Gender *</Label>
                <Select
                  value={form.gender || ''}
                  onValueChange={(val) => updateField('gender', val)}
                >
                  <SelectTrigger id="reg-gender" className="min-h-11 w-full">
                    <SelectValue placeholder="Select gender" />
                  </SelectTrigger>
                  <SelectContent>
                    {EMPLOYEE_GENDERS.map((g) => (
                      <SelectItem key={g} value={g}>{EMPLOYEE_GENDER_LABELS[g]}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                {fieldErrors.gender && (
                  <p role="alert" className="text-xs text-destructive">{fieldErrors.gender}</p>
                )}
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="reg-marital-status">Marital status</Label>
                <Select
                  value={form.maritalStatus || 'NONE'}
                  onValueChange={(val) => updateField('maritalStatus', val === 'NONE' ? '' : val)}
                >
                  <SelectTrigger id="reg-marital-status" className="min-h-11 w-full">
                    <SelectValue placeholder="Optional" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="NONE">Not specified</SelectItem>
                    {EMPLOYEE_MARITAL_STATUSES.map((m) => (
                      <SelectItem key={m} value={m}>{EMPLOYEE_MARITAL_STATUS_LABELS[m]}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="reg-blood-group">Blood group</Label>
                <Select
                  value={form.bloodGroup || 'NONE'}
                  onValueChange={(val) => updateField('bloodGroup', val === 'NONE' ? '' : val)}
                >
                  <SelectTrigger id="reg-blood-group" className="min-h-11 w-full">
                    <SelectValue placeholder="Optional" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="NONE">Not specified</SelectItem>
                    {EMPLOYEE_BLOOD_GROUPS.map((bg) => (
                      <SelectItem key={bg} value={bg}>{bg}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            </div>

            {/* Primary company + multi-company assignment */}
            <div className="pt-4 border-t border-border space-y-3">
              <div className="max-w-sm space-y-1.5" data-tour="reg-primary-company">
                <Label htmlFor="reg-primary-company">Primary company *</Label>
                <Select
                  value={form.primaryCompanyId || ''}
                  onValueChange={changePrimaryCompany}
                >
                  <SelectTrigger id="reg-primary-company" className="min-h-11 w-full">
                    <SelectValue placeholder="Select company" />
                  </SelectTrigger>
                  <SelectContent>
                    {companies.map((c) => (
                      <SelectItem key={c.id} value={c.id}>
                        {c.code} · {c.name}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>

              {companies.length > 1 && (
                <div className="space-y-2">
                  <p className="text-xs font-medium text-muted-foreground">
                    Additional company assignments (employment only — does not grant admin scope)
                  </p>
                  <div className="flex flex-wrap gap-3">
                    {companies.map((c) => {
                      const isPrimary = c.id === form.primaryCompanyId
                      const checked = isPrimary || (form.companyIds ?? []).includes(c.id)
                      return (
                        <label
                          key={c.id}
                          className="inline-flex items-center gap-2 text-xs text-foreground cursor-pointer"
                        >
                          <Checkbox
                            checked={checked}
                            disabled={isPrimary}
                            onCheckedChange={(val) => toggleAdditionalCompany(c.id, Boolean(val))}
                          />
                          <span className="font-mono">{c.code}</span>
                          <span className="text-muted-foreground">
                            {isPrimary ? '(primary)' : c.name}
                          </span>
                        </label>
                      )
                    })}
                  </div>
                </div>
              )}
            </div>
          </section>
        )}

        {step === 2 && (
          <section
            aria-labelledby="step-2-heading"
            data-tour="reg-step-2"
            className="space-y-5"
          >
            <div>
              <h2 id="step-2-heading" className="text-lg font-semibold text-foreground">
                Contact Information
              </h2>
              <p className="text-xs text-muted-foreground">
                Official email and primary mobile are checked for duplicates on final registration.
              </p>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div className="space-y-1.5">
                <Label htmlFor="reg-official-email">Official email *</Label>
                <Input
                  id="reg-official-email"
                  type="email"
                  value={form.officialEmail ?? ''}
                  onChange={(e) => updateField('officialEmail', e.target.value)}
                  placeholder="name@company.com"
                  className="min-h-11"
                  aria-invalid={Boolean(fieldErrors.officialEmail) || undefined}
                />
                {fieldErrors.officialEmail && (
                  <p role="alert" className="text-xs text-destructive">{fieldErrors.officialEmail}</p>
                )}
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="reg-primary-mobile">Primary mobile *</Label>
                <Input
                  id="reg-primary-mobile"
                  type="tel"
                  value={form.primaryMobile ?? ''}
                  onChange={(e) => updateField('primaryMobile', e.target.value)}
                  placeholder="+91 98765 43210"
                  className="min-h-11 font-mono"
                  aria-invalid={Boolean(fieldErrors.primaryMobile) || undefined}
                />
                {fieldErrors.primaryMobile && (
                  <p role="alert" className="text-xs text-destructive">{fieldErrors.primaryMobile}</p>
                )}
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="reg-personal-email">Personal email</Label>
                <Input
                  id="reg-personal-email"
                  type="email"
                  value={form.personalEmail ?? ''}
                  onChange={(e) => updateField('personalEmail', e.target.value)}
                  className="min-h-11"
                  aria-invalid={Boolean(fieldErrors.personalEmail) || undefined}
                />
                {fieldErrors.personalEmail && (
                  <p role="alert" className="text-xs text-destructive">{fieldErrors.personalEmail}</p>
                )}
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="reg-alt-mobile">Alternate mobile</Label>
                <Input
                  id="reg-alt-mobile"
                  type="tel"
                  value={form.alternateMobile ?? ''}
                  onChange={(e) => updateField('alternateMobile', e.target.value)}
                  className="min-h-11 font-mono"
                  aria-invalid={Boolean(fieldErrors.alternateMobile) || undefined}
                />
                {fieldErrors.alternateMobile && (
                  <p role="alert" className="text-xs text-destructive">{fieldErrors.alternateMobile}</p>
                )}
              </div>
            </div>
          </section>
        )}

        {step === 3 && (
          <section
            aria-labelledby="step-3-heading"
            data-tour="reg-step-3"
            className="space-y-6"
          >
            <div>
              <h2 id="step-3-heading" className="text-lg font-semibold text-foreground">
                Addresses
              </h2>
              <p className="text-xs text-muted-foreground">
                Provide permanent and current residential addresses.
              </p>
            </div>

            <AddressFieldset
              prefix="perm"
              title="Permanent Address"
              value={form.permanentAddress ?? EMPTY_ADDRESS}
              errors={fieldErrors}
              errorKeyPrefix="permanentAddress"
              onChange={(key, val) => updateAddress('permanentAddress', key, val)}
            />

            <div className="pt-4 border-t border-border space-y-4">
              <label className="inline-flex items-center gap-2.5 text-sm font-medium text-foreground cursor-pointer min-h-11">
                <Checkbox
                  id="reg-same-address"
                  checked={Boolean(form.sameAsPermanent)}
                  onCheckedChange={(val) => toggleSameAsPermanent(Boolean(val))}
                />
                Same as permanent address
              </label>

              <AddressFieldset
                prefix="curr"
                title="Current Address"
                value={
                  form.sameAsPermanent
                    ? form.permanentAddress ?? EMPTY_ADDRESS
                    : form.currentAddress ?? EMPTY_ADDRESS
                }
                disabled={Boolean(form.sameAsPermanent)}
                errors={fieldErrors}
                errorKeyPrefix="currentAddress"
                onChange={(key, val) => updateAddress('currentAddress', key, val)}
              />
            </div>
          </section>
        )}

        {step === 4 && (
          <section
            aria-labelledby="step-4-heading"
            data-tour="reg-step-4"
            className="space-y-5"
          >
            <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
              <div>
                <h2 id="step-4-heading" className="text-lg font-semibold text-foreground">
                  Emergency Contact
                </h2>
                <p className="text-xs text-muted-foreground">
                  At least one complete emergency contact is required before completing registration.
                </p>
              </div>
              {(form.emergencyContacts?.length ?? 0) < 5 && (
                <Button
                  type="button"
                  variant="outline"
                  className="min-h-11 shrink-0"
                  onClick={addEmergencyContact}
                >
                  <Plus className="h-4 w-4 mr-1.5" aria-hidden="true" />
                  Add Contact
                </Button>
              )}
            </div>

            {fieldErrors.emergencyContacts && (
              <p role="alert" className="text-xs text-destructive">{fieldErrors.emergencyContacts}</p>
            )}

            <div className="divide-y divide-border">
              {(form.emergencyContacts ?? []).map((contact, idx) => (
                <div key={idx} className="py-4 first:pt-0 space-y-3">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-medium text-muted-foreground">
                      Contact {idx + 1}
                    </span>
                    {(form.emergencyContacts?.length ?? 0) > 1 && (
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        className="min-h-11 text-destructive"
                        onClick={() => removeEmergencyContact(idx)}
                      >
                        <Trash2 className="h-4 w-4 mr-1" aria-hidden="true" />
                        Remove
                      </Button>
                    )}
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                    <div className="space-y-1.5">
                      <Label htmlFor={`reg-ec-name-${idx}`}>Contact name *</Label>
                      <Input
                        id={`reg-ec-name-${idx}`}
                        value={contact.name ?? ''}
                        onChange={(e) => updateEmergencyContact(idx, 'name', e.target.value)}
                        className="min-h-11"
                      />
                    </div>
                    <div className="space-y-1.5">
                      <Label htmlFor={`reg-ec-rel-${idx}`}>Relationship *</Label>
                      <Input
                        id={`reg-ec-rel-${idx}`}
                        value={contact.relationship ?? ''}
                        onChange={(e) => updateEmergencyContact(idx, 'relationship', e.target.value)}
                        placeholder="e.g. Spouse, Parent"
                        className="min-h-11"
                      />
                    </div>
                    <div className="space-y-1.5">
                      <Label htmlFor={`reg-ec-mobile-${idx}`}>Mobile *</Label>
                      <Input
                        id={`reg-ec-mobile-${idx}`}
                        type="tel"
                        value={contact.mobile ?? ''}
                        onChange={(e) => updateEmergencyContact(idx, 'mobile', e.target.value)}
                        className="min-h-11 font-mono"
                      />
                    </div>
                  </div>
                </div>
              ))}
            </div>
          </section>
        )}

        {step === 5 && (
          <section
            aria-labelledby="step-5-heading"
            data-tour="reg-step-5"
            className="space-y-5"
          >
            <div>
              <h2 id="step-5-heading" className="text-lg font-semibold text-foreground">
                Review & Register
              </h2>
              <p className="text-xs text-muted-foreground">
                Verify all details before registering. Login stays inactive until approved via E02B.
              </p>
            </div>

            {missingFields.length > 0 && (
              <div
                role="alert"
                data-tour="reg-missing-alert"
                className="rounded-lg border border-warning bg-warning/10 p-3 space-y-2 text-xs"
              >
                <p className="font-medium text-warning">
                  Missing required fields ({missingFields.length})
                </p>
                <ul className="flex flex-wrap gap-2">
                  {missingFields.map((item) => (
                    <li key={item.path}>
                      <button
                        type="button"
                        onClick={() => goToStep(item.step)}
                        className="underline underline-offset-2 text-foreground hover:text-primary"
                      >
                        {item.label} (Step {item.step})
                      </button>
                    </li>
                  ))}
                </ul>
              </div>
            )}

            <div className="divide-y divide-border text-sm">
              <ReviewSection title="Basic & Personal" stepNumber={1} onEdit={goToStep}>
                <ReviewItem label="Employee ID" value={form.employeeCode} mono />
                <ReviewItem
                  label="Full name"
                  value={[form.firstName, form.middleName, form.lastName].filter(Boolean).join(' ')}
                />
                <ReviewItem label="Preferred name" value={form.preferredName} />
                <ReviewItem
                  label="Date of birth"
                  value={
                    form.dateOfBirth
                      ? `${form.dateOfBirth}${derivedAge !== null ? ` (${derivedAge} yrs)` : ''}`
                      : ''
                  }
                  mono
                />
                <ReviewItem
                  label="Gender"
                  value={
                    form.gender
                      ? EMPLOYEE_GENDER_LABELS[form.gender as keyof typeof EMPLOYEE_GENDER_LABELS] ?? form.gender
                      : ''
                  }
                />
                <ReviewItem
                  label="Primary company"
                  value={companies.find((c) => c.id === form.primaryCompanyId)?.code ?? ''}
                  mono
                />
              </ReviewSection>

              <ReviewSection title="Contact Information" stepNumber={2} onEdit={goToStep}>
                <ReviewItem label="Official email" value={form.officialEmail} />
                <ReviewItem label="Primary mobile" value={form.primaryMobile} mono />
                <ReviewItem label="Personal email" value={form.personalEmail} />
                <ReviewItem label="Alternate mobile" value={form.alternateMobile} mono />
              </ReviewSection>

              <ReviewSection title="Addresses" stepNumber={3} onEdit={goToStep}>
                <ReviewItem label="Permanent" value={formatAddress(form.permanentAddress)} />
                <ReviewItem
                  label="Current"
                  value={
                    form.sameAsPermanent
                      ? 'Same as permanent address'
                      : formatAddress(form.currentAddress)
                  }
                />
              </ReviewSection>

              <ReviewSection title="Emergency Contacts" stepNumber={4} onEdit={goToStep}>
                {(form.emergencyContacts ?? []).map((c, i) => (
                  <ReviewItem
                    key={i}
                    label={`Contact ${i + 1}`}
                    value={[c.name, c.relationship, c.mobile].filter(Boolean).join(' · ')}
                  />
                ))}
              </ReviewSection>
            </div>
          </section>
        )}

        {/* Footer controls */}
        <div className="flex flex-wrap items-center justify-between gap-3 pt-4 border-t border-border">
          <div className="flex items-center gap-2">
            {step > 1 && (
              <Button
                type="button"
                variant="outline"
                className="min-h-11"
                onClick={() => goToStep(step - 1)}
              >
                <ChevronLeft className="h-4 w-4 mr-1" aria-hidden="true" />
                Back
              </Button>
            )}
            <Button
              type="button"
              variant="outline"
              disabled={saveState === 'saving' || saveState === 'conflict' || submitting}
              className="min-h-11"
              onClick={() => void persistDraft({ manual: true })}
            >
              <Save className="h-4 w-4 mr-1.5" aria-hidden="true" />
              Save Draft
            </Button>
          </div>

          <div className="flex items-center gap-2 ml-auto">
            {lastSavedAt && (
              <span className="hidden sm:inline text-[11px] text-muted-foreground tabular-nums">
                Updated {fmtDate(lastSavedAt)}
              </span>
            )}
            {step < 5 ? (
              <Button
                type="button"
                className="min-h-11"
                onClick={() => goToStep(step + 1)}
              >
                Next
                <ChevronRight className="h-4 w-4 ml-1" aria-hidden="true" />
              </Button>
            ) : (
              <Button
                type="button"
                data-tour="reg-submit-button"
                disabled={submitting || missingFields.length > 0 || saveState === 'conflict'}
                className="min-h-11"
                onClick={() => void handleFinalSubmit()}
              >
                {submitting && <Loader2 className="h-4 w-4 animate-spin mr-2" aria-hidden="true" />}
                Register Employee
              </Button>
            )}
          </div>
        </div>
      </fieldset>
    </div>
  )
}

function AddressFieldset({
  prefix,
  title,
  value,
  disabled,
  errors,
  errorKeyPrefix,
  onChange,
}: {
  prefix: string
  title: string
  value: Partial<EmployeeAddress>
  disabled?: boolean
  errors: Record<string, string>
  errorKeyPrefix: string
  onChange: (key: keyof EmployeeAddress, val: string) => void
}) {
  return (
    <fieldset className="space-y-3" disabled={disabled}>
      <legend className="text-sm font-medium text-foreground">{title}</legend>
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
        <div className="space-y-1.5 sm:col-span-2 lg:col-span-2">
          <Label htmlFor={`reg-${prefix}-line1`}>Address line 1 *</Label>
          <Input
            id={`reg-${prefix}-line1`}
            value={value.line1 ?? ''}
            onChange={(e) => onChange('line1', e.target.value)}
            className="min-h-11"
          />
          {errors[`${errorKeyPrefix}.line1`] && (
            <p role="alert" className="text-xs text-destructive">{errors[`${errorKeyPrefix}.line1`]}</p>
          )}
        </div>
        <div className="space-y-1.5">
          <Label htmlFor={`reg-${prefix}-line2`}>Address line 2</Label>
          <Input
            id={`reg-${prefix}-line2`}
            value={value.line2 ?? ''}
            onChange={(e) => onChange('line2', e.target.value)}
            className="min-h-11"
          />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor={`reg-${prefix}-city`}>City *</Label>
          <Input
            id={`reg-${prefix}-city`}
            value={value.city ?? ''}
            onChange={(e) => onChange('city', e.target.value)}
            className="min-h-11"
          />
          {errors[`${errorKeyPrefix}.city`] && (
            <p role="alert" className="text-xs text-destructive">{errors[`${errorKeyPrefix}.city`]}</p>
          )}
        </div>
        <div className="space-y-1.5">
          <Label htmlFor={`reg-${prefix}-district`}>District *</Label>
          <Input
            id={`reg-${prefix}-district`}
            value={value.district ?? ''}
            onChange={(e) => onChange('district', e.target.value)}
            className="min-h-11"
          />
          {errors[`${errorKeyPrefix}.district`] && (
            <p role="alert" className="text-xs text-destructive">{errors[`${errorKeyPrefix}.district`]}</p>
          )}
        </div>
        <div className="space-y-1.5">
          <Label htmlFor={`reg-${prefix}-state`}>State *</Label>
          <Input
            id={`reg-${prefix}-state`}
            value={value.state ?? ''}
            onChange={(e) => onChange('state', e.target.value)}
            className="min-h-11"
          />
          {errors[`${errorKeyPrefix}.state`] && (
            <p role="alert" className="text-xs text-destructive">{errors[`${errorKeyPrefix}.state`]}</p>
          )}
        </div>
        <div className="space-y-1.5">
          <Label htmlFor={`reg-${prefix}-postal`}>Postal code *</Label>
          <Input
            id={`reg-${prefix}-postal`}
            value={value.postalCode ?? ''}
            onChange={(e) => onChange('postalCode', e.target.value)}
            className="min-h-11 font-mono"
          />
          {errors[`${errorKeyPrefix}.postalCode`] && (
            <p role="alert" className="text-xs text-destructive">{errors[`${errorKeyPrefix}.postalCode`]}</p>
          )}
        </div>
        <div className="space-y-1.5">
          <Label htmlFor={`reg-${prefix}-country`}>Country *</Label>
          <Input
            id={`reg-${prefix}-country`}
            value={value.country ?? ''}
            onChange={(e) => onChange('country', e.target.value)}
            className="min-h-11"
          />
          {errors[`${errorKeyPrefix}.country`] && (
            <p role="alert" className="text-xs text-destructive">{errors[`${errorKeyPrefix}.country`]}</p>
          )}
        </div>
      </div>
    </fieldset>
  )
}

function ReviewSection({
  title,
  stepNumber,
  onEdit,
  children,
}: {
  title: string
  stepNumber: number
  onEdit: (step: number) => void
  children: React.ReactNode
}) {
  return (
    <div className="py-4 first:pt-0 space-y-2">
      <div className="flex items-center justify-between gap-2">
        <h3 className="text-sm font-semibold text-foreground">{title}</h3>
        <Button
          type="button"
          variant="outline"
          size="sm"
          className="min-h-11"
          onClick={() => onEdit(stepNumber)}
        >
          Edit
        </Button>
      </div>
      <dl className="grid grid-cols-1 sm:grid-cols-2 gap-x-6 gap-y-1.5 text-xs">{children}</dl>
    </div>
  )
}

function ReviewItem({
  label,
  value,
  mono,
}: {
  label: string
  value?: string | null
  mono?: boolean
}) {
  return (
    <div className="flex gap-2">
      <dt className="text-muted-foreground shrink-0 min-w-28">{label}:</dt>
      <dd className={`text-foreground break-words ${mono ? 'font-mono tabular-nums' : ''}`}>
        {value?.trim() || '—'}
      </dd>
    </div>
  )
}

function formatAddress(addr?: Partial<EmployeeAddress>): string {
  if (!addr) return ''
  return [
    addr.line1,
    addr.line2,
    addr.city,
    addr.district,
    addr.state,
    addr.postalCode,
    addr.country,
  ]
    .map((p) => (p ?? '').trim())
    .filter(Boolean)
    .join(', ')
}
