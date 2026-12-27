'use client'

import { useMemo, useState } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { Controller, useForm, useWatch } from 'react-hook-form'
import { zodResolver } from '@hookform/resolvers/zod'
import { z } from 'zod'
import { EmployeesSummaryStrip, EmployeesToolbar } from './employees-toolbar'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { toast } from '@/hooks/use-toast'
import { Loader2, Plus, Pencil, AlertCircle, FileText } from 'lucide-react'
import { ROLES, ROLE_LABELS } from '@/lib/constants'
import { EmployeeDocumentsPanel } from '@/components/employee-documents'
import { EmployeeQuickProfileButton } from '@/components/employee-quick-profile-dialog'
import {
  ManagerSearchCombobox,
  type ManagerOption,
} from '@/components/employees/manager-search-combobox'
import { DataTable, type DataTableColumn } from '@/components/data-table'
import { StatusBadge } from '@/components/status-badge'

interface CompanyOpt { id: string; name: string; code: string }
interface EmpOpt { id: string; name: string; code: string }

const addEmployeeSchema = z.object({
  name: z.string().trim().min(1, 'Name, email, employee code and at least one company are required.').max(120),
  email: z.string().trim().min(1, 'Name, email, employee code and at least one company are required.').email('Enter a valid email address.').max(120),
  employeeCode: z.string().trim().min(1, 'Name, email, employee code and at least one company are required.').max(120),
  role: z.string().trim(),
  designation: z.string().trim().min(1, 'Designation is required.').max(120),
  baseSalary: z.string().trim().refine((v) => v === '' || Number(v) <= 9999999999.99, 'Salary cannot exceed 9,999,999,999.99'),
  managerId: z.string().trim(),
  joinedAt: z.string().trim(),
  phone: z.string().trim().max(40),
  companyIds: z.array(z.string()).min(1, 'Name, email, employee code and at least one company are required.'),
})

const editEmployeeSchema = z.object({
  role: z.string().trim(),
  designation: z.string().trim().min(1, 'Designation is required.').max(120),
  baseSalary: z.string().trim().refine((v) => v === '' || Number(v) <= 9999999999.99, 'Salary cannot exceed 9,999,999,999.99'),
  managerId: z.string().trim(),
  status: z.string().trim().min(1),
  companyIds: z.array(z.string()).min(1, 'Select at least one company'),
  effectiveDate: z.string().trim(),
  reason: z.string().trim().max(500, 'Reason cannot exceed 500 characters'),
})

type AddEmployeeValues = z.infer<typeof addEmployeeSchema>
type EditEmployeeValues = z.infer<typeof editEmployeeSchema>

