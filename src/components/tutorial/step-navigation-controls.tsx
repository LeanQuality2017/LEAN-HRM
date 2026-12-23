'use client'

import { ArrowLeft, ArrowRight, Check, RotateCcw } from 'lucide-react'
import { Button } from '@/components/ui/button'

interface StepNavigationControlsProps {
  isFirst: boolean
  isLast: boolean
  onBack: () => void
  onNext: () => void
  onReplay: () => void
}

export function StepNavigationControls({
  isFirst,
  isLast,
  onBack,
  onNext,
  onReplay,
}: StepNavigationControlsProps) {
  return (
    <div className="mt-4 flex flex-wrap items-center justify-between gap-2">
      <Button
        type="button"
        variant="outline"
        size="default"
        className="min-h-11 active:scale-[0.98] motion-reduce:transform-none"
        onClick={onBack}
        disabled={isFirst}
      >
        <ArrowLeft className="h-4 w-4" aria-hidden="true" />
        Back
      </Button>
      <div className="flex flex-wrap items-center gap-2">
        {isLast && (
          <Button
            type="button"
            variant="outline"
            size="default"
            className="min-h-11 active:scale-[0.98] motion-reduce:transform-none"
            onClick={onReplay}
          >
            <RotateCcw className="h-4 w-4" aria-hidden="true" />
            Replay
          </Button>
        )}
        <Button
          type="button"
          size="default"
          className="min-h-11 active:scale-[0.98] motion-reduce:transform-none"
          onClick={onNext}
        >
          {isLast ? 'Finish' : 'Next'}
          {isLast ? (
            <Check className="h-4 w-4" aria-hidden="true" />
          ) : (
            <ArrowRight className="h-4 w-4" aria-hidden="true" />
          )}
        </Button>
      </div>
    </div>
  )
}
