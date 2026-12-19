'use client'

import { useCallback, useEffect, useRef, useState } from 'react'

export type DrawerReloadLatestHandler = () => Promise<boolean | void>

/**
 * Runs a reset callback when a drawer transitions from closed to open, switches entity target,
 * or explicitly reloads latest data after a conflict.
 * Prevents background profile refreshes from overwriting edits in an open drawer.
 */
export function useRunOnDrawerOpen(
  open: boolean,
  reset: () => void,
  resetKey?: string | number | null
) {
  const wasOpenRef = useRef(false)
  const lastKeyRef = useRef<string | number | null | undefined>(resetKey)
  const resetRef = useRef(reset)

  useEffect(() => {
    resetRef.current = reset
  }, [reset])

  useEffect(() => {
    const openedNow = open && !wasOpenRef.current
    const keyChangedWhileOpen = open && wasOpenRef.current && resetKey !== lastKeyRef.current
    if (openedNow || keyChangedWhileOpen) {
      resetRef.current()
    }
    wasOpenRef.current = open
    lastKeyRef.current = resetKey
  }, [open, resetKey])
}

/**
 * Manages explicit "Reload Latest" conflict recovery so form inputs re-sync only when
 * requested by the user and never during background refreshes.
 */
export function useDrawerReloadLatest(
  onReloadLatest: DrawerReloadLatestHandler,
  onReloadFailed: (message: string) => void
) {
  const [reloadSeq, setReloadSeq] = useState(0)

  const handleReloadLatest = useCallback(async () => {
    const ok = await onReloadLatest()
    if (ok === false) {
      onReloadFailed('Could not reload latest student data. Please retry.')
      return
    }
    setReloadSeq((prev) => prev + 1)
  }, [onReloadFailed, onReloadLatest])

  return { reloadSeq, handleReloadLatest }
}
