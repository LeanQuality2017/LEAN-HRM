'use client'

import { useEffect, useState } from 'react'
import { expandRect, type TutorialRect } from '@/lib/tutorial/geometry'
import { dispatchRevealSidebarTarget } from '@/lib/tutorial/navigation'
import type { MissionStepDefinition } from '@/lib/tutorial/types'
import { ensureTutorialTargetVisible, findVisibleTutorialTarget, prefersReducedMotion } from './tutorial-dom'

interface MissionHighlightProps {
  step: MissionStepDefinition
  highlightKey: string
  onDismiss: () => void
}

/**
 * Non-blocking "Show Me" spotlight ring that reuses TUT-01 geometry helpers.
 * Automatically expands collapsed sidebar groups before measuring the target.
 */
export function MissionHighlight({ step, highlightKey, onDismiss }: MissionHighlightProps) {
  const [rect, setRect] = useState<TutorialRect | null>(null)

  useEffect(() => {
    // Request sidebar reveal if the target lives inside a collapsed group.
    if (step.target.startsWith('nav-')) {
      dispatchRevealSidebarTarget({ href: step.route, target: step.target })
    }

    const measure = () => {
      const target = findVisibleTutorialTarget({
        id: step.id,
        title: step.title,
        description: step.instruction,
        target: step.target,
        fallbackTarget: step.fallbackTarget,
      })
      if (!target) {
        setRect(null)
        return
      }
      ensureTutorialTargetVisible(target, prefersReducedMotion())
      const bounds = target.getBoundingClientRect()
      const viewport = { width: window.innerWidth, height: window.innerHeight }
      setRect(
        expandRect(
          { x: bounds.left, y: bounds.top, width: bounds.width, height: bounds.height },
          6,
          viewport
        )
      )
    }

    measure()
    const settleTimer = window.setTimeout(measure, 120)
    const dismissTimer = window.setTimeout(onDismiss, 4500)
    window.addEventListener('scroll', measure, true)
    window.addEventListener('resize', measure)
    return () => {
      window.clearTimeout(settleTimer)
      window.clearTimeout(dismissTimer)
      window.removeEventListener('scroll', measure, true)
      window.removeEventListener('resize', measure)
    }
  }, [step, highlightKey, onDismiss])

  if (!rect) return null

  return (
    <div
      aria-hidden="true"
      data-mission-highlight=""
      className="pointer-events-none fixed inset-0 z-[90]"
    >
      <div
        className="fixed left-0 top-0 rounded-xl border-2 border-brand-gold transition-[transform,width,height,opacity] duration-200 ease-out will-change-transform motion-reduce:transition-none"
        style={{
          transform: `translate3d(${rect.x}px, ${rect.y}px, 0)`,
          width: `${rect.width}px`,
          height: `${rect.height}px`,
          boxShadow: '0 0 0 4px rgb(255 200 25 / 0.22)',
        }}
      />
    </div>
  )
}
