'use client'

import { useMemo, useState } from 'react'
import { CheckCircle2, Compass, Eye, Play, RotateCcw, Sparkles, Wrench } from 'lucide-react'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { Button } from '@/components/ui/button'
import type {
  LearningMode,
  MissionDefinition,
  MissionStatus,
  TutorialCategory,
  TutorialDefinition,
} from '@/lib/tutorial/types'
import { SUPER_ADMIN_FRESH_START_MISSION_ID } from '@/lib/tutorial/missions/super-admin-fresh-start'
import { TutorialProgress } from './tutorial-progress'

const CATEGORY_LABELS: Record<TutorialCategory | 'all', string> = {
  all: 'All',
  onboarding: 'Start',
  setup: 'Setup',
  employees: 'Employees',
  'attendance-leave': 'Attendance & Leave',
  payroll: 'Payroll',
  institute: 'Institute',
  operations: 'Operations',
  'account-admin': 'Account & Admin',
}

interface LearningHubDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  role: string
  preferredMode: LearningMode
  onPreferredModeChange: (mode: LearningMode) => void
  tutorials: TutorialDefinition[]
  missions: MissionDefinition[]
  isTutorialCompleted: (id: string) => boolean
  getMissionStatus: (id: string, mode?: LearningMode) => MissionStatus | null
  onStartTutorial: (tutorial: TutorialDefinition) => void
  onStartMission: (mission: MissionDefinition, mode?: LearningMode) => void
  onRestartOnboarding: () => void
}

