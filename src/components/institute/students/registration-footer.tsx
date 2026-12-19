'use client'

import { Loader2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import {
  REGISTRATION_STEPS,
  type RegistrationStepId,
} from './registration-types'
import { REG_OUTLINE_BUTTON_CLASS, REG_PRIMARY_BUTTON_CLASS } from './form-primitives'

export function RegistrationFooter({
  currentStep,
  canQuickReview,
  cameFromReview,
  isSubmitting,
  onBack,
  onContinue,
  onQuickReview,
  onReturnToReview,
  onSubmit,
}: {
  currentStep: RegistrationStepId
  canQuickReview: boolean
  cameFromReview: boolean
  isSubmitting: boolean
  onBack: () => void
  onContinue: () => void
  onQuickReview: () => void
  onReturnToReview: () => void
  onSubmit: () => void
}) {
  const index = REGISTRATION_STEPS.findIndex((s) => s.id === currentStep)
  const isFirst = index <= 0
  const isLast = currentStep === 'REVIEW'

  return (
    <div className="sticky bottom-0 z-20 mt-auto bg-card/95 backdrop-blur-xs pt-4 pb-[max(0.75rem,env(safe-area-inset-bottom))]">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          {!isFirst && (
            <Button
              type="button"
              variant="outline"
              onClick={onBack}
              disabled={isSubmitting}
              className={REG_OUTLINE_BUTTON_CLASS}
            >
              Back
            </Button>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2.5 ml-auto">
          {currentStep === 'PERSONAL' && canQuickReview && !cameFromReview && (
            <Button
              type="button"
              variant="outline"
              onClick={onQuickReview}
              disabled={isSubmitting}
              className={REG_OUTLINE_BUTTON_CLASS}
            >
              Review &amp; Register
            </Button>
          )}

          {!isLast && cameFromReview && (
            <Button
              type="button"
              variant="outline"
              onClick={onReturnToReview}
              disabled={isSubmitting}
              className={REG_OUTLINE_BUTTON_CLASS}
            >
              Return to Review
            </Button>
          )}

          {!isLast ? (
            <Button
              type="button"
              onClick={onContinue}
              disabled={isSubmitting}
              className={REG_PRIMARY_BUTTON_CLASS}
            >
              Continue
            </Button>
          ) : (
            <Button
              type="button"
              onClick={onSubmit}
              disabled={isSubmitting}
              className={REG_PRIMARY_BUTTON_CLASS}
            >
              {isSubmitting && (
                <Loader2 className="h-4 w-4 mr-2 animate-spin motion-reduce:animate-none" aria-hidden="true" />
              )}
              Register Student
            </Button>
          )}
        </div>
      </div>
    </div>
  )
}
