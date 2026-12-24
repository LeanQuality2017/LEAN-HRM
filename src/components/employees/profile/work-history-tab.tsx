'use client'

import { useCallback, useEffect, useMemo, useState } from 'react'
import {
  AlertCircle,
  Briefcase,
  Loader2,
  Pencil,
  Plus,
  Trash2,
} from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import {
  EMPLOYEE_EXPERIENCE_TYPE,
  EMPLOYEE_EXPERIENCE_TYPE_LABELS,
  fmtDate,
  todayISO,
  type EmployeeExperienceType,
} from '@/lib/constants'
import {
  calculateSingleExperienceDuration,
  validateWorkExperienceDates,
  type ExperienceDuration,
} from '@/lib/employees/education-experience-policy'

export interface WorkExperienceRecordDTO {
  id: string
  companyName: string
  designation: string
  joiningDate: string
  lastWorkingDate: string
  duration: ExperienceDuration
  createdAt: string
  updatedAt: string
}

interface WorkExperiencePayload {
  experienceType: EmployeeExperienceType | null
  records: WorkExperienceRecordDTO[]
  summary: {
    recordCount: number
    hasOverlaps: boolean
    years: number
    months: number
    totalDays: number
    formatted: string
  }
  permissions: {
    canEdit: boolean
  }
}

interface WorkExperienceDrawerProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  employeeId: string
  record: WorkExperienceRecordDTO | null
  onSaved: (message: string) => void
}

