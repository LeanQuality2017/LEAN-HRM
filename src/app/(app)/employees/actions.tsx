'use client'

import { useMemo, useState } from 'react'
import { useRouter } from 'next/navigation'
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
import { DataTable, type DataTableColumn } from '@/components/data-table'
import { StatusBadge } from '@/components/status-badge'

interface CompanyOpt { id: string; name: string; code: string }
interface EmpOpt { id: string; name: string; code: string }

export function AddEmployeeButton({
  companies,
  managers,
  canManageSalary = false,
  canManageRole = false,
  canAssignSuperAdmin = false,
}: {
  companies: CompanyOpt[]
  managers: EmpOpt[]
  canManageSalary?: boolean
  canManageRole?: boolean
  canAssignSuperAdmin?: boolean
}) {
  const router = useRouter()
  const [open, setOpen] = useState(false)
  const [loading, setLoading] = useState(false)
  const [errorMsg, setErrorMsg] = useState<string | null>(null)
  const [companyIds, setCompanyIds] = useState<string[]>([])
  const [form, setForm] = useState({
    name: '', email: '', employeeCode: '', role: 'EMPLOYEE',
    designation: '', baseSalary: '', managerId: '', joinedAt: new Date().toISOString().slice(0, 10), phone: '',
  })

  function toggleCompany(id: string) {
    setCompanyIds((prev) => (prev.includes(id) ? prev.filter((c) => c !== id) : [...prev, id]))
  }

  async function submit() {
    setErrorMsg(null)
    if (!form.name || !form.email || !form.employeeCode || !companyIds.length) {
      const msg = 'Name, email, employee code and at least one company are required.'
      setErrorMsg(msg)
      return toast({ title: 'Missing fields', description: msg, variant: 'destructive' })
    }
    if (!form.designation.trim()) {
      const msg = 'Designation is required.'
      setErrorMsg(msg)
      return toast({ title: 'Error', description: msg, variant: 'destructive' })
    }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(form.email.trim())) {
      const msg = 'Enter a valid email address.'
      setErrorMsg(msg)
      return toast({ title: 'Error', description: msg, variant: 'destructive' })
    }
    if (canManageSalary && Number(form.baseSalary) > 9999999999.99) {
      const msg = 'Salary cannot exceed 9,999,999,999.99'
      setErrorMsg(msg)
      return toast({ title: 'Error', description: msg, variant: 'destructive' })
    }
    setLoading(true)
    const { baseSalary: _ignoredSalary, role: _ignoredRole, ...restForm } = form
    const payload = {
      ...restForm,
      ...(canManageRole ? { role: form.role } : {}),
      ...(canManageSalary ? { baseSalary: Number(form.baseSalary) || 0 } : {}),
      companyId: companyIds[0],
      companyIds,
      managerId: form.managerId || null,
    }
    const res = await fetch('/api/employees', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    })
    const json = await res.json()
    setLoading(false)
    if (!res.ok) {
      const msg = json.error || 'Failed to create employee.'
      setErrorMsg(msg)
      return toast({ title: 'Error', description: msg, variant: 'destructive' })
    }
    toast({ title: 'Employee profile created', description: 'The Super Admin can provision a login from Accounts.' })
    setOpen(false)
    setErrorMsg(null)
    setCompanyIds([])
    setForm({ ...form, name: '', email: '', employeeCode: '', designation: '', baseSalary: '', phone: '' })
    router.refresh()
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        setOpen(next)
        if (!next) setErrorMsg(null)
      }}
    >
      <DialogTrigger asChild>
        <Button type="button" className="bg-teal-700 hover:bg-teal-800 text-white min-h-11">
          <Plus className="h-4 w-4 mr-1.5" /> Add Employee
        </Button>
      </DialogTrigger>
      <DialogContent className="sm:max-w-md max-h-[85vh] overflow-y-auto">
        <DialogHeader><DialogTitle>Add Employee</DialogTitle></DialogHeader>
        <div className="space-y-3">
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
              <Input id="add-emp-name" name="name" autoFocus value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} className="min-h-11" />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="add-emp-code">Employee Code *</Label>
              <Input id="add-emp-code" name="employeeCode" value={form.employeeCode} onChange={(e) => setForm({ ...form, employeeCode: e.target.value })} placeholder="LQS-E003" className="min-h-11" />
            </div>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <Label htmlFor="add-emp-email">Email *</Label>
              <Input id="add-emp-email" name="email" type="email" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} className="min-h-11" />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="add-emp-phone">Phone</Label>
              <Input id="add-emp-phone" name="phone" value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} className="min-h-11" />
            </div>
          </div>
          {canManageRole && (
            <div className="space-y-1.5">
              <Label htmlFor="add-emp-role">Role</Label>
              <Select name="role" value={form.role} onValueChange={(v) => setForm({ ...form, role: v })}>
                <SelectTrigger id="add-emp-role" className="min-h-11 w-full"><SelectValue /></SelectTrigger>
                <SelectContent>
                  {Object.values(ROLES)
                    .filter((r) => r !== 'STUDENT' && (canAssignSuperAdmin || r !== 'SUPER_ADMIN'))
                    .map((r) => <SelectItem key={r} value={r}>{ROLE_LABELS[r]}</SelectItem>)}
                </SelectContent>
              </Select>
            </div>
          )}
          <div className={`grid grid-cols-1 ${canManageSalary ? 'sm:grid-cols-2' : ''} gap-3`}>
            <div className="space-y-1.5">
              <Label htmlFor="add-emp-designation">Designation</Label>
              <Input id="add-emp-designation" name="designation" value={form.designation} onChange={(e) => setForm({ ...form, designation: e.target.value })} className="min-h-11" />
            </div>
            {canManageSalary && (
              <div className="space-y-1.5">
                <Label htmlFor="add-emp-salary">Base Salary (₹)</Label>
                <Input id="add-emp-salary" name="baseSalary" type="number" step="0.01" inputMode="decimal" value={form.baseSalary} onChange={(e) => setForm({ ...form, baseSalary: e.target.value })} className="min-h-11" />
              </div>
            )}
          </div>
          <div className="space-y-1.5">
            <Label>Companies * <span className="text-xs text-muted-foreground">(works across group; first = primary)</span></Label>
            <div className="flex flex-wrap gap-2">
              {companies.map((c) => (
                <button
                  key={c.id} type="button" onClick={() => toggleCompany(c.id)}
                  className={`min-h-11 rounded-md border px-3 py-1.5 text-xs font-medium transition-colors ${companyIds.includes(c.id) ? 'bg-teal-700 text-white border-teal-700' : 'bg-background hover:bg-muted'}`}
                >
                  {c.code} <span className="opacity-70">{companyIds.indexOf(c.id) === 0 ? '· primary' : ''}</span>
                </button>
              ))}
            </div>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <Label htmlFor="add-emp-manager">Reporting Manager</Label>
              <Select name="managerId" value={form.managerId} onValueChange={(v) => setForm({ ...form, managerId: v })}>
                <SelectTrigger id="add-emp-manager" className="min-h-11 w-full"><SelectValue placeholder="None" /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="none">None</SelectItem>
                  {managers.map((m) => <SelectItem key={m.id} value={m.id}>{m.code} · {m.name}</SelectItem>)}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="add-emp-joined">Joined At</Label>
              <Input id="add-emp-joined" name="joinedAt" type="date" value={form.joinedAt} onChange={(e) => setForm({ ...form, joinedAt: e.target.value })} className="min-h-11" />
            </div>
          </div>
          <div className="flex gap-2 pt-1">
            <Button type="button" variant="outline" onClick={() => setOpen(false)} className="min-h-11">
              Cancel
            </Button>
            <Button type="button" onClick={submit} disabled={loading} className="flex-1 bg-teal-700 hover:bg-teal-800 text-white min-h-11">
              {loading && <Loader2 className="h-4 w-4 animate-spin mr-2" />} Create Employee
            </Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  )
}

