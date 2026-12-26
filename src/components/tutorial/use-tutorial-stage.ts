'use client'

import type { RefObject } from 'react'
import { useCallback, useEffect, useId, useLayoutEffect, useRef } from 'react'
import {
  clamp,
  computeTooltipPosition,
  easeInOutCubic,
  expandRect,
  lerpRect,
  type ResolvedPlacement,
  type TutorialRect,
} from '@/lib/tutorial/geometry'
import type { TutorialStep } from '@/lib/tutorial/types'
import {
  ensureTutorialTargetVisible,
  findVisibleTutorialTarget,
  prefersReducedMotion,
} from './tutorial-dom'

interface StageAnimation {
  from: TutorialRect
  to: TutorialRect
  startedAt: number
  duration: number
}

interface TutorialStageInput {
  step: TutorialStep
  onMissing: (stepId: string) => void
}

export interface TutorialStage {
  maskId: string
  holeRef: RefObject<SVGRectElement | null>
  ringRef: RefObject<SVGRectElement | null>
  tooltipRef: RefObject<HTMLDivElement | null>
  cardRef: RefObject<HTMLDivElement | null>
}

function toRect(rect: DOMRect): TutorialRect {
  return { x: rect.left, y: rect.top, width: rect.width, height: rect.height }
}

function transformOriginFor(placement: ResolvedPlacement): string {
  switch (placement) {
    case 'top':
      return 'center bottom'
    case 'bottom':
      return 'center top'
    case 'left':
      return 'right center'
    case 'right':
      return 'left center'
  }
}