function WorkExperienceDrawer({
  open,
  onOpenChange,
  employeeId,
  record,
  onSaved,
}: WorkExperienceDrawerProps) {
  const isEditing = Boolean(record)
  const maxDate = todayISO()

  const [companyName, setCompanyName] = useState('')
  const [designation, setDesignation] = useState('')
  const [joiningDate, setJoiningDate] = useState('')
  const [lastWorkingDate, setLastWorkingDate] = useState('')
  const [dirty, setDirty] = useState(false)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    if (!open) return
    setCompanyName(record?.companyName ?? '')
    setDesignation(record?.designation ?? '')
    setJoiningDate(record?.joiningDate ?? '')
    setLastWorkingDate(record?.lastWorkingDate ?? '')
    setDirty(false)
    setError(null)
  }, [open, record])

  const liveDuration = useMemo(() => {
    if (!joiningDate || !lastWorkingDate) return null
    if (validateWorkExperienceDates(joiningDate, lastWorkingDate, maxDate) !== null) return null
    return calculateSingleExperienceDuration(joiningDate, lastWorkingDate)
  }, [joiningDate, lastWorkingDate, maxDate])

  function handleCloseAttempt(next: boolean) {
    if (!next && dirty && !saving) {
      const discard = window.confirm('Discard unsaved work experience changes?')
      if (!discard) return
    }
    onOpenChange(next)
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault()
    setError(null)

    const trimmedCompany = companyName.trim()
    const trimmedDesig = designation.trim()
    if (!trimmedCompany) {
      setError('Company name is required.')
      return
    }
    if (!trimmedDesig) {
      setError('Designation is required.')
      return
    }
    const dateErr = validateWorkExperienceDates(joiningDate, lastWorkingDate, maxDate)
    if (dateErr) {
      setError(dateErr)
      return
    }

    setSaving(true)
    try {
      const url = isEditing
        ? `/api/employees/${employeeId}/work-experience/${record!.id}`
        : `/api/employees/${employeeId}/work-experience`
      const method = isEditing ? 'PATCH' : 'POST'
      const res = await fetch(url, {
        method,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          companyName: trimmedCompany,
          designation: trimmedDesig,
          joiningDate,
          lastWorkingDate,
        }),
      })
      const json = await res.json().catch(() => ({}))
      if (!res.ok) {
        setError(json.error || 'Failed to save work experience record.')
        return
      }
      setDirty(false)
      onOpenChange(false)
      onSaved(isEditing ? 'Work experience updated.' : 'Work experience added.')
    } catch {
      setError('Network error while saving work experience record.')
    } finally {
      setSaving(false)
    }
  }

  return (
    <Dialog open={open} onOpenChange={handleCloseAttempt}>
      <DialogContent className="sm:max-w-md max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>
            {isEditing ? 'Edit Previous Employer' : 'Add Previous Employer'}
          </DialogTitle>
          <DialogDescription>
            Record employment prior to joining this organization. Current employment is managed under the Employment tab.
          </DialogDescription>
        </DialogHeader>

        <form onSubmit={handleSubmit} className="space-y-4">
          {error && (
            <div
              role="alert"
              className="flex items-start gap-2 rounded-md border border-destructive/30 bg-destructive/5 px-3 py-2 text-xs text-destructive"
            >
              <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" aria-hidden="true" />
              <span>{error}</span>
            </div>
          )}

          <div className="space-y-1.5">
            <Label htmlFor="work-company">
              Company Name <span className="text-destructive">*</span>
            </Label>
            <Input
              id="work-company"
              value={companyName}
              onChange={(e) => {
                setCompanyName(e.target.value)
                setDirty(true)
              }}
              placeholder="e.g. Acme Systems Pvt. Ltd."
              maxLength={160}
              required
              disabled={saving}
            />
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="work-designation">
              Designation <span className="text-destructive">*</span>
            </Label>
            <Input
              id="work-designation"
              value={designation}
              onChange={(e) => {
                setDesignation(e.target.value)
                setDirty(true)
              }}
              placeholder="e.g. Software Engineer"
              maxLength={120}
              required
              disabled={saving}
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <Label htmlFor="work-joining-date">
                Joining Date <span className="text-destructive">*</span>
              </Label>
              <Input
                id="work-joining-date"
                type="date"
                max={maxDate}
                value={joiningDate}
                onChange={(e) => {
                  setJoiningDate(e.target.value)
                  setDirty(true)
                }}
                className="font-mono tabular-nums"
                required
                disabled={saving}
              />
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="work-last-date">
                Last Working Date <span className="text-destructive">*</span>
              </Label>
              <Input
                id="work-last-date"
                type="date"
                min={joiningDate || undefined}
                max={maxDate}
                value={lastWorkingDate}
                onChange={(e) => {
                  setLastWorkingDate(e.target.value)
                  setDirty(true)
                }}
                className="font-mono tabular-nums"
                required
                disabled={saving}
              />
            </div>
          </div>

          {liveDuration && (
            <div className="rounded-md border border-border bg-muted/40 px-3 py-2 flex items-center justify-between text-xs">
              <span className="text-muted-foreground">Calculated Duration</span>
              <span className="font-mono font-semibold tabular-nums text-foreground">
                {liveDuration.formatted}
              </span>
            </div>
          )}

          <DialogFooter className="gap-2 sm:gap-2">
            <Button
              type="button"
              variant="outline"
              onClick={() => handleCloseAttempt(false)}
              disabled={saving}
            >
              Cancel
            </Button>
            <Button type="submit" disabled={saving}>
              {saving && <Loader2 className="h-4 w-4 mr-1.5 animate-spin" aria-hidden="true" />}
              {isEditing ? 'Save Changes' : 'Add Experience'}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}