export function EditEmployeeButton({
  employee,
  companies,
  canManageSalary = false,
  canManageRole = false,
  canAssignSuperAdmin = false,
}: {
  employee: {
    id: string; name: string; phone: string | null; role: string; designation: string;
    baseSalary?: number; status: string; companyIds: string[];
  }
  companies: CompanyOpt[]
  canManageSalary?: boolean
  canManageRole?: boolean
  canAssignSuperAdmin?: boolean
}) {
  const router = useRouter()
  const [open, setOpen] = useState(false)
  const [loading, setLoading] = useState(false)
  const [errorMsg, setErrorMsg] = useState<string | null>(null)
  const [companyIds, setCompanyIds] = useState<string[]>(employee.companyIds)
  const [form, setForm] = useState({
    name: employee.name,
    phone: employee.phone ?? '',
    role: employee.role,
    designation: employee.designation,
    baseSalary: employee.baseSalary != null ? String(employee.baseSalary) : '',
    status: employee.status,
  })

  function toggleCompany(id: string) {
    setCompanyIds((prev) => (prev.includes(id) ? prev.filter((c) => c !== id) : [...prev, id]))
  }

  async function submit() {
    setErrorMsg(null)
    if (!form.name.trim()) {
      const msg = 'Name is required'
      setErrorMsg(msg)
      return toast({ title: 'Error', description: msg, variant: 'destructive' })
    }
    if (!form.designation.trim()) {
      const msg = 'Designation is required.'
      setErrorMsg(msg)
      return toast({ title: 'Error', description: msg, variant: 'destructive' })
    }
    if (!companyIds.length) {
      const msg = 'Select at least one company'
      setErrorMsg(msg)
      return toast({ title: msg, variant: 'destructive' })
    }
    if (canManageSalary && Number(form.baseSalary) > 9999999999.99) {
      const msg = 'Salary cannot exceed 9,999,999,999.99'
      setErrorMsg(msg)
      return toast({ title: 'Error', description: msg, variant: 'destructive' })
    }
    setLoading(true)
    const { baseSalary: _ignoredSalary, role: _ignoredRole, ...restForm } = form
    const payload = {
      ...restForm,
      ...(canManageRole ? { role: form.role } : {}),
      ...(canManageSalary ? { baseSalary: Number(form.baseSalary) || 0 } : {}),
      companyIds,
    }
    const res = await fetch(`/api/employees?id=${employee.id}`, {
      method: 'PATCH', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    })
    const json = await res.json()
    setLoading(false)
    if (!res.ok) {
      const msg = json.error || 'Failed to update employee.'
      setErrorMsg(msg)
      return toast({ title: 'Error', description: msg, variant: 'destructive' })
    }
    toast({ title: 'Employee updated' })
    setOpen(false)
    setErrorMsg(null)
    router.refresh()
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        setOpen(next)
        if (!next) setErrorMsg(null)
      }}
    >
      <DialogTrigger asChild>
        <Button type="button" variant="ghost" size="icon" aria-label="Edit employee" className="min-h-11 min-w-11">
          <Pencil className="h-3.5 w-3.5" />
        </Button>
      </DialogTrigger>
      <DialogContent className="sm:max-w-sm max-h-[85vh] overflow-y-auto">
        <DialogHeader><DialogTitle>Edit Employee</DialogTitle></DialogHeader>
        <div className="space-y-3">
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
              <Label htmlFor={`edit-emp-name-${employee.id}`}>Name</Label>
              <Input id={`edit-emp-name-${employee.id}`} name="name" autoFocus value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} className="min-h-11" />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor={`edit-emp-phone-${employee.id}`}>Phone</Label>
              <Input id={`edit-emp-phone-${employee.id}`} name="phone" value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} className="min-h-11" />
            </div>
          </div>
          <div className={`grid grid-cols-1 ${canManageRole ? 'sm:grid-cols-2' : ''} gap-3`}>
            {canManageRole && (
              <div className="space-y-1.5">
                <Label htmlFor={`edit-emp-role-${employee.id}`}>Role</Label>
                <Select name="role" value={form.role} onValueChange={(v) => setForm({ ...form, role: v })}>
                  <SelectTrigger id={`edit-emp-role-${employee.id}`} className="min-h-11 w-full"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    {Object.values(ROLES)
                      .filter((r) => r !== 'STUDENT' && (canAssignSuperAdmin || r !== 'SUPER_ADMIN'))
                      .map((r) => <SelectItem key={r} value={r}>{ROLE_LABELS[r]}</SelectItem>)}
                  </SelectContent>
                </Select>
              </div>
            )}
            <div className="space-y-1.5">
              <Label htmlFor={`edit-emp-status-${employee.id}`}>Status</Label>
              <Select name="status" value={form.status} onValueChange={(v) => setForm({ ...form, status: v })}>
                <SelectTrigger id={`edit-emp-status-${employee.id}`} className="min-h-11 w-full"><SelectValue /></SelectTrigger>
                <SelectContent><SelectItem value="ACTIVE">ACTIVE</SelectItem><SelectItem value="INACTIVE">INACTIVE</SelectItem></SelectContent>
              </Select>
            </div>
          </div>
          <div className={`grid grid-cols-1 ${canManageSalary ? 'sm:grid-cols-2' : ''} gap-3`}>
            <div className="space-y-1.5">
              <Label htmlFor={`edit-emp-designation-${employee.id}`}>Designation</Label>
              <Input id={`edit-emp-designation-${employee.id}`} name="designation" value={form.designation} onChange={(e) => setForm({ ...form, designation: e.target.value })} className="min-h-11" />
            </div>
            {canManageSalary && (
              <div className="space-y-1.5">
                <Label htmlFor={`edit-emp-salary-${employee.id}`}>Base Salary (₹)</Label>
                <Input id={`edit-emp-salary-${employee.id}`} name="baseSalary" type="number" step="0.01" inputMode="decimal" value={form.baseSalary} onChange={(e) => setForm({ ...form, baseSalary: e.target.value })} className="min-h-11" />
              </div>
            )}
          </div>
          <div className="space-y-1.5">
            <Label>Companies</Label>
            <div className="flex flex-wrap gap-2">
              {companies.map((c) => (
                <button
                  key={c.id} type="button" onClick={() => toggleCompany(c.id)}
                  className={`min-h-11 rounded-md border px-3 py-1.5 text-xs font-medium transition-colors ${companyIds.includes(c.id) ? 'bg-teal-700 text-white border-teal-700' : 'bg-background hover:bg-muted'}`}
                >
                  {c.code}
                </button>
              ))}
            </div>
          </div>
          <div className="flex gap-2 pt-1">
            <Button type="button" variant="outline" onClick={() => setOpen(false)} className="min-h-11">
              Cancel
            </Button>
            <Button type="button" onClick={submit} disabled={loading} className="flex-1 bg-teal-700 hover:bg-teal-800 text-white min-h-11">
              {loading && <Loader2 className="h-4 w-4 animate-spin mr-2" />} Save Changes
            </Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  )
}

