'use client'

import { useEffect } from 'react'
import type { TutorialSessionState } from '@/lib/tutorial/types'
import { SpotlightOverlay } from './spotlight-overlay'
import { TutorialTooltip } from './tutorial-tooltip'
import { useTutorialStage } from './use-tutorial-stage'

interface TutorialLayerProps {
  session: TutorialSessionState
  onNext: () => void
  onBack: () => void
  onSkip: () => void
  onReplay: () => void
  onMissing: (stepId: string) => void
}

export function TutorialLayer({
  session,
  onNext,
  onBack,
  onSkip,
  onReplay,
  onMissing,
}: TutorialLayerProps) {
  const step = session.steps[session.index]
  const stage = useTutorialStage({ step, onMissing })
  const { cardRef } = stage

  useEffect(() => {
    const frame = requestAnimationFrame(() => {
      cardRef.current?.focus({ preventScroll: true })
    })
    return () => cancelAnimationFrame(frame)
  }, [cardRef])

  useEffect(() => {
    const card = cardRef.current
    if (card && !card.contains(document.activeElement)) {
      card.focus({ preventScroll: true })
    }
  }, [session.index, cardRef])

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault()
        event.stopPropagation()
        onSkip()
        return
      }
      if (event.key === 'ArrowRight') {
        event.preventDefault()
        event.stopPropagation()
        onNext()
        return
      }
      if (event.key === 'ArrowLeft') {
        event.preventDefault()
        event.stopPropagation()
        onBack()
        return
      }
      if (event.key === 'Tab') {
        const root = cardRef.current
        if (!root) return
        const focusable = Array.from(
          root.querySelectorAll<HTMLElement>(
            'button:not([disabled]), a[href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'
          )
        ).filter((element) => element.getClientRects().length > 0)
        if (focusable.length === 0) {
          event.preventDefault()
          root.focus({ preventScroll: true })
          return
        }
        const first = focusable[0]
        const last = focusable[focusable.length - 1]
        const active = document.activeElement
        if (event.shiftKey) {
          if (active === first || active === root || !root.contains(active)) {
            event.preventDefault()
            last.focus({ preventScroll: true })
          }
        } else if (active === last || active === root || !root.contains(active)) {
          event.preventDefault()
          first.focus({ preventScroll: true })
        }
      }
    }
    document.addEventListener('keydown', handleKeyDown, true)
    return () => document.removeEventListener('keydown', handleKeyDown, true)
  }, [cardRef, onBack, onNext, onSkip])

  return (
    <div
      className="fixed inset-0 z-[100]"
      role="presentation"
      data-tutorial-layer=""
    >
      <SpotlightOverlay
        maskId={stage.maskId}
        holeRef={stage.holeRef}
        ringRef={stage.ringRef}
      />
      <TutorialTooltip
        step={step}
        index={session.index}
        total={session.steps.length}
        positionRef={stage.tooltipRef}
        cardRef={stage.cardRef}
        onBack={onBack}
        onNext={onNext}
        onSkip={onSkip}
        onReplay={onReplay}
      />
    </div>
  )
}
