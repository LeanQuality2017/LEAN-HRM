'use client'

import { useEffect, useState } from 'react'
import Image from 'next/image'
import { useRouter } from 'next/navigation'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Badge } from '@/components/ui/badge'
import { toast } from '@/hooks/use-toast'
import { Copy, KeyRound, Loader2, ShieldCheck, ShieldOff } from 'lucide-react'

interface MfaStatusData {
  enabled: boolean
  enabledAt: string | null
  hasPendingSetup: boolean
  recoveryCodesRemaining: number
  isLocked: boolean
}

interface EnrollmentData {
  manualKey: string
  otpauthUri: string
  qrDataUrl: string
  issuer: string
  accountName: string
  expiresAt: string
}

export function MfaSettingsCard() {
  const router = useRouter()
  const [status, setStatus] = useState<MfaStatusData | null>(null)
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const [currentPassword, setCurrentPassword] = useState('')
  const [totpCode, setTotpCode] = useState('')
  const [recoveryCode, setRecoveryCode] = useState('')

  const [enrollment, setEnrollment] = useState<EnrollmentData | null>(null)
  const [issuedRecoveryCodes, setIssuedRecoveryCodes] = useState<string[] | null>(null)
  const [sessionRotated, setSessionRotated] = useState(false)
  const [actionMode, setActionMode] = useState<'none' | 'setup' | 'regenerate' | 'disable'>('none')

  async function loadStatus() {
    setLoading(true)
    setError(null)
    try {
      const res = await fetch('/api/auth/mfa', { cache: 'no-store' })
      const json = await res.json()
      if (!res.ok) {
        setError(json.error || 'Could not load MFA status.')
      } else {
        setStatus(json.data as MfaStatusData)
      }
    } catch {
      setError('Could not load MFA status.')
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    void loadStatus()
    return () => {
      setEnrollment(null)
      setIssuedRecoveryCodes(null)
    }
  }, [])

  function resetForms() {
    setCurrentPassword('')
    setTotpCode('')
    setRecoveryCode('')
    setError(null)
  }

  async function copyText(value: string, label: string) {
    try {
      await navigator.clipboard.writeText(value)
      toast({ title: `${label} copied` })
    } catch {
      toast({ title: 'Copy failed', description: 'Select and copy the value manually.', variant: 'destructive' })
    }
  }

  async function handleStartSetup(e: React.FormEvent) {
    e.preventDefault()
    setBusy(true)
    setError(null)
    try {
      const res = await fetch('/api/auth/mfa/setup', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ currentPassword }),
      })
      const json = await res.json()
      if (!res.ok) {
        setError(json.error || 'Failed to start MFA setup.')
        return
      }
      setEnrollment(json.data as EnrollmentData)
      setCurrentPassword('')
      setTotpCode('')
      setIssuedRecoveryCodes(null)
    } catch {
      setError('Failed to start MFA setup.')
    } finally {
      setBusy(false)
    }
  }

  async function handleVerifySetup(e: React.FormEvent) {
    e.preventDefault()
    setBusy(true)
    setError(null)
    try {
      const res = await fetch('/api/auth/mfa/verify', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ code: totpCode }),
      })
      const json = await res.json()
      if (!res.ok) {
        setError(json.error || 'Invalid verification code.')
        return
      }
      const codes = json.data.recoveryCodes as string[]
      const invalidated = Boolean(json.data.sessionInvalidated)
      setIssuedRecoveryCodes(codes)
      setEnrollment(null)
      setTotpCode('')
      setActionMode('none')
      setStatus({
        enabled: true,
        enabledAt: new Date().toISOString(),
        hasPendingSetup: false,
        recoveryCodesRemaining: codes.length,
        isLocked: false,
      })
      if (invalidated) {
        // Avoid calling loadStatus() with an invalidated tokenVersion session.
        setSessionRotated(true)
      } else {
        await loadStatus()
      }
      toast({
        title: 'Authenticator app enabled',
        description: 'Save your recovery codes now, then sign in again with your authenticator code.',
      })
    } catch {
      setError('Failed to verify MFA code.')
    } finally {
      setBusy(false)
    }
  }

  async function handleRegenerateCodes(e: React.FormEvent) {
    e.preventDefault()
    setBusy(true)
    setError(null)
    try {
      const res = await fetch('/api/auth/mfa/recovery-codes', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ currentPassword, code: totpCode }),
      })
      const json = await res.json()
      if (!res.ok) {
        setError(json.error || 'Failed to regenerate recovery codes.')
        return
      }
      setIssuedRecoveryCodes(json.data.recoveryCodes as string[])
      resetForms()
      setActionMode('none')
      await loadStatus()
      toast({ title: 'Recovery codes regenerated' })
    } catch {
      setError('Failed to regenerate recovery codes.')
    } finally {
      setBusy(false)
    }
  }

  async function handleDisable(e: React.FormEvent) {
    e.preventDefault()
    setBusy(true)
    setError(null)
    try {
      const res = await fetch('/api/auth/mfa/disable', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          currentPassword,
          code: totpCode || undefined,
          recoveryCode: recoveryCode || undefined,
        }),
      })
      const json = await res.json()
      if (!res.ok) {
        setError(json.error || 'Failed to disable MFA.')
        return
      }
      resetForms()
      setActionMode('none')
      setIssuedRecoveryCodes(null)
      toast({ title: 'MFA disabled', description: 'Please sign in again.' })
      router.push('/login')
      router.refresh()
    } catch {
      setError('Failed to disable MFA.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <Card>
      <CardHeader className="pb-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <CardTitle className="text-sm flex items-center gap-2">
              <ShieldCheck className="h-4 w-4" />
              Two-Factor Authentication (Authenticator App)
            </CardTitle>
            <CardDescription className="text-xs mt-1">
              Required for remote Super Admin access. Compatible with Google Authenticator and standard TOTP apps.
            </CardDescription>
          </div>
          {!loading && status && (
            <Badge variant={status.enabled ? 'default' : 'secondary'}>
              {status.enabled ? 'Enabled' : 'Not enabled'}
            </Badge>
          )}
        </div>
      </CardHeader>
      <CardContent className="space-y-4">
        {error && (
          <div role="alert" className="rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-xs text-destructive">
            {error}
          </div>
        )}

        {loading ? (
          <div className="flex items-center gap-2 text-xs text-muted-foreground">
            <Loader2 className="h-3.5 w-3.5 animate-spin" />
            Loading MFA status...
          </div>
        ) : (
          <>
            {status?.enabled && (
              <div className="text-xs text-muted-foreground flex flex-wrap gap-x-6 gap-y-1">
                <span>Recovery codes remaining: <strong className="text-foreground tabular-nums">{status.recoveryCodesRemaining}</strong></span>
                {status.isLocked && <span className="text-destructive font-medium">Temporarily locked after failed attempts</span>}
              </div>
            )}

            {issuedRecoveryCodes && (
              <div className="space-y-2 rounded-md border border-amber-500/40 bg-amber-500/10 p-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="text-xs font-semibold text-foreground">
                    Save these single-use recovery codes now (shown once)
                  </p>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    onClick={() => void copyText(issuedRecoveryCodes.join('\n'), 'Recovery codes')}
                  >
                    <Copy className="h-3.5 w-3.5 mr-1.5" />
                    Copy all
                  </Button>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5 font-mono text-xs">
                  {issuedRecoveryCodes.map((code) => (
                    <div key={code} className="rounded bg-background/80 px-2 py-1 border border-border text-center tracking-wider">
                      {code}
                    </div>
                  ))}
                </div>
              </div>
            )}

            {enrollment && (
              <div className="space-y-3 rounded-md border border-border bg-muted/30 p-3">
                <div className="space-y-1">
                  <p className="text-xs font-medium text-foreground">Step 1: Add this account to your authenticator app</p>
                  <p className="text-xs text-muted-foreground">
                    Scan the QR code below with Google Authenticator or Microsoft Authenticator, or enter the manual setup key (time-based, 6 digits). Setup expires in 15 minutes.
                  </p>
                </div>
                <div className="flex flex-col sm:flex-row items-start sm:items-center gap-4">
                  <div className="rounded-md border border-border bg-white p-2 shrink-0">
                    <Image
                      src={enrollment.qrDataUrl}
                      alt="Authenticator setup QR code"
                      width={180}
                      height={180}
                      unoptimized
                      className="h-[180px] w-[180px] block"
                    />
                  </div>
                  <div className="space-y-2 min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <code className="rounded bg-background border border-border px-2.5 py-1.5 font-mono text-xs tracking-widest break-all">
                        {enrollment.manualKey}
                      </code>
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        onClick={() => void copyText(enrollment.manualKey.replace(/\s+/g, ''), 'Setup key')}
                      >
                        <Copy className="h-3.5 w-3.5 mr-1.5" />
                        Copy key
                      </Button>
                    </div>
                    <a
                      href={enrollment.otpauthUri}
                      className="inline-block text-xs font-medium text-primary underline underline-offset-4"
                    >
                      Open in authenticator app
                    </a>
                  </div>
                </div>
                <form onSubmit={handleVerifySetup} className="space-y-2 pt-2 border-t border-border">
                  <Label htmlFor="mfa-verify-code" className="text-xs">
                    Step 2: Enter the 6-digit verification code
                  </Label>
                  <div className="flex flex-wrap items-center gap-2">
                    <Input
                      id="mfa-verify-code"
                      type="text"
                      inputMode="numeric"
                      pattern="[0-9]{6}"
                      maxLength={6}
                      value={totpCode}
                      onChange={(e) => setTotpCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
                      placeholder="000000"
                      required
                      className="w-36 font-mono tracking-[0.2em]"
                    />
                    <Button type="submit" size="sm" disabled={busy}>
                      {busy && <Loader2 className="h-3.5 w-3.5 animate-spin mr-1.5" />}
                      Verify &amp; enable
                    </Button>
                    <Button type="button" size="sm" variant="ghost" onClick={() => { setEnrollment(null); resetForms() }}>
                      Cancel
                    </Button>
                  </div>
                </form>
              </div>
            )}

            {sessionRotated && (
              <div className="space-y-2 rounded-md border border-primary/40 bg-primary/5 p-3">
                <p className="text-xs font-medium text-foreground">
                  Authenticator app enabled — reauthentication required
                </p>
                <p className="text-xs text-muted-foreground">
                  Save your single-use recovery codes above in a safe place before leaving this page. Active sessions were signed out for your security. Sign in again with your password and a 6-digit code from your authenticator app.
                </p>
                <Button
                  type="button"
                  size="sm"
                  onClick={() => {
                    setIssuedRecoveryCodes(null)
                    router.push('/login')
                    router.refresh()
                  }}
                >
                  Sign in again
                </Button>
              </div>
            )}

            {!enrollment && !sessionRotated && actionMode === 'none' && (
              <div className="flex flex-wrap gap-2">
                <Button
                  type="button"
                  size="sm"
                  onClick={() => { resetForms(); setActionMode('setup') }}
                >
                  <KeyRound className="h-3.5 w-3.5 mr-1.5" />
                  {status?.enabled ? 'Replace authenticator' : 'Set up authenticator'}
                </Button>
                {status?.enabled && (
                  <>
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      onClick={() => { resetForms(); setActionMode('regenerate') }}
                    >
                      Regenerate recovery codes
                    </Button>
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      className="text-destructive"
                      onClick={() => { resetForms(); setActionMode('disable') }}
                    >
                      <ShieldOff className="h-3.5 w-3.5 mr-1.5" />
                      Disable MFA
                    </Button>
                  </>
                )}
              </div>
            )}

            {actionMode === 'setup' && !enrollment && (
              <form onSubmit={handleStartSetup} className="space-y-3 rounded-md border border-border p-3 max-w-md">
                <p className="text-xs text-muted-foreground">
                  Reconfirm your current password to begin setup. Initial enrollment requires the authorized office network when enforcement is active.
                </p>
                <div className="space-y-1">
                  <Label htmlFor="mfa-setup-password" className="text-xs">Current password</Label>
                  <Input
                    id="mfa-setup-password"
                    type="password"
                    value={currentPassword}
                    onChange={(e) => setCurrentPassword(e.target.value)}
                    autoComplete="current-password"
                    required
                  />
                </div>
                <div className="flex flex-wrap gap-2">
                  <Button type="submit" size="sm" disabled={busy}>
                    {busy && <Loader2 className="h-3.5 w-3.5 animate-spin mr-1.5" />}
                    Continue
                  </Button>
                  <Button type="button" size="sm" variant="ghost" onClick={() => { setActionMode('none'); resetForms() }}>
                    Cancel
                  </Button>
                </div>
              </form>
            )}

            {actionMode === 'regenerate' && (
              <form onSubmit={handleRegenerateCodes} className="space-y-3 rounded-md border border-border p-3 max-w-md">
                <p className="text-xs text-muted-foreground">
                  Generating new recovery codes immediately invalidates all previous recovery codes.
                </p>
                <div className="space-y-1">
                  <Label htmlFor="mfa-regen-password" className="text-xs">Current password</Label>
                  <Input
                    id="mfa-regen-password"
                    type="password"
                    value={currentPassword}
                    onChange={(e) => setCurrentPassword(e.target.value)}
                    autoComplete="current-password"
                    required
                  />
                </div>
                <div className="space-y-1">
                  <Label htmlFor="mfa-regen-code" className="text-xs">6-digit authenticator code</Label>
                  <Input
                    id="mfa-regen-code"
                    type="text"
                    inputMode="numeric"
                    pattern="[0-9]{6}"
                    maxLength={6}
                    value={totpCode}
                    onChange={(e) => setTotpCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
                    placeholder="000000"
                    required
                    className="font-mono tracking-[0.2em]"
                  />
                </div>
                <div className="flex flex-wrap gap-2">
                  <Button type="submit" size="sm" disabled={busy}>
                    {busy && <Loader2 className="h-3.5 w-3.5 animate-spin mr-1.5" />}
                    Generate new codes
                  </Button>
                  <Button type="button" size="sm" variant="ghost" onClick={() => { setActionMode('none'); resetForms() }}>
                    Cancel
                  </Button>
                </div>
              </form>
            )}

            {actionMode === 'disable' && (
              <form onSubmit={handleDisable} className="space-y-3 rounded-md border border-destructive/30 p-3 max-w-md">
                <p className="text-xs text-muted-foreground">
                  Disabling MFA requires your current password and either a valid authenticator code or recovery code. Active sessions will be invalidated.
                </p>
                <div className="space-y-1">
                  <Label htmlFor="mfa-disable-password" className="text-xs">Current password</Label>
                  <Input
                    id="mfa-disable-password"
                    type="password"
                    value={currentPassword}
                    onChange={(e) => setCurrentPassword(e.target.value)}
                    autoComplete="current-password"
                    required
                  />
                </div>
                <div className="space-y-1">
                  <Label htmlFor="mfa-disable-code" className="text-xs">6-digit authenticator code (optional if using recovery code)</Label>
                  <Input
                    id="mfa-disable-code"
                    type="text"
                    inputMode="numeric"
                    maxLength={6}
                    value={totpCode}
                    onChange={(e) => setTotpCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
                    placeholder="000000"
                    className="font-mono tracking-[0.2em]"
                  />
                </div>
                <div className="space-y-1">
                  <Label htmlFor="mfa-disable-recovery" className="text-xs">Or recovery code</Label>
                  <Input
                    id="mfa-disable-recovery"
                    type="text"
                    value={recoveryCode}
                    onChange={(e) => setRecoveryCode(e.target.value.toUpperCase())}
                    placeholder="XXXX-XXXX-XXXX"
                    className="font-mono tracking-wider"
                  />
                </div>
                <div className="flex flex-wrap gap-2">
                  <Button type="submit" size="sm" variant="destructive" disabled={busy}>
                    {busy && <Loader2 className="h-3.5 w-3.5 animate-spin mr-1.5" />}
                    Confirm disable
                  </Button>
                  <Button type="button" size="sm" variant="ghost" onClick={() => { setActionMode('none'); resetForms() }}>
                    Cancel
                  </Button>
                </div>
              </form>
            )}
          </>
        )}
      </CardContent>
    </Card>
  )
}
