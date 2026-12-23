'use client'

import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { Controller, useForm, useWatch } from 'react-hook-form'
import { zodResolver } from '@hookform/resolvers/zod'
import { z } from 'zod'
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
  ROLES.EMPLOYEE,
] as const

const provisionLoginSchema = z
  .object({
    role: z.string().trim().min(1),
    administeredCompanyIds: z.array(z.string()),
    password: z.string().min(8, 'Password must be at least 8 characters long.'),
    confirmPassword: z.string(),
  })
  .refine((d) => d.password === d.confirmPassword, {
    message: 'Passwords do not match.',
    path: ['confirmPassword'],
  })
  .refine(
    (d) =>
      !(d.role === ROLES.COMPANY_ADMIN || d.role === ROLES.HR) ||
      d.administeredCompanyIds.length > 0,
    {
      message: 'Select at least one administered company for HR or Company Admin.',
      path: ['administeredCompanyIds'],
    },
  )

const createResetPasswordSchema = (isSelf: boolean) =>
  z
    .object({
      currentPassword: z.string(),
      newPassword: z.string().min(8, 'New password must be at least 8 characters long.'),
      confirmPassword: z.string(),
    })
    .refine((d) => !isSelf || d.currentPassword.length > 0, {
      message: 'Current password is required to change your own password.',
      path: ['currentPassword'],
    })
    .refine((d) => d.newPassword === d.confirmPassword, {
      message: 'Passwords do not match.',
      path: ['confirmPassword'],
    })

