'use client'

import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { GraduationCap, Plus, Pencil, RefreshCw } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Checkbox } from '@/components/ui/checkbox'
import { Card, CardContent } from '@/components/ui/card'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from '@/components/ui/dialog'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import {
  TRAINING_CATEGORIES,
  TRAINING_STATUS,
  TRAINING_STATUSES,
  fmtDate,
} from '@/lib/constants'
import type { DerivedComplianceState } from '@/lib/training/status'

export interface TrainingCompanyOption {
  id: string
  code: string
  name: string
}

export interface TrainingEmployeeOption {
  id: string
  employeeCode: string
  name: string
  companyIds: string[]
}

export interface TrainingRow {
  id: string
  companyId: string
  employeeId: string
  courseName: string
  category: string
  isMandatory: boolean
  status: string
  complianceState: DerivedComplianceState
  dueDate: string | null
  completedAt: string | null
  expiresAt: string | null
  provider: string | null
  certificateRef: string | null
  company: { id: string; code: string; name: string }
  employee: {
    id: string
    employeeCode: string
    status: string
    user: { name: string }
  }
}

const COMPLIANCE_BADGE: Record<DerivedComplianceState, string> = {
  OVERDUE: 'text-destructive font-semibold',
  EXPIRED: 'text-destructive font-semibold',
  EXPIRING_SOON: 'text-amber-700 font-semibold',
  COMPLIANT: 'text-foreground font-medium',
  WAIVED: 'text-muted-foreground font-medium',
  PENDING: 'text-foreground font-medium',
}

function toDateInput(iso: string | null): string {
  return iso ? iso.slice(0, 10) : ''
}

