'use client'

import { useState } from 'react'
import { Check, ChevronDown } from 'lucide-react'
import { cn } from '@/lib/utils'
import {
  REGISTRATION_STEPS,
  isStepCompleted,
  type DraftDocumentItem,
  type RegistrationStepId,
  type StudentRegistrationFormState,
} from './registration-types'

export function RegistrationStepNavigation({
  currentStep,
  formState,
  documents,
  stepErrors,
  onSelectStep,
}: {
  currentStep: RegistrationStepId
  formState: StudentRegistrationFormState
  documents: ReadonlyArray<DraftDocumentItem>
  stepErrors: Partial<Record<RegistrationStepId, boolean>>
  onSelectStep: (stepId: RegistrationStepId) => void
}) {
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false)
  const currentIndex = REGISTRATION_STEPS.findIndex((s) => s.id === currentStep)
  const currentMeta = REGISTRATION_STEPS[currentIndex >= 0 ? currentIndex : 0]

  return (
    <>
      {/* Desktop vertical step navigation (200-232px) */}
      <nav
        aria-label="Registration steps"
        className="hidden lg:block w-[216px] shrink-0 pt-1"
      >
        <ol className="space-y-1">
          {REGISTRATION_STEPS.map((step) => {
            const active = step.id === currentStep
            const completed = !active && isStepCompleted(step.id, formState, documents)
            const hasError = Boolean(stepErrors[step.id])

            return (
              <li key={step.id}>
                <button
                  type="button"
                  onClick={() => onSelectStep(step.id)}
                  aria-current={active ? 'step' : undefined}
                  className={cn(
                    'group flex w-full items-center gap-3 rounded-[6px] px-2 py-2.5 text-left text-[14px] font-medium transition-colors duration-150 ease-out motion-reduce:transition-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#B45309] min-h-11',
                    active
                      ? 'text-[#92400E] dark:text-amber-400 font-semibold'
                      : hasError
                        ? 'text-[#B91C1C] dark:text-destructive hover:text-[#B91C1C]'
                        : 'text-[#52525B] dark:text-muted-foreground hover:text-[#18181B] dark:hover:text-foreground'
                  )}
                >
                  <span
                    className={cn(
                      'w-6 shrink-0 font-mono text-[13px] tabular-nums',
                      active
                        ? 'text-[#92400E] dark:text-amber-400 font-semibold'
                        : 'text-[#71717A] dark:text-muted-foreground group-hover:text-[#18181B] dark:group-hover:text-foreground'
                    )}
                  >
                    {step.number}
                  </span>
                  <span className="flex-1 truncate">{step.title}</span>
                  {completed && !hasError && (
                    <Check
                      className="h-3.5 w-3.5 shrink-0 text-[#166534] dark:text-success"
                      aria-label="Completed"
                    />
                  )}
                </button>
              </li>
            )
          })}
        </ol>
      </nav>

      {/* Mobile and compact tablet step selector */}
      <div className="lg:hidden">
        <div className="relative">
          <button
            type="button"
            onClick={() => setMobileMenuOpen((prev) => !prev)}
            aria-expanded={mobileMenuOpen}
            aria-controls="mobile-registration-step-list"
            className="flex w-full items-center justify-between rounded-[6px] border border-[#D4D4D8] dark:border-input bg-card px-3.5 min-h-11 text-left transition-colors duration-150 ease-out motion-reduce:transition-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#B45309]"
          >
            <span className="flex items-center gap-2.5 min-w-0">
              <span className="font-mono text-[13px] font-medium text-[#92400E] dark:text-amber-400 tabular-nums shrink-0">
                Step {currentMeta.number} of 0{REGISTRATION_STEPS.length}
              </span>
              <span className="truncate text-[14px] font-medium text-[#18181B] dark:text-foreground">
                {currentMeta.title}
              </span>
            </span>
            <ChevronDown
              className={cn(
                'h-4 w-4 shrink-0 text-[#52525B] dark:text-muted-foreground transition-transform duration-150 motion-reduce:transition-none',
                mobileMenuOpen && 'rotate-180'
              )}
              aria-hidden="true"
            />
          </button>

          {mobileMenuOpen && (
            <div
              id="mobile-registration-step-list"
              role="region"
              aria-label="Jump to registration step"
              className="mt-1.5 rounded-[6px] border border-[#D4D4D8] dark:border-input bg-card p-1.5 shadow-sm"
            >
              <ol className="grid grid-cols-1 sm:grid-cols-2 gap-0.5">
                {REGISTRATION_STEPS.map((step) => {
                  const active = step.id === currentStep
                  const completed = !active && isStepCompleted(step.id, formState, documents)
                  const hasError = Boolean(stepErrors[step.id])

                  return (
                    <li key={step.id}>
                      <button
                        type="button"
                        onClick={() => {
                          onSelectStep(step.id)
                          setMobileMenuOpen(false)
                        }}
                        aria-current={active ? 'step' : undefined}
                        className={cn(
                          'flex w-full items-center gap-2.5 rounded-[6px] px-3 min-h-11 text-left text-[14px] font-medium transition-colors duration-150 motion-reduce:transition-none focus-visible:outline-2 focus-visible:outline-[#B45309]',
                          active
                            ? 'text-[#92400E] dark:text-amber-400 font-semibold bg-muted/40'
                            : hasError
                              ? 'text-[#B91C1C] dark:text-destructive hover:bg-muted/40'
                              : 'text-[#52525B] dark:text-muted-foreground hover:text-[#18181B] dark:hover:text-foreground hover:bg-muted/40'
                        )}
                      >
                        <span className="font-mono text-[13px] tabular-nums">{step.number}</span>
                        <span className="flex-1 truncate">{step.title}</span>
                        {completed && !hasError && (
                          <Check
                            className="h-3.5 w-3.5 shrink-0 text-[#166534] dark:text-success"
                            aria-hidden="true"
                          />
                        )}
                      </button>
                    </li>
                  )
                })}
              </ol>
            </div>
          )}
        </div>
      </div>
    </>
  )
}
