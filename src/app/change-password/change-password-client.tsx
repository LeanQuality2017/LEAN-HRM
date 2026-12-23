'use client'

import { useState, type FormEvent } from 'react'
import { signOut } from 'next-auth/react'
import { AlertCircle, KeyRound, Loader2, LogOut } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'

export function ChangePasswordClient({ email, name }: { email: string; name: string }) {
  const [currentPassword, setCurrentPassword] = useState('')
  const [newPassword, setNewPassword] = useState('')
  const [confirmPassword, setConfirmPassword] = useState('')
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState<string | null>(null)

  async function onSubmit(e: FormEvent) {
    e.preventDefault()
    setError(null)

    if (!currentPassword) {
      setError('Enter your current password.')
      return
    }
    if (newPassword.length < 8 || !/(?=.*[a-zA-Z])(?=.*\d)/.test(newPassword)) {
      setError('New password must be 8+ characters with at least one letter and one digit.')
      return
    }
    if (newPassword === currentPassword) {
      setError('New password must be different from your current password.')
      return
    }
    if (newPassword !== confirmPassword) {
      setError('New password and confirmation do not match.')
      return
    }

    setSubmitting(true)
    try {
      const res = await fetch('/api/auth/change-password', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ currentPassword, newPassword }),
      })
      const json = (await res.json().catch(() => ({}))) as { error?: string }
      if (!res.ok) {
        setError(json.error || 'Failed to update password.')
        setSubmitting(false)
        return
      }
      await signOut({ callbackUrl: '/login' })
    } catch {
      setError('Network error while updating password. Try again.')
      setSubmitting(false)
    }
  }

  return (
    <main className="min-h-screen bg-background flex items-center justify-center p-4">
      <div className="w-full max-w-md rounded-xl border border-border bg-card p-6 sm:p-8 space-y-6">
        <div className="space-y-1.5">
          <div className="inline-flex size-10 items-center justify-center rounded-lg bg-primary/10 text-primary mb-1">
            <KeyRound className="h-5 w-5" aria-hidden="true" />
          </div>
          <h1 className="text-xl font-bold tracking-tight text-foreground">Change your password</h1>
          <p className="text-sm text-muted-foreground">
            {name ? `${name} · ` : ''}{email ? <span className="font-mono text-xs">{email}</span> : null}
          </p>
          <p className="text-xs text-muted-foreground">
            You must set a new password before continuing. You will be asked to sign in again afterward.
          </p>
        </div>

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
            <Label htmlFor="forced-current-password">Current Password</Label>
            <Input
              id="forced-current-password"
              type="password"
              autoComplete="current-password"
              autoFocus
              value={currentPassword}
              onChange={(e) => setCurrentPassword(e.target.value)}
              className="min-h-11"
            />
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="forced-new-password">New Password</Label>
            <Input
              id="forced-new-password"
              type="password"
              autoComplete="new-password"
              value={newPassword}
              onChange={(e) => setNewPassword(e.target.value)}
              className="min-h-11"
            />
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="forced-confirm-password">Confirm New Password</Label>
            <Input
              id="forced-confirm-password"
              type="password"
              autoComplete="new-password"
              value={confirmPassword}
              onChange={(e) => setConfirmPassword(e.target.value)}
              className="min-h-11"
            />
          </div>

          <div className="flex flex-col gap-2 pt-1">
            <Button type="submit" disabled={submitting} className="w-full min-h-11">
              {submitting && <Loader2 className="h-4 w-4 animate-spin mr-2" aria-hidden="true" />}
              Update Password & Sign In
            </Button>
            <Button
              type="button"
              variant="outline"
              disabled={submitting}
              onClick={() => void signOut({ callbackUrl: '/login' })}
              className="w-full min-h-11"
            >
              <LogOut className="h-4 w-4 mr-2" aria-hidden="true" />
              Sign out
            </Button>
          </div>
        </form>
      </div>
    </main>
  )
}