export function WorkHistoryTab({ employeeId }: { employeeId: string }) {
  const [data, setData] = useState<WorkExperiencePayload | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)

  const [typeSaving, setTypeSaving] = useState(false)
  const [drawerOpen, setDrawerOpen] = useState(false)
  const [editingRecord, setEditingRecord] = useState<WorkExperienceRecordDTO | null>(null)
  const [deletingId, setDeletingId] = useState<string | null>(null)

  const load = useCallback(async (options?: { silent?: boolean }) => {
    if (!options?.silent) {
      setLoading(true)
    }
    setError(null)
    try {
      const res = await fetch(`/api/employees/${employeeId}/work-experience`, { cache: 'no-store' })
      const json = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(json.error || 'Failed to load work history')
      setData(json.data)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load work history')
    } finally {
      setLoading(false)
    }
  }, [employeeId])

  useEffect(() => {
    void load()
  }, [load])

  async function handleExperienceTypeChange(nextType: EmployeeExperienceType) {
    if (!data || data.experienceType === nextType) return
    setTypeSaving(true)
    setError(null)
    setNotice(null)
    try {
      const res = await fetch(`/api/employees/${employeeId}/work-experience`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ experienceType: nextType }),
      })
      const json = await res.json().catch(() => ({}))
      if (!res.ok) {
        setError(json.error || 'Failed to update experience type.')
        return
      }
      setNotice(`Experience type set to ${EMPLOYEE_EXPERIENCE_TYPE_LABELS[nextType]}.`)
      await load({ silent: true })
    } catch {
      setError('Network error while updating experience type.')
    } finally {
      setTypeSaving(false)
    }
  }

  async function handleDelete(record: WorkExperienceRecordDTO) {
    const ok = window.confirm(`Delete previous experience at "${record.companyName}"?`)
    if (!ok) return

    setDeletingId(record.id)
    setError(null)
    setNotice(null)
    try {
      const res = await fetch(`/api/employees/${employeeId}/work-experience/${record.id}`, {
        method: 'DELETE',
      })
      const json = await res.json().catch(() => ({}))
      if (!res.ok) {
        setError(json.error || 'Failed to delete work experience record.')
        return
      }
      setNotice('Work experience record removed.')
      await load({ silent: true })
    } catch {
      setError('Network error while deleting work experience record.')
    } finally {
      setDeletingId(null)
    }
  }

  if (loading) {
    return (
      <div className="flex items-center justify-center gap-2 py-12 text-sm text-muted-foreground">
        <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
        Loading work history...
      </div>
    )
  }

  if (error && !data) {
    return (
      <div
        role="alert"
        className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-destructive/30 bg-destructive/5 px-4 py-3 text-sm text-destructive"
      >
        <div className="flex items-center gap-2">
          <AlertCircle className="h-4 w-4 shrink-0" aria-hidden="true" />
          <span>{error}</span>
        </div>
        <Button type="button" variant="outline" size="sm" onClick={() => void load()}>
          Retry
        </Button>
      </div>
    )
  }

  const experienceType = data?.experienceType ?? null
  const records = data?.records ?? []
  const summary = data?.summary ?? {
    recordCount: 0,
    hasOverlaps: false,
    years: 0,
    months: 0,
    totalDays: 0,
    formatted: '0 months',
  }
  const canEdit = Boolean(data?.permissions.canEdit)
  const isFresher = experienceType === EMPLOYEE_EXPERIENCE_TYPE.FRESHER

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-start justify-between gap-3 pb-3 border-b border-border">
        <div>
          <h3 className="text-sm font-semibold text-foreground">Work History</h3>
          <p className="text-xs text-muted-foreground">
            Previous employment prior to joining. Current employment is maintained separately in the Employment tab.
          </p>
        </div>
        {canEdit && !isFresher && (
          <Button
            type="button"
            size="sm"
            onClick={() => {
              setEditingRecord(null)
              setDrawerOpen(true)
            }}
            className="min-h-10 active:scale-[0.98] transition-transform duration-150"
          >
            <Plus className="h-4 w-4 mr-1.5" aria-hidden="true" />
            Add Experience
          </Button>
        )}
      </div>

      {notice && (
        <div
          role="status"
          className="rounded-md border border-border bg-muted/40 px-4 py-2.5 text-xs text-foreground"
        >
          {notice}
        </div>
      )}

      {error && (
        <div
          role="alert"
          className="flex items-center gap-2 rounded-md border border-destructive/30 bg-destructive/5 px-4 py-2.5 text-xs text-destructive"
        >
          <AlertCircle className="h-4 w-4 shrink-0" aria-hidden="true" />
          <span>{error}</span>
        </div>
      )}

      {/* Experience Type & Total Summary Strip */}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 border-b border-border pb-4">
        <div className="space-y-2">
          <p className="text-xs text-muted-foreground">Experience Type</p>
          {canEdit ? (
            <div className="flex flex-wrap gap-2" role="group" aria-label="Experience type">
              {([EMPLOYEE_EXPERIENCE_TYPE.FRESHER, EMPLOYEE_EXPERIENCE_TYPE.EXPERIENCED] as const).map(
                (typeVal) => {
                  const selected = experienceType === typeVal
                  return (
                    <Button
                      key={typeVal}
                      type="button"
                      size="sm"
                      variant={selected ? 'default' : 'outline'}
                      disabled={typeSaving}
                      onClick={() => void handleExperienceTypeChange(typeVal)}
                      aria-pressed={selected}
                      className="min-h-9"
                    >
                      {EMPLOYEE_EXPERIENCE_TYPE_LABELS[typeVal]}
                    </Button>
                  )
                }
              )}
            </div>
          ) : (
            <div>
              {experienceType ? (
                <Badge variant="outline">{EMPLOYEE_EXPERIENCE_TYPE_LABELS[experienceType]}</Badge>
              ) : (
                <span className="text-sm text-muted-foreground">Not specified</span>
              )}
            </div>
          )}
        </div>

        <div className="space-y-1 sm:text-right">
          <p className="text-xs text-muted-foreground">Total Previous Experience</p>
          <p
            className="font-mono text-lg font-bold tabular-nums text-foreground"
            data-testid="total-previous-experience"
          >
            {isFresher ? '0 months' : summary.formatted}
          </p>
          {!isFresher && summary.hasOverlaps && (
            <p className="text-[11px] text-muted-foreground">
              Overlapping periods merged to prevent double-counting.
            </p>
          )}
        </div>
      </div>

      {/* Records or Empty States */}
      {isFresher ? (
        <div className="rounded-md border border-dashed border-border px-6 py-8 text-center space-y-1.5">
          <Briefcase className="h-6 w-6 mx-auto text-muted-foreground" aria-hidden="true" />
          <p className="text-sm font-medium text-foreground">Marked as Fresher</p>
          <p className="text-xs text-muted-foreground">
            No previous employment records are required for a fresher.
          </p>
        </div>
      ) : records.length === 0 ? (
        <div className="rounded-md border border-dashed border-border px-6 py-10 text-center space-y-2">
          <Briefcase className="h-6 w-6 mx-auto text-muted-foreground" aria-hidden="true" />
          <p className="text-sm font-medium text-foreground">No previous employment records</p>
          <p className="text-xs text-muted-foreground">
            {canEdit
              ? 'Select Fresher or use Add Experience to record previous employers.'
              : 'No previous employment history has been recorded for your profile.'}
          </p>
        </div>
      ) : (
        <div className="divide-y divide-border border-y border-border">
          {records.map((rec) => (
            <div
              key={rec.id}
              data-testid={`work-experience-row-${rec.id}`}
              className="py-4 flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between"
            >
              <div className="min-w-0 space-y-1">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-sm font-semibold text-foreground">{rec.companyName}</span>
                  <Badge variant="outline" className="font-mono tabular-nums text-[11px]">
                    {rec.duration.formatted}
                  </Badge>
                </div>
                <p className="text-xs text-foreground/90">{rec.designation}</p>
                <p className="text-xs font-mono tabular-nums text-muted-foreground">
                  {fmtDate(rec.joiningDate)} — {fmtDate(rec.lastWorkingDate)}
                </p>
              </div>

              {canEdit && (
                <div className="flex items-center gap-2 shrink-0">
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => {
                      setEditingRecord(rec)
                      setDrawerOpen(true)
                    }}
                    className="min-h-9"
                  >
                    <Pencil className="h-3.5 w-3.5 mr-1.5" aria-hidden="true" />
                    Edit
                  </Button>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    disabled={deletingId === rec.id}
                    onClick={() => void handleDelete(rec)}
                    className="min-h-9 text-destructive hover:text-destructive"
                    aria-label={`Delete ${rec.companyName}`}
                  >
                    {deletingId === rec.id ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                    ) : (
                      <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                    )}
                  </Button>
                </div>
              )}
            </div>
          ))}
        </div>
      )}

      <WorkExperienceDrawer
        open={drawerOpen}
        onOpenChange={setDrawerOpen}
        employeeId={employeeId}
        record={editingRecord}
        onSaved={(msg) => {
          setNotice(msg)
          void load({ silent: true })
        }}
      />
    </div>
  )
}