type ProvisionLoginValues = z.infer<typeof provisionLoginSchema>
type ResetPasswordValues = { currentPassword: string; newPassword: string; confirmPassword: string }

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
  const [serverError, setServerError] = useState<string | null>(null)
  const initialRole = STAFF_ROLES.includes(employee.role as (typeof STAFF_ROLES)[number])
    ? employee.role
    : ROLES.EMPLOYEE
  const { register, control, handleSubmit, reset, setValue, setError, clearErrors, formState: { errors, isSubmitting } } = useForm<ProvisionLoginValues>({
    resolver: zodResolver(provisionLoginSchema),
    defaultValues: {
      role: initialRole,
      administeredCompanyIds: employee.assignedCompanyIds,
      password: '',
      confirmPassword: '',
    },
  })
  const [role, administeredCompanyIds] = useWatch({ control, name: ['role', 'administeredCompanyIds'] })
  const needsAdminScope = role === ROLES.COMPANY_ADMIN || role === ROLES.HR
  const error = Object.values(errors)[0]?.message || serverError

  function toggleAdminCompany(companyId: string) {
    const next = administeredCompanyIds.includes(companyId)
      ? administeredCompanyIds.filter((id) => id !== companyId)
      : [...administeredCompanyIds, companyId]
    setValue('administeredCompanyIds', next, { shouldValidate: true })
  }

  async function onSubmit(values: ProvisionLoginValues) {
    setServerError(null)
    try {
      const res = await fetch('/api/users', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          employeeId: employee.id,
          password: values.password,
          role: values.role,
          ...(values.role === ROLES.COMPANY_ADMIN || values.role === ROLES.HR
            ? { administeredCompanyIds: values.administeredCompanyIds }
            : {}),
        }),
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) {
        const msg = data?.error || 'Failed to provision login account.'
        const matched = /^(role|administeredCompanyIds|password):\s*(.+)$/i.exec(msg)
        if (matched) setError(matched[1] as keyof ProvisionLoginValues, { message: matched[2] })
        setServerError(msg)
        toast({ title: 'Error', description: msg, variant: 'destructive' })
        return
      }
      toast({ title: 'Login provisioned', description: `${employee.name} can now sign in.` })
      reset({ role: initialRole, administeredCompanyIds: employee.assignedCompanyIds, password: '', confirmPassword: '' })
      setOpen(false)
      router.refresh()
    } catch {
      const msg = 'A network error occurred. Please try again.'
      setServerError(msg)
      toast({ title: 'Error', description: msg, variant: 'destructive' })
    }
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        setOpen(next)
        if (!next) {
          setServerError(null)
          clearErrors()
          reset({ role: initialRole, administeredCompanyIds: employee.assignedCompanyIds, password: '', confirmPassword: '' })
        }
      }}
    >
      <DialogTrigger asChild>
        <Button size="sm" variant="default" data-tour="account-provision-button" className="min-h-11 sm:min-h-9">
          <UserPlus className="h-3.5 w-3.5 mr-1.5" />
          Provision Login
        </Button>
      </DialogTrigger>
      <DialogContent data-tour="account-provision-dialog" className="max-w-md max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Provision Login Account</DialogTitle>
        </DialogHeader>
        <form onSubmit={handleSubmit(onSubmit)} className="space-y-4">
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
            <Controller name="role" control={control} render={({ field }) => (
              <Select value={field.value} onValueChange={field.onChange}>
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
            )} />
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
              minLength={8}
              autoComplete="new-password"
              placeholder="At least 8 characters"
              className="min-h-11"
              aria-invalid={Boolean(errors.password)}
              {...register('password')}
            />
          </div>

          <div className="space-y-1.5">
            <Label htmlFor={`prov-pw-confirm-${employee.id}`}>Confirm Password *</Label>
            <Input
              id={`prov-pw-confirm-${employee.id}`}
              type="password"
              minLength={8}
              autoComplete="new-password"
              placeholder="Repeat password"
              className="min-h-11"
              aria-invalid={Boolean(errors.confirmPassword)}
              {...register('confirmPassword')}
            />
          </div>

          <div className="flex justify-end gap-2 pt-2">
            <Button type="button" variant="outline" className="min-h-11" onClick={() => setOpen(false)} disabled={isSubmitting}>
              Cancel
            </Button>
            <Button type="submit" disabled={isSubmitting} className="min-h-11">
              {isSubmitting && <Loader2 className="h-4 w-4 mr-1.5 animate-spin" />}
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
  const [serverError, setServerError] = useState<string | null>(null)
  const { register, handleSubmit, reset, setError, clearErrors, formState: { errors, isSubmitting } } = useForm<ResetPasswordValues>({
    resolver: zodResolver(createResetPasswordSchema(user.isSelf)),
    defaultValues: { currentPassword: '', newPassword: '', confirmPassword: '' },
  })
  const error = Object.values(errors)[0]?.message || serverError

  async function onSubmit(values: ResetPasswordValues) {
    setServerError(null)
    try {
      const res = await fetch('/api/users/reset-password', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          userId: user.id,
          newPassword: values.newPassword,
          ...(user.isSelf ? { currentPassword: values.currentPassword } : {}),
        }),
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) {
        const msg = data?.error || 'Failed to update password.'
        const matched = /^(currentPassword|newPassword|confirmPassword):\s*(.+)$/i.exec(msg)
        if (matched) setError(matched[1] as keyof ResetPasswordValues, { message: matched[2] })
        setServerError(msg)
        toast({ title: 'Error', description: msg, variant: 'destructive' })
        return
      }
      toast({
        title: user.isSelf ? 'Password changed' : 'Password reset',
        description: `Updated credentials for ${user.name}.`,
      })
      reset({ currentPassword: '', newPassword: '', confirmPassword: '' })
      setOpen(false)
      router.refresh()
    } catch {
      const msg = 'A network error occurred. Please try again.'
      setServerError(msg)
      toast({ title: 'Error', description: msg, variant: 'destructive' })
    }
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        setOpen(next)
        if (!next) {
          setServerError(null)
          clearErrors()
          reset({ currentPassword: '', newPassword: '', confirmPassword: '' })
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
        <form onSubmit={handleSubmit(onSubmit)} className="space-y-4">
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
                autoComplete="current-password"
                className="min-h-11"
                aria-invalid={Boolean(errors.currentPassword)}
                {...register('currentPassword')}
              />
            </div>
          )}

          <div className="space-y-1.5">
            <Label htmlFor={`new-pw-${user.id}`}>New Password *</Label>
            <Input
              id={`new-pw-${user.id}`}
              type="password"
              minLength={8}
              autoComplete="new-password"
              placeholder="At least 8 characters"
              className="min-h-11"
              aria-invalid={Boolean(errors.newPassword)}
              {...register('newPassword')}
            />
          </div>

          <div className="space-y-1.5">
            <Label htmlFor={`confirm-pw-${user.id}`}>Confirm New Password *</Label>
            <Input
              id={`confirm-pw-${user.id}`}
              type="password"
              minLength={8}
              autoComplete="new-password"
              placeholder="Repeat new password"
              className="min-h-11"
              aria-invalid={Boolean(errors.confirmPassword)}
              {...register('confirmPassword')}
            />
          </div>

          <p className="text-xs text-muted-foreground">
            Updating a password immediately revokes existing signed-in sessions for this user.
          </p>

          <div className="flex justify-end gap-2 pt-2">
            <Button type="button" variant="outline" className="min-h-11" onClick={() => setOpen(false)} disabled={isSubmitting}>
              Cancel
            </Button>
            <Button type="submit" disabled={isSubmitting} className="min-h-11">
              {isSubmitting && <Loader2 className="h-4 w-4 mr-1.5 animate-spin" />}
              {user.isSelf ? 'Update Password' : 'Reset Password'}
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  )
}