export function useTutorialStage({ step, onMissing }: TutorialStageInput): TutorialStage {
  const rawId = useId()
  const maskId = `tutorial-mask-${rawId.replace(/[^a-zA-Z0-9_-]/g, '')}`

  const holeRef = useRef<SVGRectElement | null>(null)
  const ringRef = useRef<SVGRectElement | null>(null)
  const tooltipRef = useRef<HTMLDivElement | null>(null)
  const cardRef = useRef<HTMLDivElement | null>(null)

  const targetElRef = useRef<HTMLElement | null>(null)
  const displayedRef = useRef<TutorialRect | null>(null)
  const animationRef = useRef<StageAnimation | null>(null)
  const rafRef = useRef<number | null>(null)
  const trackRafRef = useRef<number | null>(null)
  const tooltipSizeRef = useRef({ width: 360, height: 220 })
  const enterAnimationRef = useRef<Animation | null>(null)

  const cancelMotion = useCallback(() => {
    if (rafRef.current !== null) {
      cancelAnimationFrame(rafRef.current)
      rafRef.current = null
    }
    animationRef.current = null
  }, [])

  const paint = useCallback((rect: TutorialRect) => {
    const viewport = { width: window.innerWidth, height: window.innerHeight }
    const hole = expandRect(rect, 6, viewport)
    const holeEl = holeRef.current
    if (holeEl) {
      holeEl.setAttribute('x', String(hole.x))
      holeEl.setAttribute('y', String(hole.y))
      holeEl.setAttribute('width', String(hole.width))
      holeEl.setAttribute('height', String(hole.height))
    }
    const ringEl = ringRef.current
    if (ringEl) {
      ringEl.setAttribute('x', String(hole.x))
      ringEl.setAttribute('y', String(hole.y))
      ringEl.setAttribute('width', String(hole.width))
      ringEl.setAttribute('height', String(hole.height))
    }
  }, [])

  const renderAt = useCallback(
    (rect: TutorialRect) => {
      const viewport = { width: window.innerWidth, height: window.innerHeight }
      const hole = expandRect(rect, 6, viewport)
      const position = computeTooltipPosition({
        target: hole,
        tooltip: tooltipSizeRef.current,
        viewport,
        preferred: step.placement ?? 'auto',
      })
      paint(rect)
      const tooltipEl = tooltipRef.current
      if (tooltipEl) {
        tooltipEl.style.transform = `translate3d(${position.x}px, ${position.y}px, 0)`
        tooltipEl.dataset.placement = position.placement
      }
      const cardEl = cardRef.current
      if (cardEl) {
        cardEl.style.transformOrigin = transformOriginFor(position.placement)
      }
    },
    [paint, step.placement]
  )

  const measureTooltip = useCallback(() => {
    const cardEl = cardRef.current
    if (!cardEl) return
    const width = cardEl.offsetWidth
    const height = cardEl.offsetHeight
    if (width > 0 && height > 0) {
      tooltipSizeRef.current = { width, height }
    }
  }, [])

  const startAnimation = useCallback(
    (to: TutorialRect, duration: number) => {
      const viewport = { width: window.innerWidth, height: window.innerHeight }
      const from = displayedRef.current ?? expandRect(to, 28, viewport)
      displayedRef.current = from
      animationRef.current = { from, to, startedAt: performance.now(), duration }
      if (rafRef.current !== null) cancelAnimationFrame(rafRef.current)
      renderAt(from)

      const tick = (now: number) => {
        const animation = animationRef.current
        if (!animation) return
        const progress = clamp((now - animation.startedAt) / animation.duration, 0, 1)
        const eased = easeInOutCubic(progress)
        const current = lerpRect(animation.from, animation.to, eased)
        displayedRef.current = current
        renderAt(current)
        if (progress < 1) {
          rafRef.current = requestAnimationFrame(tick)
        } else {
          rafRef.current = null
          animationRef.current = null
          displayedRef.current = animation.to
          renderAt(animation.to)
        }
      }
      rafRef.current = requestAnimationFrame(tick)
    },
    [renderAt]
  )

  const animateTo = useCallback(
    (rect: TutorialRect, duration: number, allowAnimation: boolean) => {
      const reduced = prefersReducedMotion()
      if (allowAnimation && !reduced) {
        startAnimation(rect, duration)
        return
      }
      cancelMotion()
      displayedRef.current = rect
      renderAt(rect)
    },
    [cancelMotion, renderAt, startAnimation]
  )

  const retargetAnimation = useCallback(
    (rect: TutorialRect) => {
      if (animationRef.current) {
        animationRef.current.to = rect
      } else {
        displayedRef.current = rect
        renderAt(rect)
      }
    },
    [renderAt]
  )

  useLayoutEffect(() => {
    cancelMotion()
    let cancelled = false
    let waitObserver: MutationObserver | null = null
    let waitTimer: ReturnType<typeof setTimeout> | null = null
    let waitRaf: number | null = null

    const mountTarget = (target: HTMLElement) => {
      if (cancelled) return
      targetElRef.current = target
      ensureTutorialTargetVisible(target, prefersReducedMotion())
      measureTooltip()
      const rect = toRect(target.getBoundingClientRect())
      const firstStep = displayedRef.current === null
      if (firstStep) {
        const viewport = { width: window.innerWidth, height: window.innerHeight }
        displayedRef.current = expandRect(rect, 28, viewport)
      }
      animateTo(rect, firstStep ? 380 : 340, true)

      enterAnimationRef.current?.cancel()
      const cardEl = cardRef.current
      if (cardEl && !prefersReducedMotion()) {
        enterAnimationRef.current = cardEl.animate(
          [
            { opacity: 0, transform: 'translate3d(0, 6px, 0) scale(0.985)' },
            { opacity: 1, transform: 'translate3d(0, 0, 0) scale(1)' },
          ],
          {
            duration: 220,
            easing: 'cubic-bezier(0.23, 1, 0.32, 1)',
            fill: 'both',
          }
        )
      } else if (cardEl) {
        cardEl.style.opacity = '1'
      }
    }

    const immediate = findVisibleTutorialTarget(step)
    if (immediate) {
      mountTarget(immediate)
    } else {
      // Wait briefly for hydration, tab/drawer transitions, or async mounts before skipping.
      waitObserver = new MutationObserver(() => {
        if (waitRaf !== null) return
        waitRaf = requestAnimationFrame(() => {
          waitRaf = null
          const found = findVisibleTutorialTarget(step)
          if (found) {
            waitObserver?.disconnect()
            if (waitTimer !== null) clearTimeout(waitTimer)
            mountTarget(found)
          }
        })
      })
      waitObserver.observe(document.body, { childList: true, subtree: true, attributes: true })
      waitTimer = setTimeout(() => {
        waitObserver?.disconnect()
        if (cancelled) return
        const found = findVisibleTutorialTarget(step)
        if (found) {
          mountTarget(found)
        } else {
          onMissing(step.id)
        }
      }, 450)
    }

    return () => {
      cancelled = true
      waitObserver?.disconnect()
      if (waitTimer !== null) clearTimeout(waitTimer)
      if (waitRaf !== null) cancelAnimationFrame(waitRaf)
    }
  }, [step, animateTo, cancelMotion, measureTooltip, onMissing])

  useEffect(() => {
    const scheduleTrack = () => {
      if (trackRafRef.current !== null) return
      trackRafRef.current = requestAnimationFrame(() => {
        trackRafRef.current = null
        const target = targetElRef.current
        if (!target) return
        const rect = toRect(target.getBoundingClientRect())
        retargetAnimation(rect)
      })
    }

    let missingTimer: ReturnType<typeof setTimeout> | null = null
    const clearMissingTimer = () => {
      if (missingTimer !== null) {
        clearTimeout(missingTimer)
        missingTimer = null
      }
    }

    const resolveForLayoutChange = () => {
      const target = findVisibleTutorialTarget(step)
      if (!target) {
        // Breakpoint switches can briefly hide both the primary and fallback
        // targets while layout settles. Skip only if the target stays missing.
        if (missingTimer === null) {
          missingTimer = setTimeout(() => {
            missingTimer = null
            const settledTarget = findVisibleTutorialTarget(step)
            if (!settledTarget) {
              onMissing(step.id)
              return
            }
            if (settledTarget !== targetElRef.current) {
              targetElRef.current = settledTarget
              ensureTutorialTargetVisible(settledTarget, prefersReducedMotion())
            }
            measureTooltip()
            scheduleTrack()
          }, 300)
        }
        return
      }
      clearMissingTimer()
      if (target !== targetElRef.current) {
        targetElRef.current = target
        ensureTutorialTargetVisible(target, prefersReducedMotion())
      }
      measureTooltip()
      scheduleTrack()
    }

    const observer = new ResizeObserver(() => {
      measureTooltip()
      scheduleTrack()
    })
    if (targetElRef.current) observer.observe(targetElRef.current)
    if (cardRef.current) observer.observe(cardRef.current)

    window.addEventListener('scroll', scheduleTrack, true)
    window.addEventListener('resize', resolveForLayoutChange)
    window.visualViewport?.addEventListener('resize', resolveForLayoutChange)
    window.visualViewport?.addEventListener('scroll', scheduleTrack)

    return () => {
      window.removeEventListener('scroll', scheduleTrack, true)
      window.removeEventListener('resize', resolveForLayoutChange)
      window.visualViewport?.removeEventListener('resize', resolveForLayoutChange)
      window.visualViewport?.removeEventListener('scroll', scheduleTrack)
      observer.disconnect()
      clearMissingTimer()
      if (trackRafRef.current !== null) {
        cancelAnimationFrame(trackRafRef.current)
        trackRafRef.current = null
      }
    }
  }, [step, measureTooltip, onMissing, retargetAnimation])

  useEffect(() => {
    return () => {
      cancelMotion()
      enterAnimationRef.current?.cancel()
      enterAnimationRef.current = null
    }
  }, [cancelMotion])

  return { maskId, holeRef, ringRef, tooltipRef, cardRef }
}
