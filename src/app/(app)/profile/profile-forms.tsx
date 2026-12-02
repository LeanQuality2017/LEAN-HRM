'use client'

import { useState, type FormEvent } from 'react'
import { useRouter } from 'next/navigation'
import { signOut } from 'next-auth/react'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { toast } from '@/hooks/use-toast'
import { Loader2, Save, KeyRound, LogOut } from 'lucide-react'

export function ProfileForms({ name, phone, email }: { name: string; phone: string; email: string }) {
  const router = useRouter()
  const [loading, setLoading] = useState(false)
  const [infoError, setInfoError] = useState<string | null>(null)
  const [pwdError, setPwdError] = useState<string | null>(null)
  const [info, setInfo] = useState({ name, phone })
  const [pwd, setPwd] = useState({ currentPassword: '', newPassword: '', confirmPassword: '' })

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

  async function changePassword(e: FormEvent) {
    e.preventDefault()
    setPwdError(null)
    if (!pwd.currentPassword || !pwd.newPassword || !pwd.confirmPassword) {
      setPwdError('All password fields are required.')
      return toast({ title: 'All password fields are required', variant: 'destructive' })
    }
    if (pwd.newPassword.length < 8) {
      setPwdError('New password must be at least 8 characters.')
      return toast({ title: 'New password must be at least 8 characters', variant: 'destructive' })
    }
    if (pwd.newPassword !== pwd.confirmPassword) {
      setPwdError('New passwords do not match.')
      return toast({ title: 'New passwords do not match', variant: 'destructive' })
    }
    setLoading(true)
    const res = await fetch('/api/auth/change-password', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ currentPassword: pwd.currentPassword, newPassword: pwd.newPassword }),
    })
    const json = await res.json()
    setLoading(false)
    if (!res.ok) {
      const msg = json.error || 'Failed to change password'
      setPwdError(msg)
      return toast({ title: 'Error', description: msg, variant: 'destructive' })
    }
    toast({ title: 'Password changed successfully', description: 'Please sign in again with your new password.' })
    setPwd({ currentPassword: '', newPassword: '', confirmPassword: '' })
    setTimeout(() => signOut({ callbackUrl: '/login' }), 1200)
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
            <Button type="submit" disabled={loading} className="bg-teal-700 hover:bg-teal-800 text-white min-h-11">
              {loading ? <Loader2 className="h-4 w-4 animate-spin mr-2" /> : <Save className="h-4 w-4 mr-2" />} Save
            </Button>
          </form>
        </CardContent>
      </Card>
      <Card>
        <CardHeader className="pb-2"><CardTitle className="text-sm">Change Password</CardTitle></CardHeader>
        <CardContent>
          <form className="space-y-3" onSubmit={changePassword}>
            {pwdError && (
              <p role="alert" aria-live="polite" className="text-xs text-destructive border border-destructive/30 bg-destructive/5 rounded-md px-3 py-2">
                {pwdError}
              </p>
            )}
            <div className="space-y-1.5">
              <Label htmlFor="pwd-current">Current Password</Label>
              <Input id="pwd-current" name="currentPassword" type="password" className="min-h-11" value={pwd.currentPassword} onChange={(e) => setPwd({ ...pwd, currentPassword: e.target.value })} autoComplete="current-password" aria-invalid={Boolean(pwdError)} />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="pwd-new">New Password</Label>
              <Input id="pwd-new" name="newPassword" type="password" className="min-h-11" value={pwd.newPassword} onChange={(e) => setPwd({ ...pwd, newPassword: e.target.value })} autoComplete="new-password" placeholder="Min. 8 characters" aria-invalid={Boolean(pwdError)} />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="pwd-confirm">Confirm Password</Label>
              <Input id="pwd-confirm" name="confirmPassword" type="password" className="min-h-11" value={pwd.confirmPassword} onChange={(e) => setPwd({ ...pwd, confirmPassword: e.target.value })} autoComplete="new-password" placeholder="Re-enter new password" aria-invalid={Boolean(pwdError)} />
            </div>
            <Button type="submit" disabled={loading} variant="outline" className="min-h-11">
              {loading ? <Loader2 className="h-4 w-4 animate-spin mr-2" /> : <KeyRound className="h-4 w-4 mr-2" />} Update Password
            </Button>
            <p className="text-xs text-muted-foreground flex items-center gap-1.5"><LogOut className="h-3 w-3" /> You will be signed out after changing password.</p>
          </form>
        </CardContent>
      </Card>
    </div>
  )
}