export function EmployeeDocumentsButton({
  employee,
}: {
  employee: { id: string; name: string; employeeCode: string }
}) {
  const [open, setOpen] = useState(false)

  return (
    <Dialog open={open} onOpenChange={setOpen}>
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
  canSeeSalaries,
  canManageRole,
  canAssignSuperAdmin,
}: {
  rows: EmployeeRowViewModel[]
  companies: CompanyOpt[]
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

  const columns: DataTableColumn<EmployeeRowViewModel>[] = [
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
            <div className="font-medium text-foreground">{row.name}</div>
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
      header: '',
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
            canManageSalary={row.rowSalaryAllowed}
            canManageRole={canManageRole}
            canAssignSuperAdmin={canAssignSuperAdmin}
            employee={{
              id: row.id,
              name: row.name,
              phone: row.phone,
              role: row.role,
              designation: row.designation,
              ...(row.rowSalaryAllowed && row.baseSalary !== undefined
                ? { baseSalary: row.baseSalary }
                : {}),
              status: row.status,
              companyIds: row.companyIds,
            }}
          />
        </div>
      ),
    },
  ]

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
        data={filteredRows}
        columns={columns}
        getRowKey={(row) => row.id}
        emptyMessage={hasActiveFilters ? 'No employees match your filters.' : 'No employees yet.'}
      />
    </div>
  )
}
