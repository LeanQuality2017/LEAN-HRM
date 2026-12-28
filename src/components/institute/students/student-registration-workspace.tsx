'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import dynamic from 'next/dynamic'
import { useRouter } from 'next/navigation'
import { AlertTriangle, RefreshCw } from 'lucide-react'
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog'
import { Button } from '@/components/ui/button'
import {
  REGISTRATION_STEPS,
  mapFieldToStep,
  validateQuickRegistrationEssentials,
  type BatchOption,
  type CourseOption,
  type InstituteCompanyOption,
  type RegistrationStepId,
  type SubmittedStudentConfirmation,
} from './registration-types'
import { useStudentDraft, type InitialDraftRecord } from './use-student-draft'
import { RegistrationHeader } from './registration-header'
import { RegistrationStepNavigation } from './registration-step-navigation'
import { RegistrationFooter } from './registration-footer'
import { PersonalDetailsStep } from './steps/personal-details-step'
import { REG_OUTLINE_BUTTON_CLASS } from './form-primitives'

const RegistrationPreviewDrawer = dynamic(
  () => import('./registration-preview-drawer').then((m) => m.RegistrationPreviewDrawer),
  { ssr: false }
)
const ContactAddressStep = dynamic(
  () => import('./steps/contact-address-step').then((m) => m.ContactAddressStep),
  { ssr: false }
)
const EducationStep = dynamic(
  () => import('./steps/education-step').then((m) => m.EducationStep),
  { ssr: false }
)
const TrainingStep = dynamic(
  () => import('./steps/training-step').then((m) => m.TrainingStep),
  { ssr: false }
)
const CareerPreferencesStep = dynamic(
  () => import('./steps/career-preferences-step').then((m) => m.CareerPreferencesStep),
  { ssr: false }
)
const TechnicalSkillsStep = dynamic(
  () => import('./steps/technical-skills-step').then((m) => m.TechnicalSkillsStep),
  { ssr: false }
)
const DocumentsStep = dynamic(
  () => import('./steps/documents-step').then((m) => m.DocumentsStep),
  { ssr: false }
)
const ReviewSubmitStep = dynamic(
  () => import('./steps/review-submit-step').then((m) => m.ReviewSubmitStep),
  { ssr: false }
)

