'use client'

import { CircleHelp } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { useTutorial } from './tutorial-provider'

interface TutorialLauncherProps {
  tutorialId: string
}

export function TutorialLauncher({ tutorialId }: TutorialLauncherProps) {
  const { startTutorial, isCompleted } = useTutorial()
  const completed = isCompleted(tutorialId)

  return (
    <Button
      type="button"
      variant="outline"
      size="default"
      data-tour="tutorial-start"
      className="min-h-11 active:scale-[0.98] motion-reduce:transform-none"
      onClick={() => startTutorial(tutorialId)}
    >
      <CircleHelp className="h-4 w-4" aria-hidden="true" />
      {completed ? 'Replay Tutorial' : 'Start Tutorial'}
    </Button>
  )
}
