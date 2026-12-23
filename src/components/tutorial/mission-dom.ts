import { matchesRoute } from '@/lib/tutorial/registry'
import type { MissionVerifyContext } from '@/lib/tutorial/types'

function isElementVisible(element: Element): boolean {
  if (!(element instanceof HTMLElement)) return false
  const rect = element.getBoundingClientRect()
  if (rect.width <= 0 || rect.height <= 0) return false
  const style = window.getComputedStyle(element)
  if (style.visibility === 'hidden' || style.display === 'none') return false
  if (Number.parseFloat(style.opacity) === 0) return false
  return true
}

/**
 * Read-only DOM adapter for mission step verification.
 * Never mutates fields, clicks buttons, or submits forms.
 */
export function createBrowserMissionVerifyContext(
  pathname: string,
  role: string
): MissionVerifyContext {
  return {
    pathname,
    role,
    isVisible: (selector: string) => {
      if (typeof document === 'undefined') return false
      const matches = Array.from(document.querySelectorAll(selector))
      return matches.some(isElementVisible)
    },
    getFieldValue: (selector: string) => {
      if (typeof document === 'undefined') return ''
      const el = document.querySelector(selector)
      if (
        el instanceof HTMLInputElement ||
        el instanceof HTMLTextAreaElement ||
        el instanceof HTMLSelectElement
      ) {
        return el.value.trim()
      }
      return ''
    },
    getText: (selector: string) => {
      if (typeof document === 'undefined') return ''
      const el = document.querySelector(selector)
      return el?.textContent?.trim() ?? ''
    },
    matchesRoute: (route: string) => matchesRoute(pathname, route),
  }
}
