import type { TutorialPlacement } from './types'

export interface TutorialRect {
  x: number
  y: number
  width: number
  height: number
}

export interface TutorialSize {
  width: number
  height: number
}

export interface TutorialViewport {
  width: number
  height: number
}

export type ResolvedPlacement = 'top' | 'bottom' | 'left' | 'right'

export interface TooltipPositionInput {
  target: TutorialRect
  tooltip: TutorialSize
  viewport: TutorialViewport
  preferred?: TutorialPlacement
  gap?: number
  margin?: number
  mobileBreakpoint?: number
}

export interface TooltipPosition {
  x: number
  y: number
  placement: ResolvedPlacement
}

export function clamp(value: number, min: number, max: number): number {
  return Math.min(Math.max(value, min), Math.max(min, max))
}

export function expandRect(
  rect: TutorialRect,
  padding: number,
  viewport: TutorialViewport
): TutorialRect {
  const x = clamp(rect.x - padding, 0, viewport.width)
  const y = clamp(rect.y - padding, 0, viewport.height)
  const right = clamp(rect.x + rect.width + padding, 0, viewport.width)
  const bottom = clamp(rect.y + rect.height + padding, 0, viewport.height)
  return {
    x,
    y,
    width: Math.max(0, right - x),
    height: Math.max(0, bottom - y),
  }
}

export function lerpRect(from: TutorialRect, to: TutorialRect, progress: number): TutorialRect {
  return {
    x: from.x + (to.x - from.x) * progress,
    y: from.y + (to.y - from.y) * progress,
    width: from.width + (to.width - from.width) * progress,
    height: from.height + (to.height - from.height) * progress,
  }
}

export function easeInOutCubic(progress: number): number {
  if (progress <= 0) return 0
  if (progress >= 1) return 1
  return progress < 0.5
    ? 4 * progress * progress * progress
    : 1 - Math.pow(-2 * progress + 2, 3) / 2
}

function opposite(placement: ResolvedPlacement): ResolvedPlacement {
  switch (placement) {
    case 'top':
      return 'bottom'
    case 'bottom':
      return 'top'
    case 'left':
      return 'right'
    case 'right':
      return 'left'
  }
}

function spaceFor(placement: ResolvedPlacement, target: TutorialRect, viewport: TutorialViewport): number {
  switch (placement) {
    case 'top':
      return target.y
    case 'bottom':
      return viewport.height - (target.y + target.height)
    case 'left':
      return target.x
    case 'right':
      return viewport.width - (target.x + target.width)
  }
}

function placeCandidate(
  placement: ResolvedPlacement,
  target: TutorialRect,
  tooltip: TutorialSize,
  viewport: TutorialViewport,
  gap: number,
  margin: number
): { x: number; y: number; fits: boolean } {
  const maxX = viewport.width - tooltip.width - margin
  const maxY = viewport.height - tooltip.height - margin
  const canFitHorizontally = viewport.width - margin * 2 >= tooltip.width
  const canFitVertically = viewport.height - margin * 2 >= tooltip.height

  switch (placement) {
    case 'bottom': {
      const x = clamp(target.x + target.width / 2 - tooltip.width / 2, margin, maxX)
      const rawY = target.y + target.height + gap
      const fits = canFitHorizontally && canFitVertically && rawY + tooltip.height <= viewport.height - margin
      return { x, y: clamp(rawY, margin, maxY), fits }
    }
    case 'top': {
      const x = clamp(target.x + target.width / 2 - tooltip.width / 2, margin, maxX)
      const rawY = target.y - gap - tooltip.height
      const fits = canFitHorizontally && canFitVertically && rawY >= margin
      return { x, y: clamp(rawY, margin, maxY), fits }
    }
    case 'right': {
      const x = clamp(target.x + target.width + gap, margin, maxX)
      const rawY = target.y + target.height / 2 - tooltip.height / 2
      const fits =
        canFitHorizontally &&
        canFitVertically &&
        target.x + target.width + gap + tooltip.width <= viewport.width - margin
      return { x, y: clamp(rawY, margin, maxY), fits }
    }
    case 'left': {
      const x = clamp(target.x - gap - tooltip.width, margin, maxX)
      const rawY = target.y + target.height / 2 - tooltip.height / 2
      const fits =
        canFitHorizontally &&
        canFitVertically &&
        target.x - gap - tooltip.width >= margin
      return { x, y: clamp(rawY, margin, maxY), fits }
    }
  }
}

export function computeTooltipPosition({
  target,
  tooltip,
  viewport,
  preferred = 'auto',
  gap = 16,
  margin = 12,
  mobileBreakpoint = 640,
}: TooltipPositionInput): TooltipPosition {
  const compact = viewport.width < mobileBreakpoint
  let candidates: ResolvedPlacement[]

  if (compact) {
    const start: ResolvedPlacement =
      preferred === 'top' || preferred === 'bottom'
        ? preferred
        : 'bottom'
    candidates = [start, opposite(start)]
  } else if (preferred !== 'auto') {
    candidates = [
      preferred,
      opposite(preferred),
      ...(['bottom', 'top', 'right', 'left'] as ResolvedPlacement[]).filter(
        (item) => item !== preferred && item !== opposite(preferred)
      ),
    ]
  } else {
    candidates = (['bottom', 'top', 'right', 'left'] as ResolvedPlacement[]).sort(
      (a, b) => spaceFor(b, target, viewport) - spaceFor(a, target, viewport)
    )
  }

  for (const placement of candidates) {
    const placed = placeCandidate(placement, target, tooltip, viewport, gap, margin)
    if (placed.fits) {
      return { x: placed.x, y: placed.y, placement }
    }
  }

  const fallback = candidates.reduce((best, current) =>
    spaceFor(current, target, viewport) > spaceFor(best, target, viewport) ? current : best
  )
  const placed = placeCandidate(fallback, target, tooltip, viewport, gap, margin)
  return { x: placed.x, y: placed.y, placement: fallback }
}