export function StudentRegistrationWorkspace({
  companies,
  courses,
  batches,
  defaultRegistrationDate,
  trainingLoadError,
  initialDraft,
  initialConvertedConfirmation = null,
}: {
  companies: ReadonlyArray<InstituteCompanyOption>
  courses: ReadonlyArray<CourseOption>
  batches: ReadonlyArray<BatchOption>
  defaultRegistrationDate?: string
  trainingLoadError?: string | null
  initialDraft: InitialDraftRecord | null
  initialConvertedConfirmation?: SubmittedStudentConfirmation | null
}) {
  const router = useRouter()
  const defaultCompanyId = initialDraft?.companyId ?? companies[0]?.id ?? ''
  const [previewOpen, setPreviewOpen] = useState(false)
  const [cameFromReview, setCameFromReview] = useState(false)
  const [navFailureDialog, setNavFailureDialog] = useState<{
    targetHref: string
    error: string
  } | null>(null)
  const [flushingNav, setFlushingNav] = useState(false)
  const allowNextNavigationRef = useRef(false)
  const formAreaRef = useRef<HTMLDivElement>(null)

  const {
    draftId,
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
    submittedConfirmation: liveConfirmation,
    updateFormState,
    navigateToStep,
    saveDraftNow,
    ensureDraftPersisted,
    hasPendingNavigationWork,
    flushPendingSaveBeforeNavigate,
    reloadLatestDraft,
    submitRegistration,
    resetForNewStudent,
  } = useStudentDraft({
    defaultCompanyId,
    defaultRegistrationDate,
    initialDraft,
  })

  const effectiveConfirmation = initialConvertedConfirmation ?? liveConfirmation
  const effectiveStep: RegistrationStepId = effectiveConfirmation ? 'REVIEW' : currentStep

  const quickValidation = useMemo(
    () => validateQuickRegistrationEssentials(formState),
    [formState]
  )

  const stepErrors = useMemo(() => {
    const flags: Partial<Record<RegistrationStepId, boolean>> = {}
    for (const field of Object.keys(fieldErrors)) {
      flags[mapFieldToStep(field)] = true
    }
    return flags
  }, [fieldErrors])

  const focusFirstFieldInStep = useCallback((field?: string) => {
    window.requestAnimationFrame(() => {
      const container = formAreaRef.current
      if (!container) return
      if (field) {
        const direct =
          container.querySelector<HTMLElement>(`[data-field="${CSS.escape(field)}"]`) ??
          container.querySelector<HTMLElement>(`#reg-${CSS.escape(field)}`)
        if (direct) {
          direct.focus()
          direct.scrollIntoView({ block: 'center', behavior: 'smooth' })
          return
        }
      }
      const firstInput = container.querySelector<HTMLElement>('input, select, textarea, button')
      firstInput?.focus()
    })
  }, [])

  function handleSelectStep(stepId: RegistrationStepId) {
    if (stepId === 'REVIEW') {
      setCameFromReview(false)
    }
    navigateToStep(stepId)
  }

  function handleEditFromReview(stepId: RegistrationStepId) {
    setCameFromReview(true)
    navigateToStep(stepId)
  }

  const navigateSafely = useCallback(
    async (targetHref: string) => {
      if (effectiveConfirmation) {
        router.push(targetHref)
        return
      }
      setFlushingNav(true)
      const res = await flushPendingSaveBeforeNavigate()
      setFlushingNav(false)
      if (res.ok) {
        allowNextNavigationRef.current = true
        router.push(targetHref)
        return
      }
      setNavFailureDialog({
        targetHref,
        error: res.error || 'Could not save your draft changes before leaving.',
      })
    },
    [effectiveConfirmation, flushPendingSaveBeforeNavigate, router]
  )

  useEffect(() => {
    if (effectiveConfirmation) return

    function handleDocumentAnchorClick(e: MouseEvent) {
      if (allowNextNavigationRef.current) return
      if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) {
        return
      }
      const target = e.target
      if (!(target instanceof Element)) return
      const anchor = target.closest('a[href]')
      if (!(anchor instanceof HTMLAnchorElement)) return
      if (anchor.target && anchor.target !== '_self') return
      const hrefAttr = anchor.getAttribute('href')
      if (!hrefAttr || hrefAttr.startsWith('#') || !hrefAttr.startsWith('/')) return
      const currentFull = `${window.location.pathname}${window.location.search}`
      if (hrefAttr === currentFull || hrefAttr === window.location.pathname) return
      if (flushingNav) {
        e.preventDefault()
        e.stopPropagation()
        return
      }
      if (!hasPendingNavigationWork()) return

      e.preventDefault()
      e.stopPropagation()
      void navigateSafely(hrefAttr)
    }

    document.addEventListener('click', handleDocumentAnchorClick, { capture: true })
    return () => {
      document.removeEventListener('click', handleDocumentAnchorClick, { capture: true })
    }
  }, [effectiveConfirmation, flushingNav, hasPendingNavigationWork, navigateSafely])

  function handleBack() {
    const idx = REGISTRATION_STEPS.findIndex((s) => s.id === effectiveStep)
    if (idx > 0) {
      navigateToStep(REGISTRATION_STEPS[idx - 1].id)
    }
  }

  function handleContinue() {
    const idx = REGISTRATION_STEPS.findIndex((s) => s.id === effectiveStep)
    if (idx >= 0 && idx < REGISTRATION_STEPS.length - 1) {
      const nextStep = REGISTRATION_STEPS[idx + 1].id
      if (nextStep === 'REVIEW') setCameFromReview(false)
      navigateToStep(nextStep)
    }
  }

  function handleQuickReview() {
    const check = validateQuickRegistrationEssentials(formState)
    if (!check.valid) {
      setFieldErrors((prev) => ({ ...prev, ...check.errors }))
      const firstField = Object.keys(check.errors)[0]
      focusFirstFieldInStep(firstField)
      return
    }
    setCameFromReview(false)
    navigateToStep('REVIEW')
  }

  function handleReturnToReview() {
    setCameFromReview(false)
    navigateToStep('REVIEW')
  }

  async function handleSubmit() {
    const res = await submitRegistration()
    if (!res.ok && res.firstInvalidField) {
      focusFirstFieldInStep(res.firstInvalidField)
    }
  }

  return (
    <div className="mx-auto w-full max-w-[1140px]">
      <div className="rounded-[8px] border border-border/70 bg-card px-5 py-6 sm:px-8 sm:py-7">
        <RegistrationHeader
          title="Register Student"
          studentCode={effectiveConfirmation?.student.code ?? formState.code}
          saveStatus={saveStatus}
          lastSavedAt={lastSavedAt}
          saveErrorMessage={saveErrorMessage}
          isSubmitting={isSubmitting}
          isCompleted={Boolean(effectiveConfirmation)}
          onOpenPreview={() => setPreviewOpen(true)}
          onSaveDraft={() => void saveDraftNow()}
          onNavigateBack={() => void navigateSafely('/institute/students')}
        />

        {conflict && !effectiveConfirmation && (
          <div
            role="alert"
            className="mt-5 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 rounded-[6px] border border-[#B91C1C]/40 bg-[#B91C1C]/5 dark:border-destructive/40 dark:bg-destructive/10 px-4 py-3.5"
          >
            <div className="flex items-start gap-2.5 text-[13px] text-[#18181B] dark:text-foreground">
              <AlertTriangle className="h-4 w-4 mt-0.5 shrink-0 text-[#B91C1C] dark:text-destructive" aria-hidden="true" />
              <div>
                <p className="font-medium text-[#B91C1C] dark:text-destructive">
                  {conflict.message}
                </p>
                <p className="text-[#52525B] dark:text-muted-foreground mt-0.5">
                  Your unsaved changes are preserved in memory. Preview them or reload the latest server draft.
                </p>
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-2 shrink-0">
              <Button
                type="button"
                variant="outline"
                onClick={() => setPreviewOpen(true)}
                className={REG_OUTLINE_BUTTON_CLASS}
              >
                Review Input
              </Button>
              <Button
                type="button"
                variant="outline"
                onClick={() => void reloadLatestDraft()}
                className={REG_OUTLINE_BUTTON_CLASS}
              >
                <RefreshCw className="h-3.5 w-3.5 mr-1.5" aria-hidden="true" />
                Reload Latest
              </Button>
            </div>
          </div>
        )}

        <div className="mt-7 flex flex-col lg:flex-row lg:items-start gap-6 lg:gap-10">
          {!effectiveConfirmation && (
            <RegistrationStepNavigation
              currentStep={effectiveStep}
              formState={formState}
              documents={documents}
              stepErrors={stepErrors}
              onSelectStep={handleSelectStep}
            />
          )}

          <div ref={formAreaRef} className="min-w-0 flex-1 max-w-[820px] flex flex-col">
            <div className="flex-1 pb-24 sm:pb-12 scroll-pb-28 lg:min-h-[380px] transition-opacity duration-150 ease-out motion-reduce:transition-none">
              {effectiveStep === 'PERSONAL' && !effectiveConfirmation && (
                <PersonalDetailsStep
                  formState={formState}
                  companies={companies}
                  draftPersisted={Boolean(draftId)}
                  fieldErrors={fieldErrors}
                  onChange={(patch, clearErrors) =>
                    updateFormState((prev) => ({ ...prev, ...patch }), {
                      clearFieldErrors: clearErrors,
                    })
                  }
                  onBlurFieldError={setFieldError}
                />
              )}

              {effectiveStep === 'CONTACT' && !effectiveConfirmation && (
                <ContactAddressStep
                  formState={formState}
                  fieldErrors={fieldErrors}
                  onChange={(patch, clearErrors) =>
                    updateFormState((prev) => ({ ...prev, ...patch }), {
                      clearFieldErrors: clearErrors,
                    })
                  }
                  onBlurFieldError={setFieldError}
                />
              )}

              {effectiveStep === 'EDUCATION' && !effectiveConfirmation && (
                <EducationStep
                  educations={formState.educations}
                  fieldErrors={fieldErrors}
                  onChangeEducations={(educations, clearPrefix) =>
                    updateFormState(
                      (prev) => ({ ...prev, educations }),
                      {
                        clearFieldErrors: clearPrefix
                          ? Object.keys(fieldErrors).filter((k) => k.startsWith(clearPrefix))
                          : undefined,
                      }
                    )
                  }
                />
              )}

              {effectiveStep === 'TRAINING' && !effectiveConfirmation && (
                <TrainingStep
                  formState={formState}
                  initialCourses={courses}
                  initialBatches={batches}
                  initialLoadError={trainingLoadError}
                  fieldErrors={fieldErrors}
                  onChange={(patch, clearErrors) =>
                    updateFormState((prev) => ({ ...prev, ...patch }), {
                      clearFieldErrors: clearErrors,
                    })
                  }
                />
              )}

              {effectiveStep === 'CAREER' && !effectiveConfirmation && (
                <CareerPreferencesStep
                  careerPreference={formState.careerPreference}
                  fieldErrors={fieldErrors}
                  onChangeCareerPreference={(patch, clearFields) =>
                    updateFormState(
                      (prev) => ({
                        ...prev,
                        careerPreference: { ...prev.careerPreference, ...patch },
                      }),
                      { clearFieldErrors: clearFields }
                    )
                  }
                  onBlurFieldError={setFieldError}
                />
              )}

              {effectiveStep === 'SKILLS' && !effectiveConfirmation && (
                <TechnicalSkillsStep
                  formState={formState}
                  fieldErrors={fieldErrors}
                  onChange={(patch, clearErrors) =>
                    updateFormState((prev) => ({ ...prev, ...patch }), {
                      clearFieldErrors: clearErrors,
                    })
                  }
                  onBlurFieldError={setFieldError}
                />
              )}

              {effectiveStep === 'DOCUMENTS' && !effectiveConfirmation && (
                <DocumentsStep
                  documents={documents}
                  ensureDraftPersisted={ensureDraftPersisted}
                  onDocumentsChange={setDocuments}
                />
              )}

              {(effectiveStep === 'REVIEW' || effectiveConfirmation) && (
                <ReviewSubmitStep
                  formState={formState}
                  documents={documents}
                  courses={courses}
                  batches={batches}
                  submitError={submitError}
                  submittedConfirmation={effectiveConfirmation}
                  onEditFromReview={handleEditFromReview}
                  onRegisterAnother={resetForNewStudent}
                />
              )}
            </div>

            {!effectiveConfirmation && (
              <RegistrationFooter
                currentStep={effectiveStep}
                canQuickReview={quickValidation.valid}
                cameFromReview={cameFromReview}
                isSubmitting={isSubmitting}
                onBack={handleBack}
                onContinue={handleContinue}
                onQuickReview={handleQuickReview}
                onReturnToReview={handleReturnToReview}
                onSubmit={() => void handleSubmit()}
              />
            )}
          </div>
        </div>
      </div>

      {previewOpen && (
        <RegistrationPreviewDrawer
          open={true}
          onOpenChange={setPreviewOpen}
          formState={formState}
          documents={documents}
          courses={courses}
          batches={batches}
          onEditStep={handleEditFromReview}
        />
      )}

      <AlertDialog
        open={Boolean(navFailureDialog)}
        onOpenChange={(next) => {
          if (!next) setNavFailureDialog(null)
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Draft changes could not be saved</AlertDialogTitle>
            <AlertDialogDescription>
              {navFailureDialog?.error} Stay on this page to keep your changes and retry saving, or leave without saving the latest edits.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel className="min-h-11">Stay &amp; Review</AlertDialogCancel>
            <Button
              type="button"
              variant="outline"
              disabled={flushingNav}
              onClick={() => {
                if (!navFailureDialog) return
                const href = navFailureDialog.targetHref
                setNavFailureDialog(null)
                void navigateSafely(href)
              }}
              className="min-h-11"
            >
              Retry Save &amp; Leave
            </Button>
            <AlertDialogAction
              onClick={() => {
                if (!navFailureDialog) return
                const href = navFailureDialog.targetHref
                allowNextNavigationRef.current = true
                setNavFailureDialog(null)
                router.push(href)
              }}
              className="min-h-11 bg-[#B91C1C] text-white hover:bg-[#B91C1C]/90"
            >
              Leave Without Saving
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  )
}
