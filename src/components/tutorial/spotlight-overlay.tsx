'use client'

import type { RefObject } from 'react'

interface SpotlightOverlayProps {
  maskId: string
  holeRef: RefObject<SVGRectElement | null>
  ringRef: RefObject<SVGRectElement | null>
}

export function SpotlightOverlay({ maskId, holeRef, ringRef }: SpotlightOverlayProps) {
  return (
    <svg
      aria-hidden="true"
      focusable="false"
      className="pointer-events-auto absolute inset-0 h-full w-full select-none"
    >
      <defs>
        <mask id={maskId} maskUnits="userSpaceOnUse" x="0" y="0" width="100%" height="100%">
          <rect width="100%" height="100%" fill="white" />
          <rect ref={holeRef} x="0" y="0" width="0" height="0" rx="12" fill="black" />
        </mask>
      </defs>
      <rect
        width="100%"
        height="100%"
        fill="var(--tutorial-scrim)"
        mask={`url(#${maskId})`}
        className="tutorial-scrim"
      />
      <rect
        ref={ringRef}
        x="0"
        y="0"
        width="0"
        height="0"
        rx="12"
        fill="none"
        stroke="var(--brand-gold)"
        strokeWidth="2"
      />
    </svg>
  )
}
