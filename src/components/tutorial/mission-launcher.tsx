'use client'

import { CheckCircle2, Compass, Play } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { useTutorial } from './tutorial-provider'

interface MissionLauncherProps {
  missionId: string
  label?: string
}

export function MissionLauncher({
  missionId,
  label = 'Register Employee Guide',
}: MissionLauncherProps) {
  const { startMission, getMissionStatus, activeMissionId } = useTutorial()
  const status = getMissionStatus(missionId)
  const isRunning = activeMissionId === missionId

  const buttonLabel =
    status === 'completed'
      ? `${label} (Done)`
      : status === 'in_progress' || status === 'paused'
        ? `Resume: ${label}`
        : label

  return (
    <Button
      type="button"
      variant="outline"
      size="default"
      data-tour={`mission-start-${missionId}`}
      className="min-h-11 active:scale-[0.98] motion-reduce:transform-none"
      onClick={() => startMission(missionId)}
      disabled={isRunning}
    >
      {status === 'completed' ? (
        <CheckCircle2 className="h-4 w-4 text-success" aria-hidden="true" />
      ) : status === 'in_progress' || status === 'paused' ? (
        <Play className="h-4 w-4" aria-hidden="true" />
      ) : (
        <Compass className="h-4 w-4" aria-hidden="true" />
      )}
      {buttonLabel}
    </Button>
  )
}
