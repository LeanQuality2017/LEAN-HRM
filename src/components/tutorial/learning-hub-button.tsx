'use client'

import { CircleHelp } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { useTutorial } from './tutorial-provider'

export function LearningHubButton() {
  const { openLearningHub, hasResumableMission } = useTutorial()

  return (
    <Button
      type="button"
      variant="ghost"
      size="sm"
      data-tour="learning-hub-trigger"
      aria-label={hasResumableMission ? 'Open Learning Center (guide in progress)' : 'Open Learning Center'}
      title="Learning Center"
      className="relative min-h-11 min-w-11 px-2.5 sm:px-3 gap-1.5 text-muted-foreground hover:text-foreground transition-transform duration-150 ease-out active:scale-[0.97] motion-reduce:transform-none motion-reduce:transition-none"
      onClick={openLearningHub}
    >
      <CircleHelp className="h-5 w-5 shrink-0" aria-hidden="true" />
      <span className="hidden sm:inline text-sm font-medium">Learn</span>
      {hasResumableMission && (
        <span
          aria-hidden="true"
          className="absolute top-2 right-2 sm:static sm:ml-0.5 h-2 w-2 rounded-full bg-brand-gold"
        />
      )}
    </Button>
  )
}
