'use client'

import { useState, useCallback } from 'react'
import { useRouter } from 'next/navigation'
import { Laptop, Plus, History, ArrowRightLeft, Pencil } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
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
  ASSET_ASSIGNMENT_OUTCOME,
  ASSET_CATEGORIES,
  ASSET_CONDITIONS,
  ASSET_STATUS,
  ASSET_STATUSES,
  fmtDate,
} from '@/lib/constants'

export interface AssetCompanyOption {
  id: string
  code: string
  name: string
}

export interface AssetEmployeeOption {
  id: string
  employeeCode: string
  name: string
  companyIds: string[]
}

export interface AssetRow {
  id: string
  companyId: string
  assetTag: string
  category: string
  make: string | null
  model: string
  serialNumber: string | null
  status: string
  condition: string
  notes: string | null
  company: { id: string; code: string; name: string }
  assignments: Array<{
    id: string
    employeeId: string
    issuedAt: string
    issueCondition: string
    acknowledgementRef: string | null
    employee: {
      id: string
      employeeCode: string
      status: string
      user: { name: string }
    }
  }>
}

interface AssetHistoryDetail extends AssetRow {
  assignments: Array<{
    id: string
    employeeId: string
    outcome: string
    issuedAt: string
    issueCondition: string
    issueNotes: string | null
    acknowledgementRef: string | null
    returnedAt: string | null
    lostAt: string | null
    returnCondition: string | null
    closeNotes: string | null
    employee: {
      id: string
      employeeCode: string
      status: string
      user: { name: string }
    }
    issuedBy: { id: string; name: string }
    closedBy: { id: string; name: string } | null
  }>
}

const STATUS_BADGE: Record<string, string> = {
  AVAILABLE: 'text-emerald-700',
  ISSUED: 'text-teal-700',
  UNDER_REPAIR: 'text-amber-700',
  LOST: 'text-destructive',
  RETIRED: 'text-muted-foreground',
}

