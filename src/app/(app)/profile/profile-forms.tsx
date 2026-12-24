'use client'

import { useState, type FormEvent } from 'react'
import { useRouter } from 'next/navigation'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { toast } from '@/hooks/use-toast'
import { Loader2, Save } from 'lucide-react'

export function ProfileForms({
  name,
  phone,
  email,
  isSuperAdmin = false,
}: {
  name: string
  phone: string
  email: string
  isSuperAdmin?: boolean
}) {
  const router = useRouter()
  const [loading, setLoading] = useState(false)
  const [infoError, setInfoError] = useState<string | null>(null)
  const [info, setInfo] = useState({ name, phone })

  async function saveInfo(e: FormEvent) {
    e.preventDefault()
    setInfoError(null)
    setLoading(true)
    const res = await fetch('/api/profile', { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(info) })
    const json = await res.json()
    setLoading(false)
    if (!res.ok) {
      const msg = json.error || 'Failed to update profile'
      setInfoError(msg)
      return toast({ title: 'Error', description: msg, variant: 'destructive' })
    }
    toast({ title: 'Profile updated' })
    router.refresh()
  }

  return (
    <div className="grid gap-4 md:grid-cols-2">
      <Card>
        <CardHeader className="pb-2"><CardTitle className="text-sm">Personal Info</CardTitle></CardHeader>
        <CardContent>
          <form className="space-y-3" onSubmit={saveInfo}>
            {infoError && (
              <p role="alert" aria-live="polite" className="text-xs text-destructive border border-destructive/30 bg-destructive/5 rounded-md px-3 py-2">
                {infoError}
              </p>
            )}
            <div className="space-y-1.5">
              <Label htmlFor="profile-email">Email (login)</Label>
              <Input id="profile-email" name="email" className="min-h-11" value={email} disabled />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="profile-name">Full Name</Label>
              <Input id="profile-name" name="name" className="min-h-11" value={info.name} onChange={(e) => setInfo({ ...info, name: e.target.value })} aria-invalid={Boolean(infoError)} />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="profile-phone">Phone</Label>
              <Input id="profile-phone" name="phone" className="min-h-11" value={info.phone} onChange={(e) => setInfo({ ...info, phone: e.target.value })} placeholder="+91 ..." />
            </div>
            <Button type="submit" disabled={loading} className="min-h-11">
              {loading ? <Loader2 className="h-4 w-4 animate-spin mr-2" /> : <Save className="h-4 w-4 mr-2" />} Save
            </Button>
          </form>
        </CardContent>
      </Card>
      <Card>
        <CardHeader className="pb-2"><CardTitle className="text-sm">Password</CardTitle></CardHeader>
        <CardContent>
          <ChangePasswordForm isSuperAdmin={isSuperAdmin} />
        </CardContent>
      </Card>
    </div>
  )
}

export function ChangePasswordForm({ isSuperAdmin = false }: { isSuperAdmin?: boolean } = {}) {
  const router = useRouter()
  const [currentPassword, setCurrentPassword] = useState('')
  const [newPassword, setNewPassword] = useState('')
  const [confirmPassword, setConfirmPassword] = useState('')
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [success, setSuccess] = useState<string | null>(null)

  async function onSubmit(e: FormEvent) {
    e.preventDefault()
    setError(null)
    setSuccess(null)

    if (!currentPassword) {
      setError('Enter your current password.')
      return
    }
    if (newPassword.length < 8) {
      setError('New password must be 8+ characters with at least one letter and one digit.')
      return
    }
    if (newPassword !== confirmPassword) {
      setError('New password and confirmation do not match.')
      return
    }

    setSaving(true)
    try {
      const res = await fetch('/api/auth/change-password', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ currentPassword, newPassword }),
      })
      const json = await res.json().catch(() => ({}))
      if (!res.ok) {
        const msg = json.error || 'Failed to change password.'
        setError(msg)
        toast({ title: 'Error', description: msg, variant: 'destructive' })
        return
      }
      setCurrentPassword('')
      setNewPassword('')
      setConfirmPassword('')
      setSuccess(json.message || 'Password changed successfully. Please sign in again.')
      toast({ title: 'Password updated', description: 'Please sign in again with your new password.' })
      router.refresh()
    } catch {
      setError('Network error while changing password.')
    } finally {
      setSaving(false)
    }
  }

  return (
    <form className="space-y-3" onSubmit={onSubmit}>
      {error && (
        <p role="alert" aria-live="polite" className="text-xs text-destructive border border-destructive/30 bg-destructive/5 rounded-md px-3 py-2">
          {error}
        </p>
      )}
      {success && (
        <p role="status" aria-live="polite" className="text-xs text-success border border-success/30 bg-success/5 rounded-md px-3 py-2">
          {success}
        </p>
      )}
      <div className="space-y-1.5">
        <Label htmlFor="current-password">Current Password</Label>
        <Input
          id="current-password"
          type="password"
          autoComplete="current-password"
          className="min-h-11"
          value={currentPassword}
          onChange={(e) => setCurrentPassword(e.target.value)}
        />
      </div>
      <div className="space-y-1.5">
        <Label htmlFor="new-password">New Password</Label>
        <Input
          id="new-password"
          type="password"
          autoComplete="new-password"
          className="min-h-11"
          value={newPassword}
          onChange={(e) => setNewPassword(e.target.value)}
        />
      </div>
      <div className="space-y-1.5">
        <Label htmlFor="confirm-password">Confirm New Password</Label>
        <Input
          id="confirm-password"
          type="password"
          autoComplete="new-password"
          className="min-h-11"
          value={confirmPassword}
          onChange={(e) => setConfirmPassword(e.target.value)}
        />
      </div>
      <p className="text-xs text-muted-foreground">
        {isSuperAdmin
          ? 'Use another active Super Admin account or the authorized recovery procedure if you lose access.'
          : 'Forgot your password? Contact the Super Admin to request an administrative reset.'}
      </p>
      <Button type="submit" disabled={saving} className="min-h-11">
        {saving ? <Loader2 className="h-4 w-4 animate-spin mr-2" /> : <Save className="h-4 w-4 mr-2" />} Change Password
      </Button>
    </form>
  )
}
