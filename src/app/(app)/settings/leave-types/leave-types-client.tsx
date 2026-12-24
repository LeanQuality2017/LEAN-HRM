'use client'

import { useMemo, useState } from 'react'
import { useRouter } from 'next/navigation'
import {
  MIXED_LEAVE_SANDWICH_POLICIES,
  MIXED_LEAVE_SANDWICH_POLICY_LABELS,
  type MixedLeaveSandwichPolicy,
} from '@/lib/constants'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table'
import { StatusBadge } from '@/components/status-badge'
import { toast } from '@/hooks/use-toast'
import { Loader2, Pencil, Plus } from 'lucide-react'

interface CompanyItem {
  id: string
  code: string
  name: string
  mixedLeaveSandwichPolicy: string
}

interface LeaveTypeItem {
  id: string
  companyId: string
  name: string
  daysPerYear: number
  isUnpaid: boolean
  isActive: boolean
  isCarryForwardEligible: boolean
  isEncashable: boolean
  requestCount: number
}

export function LeaveTypesClient({
  initialCompanies,
  initialLeaveTypes,
}: {
  initialCompanies: CompanyItem[]
  initialLeaveTypes: LeaveTypeItem[]
}) {
  const router = useRouter()
  const [companies, setCompanies] = useState<CompanyItem[]>(initialCompanies)
  const [leaveTypes, setLeaveTypes] = useState<LeaveTypeItem[]>(initialLeaveTypes)
  const [selectedCompanyId, setSelectedCompanyId] = useState<string>(
    initialCompanies[0]?.id ?? ''
  )

  // Mixed policy state
  const selectedCompany = useMemo(
    () => companies.find((c) => c.id === selectedCompanyId) ?? null,
    [companies, selectedCompanyId]
  )
  const [policySaving, setPolicySaving] = useState(false)

  // Create dialog state
  const [createOpen, setCreateOpen] = useState(false)
  const [createName, setCreateName] = useState('')
  const [createDays, setCreateDays] = useState('12')
  const [createUnpaid, setCreateUnpaid] = useState(false)
  const [createCfEligible, setCreateCfEligible] = useState(false)
  const [createEncashable, setCreateEncashable] = useState(false)
  const [creating, setCreating] = useState(false)

  // Edit dialog state
  const [editTarget, setEditTarget] = useState<LeaveTypeItem | null>(null)
  const [editName, setEditName] = useState('')
  const [editDays, setEditDays] = useState('12')
  const [editUnpaid, setEditUnpaid] = useState(false)
  const [editCfEligible, setEditCfEligible] = useState(false)
  const [editEncashable, setEditEncashable] = useState(false)
  const [editing, setEditing] = useState(false)
  const [togglingId, setTogglingId] = useState<string | null>(null)

  const companyLeaveTypes = useMemo(
    () => leaveTypes.filter((lt) => lt.companyId === selectedCompanyId),
    [leaveTypes, selectedCompanyId]
  )

  async function handlePolicyChange(nextPolicy: MixedLeaveSandwichPolicy) {
    if (!selectedCompanyId) return
    setPolicySaving(true)
    try {
      const res = await fetch('/api/calendar/mixed-policy', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          companyId: selectedCompanyId,
          mixedLeaveSandwichPolicy: nextPolicy,
        }),
      })
      const json = await res.json().catch(() => ({}))
      if (!res.ok) {
        return toast({
          title: 'Failed to update policy',
          description: json.error || 'Could not save mixed leave sandwich policy.',
          variant: 'destructive',
        })
      }
      setCompanies((prev) =>
        prev.map((c) =>
          c.id === selectedCompanyId
            ? { ...c, mixedLeaveSandwichPolicy: nextPolicy }
            : c
        )
      )
      toast({ title: 'Mixed leave sandwich policy updated' })
      router.refresh()
    } finally {
      setPolicySaving(false)
    }
  }

  async function handleCreate(e: React.FormEvent) {
    e.preventDefault()
    if (!selectedCompanyId || !createName.trim()) return
    setCreating(true)
    try {
      const res = await fetch('/api/leave-types', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          companyId: selectedCompanyId,
          name: createName.trim(),
          daysPerYear: Number(createDays),
          isUnpaid: createUnpaid,
          isCarryForwardEligible: createUnpaid ? false : createCfEligible,
          isEncashable: createUnpaid ? false : createEncashable,
        }),
      })
      const json = await res.json().catch(() => ({}))
      if (!res.ok) {
        return toast({
          title: 'Error',
          description: json.error || 'Failed to create leave type.',
          variant: 'destructive',
        })
      }
      const created = json.data as LeaveTypeItem
      setLeaveTypes((prev) => [
        ...prev,
        {
          id: created.id,
          companyId: created.companyId,
          name: created.name,
          daysPerYear: created.daysPerYear,
          isUnpaid: created.isUnpaid,
          isActive: created.isActive ?? true,
          isCarryForwardEligible: created.isCarryForwardEligible ?? false,
          isEncashable: created.isEncashable ?? false,
          requestCount: 0,
        },
      ])
      toast({ title: 'Leave type created' })
      setCreateOpen(false)
      setCreateName('')
      setCreateDays('12')
      setCreateUnpaid(false)
      setCreateCfEligible(false)
      setCreateEncashable(false)
      router.refresh()
    } finally {
      setCreating(false)
    }
  }

  function openEdit(lt: LeaveTypeItem) {
    setEditTarget(lt)
    setEditName(lt.name)
    setEditDays(String(lt.daysPerYear))
    setEditUnpaid(lt.isUnpaid)
    setEditCfEligible(lt.isCarryForwardEligible)
    setEditEncashable(lt.isEncashable)
  }

  async function handleEdit(e: React.FormEvent) {
    e.preventDefault()
    if (!editTarget || !editName.trim()) return
    setEditing(true)
    try {
      const res = await fetch(`/api/leave-types/${editTarget.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: editName.trim(),
          daysPerYear: Number(editDays),
          isUnpaid: editUnpaid,
          isCarryForwardEligible: editUnpaid ? false : editCfEligible,
          isEncashable: editUnpaid ? false : editEncashable,
        }),
      })
      const json = await res.json().catch(() => ({}))
      if (!res.ok) {
        return toast({
          title: 'Error',
          description: json.error || 'Failed to update leave type.',
          variant: 'destructive',
        })
      }
      setLeaveTypes((prev) =>
        prev.map((item) =>
          item.id === editTarget.id
            ? {
                ...item,
                name: editName.trim(),
                daysPerYear: Number(editDays),
                isUnpaid: editUnpaid,
                isCarryForwardEligible: editUnpaid ? false : editCfEligible,
                isEncashable: editUnpaid ? false : editEncashable,
              }
            : item
        )
      )
      toast({ title: 'Leave type updated' })
      setEditTarget(null)
      router.refresh()
    } finally {
      setEditing(false)
    }
  }

  async function handleToggleActive(lt: LeaveTypeItem) {
    setTogglingId(lt.id)
    try {
      const nextActive = !lt.isActive
      const res = await fetch(`/api/leave-types/${lt.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ isActive: nextActive }),
      })
      const json = await res.json().catch(() => ({}))
      if (!res.ok) {
        return toast({
          title: 'Error',
          description: json.error || 'Failed to update status.',
          variant: 'destructive',
        })
      }
      setLeaveTypes((prev) =>
        prev.map((item) =>
          item.id === lt.id ? { ...item, isActive: nextActive } : item
        )
      )
      toast({
        title: nextActive ? 'Leave type activated' : 'Leave type deactivated',
        description: nextActive
          ? `${lt.name} is now available for new leave applications.`
          : `${lt.name} is hidden from new applications while preserving historical records.`,
      })
      router.refresh()
    } finally {
      setTogglingId(null)
    }
  }

  return (
    <div className="space-y-6">
      {/* Company Selector & Create */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div className="space-y-1.5 w-full sm:max-w-xs">
          <Label htmlFor="lt-company-select">Company</Label>
          <Select value={selectedCompanyId} onValueChange={setSelectedCompanyId}>
            <SelectTrigger id="lt-company-select" className="min-h-11 bg-card">
              <SelectValue placeholder="Select company" />
            </SelectTrigger>
            <SelectContent>
              {companies.map((c) => (
                <SelectItem key={c.id} value={c.id}>
                  {c.code} · {c.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>

        <Dialog open={createOpen} onOpenChange={setCreateOpen}>
          <DialogTrigger asChild>
            <Button type="button" className="min-h-11 gap-1.5">
              <Plus className="h-4 w-4" aria-hidden="true" />
              <span>Add Leave Type</span>
            </Button>
          </DialogTrigger>
          <DialogContent className="sm:max-w-sm">
            <DialogHeader>
              <DialogTitle>Add Leave Type</DialogTitle>
            </DialogHeader>
            <form onSubmit={handleCreate} className="space-y-3">
              <div className="space-y-1.5">
                <Label htmlFor="create-lt-name">Name *</Label>
                <Input
                  id="create-lt-name"
                  value={createName}
                  onChange={(e) => setCreateName(e.target.value)}
                  placeholder="e.g. Casual Leave"
                  required
                  className="min-h-11"
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="create-lt-days">Configured Days / Year *</Label>
                <Input
                  id="create-lt-days"
                  type="number"
                  min={0}
                  max={366}
                  value={createDays}
                  onChange={(e) => setCreateDays(e.target.value)}
                  required
                  className="min-h-11"
                />
              </div>
              <label className="flex items-center gap-2 text-sm cursor-pointer">
                <input
                  type="checkbox"
                  checked={createUnpaid}
                  onChange={(e) => setCreateUnpaid(e.target.checked)}
                  className="h-4 w-4 accent-primary"
                />
                <span>Unpaid (LOP) leave type</span>
              </label>
              {!createUnpaid && (
                <>
                  <label className="flex items-center gap-2 text-sm cursor-pointer">
                    <input
                      type="checkbox"
                      checked={createCfEligible}
                      onChange={(e) => setCreateCfEligible(e.target.checked)}
                      className="h-4 w-4 accent-primary"
                    />
                    <span>Carry-forward eligible (1/mo, max 6/yr)</span>
                  </label>
                  <label className="flex items-center gap-2 text-sm cursor-pointer">
                    <input
                      type="checkbox"
                      checked={createEncashable}
                      onChange={(e) => setCreateEncashable(e.target.checked)}
                      className="h-4 w-4 accent-primary"
                    />
                    <span>Encashable</span>
                  </label>
                </>
              )}
              <div className="flex justify-end gap-2 pt-2">
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => setCreateOpen(false)}
                  disabled={creating}
                  className="min-h-11"
                >
                  Cancel
                </Button>
                <Button type="submit" disabled={creating} className="min-h-11">
                  {creating && <Loader2 className="h-4 w-4 animate-spin mr-1.5" />}
                  Create
                </Button>
              </div>
            </form>
          </DialogContent>
        </Dialog>
      </div>

      {/* Mixed Leave Type Sandwich Policy */}
      {selectedCompany && (
        <section
          aria-label="Mixed leave type sandwich policy"
          className="rounded-xl border border-border bg-card p-4 space-y-2"
        >
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div className="space-y-0.5">
              <h2 className="text-sm font-semibold text-foreground">
                Mixed Leave Type Sandwich Policy ({selectedCompany.code})
              </h2>
              <p className="text-xs text-muted-foreground">
                Controls how enclosed non-working days are handled when surrounding leave requests
                use different leave types (e.g. CL on Friday and SL on Monday).
              </p>
            </div>
            <div className="w-full sm:w-80">
              <Select
                value={selectedCompany.mixedLeaveSandwichPolicy}
                disabled={policySaving}
                onValueChange={(v) => void handlePolicyChange(v as MixedLeaveSandwichPolicy)}
              >
                <SelectTrigger aria-label="Mixed leave sandwich policy" className="min-h-11">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {MIXED_LEAVE_SANDWICH_POLICIES.map((p) => (
                    <SelectItem key={p} value={p}>
                      {MIXED_LEAVE_SANDWICH_POLICY_LABELS[p]}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          </div>
        </section>
      )}

      {/* Leave Types Table */}
      <div className="rounded-xl border border-border bg-card overflow-x-auto">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Name</TableHead>
              <TableHead className="text-right">Days / Year</TableHead>
              <TableHead>Category</TableHead>
              <TableHead>Status</TableHead>
              <TableHead className="text-right">Actions</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {companyLeaveTypes.length === 0 ? (
              <TableRow>
                <TableCell colSpan={5} className="py-8 text-center text-sm text-muted-foreground">
                  No leave types configured for this company yet.
                </TableCell>
              </TableRow>
            ) : (
              companyLeaveTypes.map((lt) => (
                <TableRow key={lt.id}>
                  <TableCell className="font-medium">
                    <div>{lt.name}</div>
                    {lt.requestCount > 0 && (
                      <div className="text-[11px] text-muted-foreground tabular-nums">
                        {lt.requestCount} historical request(s)
                      </div>
                    )}
                  </TableCell>
                  <TableCell className="text-right font-mono tabular-nums">
                    {lt.daysPerYear}
                  </TableCell>
                  <TableCell className="text-xs space-y-0.5">
                    <div>{lt.isUnpaid ? 'Unpaid (LOP)' : 'Paid'}</div>
                    {!lt.isUnpaid && (lt.isCarryForwardEligible || lt.isEncashable) && (
                      <div className="text-[11px] text-muted-foreground">
                        {[
                          lt.isCarryForwardEligible ? 'Carry-forward (1/mo, 6/yr)' : null,
                          lt.isEncashable ? 'Encashable' : null,
                        ]
                          .filter(Boolean)
                          .join(' · ')}
                      </div>
                    )}
                  </TableCell>
                  <TableCell>
                    <StatusBadge value={lt.isActive ? 'ACTIVE' : 'INACTIVE'} />
                  </TableCell>
                  <TableCell className="text-right">
                    <div className="flex items-center justify-end gap-2">
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        onClick={() => openEdit(lt)}
                        className="min-h-10 gap-1"
                      >
                        <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>Edit</span>
                      </Button>
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        disabled={togglingId === lt.id}
                        onClick={() => void handleToggleActive(lt)}
                        className="min-h-10"
                      >
                        {lt.isActive ? 'Deactivate' : 'Activate'}
                      </Button>
                    </div>
                  </TableCell>
                </TableRow>
              ))
            )}
          </TableBody>
        </Table>
      </div>

      {/* Edit Dialog */}
      <Dialog
        open={editTarget !== null}
        onOpenChange={(open) => {
          if (!open) setEditTarget(null)
        }}
      >
        <DialogContent className="sm:max-w-sm">
          <DialogHeader>
            <DialogTitle>Edit Leave Type</DialogTitle>
          </DialogHeader>
          <form onSubmit={handleEdit} className="space-y-3">
            <div className="space-y-1.5">
              <Label htmlFor="edit-lt-name">Name *</Label>
              <Input
                id="edit-lt-name"
                value={editName}
                onChange={(e) => setEditName(e.target.value)}
                required
                className="min-h-11"
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="edit-lt-days">Configured Days / Year *</Label>
              <Input
                id="edit-lt-days"
                type="number"
                min={0}
                max={366}
                value={editDays}
                onChange={(e) => setEditDays(e.target.value)}
                required
                className="min-h-11"
              />
            </div>
            <label className="flex items-center gap-2 text-sm cursor-pointer">
              <input
                type="checkbox"
                checked={editUnpaid}
                onChange={(e) => setEditUnpaid(e.target.checked)}
                className="h-4 w-4 accent-primary"
              />
              <span>Unpaid (LOP) leave type</span>
            </label>
            {!editUnpaid && (
              <>
                <label className="flex items-center gap-2 text-sm cursor-pointer">
                  <input
                    type="checkbox"
                    checked={editCfEligible}
                    onChange={(e) => setEditCfEligible(e.target.checked)}
                    className="h-4 w-4 accent-primary"
                  />
                  <span>Carry-forward eligible (1/mo, max 6/yr)</span>
                </label>
                <label className="flex items-center gap-2 text-sm cursor-pointer">
                  <input
                    type="checkbox"
                    checked={editEncashable}
                    onChange={(e) => setEditEncashable(e.target.checked)}
                    className="h-4 w-4 accent-primary"
                  />
                  <span>Encashable</span>
                </label>
              </>
            )}
            <div className="flex justify-end gap-2 pt-2">
              <Button
                type="button"
                variant="outline"
                onClick={() => setEditTarget(null)}
                disabled={editing}
                className="min-h-11"
              >
                Cancel
              </Button>
              <Button type="submit" disabled={editing} className="min-h-11">
                {editing && <Loader2 className="h-4 w-4 animate-spin mr-1.5" />}
                Save Changes
              </Button>
            </div>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  )
}