export function AddEmployeeButton({
  companies,
  managers: _unusedManagers = [],
  canManageSalary = false,
  canManageRole = false,
  canAssignSuperAdmin = false,
}: {
  companies: CompanyOpt[]
  managers?: EmpOpt[]
  canManageSalary?: boolean
  canManageRole?: boolean
  canAssignSuperAdmin?: boolean
}) {
  const router = useRouter()
  const [open, setOpen] = useState(false)
  const [serverError, setServerError] = useState<string | null>(null)
  const [selectedManagerLabel, setSelectedManagerLabel] = useState<string | null>(null)
  const defaultValues = (): AddEmployeeValues => ({
    name: '', email: '', employeeCode: '', role: 'EMPLOYEE',
    designation: '', baseSalary: '', managerId: '', joinedAt: new Date().toISOString().slice(0, 10), phone: '', companyIds: [],
  })
  const { register, control, handleSubmit, reset, setValue, setError, clearErrors, formState: { errors, isSubmitting } } = useForm<AddEmployeeValues>({
    resolver: zodResolver(addEmployeeSchema),
    defaultValues: defaultValues(),
  })
  const companyIds = useWatch({ control, name: 'companyIds' })
  const errorMsg = Object.values(errors)[0]?.message || serverError

  function toggleCompany(id: string) {
    const next = companyIds.includes(id) ? companyIds.filter((c) => c !== id) : [...companyIds, id]
    setValue('companyIds', next, { shouldValidate: true })
  }

  async function onSubmit(values: AddEmployeeValues) {
    setServerError(null)
    try {
      const { baseSalary: _ignoredSalary, role: _ignoredRole, companyIds: selectedCompanies, ...restForm } = values
      const payload = {
        ...restForm,
        ...(canManageRole ? { role: values.role } : {}),
        ...(canManageSalary ? { baseSalary: Number(values.baseSalary) || 0 } : {}),
        companyId: selectedCompanies[0],
        companyIds: selectedCompanies,
        managerId: values.managerId || null,
      }
      const res = await fetch('/api/employees', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      })
      const json = await res.json().catch(() => ({}))
      if (!res.ok) {
        const msg = json.error || 'Failed to create employee.'
        const matched = /^(name|email|employeeCode|role|designation|baseSalary|managerId|joinedAt|phone|companyIds):\s*(.+)$/i.exec(msg)
        if (matched) setError(matched[1] as keyof AddEmployeeValues, { message: matched[2] })
        setServerError(msg)
        return toast({ title: 'Error', description: msg, variant: 'destructive' })
      }
      toast({ title: 'Employee profile created', description: 'The Super Admin can provision a login from Accounts.' })
      setOpen(false)
      setServerError(null)
      setSelectedManagerLabel(null)
      reset(defaultValues())
      router.refresh()
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Failed to create employee.'
      setServerError(msg)
      toast({ title: 'Error', description: msg, variant: 'destructive' })
    }
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        setOpen(next)
        if (!next) { setServerError(null); clearErrors() }
      }}
    >
      <DialogTrigger asChild>
        <Button type="button" className="min-h-11">
          <Plus className="h-4 w-4 mr-1.5" /> Add Employee
        </Button>
      </DialogTrigger>
      <DialogContent className="sm:max-w-md max-h-[85vh] overflow-y-auto">
        <DialogHeader><DialogTitle>Add Employee</DialogTitle></DialogHeader>
        <form onSubmit={handleSubmit(onSubmit, (errs) => { toast({ title: 'Error', description: Object.values(errs)[0]?.message || 'Check employee details.', variant: 'destructive' }) })} className="space-y-3">
          <p className="text-xs text-muted-foreground">
            This creates an employee profile. A login account is provisioned separately by the Super Admin.
          </p>
          {errorMsg && (
            <div
              role="alert"
              aria-live="polite"
              className="flex items-center gap-1.5 text-xs text-destructive bg-destructive/10 p-2.5 rounded-lg border border-destructive"
            >
              <AlertCircle className="h-3.5 w-3.5 shrink-0" />
              <span>{errorMsg}</span>
            </div>
          )}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <Label htmlFor="add-emp-name">Name *</Label>
              <Input id="add-emp-name" autoFocus aria-invalid={Boolean(errors.name)} {...register('name')} className="min-h-11" />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="add-emp-code">Employee Code *</Label>
              <Input id="add-emp-code" placeholder="LQS-E003" aria-invalid={Boolean(errors.employeeCode)} {...register('employeeCode')} className="min-h-11" />
            </div>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <Label htmlFor="add-emp-email">Email *</Label>
              <Input id="add-emp-email" type="email" aria-invalid={Boolean(errors.email)} {...register('email')} className="min-h-11" />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="add-emp-phone">Phone</Label>
              <Input id="add-emp-phone" {...register('phone')} className="min-h-11" />
            </div>
          </div>
          {canManageRole && (
            <div className="space-y-1.5">
              <Label htmlFor="add-emp-role">Role</Label>
              <Controller name="role" control={control} render={({ field }) => (
                <Select name="role" value={field.value} onValueChange={field.onChange}>
                  <SelectTrigger id="add-emp-role" className="min-h-11 w-full"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    {Object.values(ROLES)
                      .filter((r) => canAssignSuperAdmin || r !== 'SUPER_ADMIN')
                      .map((r) => <SelectItem key={r} value={r}>{ROLE_LABELS[r]}</SelectItem>)}
                  </SelectContent>
                </Select>
              )} />
            </div>
          )}
          <div className={`grid grid-cols-1 ${canManageSalary ? 'sm:grid-cols-2' : ''} gap-3`}>
            <div className="space-y-1.5">
              <Label htmlFor="add-emp-designation">Designation</Label>
              <Input id="add-emp-designation" aria-invalid={Boolean(errors.designation)} {...register('designation')} className="min-h-11" />
            </div>
            {canManageSalary && (
              <div className="space-y-1.5">
                <Label htmlFor="add-emp-salary">Base Salary (₹)</Label>
                <Input id="add-emp-salary" type="number" step="0.01" inputMode="decimal" aria-invalid={Boolean(errors.baseSalary)} {...register('baseSalary')} className="min-h-11" />
              </div>
            )}
          </div>
          <div className="space-y-1.5">
            <Label>Companies * <span className="text-xs text-muted-foreground">(works across group; first = primary)</span></Label>
            <div className="flex flex-wrap gap-2">
              {companies.map((c) => (
                <button
                  key={c.id} type="button" onClick={() => toggleCompany(c.id)}
                  className={`min-h-11 rounded-md border px-3 py-1.5 text-xs font-medium transition-colors ${companyIds.includes(c.id) ? 'bg-foreground text-background border-border' : 'bg-background hover:bg-muted'}`}
                >
                  {c.code} <span className="opacity-70">{companyIds.indexOf(c.id) === 0 ? '· primary' : ''}</span>
                </button>
              ))}
            </div>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <Label htmlFor="add-emp-manager">Reporting Manager</Label>
              <Controller name="managerId" control={control} render={({ field }) => (
                <ManagerSearchCombobox
                  id="add-emp-manager"
                  value={field.value && field.value !== 'none' ? field.value : null}
                  selectedLabel={selectedManagerLabel}
                  companyId={companyIds[0]}
                  placeholder="None"
                  emptyLabel="None"
                  onSelect={(mgr: ManagerOption | null) => {
                    field.onChange(mgr ? mgr.id : '')
                    setSelectedManagerLabel(mgr ? `${mgr.employeeCode} · ${mgr.name}` : null)
                  }}
                />
              )} />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="add-emp-joined">Joined At</Label>
              <Input id="add-emp-joined" type="date" {...register('joinedAt')} className="min-h-11" />
            </div>
          </div>
          <div className="flex gap-2 pt-1">
            <Button type="button" variant="outline" onClick={() => setOpen(false)} disabled={isSubmitting} className="min-h-11">
              Cancel
            </Button>
            <Button type="submit" disabled={isSubmitting} className="flex-1 min-h-11">
              {isSubmitting && <Loader2 className="h-4 w-4 animate-spin mr-2" />} Create Employee
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  )
}

