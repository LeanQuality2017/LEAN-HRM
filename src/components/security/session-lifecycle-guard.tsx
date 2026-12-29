'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { signOut } from 'next-auth/react'
import {
  AlertDialog,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog'
import { Button } from '@/components/ui/button'
import { SESSION_ACTIVITY_THROTTLE_MS } from '@/lib/security/session-policy'

export interface SessionLifecycleMeta {
  sessionId: string
  createdAt: string
  lastActivityAt: string
  idleExpiresAt: string
  absoluteExpiresAt: string
  warningWindowMs: number
  serverNow: string
  canExtendIdle: boolean
}

const CHANNEL_NAME = 'unihr-session-lifecycle'
const STORAGE_KEY = 'unihr:session-lifecycle-event'

interface LifecycleBroadcastMessage {
  type: 'activity' | 'logout'
  sessionId: string
  idleExpiresAt?: string
  absoluteExpiresAt?: string
  at: number
}

function formatCountdown(remainingMs: number): string {
  const totalSeconds = Math.max(0, Math.ceil(remainingMs / 1000))
  const minutes = Math.floor(totalSeconds / 60)
  const seconds = totalSeconds % 60
  return `${minutes}:${String(seconds).padStart(2, '0')}`
}

export function SessionLifecycleGuard({
  initialMeta,
}: {
  initialMeta: SessionLifecycleMeta | null
}) {
  const [meta, setMeta] = useState<SessionLifecycleMeta | null>(initialMeta)
  const [remainingMs, setRemainingMs] = useState<number | null>(null)
  const [isAbsoluteWarning, setIsAbsoluteWarning] = useState(false)
  const [warningOpen, setWarningOpen] = useState(false)
  const [busy, setBusy] = useState(false)
  const [errorMsg, setErrorMsg] = useState<string | null>(null)

  // Track clock skew between client Date.now() and serverNow so countdowns stay accurate
  const clockOffsetRef = useRef<number>(
    initialMeta ? new Date(initialMeta.serverNow).getTime() - Date.now() : 0
  )
  const lastPingRef = useRef<number>(0)
  const expiredRedirectingRef = useRef(false)
  const metaRef = useRef<SessionLifecycleMeta | null>(initialMeta)
  const warningOpenRef = useRef(false)

  useEffect(() => {
    metaRef.current = meta
  }, [meta])

  useEffect(() => {
    warningOpenRef.current = warningOpen
  }, [warningOpen])

  const broadcast = useCallback((msg: LifecycleBroadcastMessage) => {
    if (typeof window === 'undefined') return
    try {
      if ('BroadcastChannel' in window) {
        const ch = new BroadcastChannel(CHANNEL_NAME)
        ch.postMessage(msg)
        ch.close()
      }
    } catch {
      // Ignore BroadcastChannel errors
    }
    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(msg))
    } catch {
      // Ignore storage quota/privacy errors
    }
  }, [])

  const redirectExpired = useCallback(
    (reason: 'expired' | 'revoked' = 'expired') => {
      if (expiredRedirectingRef.current) return
      expiredRedirectingRef.current = true
      const current = metaRef.current
      if (current) {
        broadcast({ type: 'logout', sessionId: current.sessionId, at: Date.now() })
      }
      window.location.replace(
        new URL(`/api/auth/clear-session?reason=${reason}`, window.location.origin).toString()
      )
    },
    [broadcast]
  )

  const sendActivityHeartbeat = useCallback(
    async (explicit: boolean): Promise<boolean> => {
      const current = metaRef.current
      if (!current || expiredRedirectingRef.current) return false

      const now = Date.now()
      if (!explicit && now - lastPingRef.current < SESSION_ACTIVITY_THROTTLE_MS) {
        return false
      }
      lastPingRef.current = now

      try {
        if (explicit) {
          setBusy(true)
          setErrorMsg(null)
        }
        const res = await fetch('/api/auth/sessions/activity', {
          method: 'POST',
          cache: 'no-store',
        })
        if (res.status === 401) {
          const body = (await res.json().catch(() => ({}))) as { code?: string }
          redirectExpired(body.code === 'SESSION_REVOKED' ? 'revoked' : 'expired')
          return false
        }
        if (!res.ok) {
          if (explicit) setErrorMsg('Could not extend session. Please try again.')
          return false
        }
        const json = (await res.json()) as { ok?: boolean; data?: SessionLifecycleMeta }
        if (json.ok && json.data) {
          clockOffsetRef.current = new Date(json.data.serverNow).getTime() - Date.now()
          setMeta(json.data)
          setWarningOpen(false)
          broadcast({
            type: 'activity',
            sessionId: json.data.sessionId,
            idleExpiresAt: json.data.idleExpiresAt,
            absoluteExpiresAt: json.data.absoluteExpiresAt,
            at: Date.now(),
          })
          return true
        }
        return false
      } catch {
        if (explicit) setErrorMsg('Network error. Please try again.')
        return false
      } finally {
        if (explicit) setBusy(false)
      }
    },
    [broadcast, redirectExpired]
  )

  // Listen for cross-tab activity and logout events
  useEffect(() => {
    if (!meta) return
    const applyMessage = (msg: LifecycleBroadcastMessage) => {
      const current = metaRef.current
      if (!current || msg.sessionId !== current.sessionId) return
      if (msg.type === 'logout') {
        redirectExpired('revoked')
        return
      }
      if (msg.type === 'activity' && msg.idleExpiresAt && msg.absoluteExpiresAt) {
        setMeta({
          ...current,
          idleExpiresAt: msg.idleExpiresAt,
          absoluteExpiresAt: msg.absoluteExpiresAt,
        })
        setWarningOpen(false)
      }
    }

    let channel: BroadcastChannel | null = null
    try {
      if ('BroadcastChannel' in window) {
        channel = new BroadcastChannel(CHANNEL_NAME)
        channel.onmessage = (event: MessageEvent<LifecycleBroadcastMessage>) => {
          if (event.data && typeof event.data === 'object') {
            applyMessage(event.data)
          }
        }
      }
    } catch {
      channel = null
    }

    const onStorage = (event: StorageEvent) => {
      if (event.key !== STORAGE_KEY || !event.newValue) return
      try {
        const parsed = JSON.parse(event.newValue) as LifecycleBroadcastMessage
        applyMessage(parsed)
      } catch {
        // Ignore malformed payloads
      }
    }

    window.addEventListener('storage', onStorage)
    return () => {
      window.removeEventListener('storage', onStorage)
      channel?.close()
    }
  }, [meta?.sessionId, redirectExpired])

  // Track genuine user interaction ONLY when the tab is visible and warning dialog is not open
  useEffect(() => {
    if (!meta) return
    const onUserInteraction = () => {
      if (document.visibilityState !== 'visible') return
      if (warningOpenRef.current) return
      void sendActivityHeartbeat(false)
    }

    const events: Array<keyof WindowEventMap> = ['pointerdown', 'keydown', 'touchstart', 'scroll']
    for (const evt of events) {
      window.addEventListener(evt, onUserInteraction, { passive: true })
    }
    return () => {
      for (const evt of events) {
        window.removeEventListener(evt, onUserInteraction)
      }
    }
  }, [meta?.sessionId, sendActivityHeartbeat])

  // Countdown tick — evaluates inactivity and 12-hour absolute cap locally
  useEffect(() => {
    if (!meta) return
    const evaluate = () => {
      const serverNowMs = Date.now() + clockOffsetRef.current
      const idleMs = new Date(meta.idleExpiresAt).getTime()
      const absMs = new Date(meta.absoluteExpiresAt).getTime()
      const effectiveMs = Math.min(idleMs, absMs)
      const diff = effectiveMs - serverNowMs

      setRemainingMs(diff)
      setIsAbsoluteWarning(absMs <= idleMs || absMs - serverNowMs <= meta.warningWindowMs)

      if (diff <= 0) {
        redirectExpired('expired')
        return
      }
      if (diff <= meta.warningWindowMs) {
        setWarningOpen(true)
      } else {
        setWarningOpen(false)
      }
    }

    evaluate()
    const timer = window.setInterval(evaluate, 1000)
    return () => window.clearInterval(timer)
  }, [meta, redirectExpired])

  if (!meta) return null

  const handleLogout = async () => {
    setBusy(true)
    broadcast({ type: 'logout', sessionId: meta.sessionId, at: Date.now() })
    try {
      await signOut({ redirect: false })
    } catch {
      // Proceed to clear session cookies even if signout call fails
    }
    window.location.replace(new URL('/api/auth/clear-session', window.location.origin).toString())
  }

  return (
    <AlertDialog open={warningOpen} onOpenChange={() => {}}>
      <AlertDialogContent data-testid="session-expiry-warning">
        <AlertDialogHeader>
          <AlertDialogTitle>Session expiring soon</AlertDialogTitle>
          <AlertDialogDescription>
            {isAbsoluteWarning ? (
              <>
                Your session has reached its 12-hour maximum lifetime and will end in{' '}
                <strong className="tabular-nums">{formatCountdown(remainingMs ?? 0)}</strong>.
                Continuing cannot extend the 12-hour limit.
              </>
            ) : (
              <>
                Due to inactivity, your session will expire in{' '}
                <strong className="tabular-nums">{formatCountdown(remainingMs ?? 0)}</strong>.
                Choose Continue Session to stay signed in.
              </>
            )}
          </AlertDialogDescription>
        </AlertDialogHeader>
        {errorMsg && (
          <p className="text-sm text-destructive" role="alert">
            {errorMsg}
          </p>
        )}
        <AlertDialogFooter className="gap-2 sm:gap-2">
          <Button
            type="button"
            variant="outline"
            onClick={handleLogout}
            disabled={busy}
          >
            Logout
          </Button>
          {!isAbsoluteWarning && (
            <Button
              type="button"
              onClick={() => void sendActivityHeartbeat(true)}
              disabled={busy}
            >
              {busy ? 'Extending...' : 'Continue Session'}
            </Button>
          )}
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}
