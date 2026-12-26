'use client'

import { useEffect, useRef, useState } from 'react'
import { Compass, Eye, Play, Wrench, X } from 'lucide-react'
import { Button } from '@/components/ui/button'
import type { OnboardingContent } from '@/lib/tutorial/onboarding'
import type { LearningMode } from '@/lib/tutorial/types'
import { prefersReducedMotion } from './tutorial-dom'

interface OnboardingCardProps {
  open: boolean
  content: OnboardingContent
  defaultMode?: LearningMode
  onStartLearning: (mode: LearningMode) => void
  onSkip: () => void
  onRemindLater: () => void
}

/**
 * Non-blocking first-login welcome card shown once per (user, role, company)
 * on the first eligible authenticated landing page (/companies, /dashboard, etc.).
 * Uses a docked card rather than a blocking modal so navigation and forms stay usable.
 */
export function OnboardingDialog({
  open,
  content,
  defaultMode = 'explore',
  onStartLearning,
  onSkip,
  onRemindLater,
}: OnboardingCardProps) {
  const cardRef = useRef<HTMLElement | null>(null)
  const [selectedMode, setSelectedMode] = useState<LearningMode>(defaultMode)

  useEffect(() => {
    if (open) {
      setSelectedMode(defaultMode)
    }
  }, [open, defaultMode])

  useEffect(() => {
    if (!open) return
    const el = cardRef.current
    if (!el || prefersReducedMotion()) return
    const anim = el.animate(
      [
        { opacity: 0, transform: 'translate3d(0, 12px, 0) scale(0.985)' },
        { opacity: 1, transform: 'translate3d(0, 0, 0) scale(1)' },
      ],
      {
        duration: 240,
        easing: 'cubic-bezier(0.23, 1, 0.32, 1)',
        fill: 'both',
      }
    )
    return () => anim.cancel()
  }, [open])

  useEffect(() => {
    if (!open) return
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault()
        onRemindLater()
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [open, onRemindLater])

  if (!open) return null

  return (
    <aside
      ref={cardRef}
      data-onboarding-dialog=""
      role="region"
      aria-label="First-login welcome guide"
      className="fixed bottom-3 right-3 left-3 sm:left-auto sm:bottom-4 sm:right-4 z-[85] sm:w-[404px] max-w-[calc(100vw-1.5rem)] max-h-[calc(100dvh-1.5rem)] overflow-y-auto overscroll-contain rounded-xl border border-border bg-card text-card-foreground shadow-xl"
    >
      <div className="flex items-start justify-between gap-3 border-b border-border px-4 py-3.5">
        <div className="flex items-start gap-2.5 min-w-0">
          <span className="mt-0.5 inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-sidebar-accent text-primary">
            <Compass className="h-4 w-4" aria-hidden="true" />
          </span>
          <div className="min-w-0">
            <h2 className="text-sm font-semibold leading-snug text-foreground">
              {content.title}
            </h2>
            <p className="mt-0.5 text-xs leading-snug text-muted-foreground">
              {content.subtitle}
            </p>
          </div>
        </div>
        <button
          type="button"
          onClick={onRemindLater}
          aria-label="Remind me later"
          className="inline-flex min-h-9 min-w-9 shrink-0 items-center justify-center rounded-md text-muted-foreground transition-colors duration-150 ease-out hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring motion-reduce:transition-none"
        >
          <X className="h-4 w-4" aria-hidden="true" />
        </button>
      </div>

      <div className="space-y-3 px-4 py-3.5 text-xs leading-relaxed">
        <div className="space-y-1">
          <h3 className="font-semibold text-foreground">What you can do here</h3>
          <ul className="list-disc space-y-0.5 pl-4 text-muted-foreground">
            {content.responsibilities.map((item) => (
              <li key={item}>{item}</li>
            ))}
          </ul>
        </div>

        <div className="space-y-1">
          <h3 className="font-semibold text-foreground">Recommended first steps</h3>
          <ul className="list-disc space-y-0.5 pl-4 text-muted-foreground">
            {content.firstActions.map((item) => (
              <li key={item}>{item}</li>
            ))}
          </ul>
        </div>

        {content.contextualNotes.length > 0 && (
          <div className="rounded-lg border border-border bg-muted/50 px-3 py-2 space-y-1 text-foreground">
            {content.contextualNotes.map((note) => (
              <p key={note}>{note}</p>
            ))}
          </div>
        )}

        {content.launchMode === 'mission' && (
          <div className="space-y-1.5">
            <h3 className="font-semibold text-foreground">Choose learning mode</h3>
            <div
              role="radiogroup"
              aria-label="Choose learning mode"
              className="grid grid-cols-2 gap-1.5"
            >
              <button
                type="button"
                role="radio"
                data-onboarding-mode="explore"
                aria-checked={selectedMode === 'explore'}
                onClick={() => setSelectedMode('explore')}
                className={`flex flex-col items-start gap-0.5 rounded-lg border px-2.5 py-2 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${
                  selectedMode === 'explore'
                    ? 'border-primary bg-primary/5 text-foreground'
                    : 'border-border bg-card text-muted-foreground hover:bg-muted'
                }`}
              >
                <span className="inline-flex items-center gap-1 font-semibold text-foreground">
                  <Eye className="h-3.5 w-3.5" aria-hidden="true" />
                  Explore
                </span>
                <span className="text-[11px] leading-tight text-muted-foreground">
                  Just watch, no data edits
                </span>
              </button>
              <button
                type="button"
                role="radio"
                data-onboarding-mode="practice"
                aria-checked={selectedMode === 'practice'}
                onClick={() => setSelectedMode('practice')}
                className={`flex flex-col items-start gap-0.5 rounded-lg border px-2.5 py-2 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${
                  selectedMode === 'practice'
                    ? 'border-primary bg-primary/5 text-foreground'
                    : 'border-border bg-card text-muted-foreground hover:bg-muted'
                }`}
              >
                <span className="inline-flex items-center gap-1 font-semibold text-foreground">
                  <Wrench className="h-3.5 w-3.5" aria-hidden="true" />
                  Practice
                </span>
                <span className="text-[11px] leading-tight text-muted-foreground">
                  Learn by doing steps
                </span>
              </button>
            </div>
          </div>
        )}

        <div className="flex flex-col-reverse gap-2 border-t border-border pt-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex flex-wrap items-center gap-1">
            <Button
              type="button"
              variant="ghost"
              size="sm"
              data-onboarding-action="remind-later"
              className="min-h-10 px-2.5 text-muted-foreground transition-transform duration-150 ease-out active:scale-[0.97] motion-reduce:transform-none motion-reduce:transition-none"
              onClick={onRemindLater}
            >
              Remind Me Later
            </Button>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              data-onboarding-action="skip"
              className="min-h-10 px-2.5 text-muted-foreground transition-transform duration-150 ease-out active:scale-[0.97] motion-reduce:transform-none motion-reduce:transition-none"
              onClick={onSkip}
            >
              Skip Tutorial
            </Button>
          </div>
          <Button
            type="button"
            size="sm"
            data-onboarding-action="start"
            className="min-h-10 shrink-0 transition-transform duration-150 ease-out active:scale-[0.97] motion-reduce:transform-none motion-reduce:transition-none"
            onClick={() => onStartLearning(selectedMode)}
          >
            <Play className="h-3.5 w-3.5 mr-1.5" aria-hidden="true" />
            {content.primaryActionLabel}
          </Button>
        </div>
      </div>
    </aside>
  )
}