export function EditEmployeeButton({
  employee,
  companies,
  managers: _unusedManagers = [],
  canManageSalary = false,
  canManageRole = false,
  canAssignSuperAdmin = false,
  isPartialScopeAdmin = false,
  open: controlledOpen,
  onOpenChange,
  hideTrigger = false,
}: {
  employee: {
    id: string; name: string; phone: string | null; role: string; designation: string;
    baseSalary?: number; managerId?: string | null; managerName?: string | null; status: string; companyIds: string[];
  }
  companies: CompanyOpt[]
  managers?: EmpOpt[]
  canManageSalary?: boolean
  canManageRole?: boolean
  canAssignSuperAdmin?: boolean
  isPartialScopeAdmin?: boolean
  open?: boolean
  onOpenChange?: (next: boolean) => void
  hideTrigger?: boolean
}) {
  const router = useRouter()
  const [internalOpen, setInternalOpen] = useState(false)
  const open = controlledOpen !== undefined ? controlledOpen : internalOpen
  const setOpen = (next: boolean) => {
    if (controlledOpen === undefined) setInternalOpen(next)
    onOpenChange?.(next)
  }
  const [serverError, setServerError] = useState<string | null>(null)
  const initialManagerLabel =
    employee.managerId && employee.managerName && employee.managerName !== '-'
      ? employee.managerName
      : null
  const [selectedManagerLabel, setSelectedManagerLabel] = useState<string | null>(
    initialManagerLabel
  )
  const initialManagerValue = employee.managerId ?? 'none'
  const initialValues: EditEmployeeValues = {
    role: employee.role,
    designation: employee.designation,
    baseSalary: employee.baseSalary != null ? String(employee.baseSalary) : '',
    managerId: initialManagerValue,
    status: employee.status,
    companyIds: employee.companyIds,
    effectiveDate: new Date().toISOString().slice(0, 10),
    reason: '',
  }
  const { register, control, handleSubmit, reset, setValue, setError, clearErrors, formState: { errors, isSubmitting } } = useForm<EditEmployeeValues>({
    resolver: zodResolver(editEmployeeSchema),
    defaultValues: initialValues,
  })
  const companyIds = useWatch({ control, name: 'companyIds' })
  const errorMsg = Object.values(errors)[0]?.message || serverError

  function toggleCompany(id: string) {
    const next = companyIds.includes(id) ? companyIds.filter((c) => c !== id) : [...companyIds, id]
    setValue('companyIds', next, { shouldValidate: true })
  }

  async function onSubmit(values: EditEmployeeValues) {
    setServerError(null)
    try {
      const payload: Record<string, unknown> = isPartialScopeAdmin
        ? { companyIds: values.companyIds }
        : {
            designation: values.designation,
            status: values.status,
            ...(canManageRole ? { role: values.role } : {}),
            ...(canManageSalary && values.baseSalary.trim() !== ''
              ? { baseSalary: Number(values.baseSalary) || 0 }
              : {}),
            ...(values.managerId !== initialManagerValue
              ? { managerId: values.managerId === 'none' ? null : values.managerId }
              : {}),
            companyIds: values.companyIds,
            effectiveDate: values.effectiveDate,
            reason: values.reason,
          }
      const res = await fetch(`/api/employees?id=${employee.id}`, {
        method: 'PATCH', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      })
      const json = await res.json().catch(() => ({}))
      if (!res.ok) {
        const msg = json.error || 'Failed to update employee.'
        const matched = /^(role|designation|baseSalary|managerId|status|companyIds):\s*(.+)$/i.exec(msg)
        if (matched) setError(matched[1] as keyof EditEmployeeValues, { message: matched[2] })
        setServerError(msg)
        return toast({ title: 'Error', description: msg, variant: 'destructive' })
      }
      toast({ title: 'Employee updated' })
      setOpen(false)
      setServerError(null)
      router.refresh()
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Failed to update employee.'
      setServerError(msg)
      toast({ title: 'Error', description: msg, variant: 'destructive' })
    }
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        setOpen(next)
        setServerError(null)
        clearErrors()
        if (next) {
          reset(initialValues)
          setSelectedManagerLabel(initialManagerLabel)
        }
      }}
    >
      {!hideTrigger && (
        <DialogTrigger asChild>
          <Button type="button" variant="ghost" size="icon" aria-label="Edit employee" className="min-h-11 min-w-11">
            <Pencil className="h-3.5 w-3.5" />
          </Button>
        </DialogTrigger>
      )}
      <DialogContent className="sm:max-w-sm max-h-[85vh] overflow-y-auto">
        <DialogHeader><DialogTitle>Edit Employee</DialogTitle></DialogHeader>
        <form onSubmit={handleSubmit(onSubmit, (errs) => { toast({ title: 'Error', description: Object.values(errs)[0]?.message || 'Check employee details.', variant: 'destructive' }) })} className="space-y-3">
          {errorMsg && (
            <div
              role="alert"
              aria-live="polite"
              className="flex items-center gap-1.5 text-xs text-destructive bg-destructive/10 p-2.5 rounded-lg border border-destructive"
            >
              <AlertCircle className="h-3.5 w-3.5 shrink-0" />
              <span>{errorMsg}</span>
            </div>
          )}
          {isPartialScopeAdmin && (
            <p className="text-xs text-muted-foreground rounded-md border border-border bg-muted/40 px-3 py-2">
              Shared employee — global fields are read-only for partial-scope admins. You may update assignments in your scope only.
            </p>
          )}
          <p className="text-xs text-muted-foreground rounded-md border border-border bg-muted/40 px-3 py-2">
            Name and primary mobile are managed through{' '}
            <Link href={`/employees/${employee.id}`} className="underline font-medium text-foreground">
              the employee profile workflow
            </Link>{' '}
            (change requests or Super Admin correction).
          </p>
          <div className={`grid grid-cols-1 ${canManageRole ? 'sm:grid-cols-2' : ''} gap-3`}>
            {canManageRole && (
              <div className="space-y-1.5">
                <Label htmlFor={`edit-emp-role-${employee.id}`}>Role</Label>
                <Controller name="role" control={control} render={({ field }) => (
                  <Select name="role" value={field.value} onValueChange={field.onChange} disabled={isPartialScopeAdmin}>
                    <SelectTrigger id={`edit-emp-role-${employee.id}`} className="min-h-11 w-full"><SelectValue /></SelectTrigger>
                    <SelectContent>
                      {Object.values(ROLES)
                        .filter((r) => canAssignSuperAdmin || r !== 'SUPER_ADMIN')
                        .map((r) => <SelectItem key={r} value={r}>{ROLE_LABELS[r]}</SelectItem>)}
                    </SelectContent>
                  </Select>
                )} />
              </div>
            )}
            <div className="space-y-1.5">
              <Label htmlFor={`edit-emp-status-${employee.id}`}>Status</Label>
              <Controller name="status" control={control} render={({ field }) => (
                <Select name="status" value={field.value} onValueChange={field.onChange} disabled={isPartialScopeAdmin}>
                  <SelectTrigger id={`edit-emp-status-${employee.id}`} className="min-h-11 w-full"><SelectValue /></SelectTrigger>
                  <SelectContent><SelectItem value="ACTIVE">ACTIVE</SelectItem><SelectItem value="INACTIVE">INACTIVE</SelectItem></SelectContent>
                </Select>
              )} />
            </div>
          </div>
          <div className={`grid grid-cols-1 ${canManageSalary ? 'sm:grid-cols-2' : ''} gap-3`}>
            <div className="space-y-1.5">
              <Label htmlFor={`edit-emp-designation-${employee.id}`}>Designation</Label>
              <Input id={`edit-emp-designation-${employee.id}`} disabled={isPartialScopeAdmin} aria-invalid={Boolean(errors.designation)} {...register('designation')} className="min-h-11" />
            </div>
            {canManageSalary && (
              <div className="space-y-1.5">
                <Label htmlFor={`edit-emp-salary-${employee.id}`}>Base Salary (₹)</Label>
                <Input id={`edit-emp-salary-${employee.id}`} type="number" step="0.01" inputMode="decimal" disabled={isPartialScopeAdmin} aria-invalid={Boolean(errors.baseSalary)} {...register('baseSalary')} className="min-h-11" />
              </div>
            )}
          </div>
          <div className="space-y-1.5">
            <Label htmlFor={`edit-emp-manager-${employee.id}`}>Reporting Manager</Label>
            {isPartialScopeAdmin ? (
              <Input
                id={`edit-emp-manager-${employee.id}`}
                value={selectedManagerLabel ?? 'None'}
                disabled
                className="min-h-11"
              />
            ) : (
              <Controller name="managerId" control={control} render={({ field }) => (
                <ManagerSearchCombobox
                  id={`edit-emp-manager-${employee.id}`}
                  value={field.value && field.value !== 'none' ? field.value : null}
                  selectedLabel={selectedManagerLabel}
                  companyId={companyIds[0]}
                  excludeEmployeeId={employee.id}
                  placeholder="None"
                  emptyLabel="None"
                  onSelect={(mgr: ManagerOption | null) => {
                    field.onChange(mgr ? mgr.id : 'none')
                    setSelectedManagerLabel(mgr ? `${mgr.employeeCode} · ${mgr.name}` : null)
                  }}
                />
              )} />
            )}
          </div>
          {!isPartialScopeAdmin && (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <Label htmlFor={`edit-emp-effective-${employee.id}`}>Effective Date</Label>
                <Input id={`edit-emp-effective-${employee.id}`} type="date" {...register('effectiveDate')} className="min-h-11" />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor={`edit-emp-reason-${employee.id}`}>Change Reason</Label>
                <Input
                  id={`edit-emp-reason-${employee.id}`}
                  placeholder="Required for designation/manager changes"
                  {...register('reason')}
                  className="min-h-11"
                />
              </div>
            </div>
          )}
          {!isPartialScopeAdmin && (
            <p className="text-xs text-muted-foreground">
              Designation or reporting manager changes require an effective date and a reason of at least 5 characters.
            </p>
          )}
          <div className="space-y-1.5">
            <Label>Companies</Label>
            <div className="flex flex-wrap gap-2">
              {companies.map((c) => (
                <button
                  key={c.id} type="button" onClick={() => toggleCompany(c.id)}
                  className={`min-h-11 rounded-md border px-3 py-1.5 text-xs font-medium transition-colors ${companyIds.includes(c.id) ? 'bg-foreground text-background border-border' : 'bg-background hover:bg-muted'}`}
                >
                  {c.code}
                </button>
              ))}
            </div>
          </div>
          <div className="flex gap-2 pt-1">
            <Button type="button" variant="outline" onClick={() => setOpen(false)} disabled={isSubmitting} className="min-h-11">
              Cancel
            </Button>
            <Button type="submit" disabled={isSubmitting} className="flex-1 min-h-11">
              {isSubmitting && <Loader2 className="h-4 w-4 animate-spin mr-2" />} Save Changes
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  )
}