export function LearningHubDialog({
  open,
  onOpenChange,
  role,
  preferredMode,
  onPreferredModeChange,
  tutorials,
  missions,
  isTutorialCompleted,
  getMissionStatus,
  onStartTutorial,
  onStartMission,
  onRestartOnboarding,
}: LearningHubDialogProps) {
  const [category, setCategory] = useState<TutorialCategory | 'all'>('all')

  const availableCategories = useMemo(() => {
    const present = new Set<TutorialCategory>()
    for (const m of missions) {
      if (m.category) present.add(m.category)
    }
    for (const t of tutorials) {
      if (t.category) present.add(t.category)
    }
    return (['all', ...Array.from(present)] as Array<TutorialCategory | 'all'>)
  }, [missions, tutorials])

  const filteredMissions = useMemo(
    () => (category === 'all' ? missions : missions.filter((m) => m.category === category)),
    [category, missions]
  )
  const filteredTutorials = useMemo(
    () => (category === 'all' ? tutorials : tutorials.filter((t) => t.category === category)),
    [category, tutorials]
  )

  const resumableMission = useMemo(
    () =>
      missions.find((m) => {
        const status = getMissionStatus(m.id, preferredMode)
        return status === 'in_progress' || status === 'paused'
      }) ?? null,
    [getMissionStatus, missions, preferredMode]
  )

  const guidedSetupMission = useMemo(
    () =>
      role === 'SUPER_ADMIN'
        ? missions.find((m) => m.id === SUPER_ADMIN_FRESH_START_MISSION_ID) ?? null
        : null,
    [missions, role]
  )

  const totalItems = tutorials.length + missions.length
  const completedCount =
    tutorials.filter((t) => isTutorialCompleted(t.id)).length +
    missions.filter((m) => getMissionStatus(m.id, preferredMode) === 'completed').length

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        data-learning-hub=""
        className="max-w-3xl max-h-[85vh] flex flex-col gap-4 overflow-hidden p-5 sm:p-6"
      >
        <DialogHeader className="space-y-1 pr-6">
          <DialogTitle className="text-lg font-semibold text-foreground">
            Learning Center
          </DialogTitle>
          <DialogDescription className="text-xs text-muted-foreground">
            Interactive guides and module tours available for your role ({role.replaceAll('_', ' ')}).
            Progress is saved privately per account and company.
          </DialogDescription>
          <div className="pt-2">
            <div className="flex items-center justify-between text-xs text-muted-foreground tabular-nums">
              <span>Overall progress</span>
              <span>
                {completedCount} of {totalItems} completed
              </span>
            </div>
            <TutorialProgress current={completedCount} total={Math.max(totalItems, 1)} />
          </div>
        </DialogHeader>

        {/* Learning mode selector */}
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border bg-muted/40 px-3 py-2.5">
          <div className="space-y-0.5">
            <span className="text-xs font-semibold text-foreground">Learning mode</span>
            <p className="text-[11px] text-muted-foreground">
              {preferredMode === 'explore'
                ? 'Explore Mode: preview steps and pages without modifying data.'
                : 'Practice Mode: perform actual workflows with step verification.'}
            </p>
          </div>
          <div
            role="group"
            aria-label="Learning mode"
            className="inline-flex rounded-lg border border-border bg-card p-0.5"
          >
            <button
              type="button"
              data-hub-mode="explore"
              aria-pressed={preferredMode === 'explore'}
              onClick={() => onPreferredModeChange('explore')}
              className={`inline-flex min-h-9 items-center gap-1.5 rounded-md px-3 text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${
                preferredMode === 'explore'
                  ? 'bg-primary text-primary-foreground'
                  : 'text-muted-foreground hover:text-foreground'
              }`}
            >
              <Eye className="h-3.5 w-3.5" aria-hidden="true" />
              Explore
            </button>
            <button
              type="button"
              data-hub-mode="practice"
              aria-pressed={preferredMode === 'practice'}
              onClick={() => onPreferredModeChange('practice')}
              className={`inline-flex min-h-9 items-center gap-1.5 rounded-md px-3 text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${
                preferredMode === 'practice'
                  ? 'bg-primary text-primary-foreground'
                  : 'text-muted-foreground hover:text-foreground'
              }`}
            >
              <Wrench className="h-3.5 w-3.5" aria-hidden="true" />
              Practice
            </button>
          </div>
        </div>

        {/* Quick actions */}
        {(resumableMission || guidedSetupMission) && (
          <div className="flex flex-wrap items-center gap-2 rounded-lg border border-border bg-muted/40 px-3 py-2.5">
            {resumableMission && (
              <Button
                type="button"
                size="sm"
                className="min-h-10 transition-transform duration-150 ease-out active:scale-[0.97] motion-reduce:transform-none motion-reduce:transition-none"
                onClick={() => onStartMission(resumableMission, preferredMode)}
              >
                <Play className="h-3.5 w-3.5 mr-1.5" aria-hidden="true" />
                Continue Learning: {resumableMission.title}
              </Button>
            )}
            {guidedSetupMission && guidedSetupMission.id !== resumableMission?.id && (
              <Button
                type="button"
                variant={resumableMission ? 'outline' : 'default'}
                size="sm"
                className="min-h-10 transition-transform duration-150 ease-out active:scale-[0.97] motion-reduce:transform-none motion-reduce:transition-none"
                onClick={() => onStartMission(guidedSetupMission, preferredMode)}
              >
                <Compass className="h-3.5 w-3.5 mr-1.5" aria-hidden="true" />
                Start Guided Setup
              </Button>
            )}
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className="min-h-10 ml-auto text-muted-foreground"
              onClick={onRestartOnboarding}
            >
              Show Welcome Card
            </Button>
          </div>
        )}

        {!resumableMission && !guidedSetupMission && (
          <div className="flex justify-end">
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className="min-h-9 text-xs text-muted-foreground"
              onClick={onRestartOnboarding}
            >
              Show Welcome Card
            </Button>
          </div>
        )}

        {/* Category chips */}
        <div className="flex flex-wrap gap-1.5 border-b border-border pb-3">
          {availableCategories.map((cat) => {
            const active = category === cat
            return (
              <button
                key={cat}
                type="button"
                aria-pressed={active}
                onClick={() => setCategory(cat)}
                className={`inline-flex min-h-9 items-center rounded-lg border px-2.5 text-xs font-medium transition-colors duration-150 ease-out focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring motion-reduce:transition-none ${
                  active
                    ? 'border-primary bg-primary text-primary-foreground'
                    : 'border-border bg-card text-muted-foreground hover:bg-muted hover:text-foreground'
                }`}
              >
                {CATEGORY_LABELS[cat]}
              </button>
            )
          })}
        </div>

        {/* Scrollable list */}
        <div className="flex-1 overflow-y-auto space-y-5 pr-1">
          {filteredMissions.length > 0 && (
            <section aria-labelledby="hub-missions-heading" className="space-y-2">
              <h3
                id="hub-missions-heading"
                className="flex items-center gap-1.5 text-xs font-semibold text-foreground"
              >
                <Compass className="h-3.5 w-3.5 text-primary" aria-hidden="true" />
                Interactive Missions ({filteredMissions.length})
              </h3>
              <div className="divide-y divide-border rounded-lg border border-border bg-card">
                {filteredMissions.map((mission) => {
                  const status = getMissionStatus(mission.id, preferredMode)
                  const done = status === 'completed'
                  const inProgress = status === 'in_progress' || status === 'paused'
                  return (
                    <div
                      key={mission.id}
                      className="flex flex-col gap-2.5 p-3.5 sm:flex-row sm:items-center sm:justify-between"
                    >
                      <div className="min-w-0 space-y-0.5">
                        <div className="flex flex-wrap items-center gap-2">
                          {done && (
                            <CheckCircle2
                              className="h-4 w-4 shrink-0 text-success"
                              aria-hidden="true"
                            />
                          )}
                          <span className="text-sm font-medium text-foreground">
                            {mission.title}
                          </span>
                          <span className="rounded bg-muted px-1.5 py-0.5 text-[10px] font-medium text-muted-foreground">
                            {mission.depth === 'interactive' ? 'Interactive' : 'Guided'}
                          </span>
                          <span className="text-[11px] text-muted-foreground tabular-nums">
                            {mission.steps.length} {mission.steps.length === 1 ? 'step' : 'steps'}
                          </span>
                        </div>
                        <p className="text-xs leading-relaxed text-muted-foreground">
                          {mission.objective}
                        </p>
                      </div>
                      <Button
                        type="button"
                        variant={inProgress ? 'default' : 'outline'}
                        size="sm"
                        className="min-h-10 shrink-0 transition-transform duration-150 ease-out active:scale-[0.97] motion-reduce:transform-none motion-reduce:transition-none"
                        onClick={() => onStartMission(mission, preferredMode)}
                      >
                        {done ? (
                          <>
                            <RotateCcw className="h-3.5 w-3.5 mr-1.5" aria-hidden="true" />
                            Replay
                          </>
                        ) : inProgress ? (
                          <>
                            <Play className="h-3.5 w-3.5 mr-1.5" aria-hidden="true" />
                            Resume
                          </>
                        ) : (
                          <>
                            <Play className="h-3.5 w-3.5 mr-1.5" aria-hidden="true" />
                            {preferredMode === 'explore' ? 'Explore Guide' : 'Start Practice'}
                          </>
                        )}
                      </Button>
                    </div>
                  )
                })}
              </div>
            </section>
          )}

          {filteredTutorials.length > 0 && (
            <section aria-labelledby="hub-tours-heading" className="space-y-2">
              <h3
                id="hub-tours-heading"
                className="flex items-center gap-1.5 text-xs font-semibold text-foreground"
              >
                <Sparkles className="h-3.5 w-3.5 text-primary" aria-hidden="true" />
                Spotlight Tours ({filteredTutorials.length})
              </h3>
              <div className="divide-y divide-border rounded-lg border border-border bg-card">
                {filteredTutorials.map((tutorial) => {
                  const done = isTutorialCompleted(tutorial.id)
                  return (
                    <div
                      key={tutorial.id}
                      className="flex flex-col gap-2.5 p-3.5 sm:flex-row sm:items-center sm:justify-between"
                    >
                      <div className="min-w-0 space-y-0.5">
                        <div className="flex flex-wrap items-center gap-2">
                          {done && (
                            <CheckCircle2
                              className="h-4 w-4 shrink-0 text-success"
                              aria-hidden="true"
                            />
                          )}
                          <span className="text-sm font-medium text-foreground">
                            {tutorial.title}
                          </span>
                          <span className="text-[11px] text-muted-foreground tabular-nums">
                            {tutorial.steps.length} {tutorial.steps.length === 1 ? 'step' : 'steps'}
                          </span>
                        </div>
                        <p className="text-xs leading-relaxed text-muted-foreground">
                          {tutorial.description}
                        </p>
                      </div>
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        className="min-h-10 shrink-0 transition-transform duration-150 ease-out active:scale-[0.97] motion-reduce:transform-none motion-reduce:transition-none"
                        onClick={() => onStartTutorial(tutorial)}
                      >
                        {done ? (
                          <>
                            <RotateCcw className="h-3.5 w-3.5 mr-1.5" aria-hidden="true" />
                            Replay
                          </>
                        ) : (
                          <>
                            <Play className="h-3.5 w-3.5 mr-1.5" aria-hidden="true" />
                            Start Tutorial
                          </>
                        )}
                      </Button>
                    </div>
                  )
                })}
              </div>
            </section>
          )}
        </div>
      </DialogContent>
    </Dialog>
  )
}
