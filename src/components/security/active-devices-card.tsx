'use client'

import { useCallback, useEffect, useState } from 'react'
import { Laptop, Loader2, LogOut, Smartphone, Tablet, ShieldAlert, Monitor } from 'lucide-react'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog'
import { toast } from '@/hooks/use-toast'

interface ActiveDevice {
  id: string
  deviceLabel: string
  browserName: string | null
  osName: string | null
  deviceType: string | null
  ipAddress: string | null
  createdAt: string
  lastActivityAt: string
  idleExpiresAt: string
  absoluteExpiresAt: string
  isCurrent: boolean
}

function formatDateTime(iso: string): string {
  try {
    return new Date(iso).toLocaleString('en-IN', {
      day: '2-digit',
      month: 'short',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      hour12: true,
    })
  } catch {
    return '—'
  }
}

function DeviceIcon({ type }: { type: string | null }) {
  if (type === 'mobile') return <Smartphone className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden="true" />
  if (type === 'tablet') return <Tablet className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden="true" />
  if (type === 'desktop') return <Laptop className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden="true" />
  return <Monitor className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden="true" />
}

export function ActiveDevicesCard() {
  const [devices, setDevices] = useState<ActiveDevice[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [revokingId, setRevokingId] = useState<string | null>(null)
  const [confirmDevice, setConfirmDevice] = useState<ActiveDevice | null>(null)
  const [confirmLogoutAll, setConfirmLogoutAll] = useState(false)
  const [loggingOutAll, setLoggingOutAll] = useState(false)

  const loadDevices = useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      const res = await fetch('/api/auth/sessions', { cache: 'no-store' })
      if (res.status === 401) {
        window.location.replace(
          new URL('/api/auth/clear-session?reason=expired', window.location.origin).toString()
        )
        return
      }
      const json = (await res.json().catch(() => ({}))) as {
        ok?: boolean
        error?: string
        data?: { devices?: ActiveDevice[] }
      }
      if (!res.ok || !json.ok) {
        throw new Error(json.error || 'Could not load active devices')
      }
      setDevices(Array.isArray(json.data?.devices) ? json.data.devices : [])
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not load active devices')
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    void loadDevices()
  }, [loadDevices])

  const handleRevokeDevice = async (device: ActiveDevice) => {
    setRevokingId(device.id)
    try {
      const res = await fetch(`/api/auth/sessions/${encodeURIComponent(device.id)}/revoke`, {
        method: 'POST',
        cache: 'no-store',
      })
      const json = (await res.json().catch(() => ({}))) as {
        ok?: boolean
        error?: string
        data?: { isCurrentSession?: boolean }
      }
      if (!res.ok || !json.ok) {
        throw new Error(json.error || 'Could not revoke device session')
      }
      if (json.data?.isCurrentSession) {
        window.location.replace(
          new URL('/api/auth/clear-session?reason=revoked', window.location.origin).toString()
        )
        return
      }
      toast({ title: 'Session revoked', description: `${device.deviceLabel} has been signed out.` })
      setDevices((prev) => prev.filter((d) => d.id !== device.id))
    } catch (err) {
      toast({
        variant: 'destructive',
        title: 'Revocation failed',
        description: err instanceof Error ? err.message : 'Could not revoke session',
      })
    } finally {
      setRevokingId(null)
      setConfirmDevice(null)
    }
  }

  const handleLogoutAll = async () => {
    setLoggingOutAll(true)
    try {
      const res = await fetch('/api/auth/sessions/revoke-all', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ keepCurrent: false }),
        cache: 'no-store',
      })
      if (!res.ok) {
        const json = (await res.json().catch(() => ({}))) as { error?: string }
        throw new Error(json.error || 'Failed to log out all devices')
      }
      window.location.replace(
        new URL('/api/auth/clear-session?reason=revoked', window.location.origin).toString()
      )
    } catch (err) {
      toast({
        variant: 'destructive',
        title: 'Logout failed',
        description: err instanceof Error ? err.message : 'Could not log out all devices',
      })
      setLoggingOutAll(false)
      setConfirmLogoutAll(false)
    }
  }

  return (
    <Card data-testid="active-devices-card">
      <CardHeader className="pb-3">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
          <div className="space-y-1">
            <CardTitle className="text-base">Active Devices</CardTitle>
            <CardDescription className="text-xs">
              Sessions automatically expire after 30 minutes of inactivity or 12 hours from sign-in.
            </CardDescription>
          </div>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => setConfirmLogoutAll(true)}
            disabled={loading || loggingOutAll || devices.length === 0}
            className="w-full sm:w-auto shrink-0"
          >
            <LogOut className="mr-1.5 h-3.5 w-3.5" aria-hidden="true" />
            Logout All Devices
          </Button>
        </div>
      </CardHeader>

      <CardContent className="p-0">
        {loading ? (
          <div className="flex items-center gap-2 px-4 py-6 text-sm text-muted-foreground">
            <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
            Loading active devices...
          </div>
        ) : error ? (
          <div className="flex flex-col gap-2 px-4 py-5 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex items-center gap-2 text-sm text-destructive">
              <ShieldAlert className="h-4 w-4 shrink-0" aria-hidden="true" />
              <span>{error}</span>
            </div>
            <Button type="button" variant="outline" size="sm" onClick={() => void loadDevices()}>
              Retry
            </Button>
          </div>
        ) : devices.length === 0 ? (
          <div className="px-4 py-6 text-sm text-muted-foreground">No active sessions found.</div>
        ) : (
          <ul className="divide-y divide-border" aria-label="Active device sessions">
            {devices.map((device) => (
              <li
                key={device.id}
                className="flex flex-col gap-3 px-4 py-3.5 sm:flex-row sm:items-center sm:justify-between"
              >
                <div className="min-w-0 space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <DeviceIcon type={device.deviceType} />
                    <span className="truncate text-sm font-medium text-foreground">
                      {device.deviceLabel}
                    </span>
                    {device.isCurrent && (
                      <Badge variant="secondary" className="text-[11px]">
                        Current device
                      </Badge>
                    )}
                  </div>
                  <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground tabular-nums">
                    {device.ipAddress && <span>IP: {device.ipAddress}</span>}
                    <span>Signed in: {formatDateTime(device.createdAt)}</span>
                    <span>Last activity: {formatDateTime(device.lastActivityAt)}</span>
                  </div>
                </div>

                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={revokingId === device.id}
                  onClick={() => setConfirmDevice(device)}
                  className="w-full sm:w-auto shrink-0"
                  aria-label={device.isCurrent ? `Sign out ${device.deviceLabel}` : `Revoke ${device.deviceLabel}`}
                >
                  {revokingId === device.id ? 'Revoking...' : device.isCurrent ? 'Sign Out' : 'Revoke'}
                </Button>
              </li>
            ))}
          </ul>
        )}
      </CardContent>

      <AlertDialog open={!!confirmDevice} onOpenChange={(open) => !open && setConfirmDevice(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              {confirmDevice?.isCurrent ? 'Sign out of this device?' : 'Revoke device session?'}
            </AlertDialogTitle>
            <AlertDialogDescription>
              {confirmDevice?.deviceLabel} will be signed out immediately and will need to sign in again.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              onClick={() => confirmDevice && void handleRevokeDevice(confirmDevice)}
            >
              Confirm
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <AlertDialog open={confirmLogoutAll} onOpenChange={(open) => !open && setConfirmLogoutAll(false)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Logout all devices?</AlertDialogTitle>
            <AlertDialogDescription>
              All active sessions for your account, including this device, will be revoked immediately.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={loggingOutAll}>Cancel</AlertDialogCancel>
            <AlertDialogAction disabled={loggingOutAll} onClick={() => void handleLogoutAll()}>
              {loggingOutAll ? 'Signing out...' : 'Logout All Devices'}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </Card>
  )
}
