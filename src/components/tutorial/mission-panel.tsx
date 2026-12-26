'use client'

import { useEffect, useRef, useState } from 'react'
import {
  ArrowLeft,
  ArrowRight,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Circle,
  CornerUpRight,
  Crosshair,
  ExternalLink,
  Eye,
  GripHorizontal,
  Lightbulb,
  Maximize2,
  Minimize2,
  Pause,
  Play,
  RotateCcw,
  SkipForward,
  Wrench,
  X,
} from 'lucide-react'
import { Button } from '@/components/ui/button'
import type { LearningMode, MissionSessionState } from '@/lib/tutorial/types'
import { getActionLabelForRoute } from '@/lib/tutorial/navigation'
import { matchesRoute } from '@/lib/tutorial/registry'
import { TutorialProgress } from './tutorial-progress'
import { MissionHighlight } from './mission-highlight'
import { prefersReducedMotion } from './tutorial-dom'

interface MissionPanelProps {
  session: MissionSessionState
  pathname: string
  onBack: () => void
  onNext: () => void
  onSkipStep: () => void
  onJumpToStep: (index: number) => void
  onOpenStepPage: (route: string) => void
  onSwitchMode: (mode: LearningMode) => void
  onPauseToggle: () => void
  onRestart: () => void
  onExit: () => void
  onToggleHint: () => void
  onShowMe: () => void
  onDismissHighlight: () => void
}

function formatStepNumber(num: number): string {
  return String(num).padStart(2, '0')
}

