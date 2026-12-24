'use client'

import { useEffect, useState, type FormEvent } from 'react'
import Link from 'next/link'
import { AlertCircle, CheckCircle2, KeyRound, Loader2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'

interface InviteDetails {
  state: 'VALID' | 'INVALID' | 'EXPIRED' | 'USED' | 'REVOKED'
  name?: string
  email?: string
  employeeCode?: string
  designation?: string
  companyName?: string
  expiresAt?: string
}

const INVALID_MESSAGES: Record<Exclude<InviteDetails['state'], 'VALID'>, string> = {
  INVALID: 'This activation link is invalid. Contact HR or your administrator for a new invitation.',
  EXPIRED: 'This activation link has expired. Contact your administrator to resend a new invitation.',
  USED: 'This activation link has already been used. You can sign in using your email and password.',
  REVOKED: 'This activation link has been revoked. Contact your administrator if you still need access.',
}

export function ActivateClient({ token }: { token: string }) {
  const [loading, setLoading] = useState(true)
  const [details, setDetails] = useState<InviteDetails | null>(null)
  const [newPassword, setNewPassword] = useState('')
  const [confirmPassword, setConfirmPassword] = useState('')
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [activated, setActivated] = useState(false)

  useEffect(() => {
    let active = true
    async function load() {
      if (!token) {
        setDetails({ state: 'INVALID' })
        setLoading(false)
        return
      }
      try {
        const res = await fetch(`/api/activate?token=${encodeURIComponent(token)}`, { cache: 'no-store' })
        const json = (await res.json().catch(() => ({}))) as { data?: InviteDetails; error?: string }
        if (!active) return
        if (!res.ok || !json.data) {
          setError(json.error || 'Unable to verify activation link.')
          setDetails({ state: 'INVALID' })
        } else {
          setDetails(json.data)
        }
      } catch {
        if (!active) return
        setError('Network error while checking invitation link.')
        setDetails({ state: 'INVALID' })
      } finally {
        if (active) setLoading(false)
      }
    }
    void load()
    return () => {
      active = false
    }
  }, [token])

  async function onSubmit(e: FormEvent) {
    e.preventDefault()
    setError(null)
    if (newPassword.length < 8 || !/(?=.*[a-zA-Z])(?=.*\d)/.test(newPassword)) {
      setError('Password must be 8+ characters with at least one letter and one digit.')
      return
    }
    if (newPassword !== confirmPassword) {
      setError('Passwords do not match.')
      return
    }
    setSubmitting(true)
    try {
      const res = await fetch('/api/activate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ token, newPassword }),
      })
      const json = (await res.json().catch(() => ({}))) as { error?: string }
      if (!res.ok) {
        setError(json.error || 'Unable to activate account.')
        setSubmitting(false)
        return
      }
      setActivated(true)
    } catch {
      setError('Network error while activating your account.')
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <main className="min-h-screen bg-background flex items-center justify-center p-4">
      <div className="w-full max-w-md rounded-xl border border-border bg-card p-6 sm:p-8 space-y-6">
        <div className="space-y-1.5">
          <div className="inline-flex size-10 items-center justify-center rounded-lg bg-primary/10 text-primary mb-1">
            {activated ? (
              <CheckCircle2 className="h-5 w-5 text-success" aria-hidden="true" />
            ) : (
              <KeyRound className="h-5 w-5" aria-hidden="true" />
            )}
          </div>
          <h1 className="text-xl font-bold tracking-tight text-foreground">
            {activated ? 'Account activated' : 'Activate your account'}
          </h1>
          <p className="text-xs text-muted-foreground">
            Invitation-only onboarding. Set your password to enable sign-in.
          </p>
        </div>

        {loading && (
          <div className="py-6 flex items-center gap-2 text-sm text-muted-foreground">
            <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
            <span>Verifying invitation link...</span>
          </div>
        )}

        {!loading && activated && (
          <div className="space-y-4">
            <p className="text-sm text-foreground">
              Your password has been saved and your account is now active. Sign in with your official email and new password.
            </p>
            <Button asChild className="w-full min-h-11">
              <Link href="/login">Continue to Sign In</Link>
            </Button>
          </div>
        )}

        {!loading && !activated && details && details.state !== 'VALID' && (
          <div className="space-y-4">
            <div
              role="alert"
              className="flex items-start gap-2 rounded-lg border border-border bg-muted/40 p-3 text-sm text-foreground"
            >
              <AlertCircle className="h-4 w-4 shrink-0 mt-0.5 text-warning" aria-hidden="true" />
              <span>{error || INVALID_MESSAGES[details.state]}</span>
            </div>
            <Button asChild variant="outline" className="w-full min-h-11">
              <Link href="/login">Go to Sign In</Link>
            </Button>
          </div>
        )}

        {!loading && !activated && details?.state === 'VALID' && (
          <div className="space-y-5">
            <dl className="rounded-lg border border-border divide-y divide-border text-sm">
              <div className="px-3 py-2 flex items-center justify-between gap-2">
                <dt className="text-xs text-muted-foreground">Name</dt>
                <dd className="font-medium text-foreground">{details.name}</dd>
              </div>
              <div className="px-3 py-2 flex items-center justify-between gap-2">
                <dt className="text-xs text-muted-foreground">Employee Code</dt>
                <dd className="font-mono text-xs text-foreground">{details.employeeCode}</dd>
              </div>
              <div className="px-3 py-2 flex items-center justify-between gap-2">
                <dt className="text-xs text-muted-foreground">Official Email</dt>
                <dd className="text-xs break-all text-foreground">{details.email}</dd>
              </div>
              <div className="px-3 py-2 flex items-center justify-between gap-2">
                <dt className="text-xs text-muted-foreground">Company</dt>
                <dd className="text-xs text-foreground">{details.companyName}</dd>
              </div>
              <div className="px-3 py-2 flex items-center justify-between gap-2">
                <dt className="text-xs text-muted-foreground">Designation</dt>
                <dd className="text-xs text-foreground">{details.designation}</dd>
              </div>
            </dl>

            <form onSubmit={onSubmit} className="space-y-4">
              {error && (
                <div
                  role="alert"
                  aria-live="polite"
                  className="flex items-start gap-2 rounded-lg border border-destructive bg-destructive/10 p-3 text-xs text-destructive"
                >
                  <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" aria-hidden="true" />
                  <span>{error}</span>
                </div>
              )}

              <div className="space-y-1.5">
                <Label htmlFor="activate-new-password">New Password</Label>
                <Input
                  id="activate-new-password"
                  type="password"
                  autoComplete="new-password"
                  autoFocus
                  value={newPassword}
                  onChange={(e) => setNewPassword(e.target.value)}
                  className="min-h-11"
                />
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="activate-confirm-password">Confirm Password</Label>
                <Input
                  id="activate-confirm-password"
                  type="password"
                  autoComplete="new-password"
                  value={confirmPassword}
                  onChange={(e) => setConfirmPassword(e.target.value)}
                  className="min-h-11"
                />
              </div>

              <Button type="submit" disabled={submitting} className="w-full min-h-11">
                {submitting && <Loader2 className="h-4 w-4 animate-spin mr-2" aria-hidden="true" />}
                Set Password & Activate Account
              </Button>
            </form>
          </div>
        )}
      </div>
    </main>
  )
}