export function EmployeeDocumentsButton({
  employee,
  open: controlledOpen,
  onOpenChange,
  hideTrigger = false,
}: {
  employee: { id: string; name: string; employeeCode: string }
  open?: boolean
  onOpenChange?: (next: boolean) => void
  hideTrigger?: boolean
}) {
  const [internalOpen, setInternalOpen] = useState(false)
  const open = controlledOpen !== undefined ? controlledOpen : internalOpen
  const setOpen = (next: boolean) => {
    if (controlledOpen === undefined) setInternalOpen(next)
    onOpenChange?.(next)
  }

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      {!hideTrigger && (
        <DialogTrigger asChild>
          <Button
            type="button"
            variant="ghost"
            size="icon"
            aria-label={`Documents for ${employee.name}`}
            title="Documents"
            className="min-h-11 min-w-11"
          >
            <FileText className="h-3.5 w-3.5" />
          </Button>
        </DialogTrigger>
      )}
      <DialogContent className="sm:max-w-2xl max-h-[85vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Employee Documents</DialogTitle>
          <DialogDescription>
            View and upload documents attached to this employee record.
          </DialogDescription>
        </DialogHeader>
        {open && (
          <EmployeeDocumentsPanel
            employeeId={employee.id}
            employeeName={employee.name}
            employeeCode={employee.employeeCode}
          />
        )}
      </DialogContent>
    </Dialog>
  )
}

