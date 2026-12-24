import type { TutorialStep } from '@/lib/tutorial/types'

export function prefersReducedMotion(): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return false
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches
}

function isVisibleElement(element: HTMLElement): boolean {
  const rect = element.getBoundingClientRect()
  if (rect.width <= 0 || rect.height <= 0) return false
  const style = window.getComputedStyle(element)
  if (style.visibility === 'hidden' || style.display === 'none') return false
  if (Number.parseFloat(style.opacity) === 0) return false
  return true
}

export function findVisibleTutorialTarget(step: TutorialStep): HTMLElement | null {
  if (typeof document === 'undefined') return null
  const ids = [step.target, step.fallbackTarget].filter(
    (value): value is string => typeof value === 'string' && value.length > 0
  )
  for (const id of ids) {
    const selector = `[data-tour="${CSS.escape(id)}"]`
    const elements = Array.from(document.querySelectorAll<HTMLElement>(selector))
    const visible = elements.find(isVisibleElement)
    if (visible) return visible
  }
  return null
}

export function hasVisibleTutorialTarget(step: TutorialStep): boolean {
  return findVisibleTutorialTarget(step) !== null
}

export function ensureTutorialTargetVisible(element: HTMLElement, reducedMotion: boolean): void {
  const rect = element.getBoundingClientRect()
  const viewportWidth = window.innerWidth
  const viewportHeight = window.innerHeight

  // Large surfaces such as the sidebar navigation stay pinned in place.
  if (rect.height > viewportHeight * 0.6 || rect.width > viewportWidth * 0.9) return

  const topSafe = 76
  const bottomSafe = 24
  const sideSafe = 16
  const offscreen =
    rect.top < topSafe ||
    rect.bottom > viewportHeight - bottomSafe ||
    rect.left < sideSafe ||
    rect.right > viewportWidth - sideSafe

  if (!offscreen) return

  element.scrollIntoView({
    behavior: reducedMotion ? 'auto' : 'smooth',
    block: 'center',
    inline: 'nearest',
  })
}
