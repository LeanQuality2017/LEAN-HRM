'use client'

import type { RefObject } from 'react'
import type { TutorialStep } from '@/lib/tutorial/types'
import { StepNavigationControls } from './step-navigation-controls'
import { TutorialProgress } from './tutorial-progress'

interface TutorialTooltipProps {
  step: TutorialStep
  index: number
  total: number
  positionRef: RefObject<HTMLDivElement | null>
  cardRef: RefObject<HTMLDivElement | null>
  onBack: () => void
  onNext: () => void
  onSkip: () => void
  onReplay: () => void
}

export function TutorialTooltip({
  step,
  index,
  total,
  positionRef,
  cardRef,
  onBack,
  onNext,
  onSkip,
  onReplay,
}: TutorialTooltipProps) {
  const isFirst = index === 0
  const isLast = index === total - 1
  const titleId = `tutorial-title-${step.id}`
  const descriptionId = `tutorial-desc-${step.id}`

  return (
    <div
      ref={positionRef}
      data-tutorial-tooltip=""
      data-placement="bottom"
      className="fixed left-0 top-0 z-10 w-[min(360px,calc(100vw-24px))] will-change-transform"
    >
      <div
        ref={cardRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={descriptionId}
        tabIndex={-1}
        className="rounded-xl border border-border bg-card p-5 text-card-foreground shadow-xl outline-none"
      >
          <div className="flex items-center justify-between gap-3">
            <span className="text-xs font-medium tabular-nums text-muted-foreground">
              Step {index + 1} of {total}
            </span>
            <button
              type="button"
              onClick={onSkip}
              className="inline-flex min-h-11 min-w-11 items-center justify-center rounded-md px-2 text-xs font-medium text-muted-foreground transition-colors duration-150 ease-out hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring motion-reduce:transition-none"
            >
              Skip
            </button>
          </div>
          <TutorialProgress current={index + 1} total={total} />
          <h2 id={titleId} className="mt-3 text-base font-semibold text-foreground">
            {step.title}
          </h2>
          <p id={descriptionId} className="mt-1.5 text-sm leading-relaxed text-muted-foreground">
            {step.description}
          </p>
          <div aria-live="polite" className="sr-only">
            Step {index + 1} of {total}: {step.title}
          </div>
        <StepNavigationControls
          isFirst={isFirst}
          isLast={isLast}
          onBack={onBack}
          onNext={onNext}
          onReplay={onReplay}
        />
      </div>
    </div>
  )
}