export interface EmployeeRowViewModel {
  id: string
  name: string
  employeeCode: string
  email: string
  phone: string | null
  role: string
  roleLabel: string
  assignments: { id: string; code: string; isPrimary: boolean }[]
  companyIds: string[]
  designation: string
  salaryDisplay: string
  baseSalary?: number
  rowSalaryAllowed: boolean
  isPartialScopeAdmin?: boolean
  managerId: string | null
  managerName: string
  joinedAtLabel: string
  loginLabel: string
  loginTone: 'warning' | 'success' | 'destructive'
  status: string
}

const LOGIN_TONE_CLASS: Record<EmployeeRowViewModel['loginTone'], string> = {
  warning: 'text-warning',
  success: 'text-success',
  destructive: 'text-destructive',
}

const LOGIN_DOT_CLASS: Record<EmployeeRowViewModel['loginTone'], string> = {
  warning: 'bg-warning',
  success: 'bg-success',
  destructive: 'bg-destructive',
}

function getInitials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean)
  if (parts.length === 0) return '?'
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase()
  return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase()
}

export function EmployeesTable({
  rows,
  companies,
  managers,
  canSeeSalaries,
  canManageRole,
  canAssignSuperAdmin,
}: {
  rows: EmployeeRowViewModel[]
  companies: CompanyOpt[]
  managers: EmpOpt[]
  canSeeSalaries: boolean
  canManageRole: boolean
  canAssignSuperAdmin: boolean
}) {
  const [search, setSearch] = useState('')
  const [selectedCompany, setSelectedCompany] = useState<string | null>(null)
  const [selectedStatus, setSelectedStatus] = useState<string | null>(null)

  const companyCodes = useMemo(() => {
    const codes: string[] = []
    const seen = new Set<string>()
    for (const row of rows) {
      for (const a of row.assignments) {
        if (!seen.has(a.code)) {
          seen.add(a.code)
          codes.push(a.code)
        }
      }
    }
    return codes
  }, [rows])

  const statuses = useMemo(() => {
    const list: string[] = []
    const seen = new Set<string>()
    for (const row of rows) {
      if (row.status && !seen.has(row.status)) {
        seen.add(row.status)
        list.push(row.status)
      }
    }
    return list
  }, [rows])

  const hasActiveFilters = search.trim() !== '' || selectedCompany !== null || selectedStatus !== null

  const filteredRows = useMemo(() => {
    const q = search.trim().toLowerCase()
    return rows.filter((row) => {
      if (selectedCompany && !row.assignments.some((a) => a.code === selectedCompany)) {
        return false
      }
      if (selectedStatus && row.status !== selectedStatus) {
        return false
      }
      if (q) {
        const matchesQuery =
          row.name.toLowerCase().includes(q) ||
          row.employeeCode.toLowerCase().includes(q) ||
          row.email.toLowerCase().includes(q) ||
          row.designation.toLowerCase().includes(q)
        if (!matchesQuery) return false
      }
      return true
    })
  }, [rows, search, selectedCompany, selectedStatus])

  const columns = useMemo<DataTableColumn<EmployeeRowViewModel>[]>(() => [
    {
      id: 'employee',
      header: 'Employee',
      sortValue: (row) => row.name,
      cell: (row) => (
        <div className="flex items-center gap-2.5">
          <span
            aria-hidden="true"
            className="inline-flex size-8 shrink-0 items-center justify-center rounded-full bg-primary/10 text-xs font-semibold text-foreground"
          >
            {getInitials(row.name)}
          </span>
          <div className="min-w-0">
            <Link
              href={`/employees/${row.id}`}
              className="font-medium text-foreground hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring rounded-sm"
            >
              {row.name}
            </Link>
            <div className="text-xs text-muted-foreground">
              <span className="font-mono">{row.employeeCode}</span> · {row.email}
            </div>
          </div>
        </div>
      ),
    },
    {
      id: 'role',
      header: 'Role / Designation',
      sortValue: (row) => `${row.roleLabel} ${row.designation}`,
      cell: (row) => (
        <div>
          <div className="text-xs font-medium text-foreground">{row.roleLabel}</div>
          <div className="text-xs text-muted-foreground">{row.designation}</div>
        </div>
      ),
    },
    {
      id: 'companies',
      header: 'Companies',
      sortValue: (row) => row.assignments.find((a) => a.isPrimary)?.code ?? row.assignments[0]?.code ?? '',
      cell: (row) => (
        <div className="flex flex-wrap gap-1">
          {row.assignments.map((a) => (
            <span
              key={a.id}
              className={
                a.isPrimary
                  ? 'inline-flex items-center gap-1.5 rounded-md border border-secondary bg-secondary/20 px-2 py-0.5 font-mono text-xs font-medium text-primary'
                  : 'inline-flex items-center rounded-md border border-border px-2 py-0.5 font-mono text-xs text-foreground'
              }
            >
              {a.isPrimary && (
                <span aria-hidden="true" className="size-1.5 rounded-full bg-primary shrink-0" />
              )}
              {a.code}
            </span>
          ))}
        </div>
      ),
    },
    ...(canSeeSalaries
      ? [
          {
            id: 'salary',
            header: 'Salary',
            align: 'right' as const,
            cell: (row: EmployeeRowViewModel) => row.salaryDisplay,
          },
        ]
      : []),
    {
      id: 'manager',
      header: 'Manager',
      className: 'text-xs',
      cell: (row) => row.managerName,
    },
    {
      id: 'joined',
      header: 'Joined',
      className: 'whitespace-nowrap text-xs text-muted-foreground tabular-nums',
      cell: (row) => row.joinedAtLabel,
    },
    {
      id: 'login',
      header: 'Login',
      sortValue: (row) => row.loginLabel,
      cell: (row) => (
        <span
          className={`inline-flex items-center gap-1.5 whitespace-nowrap text-xs font-medium ${LOGIN_TONE_CLASS[row.loginTone]}`}
        >
          <span
            aria-hidden="true"
            className={`size-1.5 rounded-full shrink-0 ${LOGIN_DOT_CLASS[row.loginTone]}`}
          />
          {row.loginLabel}
        </span>
      ),
    },
    {
      id: 'status',
      header: 'Status',
      cell: (row) => <StatusBadge value={row.status} />,
    },
    {
      id: 'actions',
      header: <span className="sr-only">Actions</span>,
      cell: (row) => (
        <div className="flex items-center justify-end gap-1">
          <EmployeeQuickProfileButton
            employee={{
              id: row.id,
              name: row.name,
              employeeCode: row.employeeCode,
            }}
          />
          <EmployeeDocumentsButton
            employee={{
              id: row.id,
              name: row.name,
              employeeCode: row.employeeCode,
            }}
          />
          <EditEmployeeButton
            companies={companies}
            managers={managers}
            canManageSalary={row.rowSalaryAllowed}
            canManageRole={canManageRole}
            canAssignSuperAdmin={canAssignSuperAdmin}
            isPartialScopeAdmin={Boolean(row.isPartialScopeAdmin)}
            employee={{
              id: row.id,
              name: row.name,
              phone: row.phone,
              role: row.role,
              designation: row.designation,
              ...(row.rowSalaryAllowed && row.baseSalary !== undefined
                ? { baseSalary: row.baseSalary }
                : {}),
              managerId: row.managerId,
              status: row.status,
              companyIds: row.companyIds,
            }}
          />
        </div>
      ),
    },
  ], [companies, managers, canSeeSalaries, canManageRole, canAssignSuperAdmin])

  return (
    <div className="space-y-4">
      <EmployeesSummaryStrip rows={rows} />
      <EmployeesToolbar
        search={search}
        onSearchChange={setSearch}
        companyCodes={companyCodes}
        selectedCompany={selectedCompany}
        onSelectCompany={setSelectedCompany}
        statuses={statuses}
        selectedStatus={selectedStatus}
        onSelectStatus={setSelectedStatus}
        hasActiveFilters={hasActiveFilters}
        onClearFilters={() => {
          setSearch('')
          setSelectedCompany(null)
          setSelectedStatus(null)
        }}
      />
      <DataTable
        pageResetKey={`${search}\0${selectedCompany ?? ''}\0${selectedStatus ?? ''}`}
        data={filteredRows}
        columns={columns}
        pagination
        pageSize={10}
        getRowKey={(row) => row.id}
        emptyMessage={hasActiveFilters ? 'No employees match your filters.' : 'No employees yet.'}
      />
    </div>
  )
}
