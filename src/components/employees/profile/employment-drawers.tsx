'use client'

import { useEffect, useState } from 'react'
import { Loader2, Search } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import {
  EMPLOYMENT_TYPE_LABELS,
  EMPLOYMENT_TYPES,
  PROBATION_STATUS,
  PROBATION_STATUS_LABELS,
  PROBATION_STATUSES,
  WORK_MODE_LABELS,
  WORK_MODES,
  todayISO,
} from '@/lib/constants'

export interface MasterOption {
  id: string
  name: string
  code?: string | null
  city?: string
  state?: string
  isActive?: boolean
}

export interface ManagerOption {
  id: string
  employeeCode: string
  name: string
  designation: string
}

export interface ShiftOption {
  id: string
  name: string
  startTime: string
  endTime: string
}

export interface EmploymentAssignmentDTO {
  id: string
  companyId: string
  company: { id: string; code: string; name: string; type: string }
  isPrimary: boolean
  isActive: boolean
  designation: string | null
  department: { id: string; name: string; code: string | null; isActive: boolean } | null
  designationMaster: { id: string; name: string; code: string | null; isActive: boolean } | null
  location: {
    id: string
    name: string
    code: string | null
    city: string
    state: string
    country: string
    isActive: boolean
  } | null
  manager: ManagerOption | null
  joinedAt: string | null
  employmentType: string | null
  workMode: string | null
  endedAt: string | null
  activeShift: {
    id: string
    shiftId: string
    name: string
    startTime: string
    endTime: string
    effectiveFrom: string
  } | null
}

const NONE_VALUE = '__NONE__'

interface EditAssignmentDrawerProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  employeeId: string
  assignment: EmploymentAssignmentDTO | null
  groupJoinedAt: string | null
  canEditGroupJoined: boolean
  onSaved: (notice?: string) => void
}