export function MissionPanel({
  session,
  pathname,
  onBack,
  onNext,
  onSkipStep,
  onJumpToStep,
  onOpenStepPage,
  onSwitchMode,
  onPauseToggle,
  onRestart,
  onExit,
  onToggleHint,
  onShowMe,
  onDismissHighlight,
}: MissionPanelProps) {
  const [navigatorOpen, setNavigatorOpen] = useState(false)
  const [minimized, setMinimized] = useState(false)
  const [dragOffset, setDragOffset] = useState<{ x: number; y: number }>({ x: 0, y: 0 })
  const dragStateRef = useRef<{
    pointerId: number
    startX: number
    startY: number
    originX: number
    originY: number
  } | null>(null)
  const panelRef = useRef<HTMLElement | null>(null)
  const stepContentRef = useRef<HTMLDivElement | null>(null)

  const {
    mission,
    steps,
    index,
    status,
    mode,
    completedStepIds,
    skippedStepIds,
    showHint,
    highlightTarget,
    missingTargetNotice,
  } = session
  const currentStep = steps[index]
  const total = steps.length
  const completedCount = completedStepIds.length
  const skippedCount = skippedStepIds.length
  const isCompleted = status === 'completed'
  const isPaused = status === 'paused'
  const isExplore = mode === 'explore'
  const onStepRoute = currentStep?.route ? matchesRoute(pathname, currentStep.route) : true
  const actionLabel = getActionLabelForRoute(currentStep?.route)

  // Subtle GPU-composited step transition (disabled under prefers-reduced-motion).
  useEffect(() => {
    const el = stepContentRef.current
    if (!el || prefersReducedMotion()) return
    const anim = el.animate(
      [
        { opacity: 0, transform: 'translate3d(0, 6px, 0)' },
        { opacity: 1, transform: 'translate3d(0, 0, 0)' },
      ],
      { duration: 180, easing: 'cubic-bezier(0.23, 1, 0.32, 1)' }
    )
    return () => anim.cancel()
  }, [index, mode, isCompleted])

  // Keyboard shortcuts when focus is not inside form controls.
  useEffect(() => {
    if (minimized || isCompleted) return
    const handleKeyDown = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null
      const tag = target?.tagName?.toLowerCase()
      if (tag === 'input' || tag === 'textarea' || tag === 'select' || target?.isContentEditable) {
        return
      }
      if (document.querySelector('[role="dialog"][data-state="open"], [role="alertdialog"][data-state="open"]')) {
        return
      }
      if (event.key === 'ArrowRight' && event.altKey) {
        event.preventDefault()
        onNext()
      } else if (event.key === 'ArrowLeft' && event.altKey && index > 0) {
        event.preventDefault()
        onBack()
      }
    }
    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [index, isCompleted, minimized, onBack, onNext])

  const handleDragStart = (event: React.PointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) return
    const target = event.target as HTMLElement
    if (target.closest('button')) return
    if (typeof window !== 'undefined' && window.innerWidth < 640) return
    dragStateRef.current = {
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      originX: dragOffset.x,
      originY: dragOffset.y,
    }
    event.currentTarget.setPointerCapture(event.pointerId)
  }

  const handleDragMove = (event: React.PointerEvent<HTMLDivElement>) => {
    const drag = dragStateRef.current
    if (!drag || drag.pointerId !== event.pointerId) return
    const dx = event.clientX - drag.startX
    const dy = event.clientY - drag.startY
    const maxLeft = Math.max(0, window.innerWidth - 420)
    const maxUp = Math.max(0, window.innerHeight - 240)
    const nextX = Math.max(-maxLeft, Math.min(0, drag.originX + dx))
    const nextY = Math.max(-maxUp, Math.min(0, drag.originY + dy))
    setDragOffset({ x: nextX, y: nextY })
  }

  const handleDragEnd = (event: React.PointerEvent<HTMLDivElement>) => {
    const drag = dragStateRef.current
    if (!drag || drag.pointerId !== event.pointerId) return
    dragStateRef.current = null
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId)
    }
  }

  if (!currentStep && !isCompleted) return null

  const progressValue = isCompleted
    ? total
    : isExplore
      ? Math.max(completedCount, index + 1)
      : Math.max(completedCount, 0)

  const unfinishedSteps = steps.filter(
    (s) => !completedStepIds.includes(s.id) && !skippedStepIds.includes(s.id)
  )

  return (
    <>
      {highlightTarget && currentStep && !isPaused && !isCompleted && (
        <MissionHighlight
          step={currentStep}
          highlightKey={highlightTarget}
          onDismiss={onDismissHighlight}
        />
      )}

      {minimized && !isCompleted ? (
        <div
          data-mission-pill=""
          role="region"
          aria-label={`Minimized guide: ${mission.title}`}
          className="pointer-events-auto fixed bottom-3 right-3 sm:bottom-4 sm:right-4 z-[95] flex items-center gap-1.5 rounded-full border border-border bg-card/95 px-3 py-1.5 text-card-foreground shadow-lg backdrop-blur transition-[transform,opacity] duration-200 ease-out motion-reduce:transition-none"
        >
          <button
            type="button"
            onClick={() => setMinimized(false)}
            aria-label="Expand guide panel"
            className="inline-flex min-h-9 items-center gap-2 rounded-full pr-2 text-xs font-medium text-foreground transition-transform duration-150 ease-out active:scale-[0.97] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring motion-reduce:transform-none"
          >
            <span className="inline-flex h-2 w-2 rounded-full bg-brand-gold" aria-hidden="true" />
            <span className="max-w-[140px] truncate">{mission.title}</span>
            <span className="rounded bg-muted px-1.5 py-0.5 text-[11px] tabular-nums text-muted-foreground">
              {Math.min(index + 1, total)}/{total}
            </span>
            <span className="hidden sm:inline text-[10px] font-medium text-muted-foreground">
              {isExplore ? 'Explore' : 'Practice'}
            </span>
            {isPaused && (
              <span className="text-[11px] text-muted-foreground">Paused</span>
            )}
            <Maximize2 className="h-3.5 w-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
          </button>
          <button
            type="button"
            onClick={onExit}
            aria-label="Exit guide"
            className="inline-flex min-h-8 min-w-8 shrink-0 items-center justify-center rounded-full text-muted-foreground transition-colors duration-150 ease-out hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring motion-reduce:transition-none"
          >
            <X className="h-3.5 w-3.5" aria-hidden="true" />
          </button>
        </div>
      ) : (
        <aside
          ref={panelRef}
          data-mission-panel=""
          data-learning-mode={mode}
          aria-label={`Interactive guide: ${mission.title}`}
          style={{
            transform:
              dragOffset.x !== 0 || dragOffset.y !== 0
                ? `translate3d(${dragOffset.x}px, ${dragOffset.y}px, 0)`
                : undefined,
          }}
          className="pointer-events-auto fixed bottom-0 left-0 right-0 sm:left-auto sm:bottom-4 sm:right-4 z-[95] sm:w-[400px] max-h-[72dvh] sm:max-h-[calc(100dvh-5rem)] flex flex-col rounded-t-2xl sm:rounded-xl border border-border bg-card text-card-foreground shadow-xl transition-opacity duration-200 ease-out motion-reduce:transition-none"
        >
          {/* Header (drag handle on desktop) */}
          <div
            onPointerDown={handleDragStart}
            onPointerMove={handleDragMove}
            onPointerUp={handleDragEnd}
            onPointerCancel={handleDragEnd}
            className="flex items-start justify-between gap-2 border-b border-border px-4 pt-2.5 pb-2.5 sm:cursor-grab active:sm:cursor-grabbing select-none shrink-0"
          >
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-1.5 sm:hidden mb-1.5 justify-center" aria-hidden="true">
                <span className="h-1 w-9 rounded-full bg-border" />
              </div>
              <div className="flex items-center gap-2">
                <GripHorizontal className="hidden sm:inline h-3.5 w-3.5 shrink-0 text-muted-foreground/60" aria-hidden="true" />
                <span className="truncate text-sm font-semibold text-foreground">
                  {mission.title}
                </span>
                {isPaused && (
                  <span className="shrink-0 rounded bg-muted px-1.5 py-0.5 text-[10px] font-medium text-muted-foreground">
                    Paused
                  </span>
                )}
              </div>
              <div className="mt-1.5 flex flex-wrap items-center justify-between gap-2">
                <span className="text-xs font-medium text-muted-foreground tabular-nums">
                  {isCompleted
                    ? `${completedCount} of ${total} completed${skippedCount > 0 ? ` · ${skippedCount} skipped` : ''}`
                    : `${Math.min(index + 1, total)} of ${total}`}
                </span>
                {/* Dual learning mode toggle */}
                <div
                  role="group"
                  aria-label="Learning mode"
                  className="inline-flex rounded-lg border border-border bg-muted/60 p-0.5"
                >
                  <button
                    type="button"
                    data-mode-switch="explore"
                    aria-pressed={isExplore}
                    onClick={() => onSwitchMode('explore')}
                    className={`inline-flex min-h-7 items-center gap-1 rounded-md px-2 text-[11px] font-medium transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${
                      isExplore
                        ? 'bg-card text-foreground shadow-sm'
                        : 'text-muted-foreground hover:text-foreground'
                    }`}
                  >
                    <Eye className="h-3 w-3" aria-hidden="true" />
                    Explore
                  </button>
                  <button
                    type="button"
                    data-mode-switch="practice"
                    aria-pressed={!isExplore}
                    onClick={() => onSwitchMode('practice')}
                    className={`inline-flex min-h-7 items-center gap-1 rounded-md px-2 text-[11px] font-medium transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${
                      !isExplore
                        ? 'bg-card text-foreground shadow-sm'
                        : 'text-muted-foreground hover:text-foreground'
                    }`}
                  >
                    <Wrench className="h-3 w-3" aria-hidden="true" />
                    Practice
                  </button>
                </div>
              </div>
            </div>
            <div className="flex items-center gap-0.5 shrink-0">
              {!isCompleted && (
                <button
                  type="button"
                  onClick={() => setMinimized(true)}
                  aria-label="Minimize guide panel"
                  title="Minimize"
                  className="inline-flex min-h-9 min-w-9 shrink-0 items-center justify-center rounded-md text-muted-foreground transition-colors duration-150 ease-out hover:bg-muted hover:text-foreground active:scale-[0.97] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring motion-reduce:transition-none motion-reduce:transform-none"
                >
                  <Minimize2 className="h-4 w-4" aria-hidden="true" />
                </button>
              )}
              <button
                type="button"
                onClick={onExit}
                aria-label="Exit guide"
                title="Exit Guide (progress saved)"
                className="inline-flex min-h-9 min-w-9 shrink-0 items-center justify-center rounded-md text-muted-foreground transition-colors duration-150 ease-out hover:bg-muted hover:text-foreground active:scale-[0.97] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring motion-reduce:transition-none motion-reduce:transform-none"
              >
                <X className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>
          </div>

          <div className="px-4 pt-1 shrink-0">
            <TutorialProgress current={progressValue} total={total} />
          </div>

          {/* Body */}
          <div ref={stepContentRef} className="flex-1 overflow-y-auto px-3.5 py-2.5 sm:px-4 sm:py-3 space-y-2.5 sm:space-y-3">
            {isCompleted ? (
              <div className="space-y-3" data-mission-complete="">
                <div className="flex items-start gap-2.5">
                  <CheckCircle2 className="mt-0.5 h-5 w-5 shrink-0 text-success" aria-hidden="true" />
                  <div className="space-y-1">
                    <h2 className="text-sm font-semibold text-foreground">
                      {mission.completionTitle}
                    </h2>
                    <p className="text-xs leading-relaxed text-muted-foreground">
                      {mission.completionMessage}
                    </p>
                  </div>
                </div>
                {skippedCount > 0 && (
                  <div className="rounded-lg border border-border bg-muted/50 px-3 py-2 text-xs text-foreground">
                    <span className="font-medium">{skippedCount} skipped {skippedCount === 1 ? 'step' : 'steps'}.</span>{' '}
                    Reopen View All Steps anytime to revisit them.
                  </div>
                )}
                {isExplore && (
                  <div className="rounded-lg border border-border bg-muted/40 px-3 py-2 text-xs text-muted-foreground">
                    Explore Mode preview complete. Switch to <span className="font-medium text-foreground">Practice</span> to perform and validate actual workflows.
                  </div>
                )}
                <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-border">
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    className="min-h-10 active:scale-[0.97] motion-reduce:transform-none"
                    onClick={onRestart}
                  >
                    <RotateCcw className="h-3.5 w-3.5 mr-1.5" aria-hidden="true" />
                    Restart
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    className="min-h-10 active:scale-[0.97] motion-reduce:transform-none"
                    onClick={onExit}
                  >
                    Exit Guide
                  </Button>
                </div>
              </div>
            ) : (
              <>
                {currentStep && (
                  <div className="space-y-1.5">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="rounded bg-muted px-1.5 py-0.5 text-[10px] font-medium text-muted-foreground">
                        {isExplore ? 'Explore · Just Watch' : 'Practice · Learn by Doing'}
                      </span>
                      {completedStepIds.includes(currentStep.id) && (
                        <span className="inline-flex items-center gap-1 rounded bg-success/10 px-1.5 py-0.5 text-[10px] font-medium text-success">
                          <Check className="h-3 w-3" aria-hidden="true" />
                          Done
                        </span>
                      )}
                      {skippedStepIds.includes(currentStep.id) && (
                        <span className="inline-flex items-center gap-1 rounded bg-amber-100 px-1.5 py-0.5 text-[10px] font-medium text-amber-800 dark:bg-amber-950 dark:text-amber-300">
                          <CornerUpRight className="h-3 w-3" aria-hidden="true" />
                          Skipped
                        </span>
                      )}
                    </div>
                    <h2 className="text-sm font-semibold text-foreground leading-snug">
                      {index + 1}. {currentStep.title.replace(/^\d+\.\s*/, '')}
                    </h2>
                    <p className="text-xs leading-relaxed text-muted-foreground">
                      {currentStep.instruction}
                    </p>
                  </div>
                )}

                {missingTargetNotice && (
                  <div
                    data-mission-missing-target=""
                    className="rounded-lg border border-amber-200 bg-amber-50/70 px-3 py-2 text-xs leading-relaxed text-amber-900 dark:border-amber-900/50 dark:bg-amber-950/40 dark:text-amber-200"
                  >
                    {missingTargetNotice}
                  </div>
                )}

                {showHint && currentStep && (
                  <div
                    data-mission-hint=""
                    className="rounded-lg border border-border bg-muted/60 px-3 py-2 text-xs leading-relaxed text-foreground"
                  >
                    {currentStep.hint}
                  </div>
                )}

                {/* Primary smart navigation CTA */}
                <div className="flex flex-wrap items-center justify-center gap-2">
                  {currentStep?.route && (
                    <Button
                      type="button"
                      size="sm"
                      data-mission-open-page=""
                      variant={onStepRoute ? 'outline' : 'default'}
                      className="min-h-10 flex-1 active:scale-[0.97] motion-reduce:transform-none"
                      onClick={() => onOpenStepPage(currentStep.route!)}
                    >
                      <span>{actionLabel}</span>
                      <ExternalLink className="h-3.5 w-3.5 ml-1.5 shrink-0" aria-hidden="true" />
                    </Button>
                  )}
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    disabled={isPaused}
                    className="min-h-10 active:scale-[0.97] motion-reduce:transform-none"
                    onClick={onShowMe}
                  >
                    <Crosshair className="h-3.5 w-3.5 mr-1.5" aria-hidden="true" />
                    Show Me
                  </Button>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    className="min-h-10 active:scale-[0.97] motion-reduce:transform-none"
                    onClick={onToggleHint}
                    aria-expanded={showHint}
                  >
                    <Lightbulb className="h-3.5 w-3.5 mr-1" aria-hidden="true" />
                    {showHint ? 'Hide' : 'Hint'}
                  </Button>
                </div>

                {/* Primary step navigation row */}
                <div className="grid grid-cols-3 gap-1.5 border-t border-border pt-2.5">
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    disabled={index <= 0}
                    className="min-h-10 px-2 active:scale-[0.97] motion-reduce:transform-none"
                    onClick={onBack}
                  >
                    <ArrowLeft className="h-3.5 w-3.5 mr-1 shrink-0" aria-hidden="true" />
                    Back
                  </Button>
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    data-mission-skip-step=""
                    className="min-h-10 px-2 text-muted-foreground hover:text-foreground active:scale-[0.97] motion-reduce:transform-none"
                    onClick={onSkipStep}
                  >
                    <SkipForward className="h-3.5 w-3.5 mr-1 shrink-0" aria-hidden="true" />
                    Skip Step
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    data-mission-next=""
                    className="min-h-10 px-2 active:scale-[0.97] motion-reduce:transform-none"
                    onClick={onNext}
                  >
                    {index === total - 1 && isExplore ? 'Finish' : 'Next'}
                    <ArrowRight className="h-3.5 w-3.5 ml-1 shrink-0" aria-hidden="true" />
                  </Button>
                </div>

                {/* Expandable interactive step navigator */}
                {navigatorOpen && (
                  <div className="rounded-lg border border-border bg-muted/30 p-2 space-y-2">
                    <div className="flex items-center justify-between px-1 text-[11px] text-muted-foreground tabular-nums">
                      <span>{completedCount} done · {skippedCount} skipped · {unfinishedSteps.length} remaining</span>
                    </div>
                    <ol
                      data-mission-checklist=""
                      className="max-h-48 space-y-0.5 overflow-y-auto text-xs"
                    >
                      {steps.map((step, i) => {
                        const done = completedStepIds.includes(step.id)
                        const skipped = skippedStepIds.includes(step.id)
                        const active = i === index
                        return (
                          <li key={step.id}>
                            <button
                              type="button"
                              data-step-jump={step.id}
                              onClick={() => onJumpToStep(i)}
                              aria-current={active ? 'step' : undefined}
                              className={`flex w-full min-h-9 items-center gap-2 rounded-md px-2 py-1.5 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${
                                active
                                  ? 'bg-accent font-medium text-foreground'
                                  : 'text-muted-foreground hover:bg-muted hover:text-foreground'
                              }`}
                            >
                              {done ? (
                                <Check className="h-3.5 w-3.5 shrink-0 text-success" aria-hidden="true" />
                              ) : skipped ? (
                                <CornerUpRight className="h-3.5 w-3.5 shrink-0 text-amber-600 dark:text-amber-400" aria-hidden="true" />
                              ) : active ? (
                                <Circle className="h-3.5 w-3.5 shrink-0 fill-brand-gold text-brand-gold" aria-hidden="true" />
                              ) : (
                                <Circle className="h-3.5 w-3.5 shrink-0 text-muted-foreground/50" aria-hidden="true" />
                              )}
                              <span className="tabular-nums text-[11px] text-muted-foreground shrink-0">
                                {formatStepNumber(i + 1)}
                              </span>
                              <span className="truncate flex-1">{step.title.replace(/^\d+\.\s*/, '')}</span>
                              {skipped && !active && (
                                <span className="text-[10px] text-amber-700 dark:text-amber-400 shrink-0">
                                  Skipped
                                </span>
                              )}
                              {active && (
                                <span className="text-[10px] font-medium text-primary shrink-0">
                                  Current
                                </span>
                              )}
                            </button>
                          </li>
                        )
                      })}
                    </ol>
                  </div>
                )}

                {/* Footer utility controls */}
                <div className="flex flex-wrap items-center justify-between gap-1 border-t border-border pt-2">
                  <button
                    type="button"
                    data-mission-toggle-steps=""
                    onClick={() => setNavigatorOpen((v) => !v)}
                    aria-expanded={navigatorOpen}
                    className="inline-flex min-h-9 items-center gap-1 rounded-md px-2 text-xs font-medium text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  >
                    View All Steps
                    {navigatorOpen ? (
                      <ChevronDown className="h-3.5 w-3.5" aria-hidden="true" />
                    ) : (
                      <ChevronUp className="h-3.5 w-3.5" aria-hidden="true" />
                    )}
                  </button>
                  <div className="flex items-center gap-0.5">
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      className="min-h-9 px-2 text-xs active:scale-[0.97] motion-reduce:transform-none"
                      onClick={onPauseToggle}
                    >
                      {isPaused ? (
                        <>
                          <Play className="h-3.5 w-3.5 mr-1" aria-hidden="true" />
                          Resume
                        </>
                      ) : (
                        <>
                          <Pause className="h-3.5 w-3.5 mr-1" aria-hidden="true" />
                          Pause
                        </>
                      )}
                    </Button>
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      title="Restart from Step 1"
                      aria-label="Restart guide"
                      className="min-h-9 px-2 text-xs text-muted-foreground hover:text-foreground active:scale-[0.97] motion-reduce:transform-none"
                      onClick={onRestart}
                    >
                      <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                    </Button>
                    <span className="mx-1 h-4 w-px bg-border" aria-hidden="true" />
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      data-mission-exit=""
                      className="min-h-9 px-2 text-xs text-muted-foreground hover:text-foreground active:scale-[0.97] motion-reduce:transform-none"
                      onClick={onExit}
                    >
                      <X className="h-3.5 w-3.5 mr-1" aria-hidden="true" />
                      Exit Guide
                    </Button>
                  </div>
                </div>
              </>
            )}
          </div>
        </aside>
      )}
    </>
  )
}