export function AssignTrainingButton({
  companies,
  employees,
  prefill,
  triggerLabel,
  iconOnly,
}: {
  companies: TrainingCompanyOption[]
  employees: TrainingEmployeeOption[]
  prefill?: {
    companyId: string
    employeeId: string
    courseName: string
    category: string
    isMandatory: boolean
    provider: string | null
  }
  triggerLabel?: string
  iconOnly?: boolean
}) {
  const router = useRouter()
  const [open, setOpen] = useState(false)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const initialCompanyId = prefill?.companyId ?? companies[0]?.id ?? ''
  const [form, setForm] = useState({
    companyId: initialCompanyId,
    employeeId: prefill?.employeeId ?? '',
    courseName: prefill?.courseName ?? '',
    category: prefill?.category ?? 'COMPLIANCE',
    isMandatory: prefill?.isMandatory ?? false,
    status: TRAINING_STATUS.ASSIGNED as string,
    dueDate: '',
    completedAt: '',
    expiresAt: '',
    provider: prefill?.provider ?? '',
    certificateRef: '',
  })

  const eligibleEmployees = employees.filter((e) => e.companyIds.includes(form.companyId))

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault()
    setSaving(true)
    setError(null)
    try {
      const res = await fetch('/api/training', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          companyId: form.companyId,
          employeeId: form.employeeId,
          courseName: form.courseName,
          category: form.category,
          isMandatory: form.isMandatory,
          status: form.status,
          dueDate: form.dueDate || null,
          completedAt: form.status === TRAINING_STATUS.COMPLETED ? form.completedAt || null : null,
          expiresAt: form.expiresAt || null,
          provider: form.provider || null,
          certificateRef: form.certificateRef || null,
        }),
      })
      const json = (await res.json()) as { error?: string }
      if (!res.ok) {
        setError(json.error || 'Failed to save training record')
        return
      }
      setOpen(false)
      router.refresh()
    } catch {
      setError('Failed to save training record')
    } finally {
      setSaving(false)
    }
  }

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        {iconOnly ? (
          <Button
            type="button"
            variant="ghost"
            size="icon"
            aria-label={triggerLabel || 'Renew training'}
            title={triggerLabel || 'Create renewal record'}
            className="min-h-11 min-w-11"
          >
            <RefreshCw className="h-3.5 w-3.5" />
          </Button>
        ) : (
          <Button size="sm" disabled={companies.length === 0}>
            <Plus className="h-4 w-4 mr-1" /> {triggerLabel || 'Assign Training'}
          </Button>
        )}
      </DialogTrigger>
      <DialogContent className="sm:max-w-md max-h-[85vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{prefill ? 'Create Renewal Record' : 'Assign / Record Training'}</DialogTitle>
          <DialogDescription>
            {prefill
              ? 'Creates a new training record while preserving the previous completion.'
              : 'Assign or record internal training for an active employee in the selected company.'}
          </DialogDescription>
        </DialogHeader>
        <form onSubmit={onSubmit} className="space-y-3 text-sm">
          <div>
            <Label>Company</Label>
            <Select
              value={form.companyId}
              onValueChange={(v) => setForm({ ...form, companyId: v, employeeId: '' })}
              disabled={Boolean(prefill)}
            >
              <SelectTrigger><SelectValue /></SelectTrigger>
              <SelectContent>
                {companies.map((c) => (
                  <SelectItem key={c.id} value={c.id}>{c.code} — {c.name}</SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div>
            <Label>Employee</Label>
            <Select
              value={form.employeeId}
              onValueChange={(v) => setForm({ ...form, employeeId: v })}
              disabled={Boolean(prefill)}
            >
              <SelectTrigger><SelectValue placeholder="Select employee" /></SelectTrigger>
              <SelectContent>
                {eligibleEmployees.map((emp) => (
                  <SelectItem key={emp.id} value={emp.id}>
                    {emp.employeeCode} — {emp.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div>
            <Label>Course Name</Label>
            <Input value={form.courseName} onChange={(e) => setForm({ ...form, courseName: e.target.value })} required />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <Label>Category</Label>
              <Select value={form.category} onValueChange={(v) => setForm({ ...form, category: v })}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  {TRAINING_CATEGORIES.map((cat) => (
                    <SelectItem key={cat} value={cat}>{cat}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div>
              <Label>Status</Label>
              <Select value={form.status} onValueChange={(v) => setForm({ ...form, status: v })}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  {TRAINING_STATUSES.map((st) => (
                    <SelectItem key={st} value={st}>{st}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <Checkbox
              id={`mandatory-${prefill ? 'renew' : 'new'}`}
              checked={form.isMandatory}
              onCheckedChange={(v) => setForm({ ...form, isMandatory: Boolean(v) })}
            />
            <Label htmlFor={`mandatory-${prefill ? 'renew' : 'new'}`}>Mandatory compliance training</Label>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <Label>Due Date</Label>
              <Input type="date" value={form.dueDate} onChange={(e) => setForm({ ...form, dueDate: e.target.value })} />
            </div>
            <div>
              <Label>Expires At</Label>
              <Input type="date" value={form.expiresAt} onChange={(e) => setForm({ ...form, expiresAt: e.target.value })} />
            </div>
          </div>
          {form.status === TRAINING_STATUS.COMPLETED && (
            <div>
              <Label>Completed At</Label>
              <Input type="date" value={form.completedAt} onChange={(e) => setForm({ ...form, completedAt: e.target.value })} />
            </div>
          )}
          <div className="grid grid-cols-2 gap-3">
            <div>
              <Label>Provider</Label>
              <Input value={form.provider} onChange={(e) => setForm({ ...form, provider: e.target.value })} />
            </div>
            <div>
              <Label>Certificate Reference</Label>
              <Input value={form.certificateRef} onChange={(e) => setForm({ ...form, certificateRef: e.target.value })} />
            </div>
          </div>
          {error && <p className="text-xs text-destructive">{error}</p>}
          <div className="flex justify-end gap-2 pt-2">
            <Button type="button" variant="outline" onClick={() => setOpen(false)}>Cancel</Button>
            <Button type="submit" disabled={saving || !form.employeeId}>{saving ? 'Saving…' : 'Save'}</Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  )
}

function UpdateTrainingButton({ row }: { row: TrainingRow }) {
  const router = useRouter()
  const [open, setOpen] = useState(false)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [form, setForm] = useState({
    courseName: row.courseName,
    category: row.category,
    isMandatory: row.isMandatory,
    status: row.status,
    dueDate: toDateInput(row.dueDate),
    completedAt: toDateInput(row.completedAt),
    expiresAt: toDateInput(row.expiresAt),
    provider: row.provider ?? '',
    certificateRef: row.certificateRef ?? '',
  })

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault()
    setSaving(true)
    setError(null)
    try {
      const res = await fetch(`/api/training/${encodeURIComponent(row.id)}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          courseName: form.courseName,
          category: form.category,
          isMandatory: form.isMandatory,
          status: form.status,
          dueDate: form.dueDate || null,
          completedAt: form.status === TRAINING_STATUS.COMPLETED ? form.completedAt || null : null,
          expiresAt: form.expiresAt || null,
          provider: form.provider || null,
          certificateRef: form.certificateRef || null,
        }),
      })
      const json = (await res.json()) as { error?: string }
      if (!res.ok) {
        setError(json.error || 'Failed to update training')
        return
      }
      setOpen(false)
      router.refresh()
    } catch {
      setError('Failed to update training')
    } finally {
      setSaving(false)
    }
  }

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button type="button" variant="ghost" size="icon" aria-label={`Update ${row.courseName}`} title="Update / Complete / Waive" className="min-h-11 min-w-11">
          <Pencil className="h-3.5 w-3.5" />
        </Button>
      </DialogTrigger>
      <DialogContent className="sm:max-w-md max-h-[85vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Update Training</DialogTitle>
          <DialogDescription>
            {row.employee.user.name} ({row.employee.employeeCode}) · {row.company.code}
          </DialogDescription>
        </DialogHeader>
        <form onSubmit={onSubmit} className="space-y-3 text-sm">
          <div>
            <Label>Course Name</Label>
            <Input value={form.courseName} onChange={(e) => setForm({ ...form, courseName: e.target.value })} required />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <Label>Category</Label>
              <Select value={form.category} onValueChange={(v) => setForm({ ...form, category: v })}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  {TRAINING_CATEGORIES.map((cat) => (
                    <SelectItem key={cat} value={cat}>{cat}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div>
              <Label>Status</Label>
              <Select value={form.status} onValueChange={(v) => setForm({ ...form, status: v })}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  {TRAINING_STATUSES.map((st) => (
                    <SelectItem key={st} value={st}>{st}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <Checkbox
              id={`mandatory-edit-${row.id}`}
              checked={form.isMandatory}
              onCheckedChange={(v) => setForm({ ...form, isMandatory: Boolean(v) })}
            />
            <Label htmlFor={`mandatory-edit-${row.id}`}>Mandatory compliance training</Label>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <Label>Due Date</Label>
              <Input type="date" value={form.dueDate} onChange={(e) => setForm({ ...form, dueDate: e.target.value })} />
            </div>
            <div>
              <Label>Expires At</Label>
              <Input type="date" value={form.expiresAt} onChange={(e) => setForm({ ...form, expiresAt: e.target.value })} />
            </div>
          </div>
          {form.status === TRAINING_STATUS.COMPLETED && (
            <div>
              <Label>Completed At</Label>
              <Input type="date" value={form.completedAt} onChange={(e) => setForm({ ...form, completedAt: e.target.value })} />
            </div>
          )}
          <div className="grid grid-cols-2 gap-3">
            <div>
              <Label>Provider</Label>
              <Input value={form.provider} onChange={(e) => setForm({ ...form, provider: e.target.value })} />
            </div>
            <div>
              <Label>Certificate Reference</Label>
              <Input value={form.certificateRef} onChange={(e) => setForm({ ...form, certificateRef: e.target.value })} />
            </div>
          </div>
          {error && <p className="text-xs text-destructive">{error}</p>}
          <div className="flex justify-end gap-2 pt-2">
            <Button type="button" variant="outline" onClick={() => setOpen(false)}>Cancel</Button>
            <Button type="submit" disabled={saving}>{saving ? 'Saving…' : 'Save'}</Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  )
}

export function TrainingTableClient({
  rows,
  companies,
  employees,
}: {
  rows: TrainingRow[]
  companies: TrainingCompanyOption[]
  employees: TrainingEmployeeOption[]
}) {
  return (
    <Card>
      <CardContent className="p-0">
        <div className="overflow-x-auto max-h-[70vh] overflow-y-auto">
          <table className="w-full text-sm">
            <thead className="sticky top-0 bg-muted/80 backdrop-blur text-left">
              <tr>
                <th scope="col" className="p-3 font-medium">Employee</th>
                <th scope="col" className="p-3 font-medium">Company</th>
                <th scope="col" className="p-3 font-medium">Course</th>
                <th scope="col" className="p-3 font-medium">Status</th>
                <th scope="col" className="p-3 font-medium">Compliance</th>
                <th scope="col" className="p-3 font-medium">Dates</th>
                <th scope="col" className="p-3 font-medium">Certificate Ref</th>
                <th scope="col" className="p-3 font-medium"></th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => {
                const isFinal =
                  r.status === TRAINING_STATUS.COMPLETED || r.status === TRAINING_STATUS.WAIVED
                return (
                  <tr key={r.id} className="border-t hover:bg-muted/40">
                    <td className="p-3">
                      <div className="font-medium">{r.employee.user.name}</div>
                      <div className="text-xs font-mono text-muted-foreground">{r.employee.employeeCode}</div>
                    </td>
                    <td className="p-3 font-mono text-xs">{r.company.code}</td>
                    <td className="p-3">
                      <div className="font-medium">
                        {r.courseName}
                        {r.isMandatory && (
                          <span className="ml-2 text-xs font-medium text-amber-700">Mandatory</span>
                        )}
                      </div>
                      <div className="text-xs text-muted-foreground">
                        {r.category}{r.provider ? ` · ${r.provider}` : ''}
                      </div>
                    </td>
                    <td className="p-3 text-xs font-medium">{r.status}</td>
                    <td className="p-3 text-xs">
                      <span className={COMPLIANCE_BADGE[r.complianceState]}>{r.complianceState}</span>
                    </td>
                    <td className="p-3 text-xs text-muted-foreground tabular-nums">
                      {r.dueDate && <div>Due: {fmtDate(r.dueDate)}</div>}
                      {r.completedAt && <div>Done: {fmtDate(r.completedAt)}</div>}
                      {r.expiresAt && <div>Exp: {fmtDate(r.expiresAt)}</div>}
                      {!r.dueDate && !r.completedAt && !r.expiresAt && '-'}
                    </td>
                    <td className="p-3 text-xs font-mono">{r.certificateRef || '-'}</td>
                    <td className="p-3">
                      <div className="flex items-center justify-end gap-1">
                        {!isFinal ? (
                          <UpdateTrainingButton row={r} />
                        ) : (
                          <AssignTrainingButton
                            companies={companies}
                            employees={employees}
                            iconOnly
                            triggerLabel={`Renew ${r.courseName}`}
                            prefill={{
                              companyId: r.companyId,
                              employeeId: r.employeeId,
                              courseName: r.courseName,
                              category: r.category,
                              isMandatory: r.isMandatory,
                              provider: r.provider,
                            }}
                          />
                        )}
                      </div>
                    </td>
                  </tr>
                )
              })}
              {rows.length === 0 && (
                <tr>
                  <td colSpan={8} className="p-10 text-center text-muted-foreground">
                    <GraduationCap className="h-8 w-8 mx-auto mb-2 opacity-40" />
                    No training records yet.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </CardContent>
    </Card>
  )
}

export function TrainingFilterBar({
  companies,
  selectedCompanyId,
  selectedStatus,
  selectedCompliance,
  searchQuery,
}: {
  companies: TrainingCompanyOption[]
  selectedCompanyId: string
  selectedStatus: string
  selectedCompliance: string
  searchQuery: string
}) {
  const router = useRouter()
  const [q, setQ] = useState(searchQuery)

  function updateParams(next: {
    companyId?: string
    status?: string
    complianceState?: string
    q?: string
  }) {
    const params = new URLSearchParams()
    const cid = next.companyId ?? selectedCompanyId
    const st = next.status ?? selectedStatus
    const cs = next.complianceState ?? selectedCompliance
    const query = next.q ?? q
    if (cid && cid !== 'ALL') params.set('companyId', cid)
    if (st && st !== 'ALL') params.set('status', st)
    if (cs && cs !== 'ALL') params.set('complianceState', cs)
    if (query.trim()) params.set('q', query.trim())
    const qs = params.toString()
    router.push(qs ? `/training?${qs}` : '/training')
  }

  return (
    <div className="flex flex-wrap items-center gap-2">
      <Select value={selectedCompanyId || 'ALL'} onValueChange={(v) => updateParams({ companyId: v })}>
        <SelectTrigger className="w-40"><SelectValue placeholder="All companies" /></SelectTrigger>
        <SelectContent>
          <SelectItem value="ALL">All companies</SelectItem>
          {companies.map((c) => (
            <SelectItem key={c.id} value={c.id}>{c.code}</SelectItem>
          ))}
        </SelectContent>
      </Select>
      <Select value={selectedStatus || 'ALL'} onValueChange={(v) => updateParams({ status: v })}>
        <SelectTrigger className="w-40"><SelectValue placeholder="All statuses" /></SelectTrigger>
        <SelectContent>
          <SelectItem value="ALL">All statuses</SelectItem>
          {TRAINING_STATUSES.map((st) => (
            <SelectItem key={st} value={st}>{st}</SelectItem>
          ))}
        </SelectContent>
      </Select>
      <Select value={selectedCompliance || 'ALL'} onValueChange={(v) => updateParams({ complianceState: v })}>
        <SelectTrigger className="w-44"><SelectValue placeholder="All compliance" /></SelectTrigger>
        <SelectContent>
          <SelectItem value="ALL">All compliance</SelectItem>
          <SelectItem value="OVERDUE">Overdue</SelectItem>
          <SelectItem value="EXPIRING_SOON">Expiring (30d)</SelectItem>
          <SelectItem value="EXPIRED">Expired</SelectItem>
        </SelectContent>
      </Select>
      <form
        className="flex items-center gap-2"
        onSubmit={(e) => {
          e.preventDefault()
          updateParams({ q })
        }}
      >
        <Input
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder="Search course, employee, ref…"
          className="w-56"
        />
        <Button type="submit" variant="outline" size="sm">Filter</Button>
      </form>
    </div>
  )
}