export function RegisterAssetButton({ companies }: { companies: AssetCompanyOption[] }) {
  const router = useRouter()
  const [open, setOpen] = useState(false)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [form, setForm] = useState({
    companyId: companies[0]?.id ?? '',
    assetTag: '',
    category: 'LAPTOP',
    make: '',
    model: '',
    serialNumber: '',
    condition: 'GOOD',
    notes: '',
  })

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault()
    setSaving(true)
    setError(null)
    try {
      const res = await fetch('/api/assets', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(form),
      })
      const json = (await res.json()) as { error?: string }
      if (!res.ok) {
        setError(json.error || 'Failed to register asset')
        return
      }
      setOpen(false)
      setForm({
        companyId: companies[0]?.id ?? '',
        assetTag: '',
        category: 'LAPTOP',
        make: '',
        model: '',
        serialNumber: '',
        condition: 'GOOD',
        notes: '',
      })
      router.refresh()
    } catch {
      setError('Failed to register asset')
    } finally {
      setSaving(false)
    }
  }

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button size="sm" disabled={companies.length === 0}>
          <Plus className="h-4 w-4 mr-1" /> Register Asset
        </Button>
      </DialogTrigger>
      <DialogContent className="sm:max-w-md max-h-[85vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Register Asset</DialogTitle>
          <DialogDescription>Add a company-owned asset to the register.</DialogDescription>
        </DialogHeader>
        <form onSubmit={onSubmit} className="space-y-3 text-sm">
          <div>
            <Label>Company</Label>
            <Select value={form.companyId} onValueChange={(v) => setForm({ ...form, companyId: v })}>
              <SelectTrigger><SelectValue /></SelectTrigger>
              <SelectContent>
                {companies.map((c) => (
                  <SelectItem key={c.id} value={c.id}>{c.code} — {c.name}</SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <Label>Asset Tag</Label>
              <Input value={form.assetTag} onChange={(e) => setForm({ ...form, assetTag: e.target.value })} required />
            </div>
            <div>
              <Label>Category</Label>
              <Select value={form.category} onValueChange={(v) => setForm({ ...form, category: v })}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  {ASSET_CATEGORIES.map((cat) => (
                    <SelectItem key={cat} value={cat}>{cat}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <Label>Make</Label>
              <Input value={form.make} onChange={(e) => setForm({ ...form, make: e.target.value })} />
            </div>
            <div>
              <Label>Model</Label>
              <Input value={form.model} onChange={(e) => setForm({ ...form, model: e.target.value })} required />
            </div>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <Label>Serial Number</Label>
              <Input value={form.serialNumber} onChange={(e) => setForm({ ...form, serialNumber: e.target.value })} />
            </div>
            <div>
              <Label>Condition</Label>
              <Select value={form.condition} onValueChange={(v) => setForm({ ...form, condition: v })}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  {ASSET_CONDITIONS.map((cond) => (
                    <SelectItem key={cond} value={cond}>{cond}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          </div>
          <div>
            <Label>Notes</Label>
            <Input value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} />
          </div>
          {error && <p className="text-xs text-destructive">{error}</p>}
          <div className="flex justify-end gap-2 pt-2">
            <Button type="button" variant="outline" onClick={() => setOpen(false)}>Cancel</Button>
            <Button type="submit" disabled={saving}>{saving ? 'Saving…' : 'Register'}</Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  )
}

function EditAssetButton({ asset }: { asset: AssetRow }) {
  const router = useRouter()
  const [open, setOpen] = useState(false)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [form, setForm] = useState({
    assetTag: asset.assetTag,
    category: asset.category,
    make: asset.make ?? '',
    model: asset.model,
    serialNumber: asset.serialNumber ?? '',
    status: asset.status,
    condition: asset.condition,
    notes: asset.notes ?? '',
  })

  const canEditStatus = asset.status !== ASSET_STATUS.ISSUED && asset.status !== ASSET_STATUS.LOST

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault()
    setSaving(true)
    setError(null)
    try {
      const payload: Record<string, unknown> = {
        assetTag: form.assetTag,
        category: form.category,
        make: form.make,
        model: form.model,
        serialNumber: form.serialNumber,
        condition: form.condition,
        notes: form.notes,
      }
      if (canEditStatus) {
        payload.status = form.status
      }
      const res = await fetch(`/api/assets/${encodeURIComponent(asset.id)}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      })
      const json = (await res.json()) as { error?: string }
      if (!res.ok) {
        setError(json.error || 'Failed to update asset')
        return
      }
      setOpen(false)
      router.refresh()
    } catch {
      setError('Failed to update asset')
    } finally {
      setSaving(false)
    }
  }

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button type="button" variant="ghost" size="icon" aria-label={`Edit ${asset.assetTag}`} title="Edit asset" className="min-h-11 min-w-11">
          <Pencil className="h-3.5 w-3.5" />
        </Button>
      </DialogTrigger>
      <DialogContent className="sm:max-w-md max-h-[85vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Edit Asset</DialogTitle>
          <DialogDescription>{asset.company.code} · {asset.assetTag}</DialogDescription>
        </DialogHeader>
        <form onSubmit={onSubmit} className="space-y-3 text-sm">
          <div className="grid grid-cols-2 gap-3">
            <div>
              <Label>Asset Tag</Label>
              <Input value={form.assetTag} onChange={(e) => setForm({ ...form, assetTag: e.target.value })} required />
            </div>
            <div>
              <Label>Category</Label>
              <Select value={form.category} onValueChange={(v) => setForm({ ...form, category: v })}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  {ASSET_CATEGORIES.map((cat) => (
                    <SelectItem key={cat} value={cat}>{cat}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <Label>Make</Label>
              <Input value={form.make} onChange={(e) => setForm({ ...form, make: e.target.value })} />
            </div>
            <div>
              <Label>Model</Label>
              <Input value={form.model} onChange={(e) => setForm({ ...form, model: e.target.value })} required />
            </div>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <Label>Serial Number</Label>
              <Input value={form.serialNumber} onChange={(e) => setForm({ ...form, serialNumber: e.target.value })} />
            </div>
            <div>
              <Label>Condition</Label>
              <Select value={form.condition} onValueChange={(v) => setForm({ ...form, condition: v })}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  {ASSET_CONDITIONS.map((cond) => (
                    <SelectItem key={cond} value={cond}>{cond}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          </div>
          {canEditStatus && (
            <div>
              <Label>Status</Label>
              <Select value={form.status} onValueChange={(v) => setForm({ ...form, status: v })}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  {[ASSET_STATUS.AVAILABLE, ASSET_STATUS.UNDER_REPAIR, ASSET_STATUS.RETIRED].map((st) => (
                    <SelectItem key={st} value={st}>{st}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          )}
          <div>
            <Label>Notes</Label>
            <Input value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} />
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

function IssueReturnAssetButton({
  asset,
  employees,
}: {
  asset: AssetRow
  employees: AssetEmployeeOption[]
}) {
  const router = useRouter()
  const [open, setOpen] = useState(false)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const eligibleEmployees = employees.filter((emp) => emp.companyIds.includes(asset.companyId))
  const [employeeId, setEmployeeId] = useState(eligibleEmployees[0]?.id ?? '')
  const [issueCondition, setIssueCondition] = useState(asset.condition)
  const [acknowledgementRef, setAcknowledgementRef] = useState('')
  const [issueNotes, setIssueNotes] = useState('')

  const [outcome, setOutcome] = useState<'RETURNED' | 'LOST'>('RETURNED')
  const [returnCondition, setReturnCondition] = useState(asset.condition)
  const [nextAssetStatus, setNextAssetStatus] = useState<'AVAILABLE' | 'UNDER_REPAIR'>('AVAILABLE')
  const [closeNotes, setCloseNotes] = useState('')

  const isAvailable = asset.status === ASSET_STATUS.AVAILABLE
  const isIssued = asset.status === ASSET_STATUS.ISSUED

  if (!isAvailable && !isIssued) return null

  async function onIssue(e: React.FormEvent) {
    e.preventDefault()
    setSaving(true)
    setError(null)
    try {
      const res = await fetch(`/api/assets/${encodeURIComponent(asset.id)}/issue`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          employeeId,
          issueCondition,
          acknowledgementRef,
          issueNotes,
        }),
      })
      const json = (await res.json()) as { error?: string }
      if (!res.ok) {
        setError(json.error || 'Failed to issue asset')
        return
      }
      setOpen(false)
      router.refresh()
    } catch {
      setError('Failed to issue asset')
    } finally {
      setSaving(false)
    }
  }

  async function onReturn(e: React.FormEvent) {
    e.preventDefault()
    setSaving(true)
    setError(null)
    try {
      const payload =
        outcome === ASSET_ASSIGNMENT_OUTCOME.LOST
          ? { outcome: ASSET_ASSIGNMENT_OUTCOME.LOST, closeNotes }
          : {
              outcome: ASSET_ASSIGNMENT_OUTCOME.RETURNED,
              returnCondition,
              nextAssetStatus,
              closeNotes,
            }
      const res = await fetch(`/api/assets/${encodeURIComponent(asset.id)}/return`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      })
      const json = (await res.json()) as { error?: string }
      if (!res.ok) {
        setError(json.error || 'Failed to close assignment')
        return
      }
      setOpen(false)
      router.refresh()
    } catch {
      setError('Failed to close assignment')
    } finally {
      setSaving(false)
    }
  }

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button
          type="button"
          variant="ghost"
          size="icon"
          aria-label={`${isAvailable ? 'Issue' : 'Return / close'} ${asset.assetTag}`}
          title={isAvailable ? 'Issue asset' : 'Return / Mark Lost'}
          className="min-h-11 min-w-11"
        >
          <ArrowRightLeft className="h-3.5 w-3.5" />
        </Button>
      </DialogTrigger>
      <DialogContent className="sm:max-w-md max-h-[85vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{isAvailable ? 'Issue Asset' : 'Return / Close Asset Assignment'}</DialogTitle>
          <DialogDescription>
            {asset.company.code} · {asset.assetTag} ({asset.model})
          </DialogDescription>
        </DialogHeader>

        {isAvailable ? (
          <form onSubmit={onIssue} className="space-y-3 text-sm">
            <div>
              <Label>Employee ({asset.company.code})</Label>
              <Select value={employeeId} onValueChange={setEmployeeId}>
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
              <Label>Issue Condition</Label>
              <Select value={issueCondition} onValueChange={setIssueCondition}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  {ASSET_CONDITIONS.map((c) => (
                    <SelectItem key={c} value={c}>{c}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div>
              <Label>Acknowledgement Note / Reference</Label>
              <Input
                value={acknowledgementRef}
                onChange={(e) => setAcknowledgementRef(e.target.value)}
                placeholder="e.g., Signed handover #12"
              />
            </div>
            <div>
              <Label>Issue Notes</Label>
              <Input value={issueNotes} onChange={(e) => setIssueNotes(e.target.value)} />
            </div>
            {error && <p className="text-xs text-destructive">{error}</p>}
            <div className="flex justify-end gap-2 pt-2">
              <Button type="button" variant="outline" onClick={() => setOpen(false)}>Cancel</Button>
              <Button type="submit" disabled={saving || !employeeId}>{saving ? 'Issuing…' : 'Issue'}</Button>
            </div>
          </form>
        ) : (
          <form onSubmit={onReturn} className="space-y-3 text-sm">
            <div>
              <Label>Outcome</Label>
              <Select value={outcome} onValueChange={(v) => setOutcome(v as 'RETURNED' | 'LOST')}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="RETURNED">Returned</SelectItem>
                  <SelectItem value="LOST">Lost (never recorded as returned)</SelectItem>
                </SelectContent>
              </Select>
            </div>
            {outcome === 'RETURNED' && (
              <>
                <div>
                  <Label>Return Condition</Label>
                  <Select value={returnCondition} onValueChange={setReturnCondition}>
                    <SelectTrigger><SelectValue /></SelectTrigger>
                    <SelectContent>
                      {ASSET_CONDITIONS.map((c) => (
                        <SelectItem key={c} value={c}>{c}</SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
                <div>
                  <Label>Next Asset Status</Label>
                  <Select value={nextAssetStatus} onValueChange={(v) => setNextAssetStatus(v as 'AVAILABLE' | 'UNDER_REPAIR')}>
                    <SelectTrigger><SelectValue /></SelectTrigger>
                    <SelectContent>
                      <SelectItem value="AVAILABLE">Available</SelectItem>
                      <SelectItem value="UNDER_REPAIR">Under Repair</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
              </>
            )}
            <div>
              <Label>Notes</Label>
              <Input value={closeNotes} onChange={(e) => setCloseNotes(e.target.value)} />
            </div>
            {error && <p className="text-xs text-destructive">{error}</p>}
            <div className="flex justify-end gap-2 pt-2">
              <Button type="button" variant="outline" onClick={() => setOpen(false)}>Cancel</Button>
              <Button type="submit" variant={outcome === 'LOST' ? 'destructive' : 'default'} disabled={saving}>
                {saving ? 'Saving…' : outcome === 'LOST' ? 'Mark Lost' : 'Confirm Return'}
              </Button>
            </div>
          </form>
        )}
      </DialogContent>
    </Dialog>
  )
}

function AssetHistoryButton({ asset }: { asset: AssetRow }) {
  const [open, setOpen] = useState(false)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [detail, setDetail] = useState<AssetHistoryDetail | null>(null)

  const loadDetail = useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      const res = await fetch(`/api/assets/${encodeURIComponent(asset.id)}`)
      const json = (await res.json()) as { data?: AssetHistoryDetail; error?: string }
      if (!res.ok || !json.data) {
        setError(json.error || 'Failed to load asset history')
        return
      }
      setDetail(json.data)
    } catch {
      setError('Failed to load asset history')
    } finally {
      setLoading(false)
    }
  }, [asset.id])

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        setOpen(next)
        if (next) void loadDetail()
      }}
    >
      <DialogTrigger asChild>
        <Button type="button" variant="ghost" size="icon" aria-label={`History for ${asset.assetTag}`} title="Assignment history" className="min-h-11 min-w-11">
          <History className="h-3.5 w-3.5" />
        </Button>
      </DialogTrigger>
      <DialogContent className="sm:max-w-xl max-h-[85vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Asset History — {asset.assetTag}</DialogTitle>
          <DialogDescription>
            {asset.company.code} · {asset.make ? `${asset.make} ` : ''}{asset.model}
            {asset.serialNumber ? ` · SN: ${asset.serialNumber}` : ''}
          </DialogDescription>
        </DialogHeader>
        {loading && <p className="text-sm text-muted-foreground py-4">Loading history…</p>}
        {!loading && error && <p className="text-sm text-destructive py-4">{error}</p>}
        {!loading && !error && detail && (
          <div className="space-y-2 text-sm">
            {detail.assignments.length === 0 ? (
              <p className="text-muted-foreground py-4">No issue/return history yet.</p>
            ) : (
              <div className="rounded-md border border-border divide-y divide-border">
                {detail.assignments.map((a) => (
                  <div key={a.id} className="p-3 space-y-1">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-medium">
                        {a.employee.user.name} <span className="font-mono text-xs text-muted-foreground">({a.employee.employeeCode})</span>
                      </span>
                      <span className="text-xs font-medium">{a.outcome}</span>
                    </div>
                    <div className="text-xs text-muted-foreground tabular-nums">
                      Issued {fmtDate(a.issuedAt)} ({a.issueCondition}) by {a.issuedBy.name}
                      {a.acknowledgementRef ? ` · Ack: ${a.acknowledgementRef}` : ''}
                    </div>
                    {a.outcome === 'RETURNED' && a.returnedAt && (
                      <div className="text-xs text-muted-foreground tabular-nums">
                        Returned {fmtDate(a.returnedAt)} ({a.returnCondition})
                        {a.closedBy ? ` by ${a.closedBy.name}` : ''}
                      </div>
                    )}
                    {a.outcome === 'LOST' && a.lostAt && (
                      <div className="text-xs text-destructive tabular-nums">
                        Marked LOST {fmtDate(a.lostAt)}
                        {a.closedBy ? ` by ${a.closedBy.name}` : ''}
                      </div>
                    )}
                    {a.closeNotes && <div className="text-xs text-muted-foreground">Note: {a.closeNotes}</div>}
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
      </DialogContent>
    </Dialog>
  )
}

export function AssetsTableClient({
  assets,
  employees,
}: {
  assets: AssetRow[]
  employees: AssetEmployeeOption[]
}) {
  return (
    <Card>
      <CardContent className="p-0">
        <div className="overflow-x-auto max-h-[70vh] overflow-y-auto">
          <table className="w-full text-sm">
            <thead className="sticky top-0 bg-muted/80 backdrop-blur text-left">
              <tr>
                <th scope="col" className="p-3 font-medium">Tag / Model</th>
                <th scope="col" className="p-3 font-medium">Company</th>
                <th scope="col" className="p-3 font-medium">Category</th>
                <th scope="col" className="p-3 font-medium">Condition</th>
                <th scope="col" className="p-3 font-medium">Status</th>
                <th scope="col" className="p-3 font-medium">Issued To</th>
                <th scope="col" className="p-3 font-medium"></th>
              </tr>
            </thead>
            <tbody>
              {assets.map((a) => {
                const active = a.assignments[0]
                return (
                  <tr key={a.id} className="border-t hover:bg-muted/40">
                    <td className="p-3">
                      <div className="font-mono font-medium">{a.assetTag}</div>
                      <div className="text-xs text-muted-foreground">
                        {a.make ? `${a.make} ` : ''}{a.model}
                        {a.serialNumber ? ` · ${a.serialNumber}` : ''}
                      </div>
                    </td>
                    <td className="p-3 font-mono text-xs">{a.company.code}</td>
                    <td className="p-3 text-xs">{a.category}</td>
                    <td className="p-3 text-xs">{a.condition}</td>
                    <td className="p-3">
                      <span className={`text-xs font-medium ${STATUS_BADGE[a.status] ?? 'text-foreground'}`}>
                        {a.status}
                      </span>
                    </td>
                    <td className="p-3 text-xs">
                      {active ? (
                        <div>
                          <div className="font-medium">{active.employee.user.name}</div>
                          <div className="text-muted-foreground font-mono">{active.employee.employeeCode}</div>
                        </div>
                      ) : (
                        <span className="text-muted-foreground">-</span>
                      )}
                    </td>
                    <td className="p-3">
                      <div className="flex items-center justify-end gap-1">
                        <AssetHistoryButton asset={a} />
                        <IssueReturnAssetButton asset={a} employees={employees} />
                        <EditAssetButton asset={a} />
                      </div>
                    </td>
                  </tr>
                )
              })}
              {assets.length === 0 && (
                <tr>
                  <td colSpan={7} className="p-10 text-center text-muted-foreground">
                    <Laptop className="h-8 w-8 mx-auto mb-2 opacity-40" />
                    No assets registered yet.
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

export function AssetsFilterBar({
  companies,
  selectedCompanyId,
  selectedStatus,
  searchQuery,
}: {
  companies: AssetCompanyOption[]
  selectedCompanyId: string
  selectedStatus: string
  searchQuery: string
}) {
  const router = useRouter()
  const [q, setQ] = useState(searchQuery)

  function updateParams(next: { companyId?: string; status?: string; q?: string }) {
    const params = new URLSearchParams()
    const cid = next.companyId ?? selectedCompanyId
    const st = next.status ?? selectedStatus
    const query = next.q ?? q
    if (cid && cid !== 'ALL') params.set('companyId', cid)
    if (st && st !== 'ALL') params.set('status', st)
    if (query.trim()) params.set('q', query.trim())
    const qs = params.toString()
    router.push(qs ? `/assets?${qs}` : '/assets')
  }

  return (
    <div className="flex flex-wrap items-center gap-2">
      <Select
        value={selectedCompanyId || 'ALL'}
        onValueChange={(v) => updateParams({ companyId: v })}
      >
        <SelectTrigger className="w-44"><SelectValue placeholder="All companies" /></SelectTrigger>
        <SelectContent>
          <SelectItem value="ALL">All companies</SelectItem>
          {companies.map((c) => (
            <SelectItem key={c.id} value={c.id}>{c.code}</SelectItem>
          ))}
        </SelectContent>
      </Select>
      <Select
        value={selectedStatus || 'ALL'}
        onValueChange={(v) => updateParams({ status: v })}
      >
        <SelectTrigger className="w-40"><SelectValue placeholder="All statuses" /></SelectTrigger>
        <SelectContent>
          <SelectItem value="ALL">All statuses</SelectItem>
          {ASSET_STATUSES.map((st) => (
            <SelectItem key={st} value={st}>{st}</SelectItem>
          ))}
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
          placeholder="Search tag, model, serial…"
          className="w-56"
        />
        <Button type="submit" variant="outline" size="sm">Filter</Button>
      </form>
    </div>
  )
}
