import { describe, expect, it } from 'vitest'
import {
  computeTooltipPosition,
  easeInOutCubic,
  expandRect,
  lerpRect,
} from '@/lib/tutorial/geometry'

describe('tutorial geometry', () => {
  it('expands and clamps the spotlight rect inside the viewport', () => {
    const rect = expandRect(
      { x: -20, y: 0, width: 100, height: 40 },
      8,
      { width: 1000, height: 800 }
    )
    expect(rect).toEqual({ x: 0, y: 0, width: 88, height: 48 })
  })

  it('positions a desktop tooltip to the right of sidebar targets', () => {
    const position = computeTooltipPosition({
      target: { x: 0, y: 64, width: 248, height: 600 },
      tooltip: { width: 360, height: 200 },
      viewport: { width: 1440, height: 900 },
      preferred: 'right',
    })
    expect(position).toEqual({ x: 264, y: 264, placement: 'right' })
  })

  it('clamps bottom tooltips inside horizontal margins', () => {
    const position = computeTooltipPosition({
      target: { x: 1320, y: 100, width: 64, height: 40 },
      tooltip: { width: 360, height: 200 },
      viewport: { width: 1440, height: 900 },
      preferred: 'bottom',
    })
    expect(position.placement).toBe('bottom')
    expect(position.x).toBe(1440 - 360 - 12)
    expect(position.y).toBe(156)
  })

  it('flips bottom tooltips to top when there is not enough space below', () => {
    const position = computeTooltipPosition({
      target: { x: 600, y: 760, width: 200, height: 48 },
      tooltip: { width: 360, height: 200 },
      viewport: { width: 1440, height: 900 },
      preferred: 'bottom',
    })
    expect(position.placement).toBe('top')
    expect(position.y).toBe(760 - 16 - 200)
  })

  it('uses compact bottom placement on mobile even when a side was preferred', () => {
    const position = computeTooltipPosition({
      target: { x: 12, y: 12, width: 44, height: 44 },
      tooltip: { width: 360, height: 220 },
      viewport: { width: 390, height: 844 },
      preferred: 'right',
    })
    expect(position.placement).toBe('bottom')
    expect(position.x).toBe(12)
    expect(position.y).toBe(72)
  })

  it('flips compact tooltips to top when the target sits near the bottom', () => {
    const position = computeTooltipPosition({
      target: { x: 100, y: 620, width: 120, height: 48 },
      tooltip: { width: 360, height: 220 },
      viewport: { width: 390, height: 844 },
      preferred: 'bottom',
    })
    expect(position.placement).toBe('top')
    expect(position.y).toBe(620 - 16 - 220)
  })

  it('keeps the tooltip within the viewport when no placement fits', () => {
    const position = computeTooltipPosition({
      target: { x: 20, y: 220, width: 350, height: 300 },
      tooltip: { width: 360, height: 260 },
      viewport: { width: 390, height: 844 },
      preferred: 'bottom',
    })
    expect(position.x).toBeGreaterThanOrEqual(12)
    expect(position.x).toBeLessThanOrEqual(18)
    expect(position.y).toBeGreaterThanOrEqual(12)
    expect(position.y).toBeLessThanOrEqual(844 - 260 - 12)
  })

  it('interpolates rects with a bounded cubic easing curve', () => {
    const from = { x: 0, y: 0, width: 100, height: 100 }
    const to = { x: 200, y: 100, width: 300, height: 50 }
    expect(lerpRect(from, to, 0.5)).toEqual({ x: 100, y: 50, width: 200, height: 75 })
    expect(easeInOutCubic(0)).toBe(0)
    expect(easeInOutCubic(1)).toBe(1)
    expect(easeInOutCubic(0.5)).toBe(0.5)
  })
})
