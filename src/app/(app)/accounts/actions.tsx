'use client'

import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogTrigger } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { toast } from '@/hooks/use-toast'
import { ROLE_LABELS, ROLES } from '@/lib/constants'
import { AlertCircle, KeyRound, Loader2, UserPlus } from 'lucide-react'

interface CompanyOption {
  id: string
  code: string
  name: string
}

const STAFF_ROLES = [
  ROLES.SUPER_ADMIN,
  ROLES.COMPANY_ADMIN,
  ROLES.HR,
  ROLES.MANAGER,
  ROLES.EMPLOYEE,
] as const

export function ProvisionLoginButton({
  employee,
  companies,
}: {
  employee: {
    id: string
    name: string
    email: string
    employeeCode: string
    role: string
    assignedCompanyIds: string[]
  }
  companies: CompanyOption[]
}) {
  const router = useRouter()
  const [open, setOpen] = useState(false)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [role, setRole] = useState(
    STAFF_ROLES.includes(employee.role as (typeof STAFF_ROLES)[number]) ? employee.role : ROLES.EMPLOYEE,
  )
  const [administeredCompanyIds, setAdministeredCompanyIds] = useState<string[]>(employee.assignedCompanyIds)
  const [password, setPassword] = useState('')
  const [confirmPassword, setConfirmPassword] = useState('')

  const needsAdminScope = role === ROLES.COMPANY_ADMIN || role === ROLES.HR

  function toggleAdminCompany(companyId: string) {
    setAdministeredCompanyIds((prev) =>
      prev.includes(companyId) ? prev.filter((id) => id !== companyId) : [...prev, companyId],
    )
  }

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault()
    setError(null)
    if (password.length < 8) {
      setError('Password must be at least 8 characters long.')
      return
    }
    if (password !== confirmPassword) {
      setError('Passwords do not match.')
      return
    }
    if (needsAdminScope && administeredCompanyIds.length === 0) {
      setError('Select at least one administered company for HR or Company Admin.')
      return
    }

    setLoading(true)
    try {
      const res = await fetch('/api/users', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          employeeId: employee.id,
          password,
          role,
          ...(needsAdminScope ? { administeredCompanyIds } : {}),
        }),
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) {
        setError(data?.error || 'Failed to provision login account.')
        return
      }
      toast({ title: 'Login provisioned', description: `${employee.name} can now sign in.` })
      setPassword('')
      setConfirmPassword('')
      setOpen(false)
      router.refresh()
    } catch {
      setError('A network error occurred. Please try again.')
    } finally {
      setLoading(false)
    }
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        setOpen(next)
        if (!next) {
          setError(null)
          setPassword('')
          setConfirmPassword('')
        }
      }}
    >
      <DialogTrigger asChild>
        <Button size="sm" variant="default" className="min-h-11 sm:min-h-9 bg-teal-700 hover:bg-teal-800 text-white">
          <UserPlus className="h-3.5 w-3.5 mr-1.5" />
          Provision Login
        </Button>
      </DialogTrigger>
      <DialogContent className="max-w-md max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Provision Login Account</DialogTitle>
        </DialogHeader>
        <form onSubmit={onSubmit} className="space-y-4">
          <div className="rounded-md border bg-muted/40 p-3 text-sm">
            <div className="font-medium">{employee.name}</div>
            <div className="text-xs text-muted-foreground">
              <span className="font-mono">{employee.employeeCode}</span> · {employee.email}
            </div>
          </div>

          {error && (
            <div role="alert" className="flex items-center gap-2 rounded-md border border-destructive bg-destructive/10 p-2.5 text-sm text-destructive">
              <AlertCircle className="h-4 w-4 shrink-0" />
              <span>{error}</span>
            </div>
          )}

          <div className="space-y-1.5">
            <Label htmlFor={`prov-role-${employee.id}`}>Role *</Label>
            <Select value={role} onValueChange={setRole}>
              <SelectTrigger id={`prov-role-${employee.id}`} className="min-h-11">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {STAFF_ROLES.map((r) => (
                  <SelectItem key={r} value={r}>
                    {ROLE_LABELS[r] ?? r}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          {needsAdminScope && (
            <div className="space-y-1.5">
              <Label>Administered Companies *</Label>
              <div className="flex flex-wrap gap-3 pt-1">
                {companies.map((c) => (
                  <label key={c.id} className="flex items-center gap-1.5 text-sm cursor-pointer min-h-9">
                    <input
                      type="checkbox"
                      checked={administeredCompanyIds.includes(c.id)}
                      onChange={() => toggleAdminCompany(c.id)}
                      className="rounded"
                    />
                    <span className="font-mono text-xs">{c.code}</span>
                    <span>{c.name}</span>
                  </label>
                ))}
              </div>
            </div>
          )}

          <div className="space-y-1.5">
            <Label htmlFor={`prov-pw-${employee.id}`}>Initial Password *</Label>
            <Input
              id={`prov-pw-${employee.id}`}
              type="password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              minLength={8}
              required
              autoComplete="new-password"
              placeholder="At least 8 characters"
              className="min-h-11"
            />
          </div>

          <div className="space-y-1.5">
            <Label htmlFor={`prov-pw-confirm-${employee.id}`}>Confirm Password *</Label>
            <Input
              id={`prov-pw-confirm-${employee.id}`}
              type="password"
              value={confirmPassword}
              onChange={(e) => setConfirmPassword(e.target.value)}
              minLength={8}
              required
              autoComplete="new-password"
              placeholder="Repeat password"
              className="min-h-11"
            />
          </div>

          <div className="flex justify-end gap-2 pt-2">
            <Button type="button" variant="outline" className="min-h-11" onClick={() => setOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" disabled={loading} className="min-h-11 bg-teal-700 hover:bg-teal-800 text-white">
              {loading && <Loader2 className="h-4 w-4 mr-1.5 animate-spin" />}
              Provision Account
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  )
}

export function ResetPasswordButton({
  user,
}: {
  user: {
    id: string
    name: string
    email: string
    isSelf: boolean
  }
}) {
  const router = useRouter()
  const [open, setOpen] = useState(false)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [currentPassword, setCurrentPassword] = useState('')
  const [newPassword, setNewPassword] = useState('')
  const [confirmPassword, setConfirmPassword] = useState('')

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault()
    setError(null)
    if (user.isSelf && !currentPassword) {
      setError('Current password is required to change your own password.')
      return
    }
    if (newPassword.length < 8) {
      setError('New password must be at least 8 characters long.')
      return
    }
    if (newPassword !== confirmPassword) {
      setError('Passwords do not match.')
      return
    }

    setLoading(true)
    try {
      const res = await fetch('/api/users/reset-password', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          userId: user.id,
          newPassword,
          ...(user.isSelf ? { currentPassword } : {}),
        }),
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) {
        setError(data?.error || 'Failed to update password.')
        return
      }
      toast({
        title: user.isSelf ? 'Password changed' : 'Password reset',
        description: `Updated credentials for ${user.name}.`,
      })
      setCurrentPassword('')
      setNewPassword('')
      setConfirmPassword('')
      setOpen(false)
      router.refresh()
    } catch {
      setError('A network error occurred. Please try again.')
    } finally {
      setLoading(false)
    }
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        setOpen(next)
        if (!next) {
          setError(null)
          setCurrentPassword('')
          setNewPassword('')
          setConfirmPassword('')
        }
      }}
    >
      <DialogTrigger asChild>
        <Button size="sm" variant="outline" className="min-h-11 sm:min-h-9">
          <KeyRound className="h-3.5 w-3.5 mr-1.5" />
          {user.isSelf ? 'Change Password' : 'Reset Password'}
        </Button>
      </DialogTrigger>
      <DialogContent className="max-w-md max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{user.isSelf ? 'Change My Password' : 'Reset User Password'}</DialogTitle>
        </DialogHeader>
        <form onSubmit={onSubmit} className="space-y-4">
          <div className="rounded-md border bg-muted/40 p-3 text-sm">
            <div className="font-medium">{user.name}</div>
            <div className="text-xs text-muted-foreground">{user.email}</div>
          </div>

          {error && (
            <div role="alert" className="flex items-center gap-2 rounded-md border border-destructive bg-destructive/10 p-2.5 text-sm text-destructive">
              <AlertCircle className="h-4 w-4 shrink-0" />
              <span>{error}</span>
            </div>
          )}

          {user.isSelf && (
            <div className="space-y-1.5">
              <Label htmlFor={`curr-pw-${user.id}`}>Current Password *</Label>
              <Input
                id={`curr-pw-${user.id}`}
                type="password"
                value={currentPassword}
                onChange={(e) => setCurrentPassword(e.target.value)}
                required
                autoComplete="current-password"
                className="min-h-11"
              />
            </div>
          )}

          <div className="space-y-1.5">
            <Label htmlFor={`new-pw-${user.id}`}>New Password *</Label>
            <Input
              id={`new-pw-${user.id}`}
              type="password"
              value={newPassword}
              onChange={(e) => setNewPassword(e.target.value)}
              minLength={8}
              required
              autoComplete="new-password"
              placeholder="At least 8 characters"
              className="min-h-11"
            />
          </div>

          <div className="space-y-1.5">
            <Label htmlFor={`confirm-pw-${user.id}`}>Confirm New Password *</Label>
            <Input
              id={`confirm-pw-${user.id}`}
              type="password"
              value={confirmPassword}
              onChange={(e) => setConfirmPassword(e.target.value)}
              minLength={8}
              required
              autoComplete="new-password"
              placeholder="Repeat new password"
              className="min-h-11"
            />
          </div>

          <p className="text-xs text-muted-foreground">
            Updating a password applies to future sign-ins. Existing signed-in sessions remain active until they sign out or expire.
          </p>

          <div className="flex justify-end gap-2 pt-2">
            <Button type="button" variant="outline" className="min-h-11" onClick={() => setOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" disabled={loading} className="min-h-11 bg-teal-700 hover:bg-teal-800 text-white">
              {loading && <Loader2 className="h-4 w-4 mr-1.5 animate-spin" />}
              {user.isSelf ? 'Update Password' : 'Reset Password'}
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  )
}