export function EditAssignmentDrawer({
  open,
  onOpenChange,
  employeeId,
  assignment,
  groupJoinedAt,
  canEditGroupJoined,
  onSaved,
}: EditAssignmentDrawerProps) {
  const [departments, setDepartments] = useState<MasterOption[]>([])
  const [designations, setDesignations] = useState<MasterOption[]>([])
  const [locations, setLocations] = useState<MasterOption[]>([])
  const [shifts, setShifts] = useState<ShiftOption[]>([])
  const [managers, setManagers] = useState<ManagerOption[]>([])
  const [managerQuery, setManagerQuery] = useState('')
  const [loadingOpts, setLoadingOpts] = useState(false)

  const [departmentId, setDepartmentId] = useState<string>(NONE_VALUE)
  const [designationId, setDesignationId] = useState<string>(NONE_VALUE)
  const [designationText, setDesignationText] = useState('')
  const [isPromotion, setIsPromotion] = useState(false)
  const [managerId, setManagerId] = useState<string>(NONE_VALUE)
  const [locationId, setLocationId] = useState<string>(NONE_VALUE)
  const [employmentType, setEmploymentType] = useState<string>(NONE_VALUE)
  const [workMode, setWorkMode] = useState<string>(NONE_VALUE)
  const [shiftId, setShiftId] = useState<string>(NONE_VALUE)
  const [companyJoinedAt, setCompanyJoinedAt] = useState('')
  const [nextGroupJoinedAt, setNextGroupJoinedAt] = useState('')
  const [effectiveDate, setEffectiveDate] = useState(todayISO())
  const [reason, setReason] = useState('')
  const [dirty, setDirty] = useState(false)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [resultMsg, setResultMsg] = useState<string | null>(null)

  useEffect(() => {
    if (!open || !assignment) return
    setDepartmentId(assignment.department?.id ?? NONE_VALUE)
    setDesignationId(assignment.designationMaster?.id ?? NONE_VALUE)
    setDesignationText(assignment.designation ?? '')
    setIsPromotion(false)
    setManagerId(assignment.manager?.id ?? NONE_VALUE)
    setLocationId(assignment.location?.id ?? NONE_VALUE)
    setEmploymentType(assignment.employmentType ?? NONE_VALUE)
    setWorkMode(assignment.workMode ?? NONE_VALUE)
    setShiftId(assignment.activeShift?.shiftId ?? NONE_VALUE)
    setCompanyJoinedAt(assignment.joinedAt ?? '')
    setNextGroupJoinedAt(groupJoinedAt ?? '')
    setEffectiveDate(todayISO())
    setReason('')
    setManagerQuery('')
    setDirty(false)
    setError(null)
    setResultMsg(null)

    const cid = assignment.companyId
    setLoadingOpts(true)
    Promise.all([
      fetch(`/api/settings/departments?companyId=${encodeURIComponent(cid)}`).then((r) => r.json()),
      fetch(`/api/settings/designations?companyId=${encodeURIComponent(cid)}`).then((r) => r.json()),
      fetch(`/api/settings/office-locations?companyId=${encodeURIComponent(cid)}`).then((r) => r.json()),
      fetch(`/api/shifts?companyId=${encodeURIComponent(cid)}`).then((r) => r.json()),
      fetch(`/api/employees/${employeeId}/employment/managers?companyId=${encodeURIComponent(cid)}`).then((r) => r.json()),
    ])
      .then(([dJson, dsJson, lJson, sJson, mJson]) => {
        setDepartments(dJson.data ?? [])
        setDesignations(dsJson.data ?? [])
        setLocations(lJson.data ?? [])
        setShifts(sJson.data ?? [])
        setManagers(mJson.data ?? [])
      })
      .catch(() => setError('Failed to load company master options'))
      .finally(() => setLoadingOpts(false))
  }, [open, assignment, employeeId, groupJoinedAt])

  useEffect(() => {
    if (!open || !assignment) return
    const timer = setTimeout(() => {
      const qs = new URLSearchParams({ companyId: assignment.companyId })
      if (managerQuery.trim()) qs.set('q', managerQuery.trim())
      fetch(`/api/employees/${employeeId}/employment/managers?${qs.toString()}`)
        .then((r) => r.json())
        .then((j) => {
          if (Array.isArray(j.data)) setManagers(j.data)
        })
        .catch(() => {})
    }, 200)
    return () => clearTimeout(timer)
  }, [managerQuery, open, assignment, employeeId])

  const requestClose = (nextOpen: boolean) => {
    if (!nextOpen && dirty && !saving) {
      if (!window.confirm('Discard unsaved employment changes?')) return
    }
    onOpenChange(nextOpen)
  }

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!assignment) return
    setSaving(true)
    setError(null)
    setResultMsg(null)
    try {
      const payload: Record<string, unknown> = {
        companyId: assignment.companyId,
        departmentId: departmentId === NONE_VALUE ? null : departmentId,
        designationId: designationId === NONE_VALUE ? null : designationId,
        designationText: designationText.trim() || null,
        isPromotion,
        managerId: managerId === NONE_VALUE ? null : managerId,
        locationId: locationId === NONE_VALUE ? null : locationId,
        employmentType: employmentType === NONE_VALUE ? null : employmentType,
        workMode: workMode === NONE_VALUE ? null : workMode,
        shiftId: shiftId === NONE_VALUE ? null : shiftId,
        companyJoinedAt: companyJoinedAt || null,
        effectiveDate,
        reason: reason.trim(),
      }
      if (canEditGroupJoined && nextGroupJoinedAt !== (groupJoinedAt ?? '')) {
        payload.groupJoinedAt = nextGroupJoinedAt || null
      }

      const res = await fetch(`/api/employees/${employeeId}/employment`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      })
      const json = await res.json()
      if (!res.ok) throw new Error(json.error || 'Failed to save employment details')

      setDirty(false)
      if (json.data?.scheduled) {
        onSaved(`Scheduled for ${effectiveDate}. Current assignment remains unchanged until applied.`)
      } else {
        onSaved('Employment assignment updated.')
      }
      onOpenChange(false)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Save failed')
    } finally {
      setSaving(false)
    }
  }

  // Ensure currently selected manager stays visible even if filtered out of search
  const managerChoices: ManagerOption[] = [...managers]
  if (
    assignment?.manager &&
    !managerChoices.some((m) => m.id === assignment.manager!.id)
  ) {
    managerChoices.unshift(assignment.manager)
  }

  return (
    <Dialog open={open} onOpenChange={requestClose}>
      <DialogContent className="sm:max-w-xl max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>
            Edit Employment — {assignment?.company.code}
          </DialogTitle>
          <DialogDescription>
            Changes are recorded with effective date and reason. Future-dated changes are stored without overwriting current details.
          </DialogDescription>
        </DialogHeader>

        {loadingOpts ? (
          <div className="flex items-center justify-center gap-2 py-8 text-sm text-muted-foreground">
            <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
            Loading options...
          </div>
        ) : (
          <form onSubmit={handleSubmit} className="space-y-4">
            {error && (
              <div role="alert" className="rounded-md border border-destructive/30 bg-destructive/5 px-3 py-2 text-xs text-destructive">
                {error}
              </div>
            )}
            {resultMsg && (
              <div className="rounded-md border border-border bg-muted/40 px-3 py-2 text-xs text-foreground">
                {resultMsg}
              </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <Label htmlFor="emp-dept">Department</Label>
                <Select
                  value={departmentId}
                  onValueChange={(v) => {
                    setDepartmentId(v)
                    setDirty(true)
                  }}
                >
                  <SelectTrigger id="emp-dept">
                    <SelectValue placeholder="Select department" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value={NONE_VALUE}>Unassigned</SelectItem>
                    {assignment?.department &&
                      !departments.some((d) => d.id === assignment.department!.id) && (
                        <SelectItem value={assignment.department.id}>
                          {assignment.department.name} (inactive)
                        </SelectItem>
                      )}
                    {departments.map((d) => (
                      <SelectItem key={d.id} value={d.id}>
                        {d.name}{d.code ? ` (${d.code})` : ''}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="emp-desig-master">Designation (Master)</Label>
                <Select
                  value={designationId}
                  onValueChange={(v) => {
                    setDesignationId(v)
                    const picked = designations.find((d) => d.id === v)
                    if (picked) setDesignationText(picked.name)
                    setDirty(true)
                  }}
                >
                  <SelectTrigger id="emp-desig-master">
                    <SelectValue placeholder="Select designation" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value={NONE_VALUE}>None / Custom text</SelectItem>
                    {assignment?.designationMaster &&
                      !designations.some((d) => d.id === assignment.designationMaster!.id) && (
                        <SelectItem value={assignment.designationMaster.id}>
                          {assignment.designationMaster.name} (inactive)
                        </SelectItem>
                      )}
                    {designations.map((d) => (
                      <SelectItem key={d.id} value={d.id}>
                        {d.name}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 items-end">
              <div className="space-y-1.5">
                <Label htmlFor="emp-desig-text">Designation Title</Label>
                <Input
                  id="emp-desig-text"
                  value={designationText}
                  onChange={(e) => {
                    setDesignationText(e.target.value)
                    setDirty(true)
                  }}
                  placeholder="Preserved legacy or custom title"
                />
              </div>
              <label className="flex items-center gap-2 text-xs text-foreground pb-2 cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={isPromotion}
                  onChange={(e) => {
                    setIsPromotion(e.target.checked)
                    setDirty(true)
                  }}
                  className="rounded border-input"
                />
                Record designation change as Promotion
              </label>
            </div>

            {/* Single company-scoped searchable reporting manager */}
            <div className="space-y-2 rounded-md border border-border p-3 bg-muted/20">
              <div className="flex items-center justify-between gap-2">
                <Label htmlFor="emp-mgr">Reporting Manager (Single)</Label>
                <span className="text-[11px] text-muted-foreground">Does not grant admin permissions</span>
              </div>
              <div className="relative">
                <Search className="h-3.5 w-3.5 text-muted-foreground absolute left-2.5 top-1/2 -translate-y-1/2" aria-hidden="true" />
                <Input
                  placeholder="Filter managers by name, ID, or designation..."
                  value={managerQuery}
                  onChange={(e) => setManagerQuery(e.target.value)}
                  className="pl-8 h-9 text-xs bg-card"
                />
              </div>
              <Select
                value={managerId}
                onValueChange={(v) => {
                  setManagerId(v)
                  setDirty(true)
                }}
              >
                <SelectTrigger id="emp-mgr" className="bg-card">
                  <SelectValue placeholder="Select reporting manager" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value={NONE_VALUE}>No reporting manager (Top-level)</SelectItem>
                  {managerChoices.map((m) => (
                    <SelectItem key={m.id} value={m.id}>
                      {m.name} · {m.employeeCode} · {m.designation}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <Label htmlFor="emp-type">Employment Type</Label>
                <Select
                  value={employmentType}
                  onValueChange={(v) => {
                    setEmploymentType(v)
                    setDirty(true)
                  }}
                >
                  <SelectTrigger id="emp-type">
                    <SelectValue placeholder="Select type" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value={NONE_VALUE}>Not set</SelectItem>
                    {EMPLOYMENT_TYPES.map((t) => (
                      <SelectItem key={t} value={t}>
                        {EMPLOYMENT_TYPE_LABELS[t]}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="emp-work-mode">Work Mode</Label>
                <Select
                  value={workMode}
                  onValueChange={(v) => {
                    setWorkMode(v)
                    setDirty(true)
                  }}
                >
                  <SelectTrigger id="emp-work-mode">
                    <SelectValue placeholder="Select mode" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value={NONE_VALUE}>Not set</SelectItem>
                    {WORK_MODES.map((m) => (
                      <SelectItem key={m} value={m}>
                        {WORK_MODE_LABELS[m]}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <Label htmlFor="emp-location">Office Location</Label>
                <Select
                  value={locationId}
                  onValueChange={(v) => {
                    setLocationId(v)
                    setDirty(true)
                  }}
                >
                  <SelectTrigger id="emp-location">
                    <SelectValue placeholder="Select location" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value={NONE_VALUE}>Not set</SelectItem>
                    {assignment?.location &&
                      !locations.some((l) => l.id === assignment.location!.id) && (
                        <SelectItem value={assignment.location.id}>
                          {assignment.location.name} (inactive)
                        </SelectItem>
                      )}
                    {locations.map((l) => (
                      <SelectItem key={l.id} value={l.id}>
                        {l.name} — {l.city}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="emp-shift">Shift Assignment</Label>
                <Select
                  value={shiftId}
                  onValueChange={(v) => {
                    setShiftId(v)
                    setDirty(true)
                  }}
                >
                  <SelectTrigger id="emp-shift">
                    <SelectValue placeholder="Select shift" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value={NONE_VALUE}>No shift assigned</SelectItem>
                    {shifts.map((s) => (
                      <SelectItem key={s.id} value={s.id}>
                        {s.name} ({s.startTime}–{s.endTime})
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <Label htmlFor="emp-co-join">Company Joining Date</Label>
                <Input
                  id="emp-co-join"
                  type="date"
                  value={companyJoinedAt}
                  onChange={(e) => {
                    setCompanyJoinedAt(e.target.value)
                    setDirty(true)
                  }}
                />
              </div>
              {canEditGroupJoined && (
                <div className="space-y-1.5">
                  <Label htmlFor="emp-group-join">Original Group Joining Date</Label>
                  <Input
                    id="emp-group-join"
                    type="date"
                    value={nextGroupJoinedAt}
                    onChange={(e) => {
                      setNextGroupJoinedAt(e.target.value)
                      setDirty(true)
                    }}
                  />
                </div>
              )}
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-2 border-t border-border">
              <div className="space-y-1.5">
                <Label htmlFor="emp-eff-date">Effective Date *</Label>
                <Input
                  id="emp-eff-date"
                  type="date"
                  required
                  value={effectiveDate}
                  onChange={(e) => {
                    setEffectiveDate(e.target.value)
                    setDirty(true)
                  }}
                />
              </div>
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="emp-reason">Change Reason *</Label>
              <Textarea
                id="emp-reason"
                required
                minLength={5}
                value={reason}
                onChange={(e) => {
                  setReason(e.target.value)
                  setDirty(true)
                }}
                rows={2}
                placeholder="Explain the employment change (minimum 5 characters)"
              />
            </div>

            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => requestClose(false)} disabled={saving}>
                Cancel
              </Button>
              <Button type="submit" disabled={saving}>
                {saving && <Loader2 className="h-4 w-4 mr-1.5 animate-spin" aria-hidden="true" />}
                Save Employment
              </Button>
            </DialogFooter>
          </form>
        )}
      </DialogContent>
    </Dialog>
  )
}

interface ProbationDrawerProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  employeeId: string
  currentStatus: string
  currentStart: string | null
  currentEnd: string | null
  currentConfirmed: string | null
  currentNotes: string | null
  onSaved: (notice?: string) => void
}

export function ProbationDrawer({
  open,
  onOpenChange,
  employeeId,
  currentStatus,
  currentStart,
  currentEnd,
  currentConfirmed,
  currentNotes,
  onSaved,
}: ProbationDrawerProps) {
  const [status, setStatus] = useState(currentStatus || PROBATION_STATUS.UNKNOWN)
  const [startDate, setStartDate] = useState('')
  const [endDate, setEndDate] = useState('')
  const [confirmedAt, setConfirmedAt] = useState('')
  const [notes, setNotes] = useState('')
  const [effectiveDate, setEffectiveDate] = useState(todayISO())
  const [reason, setReason] = useState('')
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [dirty, setDirty] = useState(false)

  useEffect(() => {
    if (!open) return
    setStatus(currentStatus || PROBATION_STATUS.UNKNOWN)
    setStartDate(currentStart ?? '')
    setEndDate(currentEnd ?? '')
    setConfirmedAt(currentConfirmed ?? '')
    setNotes(currentNotes ?? '')
    setEffectiveDate(todayISO())
    setReason('')
    setError(null)
    setDirty(false)
  }, [open, currentStatus, currentStart, currentEnd, currentConfirmed, currentNotes])

  const requestClose = (nextOpen: boolean) => {
    if (!nextOpen && dirty && !saving) {
      if (!window.confirm('Discard unsaved probation changes?')) return
    }
    onOpenChange(nextOpen)
  }

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    setSaving(true)
    setError(null)
    try {
      const res = await fetch(`/api/employees/${employeeId}/employment/probation`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          probationStatus: status,
          probationStartDate: startDate || null,
          probationEndDate: endDate || null,
          probationConfirmedAt: confirmedAt || null,
          probationNotes: notes.trim() || null,
          effectiveDate,
          reason: reason.trim(),
        }),
      })
      const json = await res.json()
      if (!res.ok) throw new Error(json.error || 'Failed to update probation')
      setDirty(false)
      if (json.data?.scheduled) {
        onSaved(`Probation update scheduled for ${effectiveDate}. Current probation status remains unchanged.`)
      } else {
        onSaved('Probation updated.')
      }
      onOpenChange(false)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Save failed')
    } finally {
      setSaving(false)
    }
  }

  return (
    <Dialog open={open} onOpenChange={requestClose}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Update Manual Probation</DialogTitle>
          <DialogDescription>
            Probation is manual and flexible — no default duration is applied and confirmation is never automatic.
          </DialogDescription>
        </DialogHeader>

        <form onSubmit={handleSubmit} className="space-y-4">
          {error && (
            <div role="alert" className="rounded-md border border-destructive/30 bg-destructive/5 px-3 py-2 text-xs text-destructive">
              {error}
            </div>
          )}

          <div className="space-y-1.5">
            <Label htmlFor="prob-status">Probation Status</Label>
            <Select
              value={status}
              onValueChange={(v) => {
                setStatus(v)
                setDirty(true)
              }}
            >
              <SelectTrigger id="prob-status">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {PROBATION_STATUSES.map((s) => (
                  <SelectItem key={s} value={s}>
                    {PROBATION_STATUS_LABELS[s]}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <Label htmlFor="prob-start">Start Date (manual)</Label>
              <Input
                id="prob-start"
                type="date"
                value={startDate}
                onChange={(e) => {
                  setStartDate(e.target.value)
                  setDirty(true)
                }}
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="prob-end">End Date (manual)</Label>
              <Input
                id="prob-end"
                type="date"
                value={endDate}
                onChange={(e) => {
                  setEndDate(e.target.value)
                  setDirty(true)
                }}
              />
            </div>
          </div>

          {status === PROBATION_STATUS.CONFIRMED && (
            <div className="space-y-1.5">
              <Label htmlFor="prob-confirmed">Confirmation Date *</Label>
              <Input
                id="prob-confirmed"
                type="date"
                required
                value={confirmedAt}
                onChange={(e) => {
                  setConfirmedAt(e.target.value)
                  setDirty(true)
                }}
              />
            </div>
          )}

          <div className="space-y-1.5">
            <Label htmlFor="prob-eff">Effective Date *</Label>
            <Input
              id="prob-eff"
              type="date"
              required
              value={effectiveDate}
              onChange={(e) => {
                setEffectiveDate(e.target.value)
                setDirty(true)
              }}
            />
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="prob-reason">Reason *</Label>
            <Textarea
              id="prob-reason"
              required
              minLength={5}
              value={reason}
              onChange={(e) => {
                setReason(e.target.value)
                setDirty(true)
              }}
              rows={2}
              placeholder="Explain probation update or extension"
            />
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="prob-notes">Notes (optional)</Label>
            <Textarea
              id="prob-notes"
              value={notes}
              onChange={(e) => {
                setNotes(e.target.value)
                setDirty(true)
              }}
              rows={2}
            />
          </div>

          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => requestClose(false)} disabled={saving}>
              Cancel
            </Button>
            <Button type="submit" disabled={saving}>
              {saving && <Loader2 className="h-4 w-4 mr-1.5 animate-spin" aria-hidden="true" />}
              Save Probation
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}

interface TransferCompanyDrawerProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  employeeId: string
  currentPrimaryCompanyId: string | null
  onSaved: (notice?: string) => void
}

export function TransferCompanyDrawer({
  open,
  onOpenChange,
  employeeId,
  currentPrimaryCompanyId,
  onSaved,
}: TransferCompanyDrawerProps) {
  const [companies, setCompanies] = useState<Array<{ id: string; code: string; name: string }>>([])
  const [targetCompanyId, setTargetCompanyId] = useState('')
  const [deactivateSource, setDeactivateSource] = useState(false)
  const [effectiveDate, setEffectiveDate] = useState(todayISO())
  const [reason, setReason] = useState('')
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    if (!open) return
    setEffectiveDate(todayISO())
    setReason('')
    setDeactivateSource(false)
    setError(null)
    fetch('/api/companies')
      .then((r) => r.json())
      .then((j) => {
        const list = (j.data ?? []) as Array<{ id: string; code: string; name: string }>
        setCompanies(list)
        const alt = list.find((c) => c.id !== currentPrimaryCompanyId)
        setTargetCompanyId(alt?.id ?? list[0]?.id ?? '')
      })
      .catch(() => setError('Failed to load companies'))
  }, [open, currentPrimaryCompanyId])

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!targetCompanyId) return
    setSaving(true)
    setError(null)
    try {
      const res = await fetch(`/api/employees/${employeeId}/employment/transfer`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          targetCompanyId,
          sourceCompanyId: currentPrimaryCompanyId,
          deactivateSource,
          effectiveDate,
          reason: reason.trim(),
        }),
      })
      const json = await res.json()
      if (!res.ok) throw new Error(json.error || 'Transfer failed')
      if (json.data?.scheduled) {
        onSaved(`Company transfer scheduled for ${effectiveDate}. Current primary company remains unchanged.`)
      } else {
        onSaved('Company transfer completed.')
      }
      onOpenChange(false)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Transfer failed')
    } finally {
      setSaving(false)
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Company Transfer (Super Admin)</DialogTitle>
          <DialogDescription>
            Switches primary company while preserving historical assignments and original group joining date.
          </DialogDescription>
        </DialogHeader>

        <form onSubmit={handleSubmit} className="space-y-4">
          {error && (
            <div role="alert" className="rounded-md border border-destructive/30 bg-destructive/5 px-3 py-2 text-xs text-destructive">
              {error}
            </div>
          )}

          <div className="space-y-1.5">
            <Label htmlFor="transfer-company">Target Primary Company *</Label>
            <Select value={targetCompanyId} onValueChange={setTargetCompanyId}>
              <SelectTrigger id="transfer-company">
                <SelectValue placeholder="Select company" />
              </SelectTrigger>
              <SelectContent>
                {companies.map((c) => (
                  <SelectItem key={c.id} value={c.id}>
                    {c.code} — {c.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          <label className="flex items-center gap-2 text-xs text-foreground cursor-pointer select-none">
            <input
              type="checkbox"
              checked={deactivateSource}
              onChange={(e) => setDeactivateSource(e.target.checked)}
              className="rounded border-input"
            />
            Mark previous primary assignment inactive (history preserved)
          </label>

          <div className="space-y-1.5">
            <Label htmlFor="transfer-eff">Effective Date *</Label>
            <Input
              id="transfer-eff"
              type="date"
              required
              value={effectiveDate}
              onChange={(e) => setEffectiveDate(e.target.value)}
            />
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="transfer-reason">Transfer Reason *</Label>
            <Textarea
              id="transfer-reason"
              required
              minLength={5}
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              rows={2}
              placeholder="Reason for company transfer"
            />
          </div>

          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)} disabled={saving}>
              Cancel
            </Button>
            <Button type="submit" disabled={saving || !targetCompanyId}>
              {saving && <Loader2 className="h-4 w-4 mr-1.5 animate-spin" aria-hidden="true" />}
              Confirm Transfer
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
