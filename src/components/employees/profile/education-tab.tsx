'use client'

import { useCallback, useEffect, useState } from 'react'
import {
  AlertCircle,
  GraduationCap,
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
import { getMaxYearOfPassing, MIN_YEAR_OF_PASSING } from '@/lib/employees/education-experience-policy'

export interface EducationRecordDTO {
  id: string
  qualification: string
  specialization: string | null
  institution: string
  yearOfPassing: number
  isHighest: boolean
  createdAt: string
  updatedAt: string
}

interface EducationPayload {
  records: EducationRecordDTO[]
  permissions: {
    canEdit: boolean
  }
}

interface EducationDrawerProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  employeeId: string
  record: EducationRecordDTO | null
  onSaved: (message: string) => void
}

function EducationDrawer({
  open,
  onOpenChange,
  employeeId,
  record,
  onSaved,
}: EducationDrawerProps) {
  const isEditing = Boolean(record)
  const maxYear = getMaxYearOfPassing()

  const [qualification, setQualification] = useState('')
  const [specialization, setSpecialization] = useState('')
  const [institution, setInstitution] = useState('')
  const [yearOfPassing, setYearOfPassing] = useState('')
  const [isHighest, setIsHighest] = useState(false)
  const [dirty, setDirty] = useState(false)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    if (!open) return
    setQualification(record?.qualification ?? '')
    setSpecialization(record?.specialization ?? '')
    setInstitution(record?.institution ?? '')
    setYearOfPassing(record ? String(record.yearOfPassing) : '')
    setIsHighest(record?.isHighest ?? false)
    setDirty(false)
    setError(null)
  }, [open, record])

  function handleCloseAttempt(next: boolean) {
    if (!next && dirty && !saving) {
      const discard = window.confirm('Discard unsaved education changes?')
      if (!discard) return
    }
    onOpenChange(next)
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault()
    setError(null)

    const trimmedQual = qualification.trim()
    const trimmedInst = institution.trim()
    const parsedYear = Number.parseInt(yearOfPassing.trim(), 10)

    if (!trimmedQual) {
      setError('Qualification is required.')
      return
    }
    if (!trimmedInst) {
      setError('College / University is required.')
      return
    }
    if (
      !Number.isInteger(parsedYear) ||
      yearOfPassing.trim().length !== 4 ||
      parsedYear < MIN_YEAR_OF_PASSING ||
      parsedYear > maxYear
    ) {
      setError(`Year of passing must be between ${MIN_YEAR_OF_PASSING} and ${maxYear}.`)
      return
    }

    setSaving(true)
    try {
      const url = isEditing
        ? `/api/employees/${employeeId}/education/${record!.id}`
        : `/api/employees/${employeeId}/education`
      const method = isEditing ? 'PATCH' : 'POST'
      const res = await fetch(url, {
        method,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          qualification: trimmedQual,
          specialization: specialization.trim() || null,
          institution: trimmedInst,
          yearOfPassing: parsedYear,
          isHighest,
        }),
      })
      const json = await res.json().catch(() => ({}))
      if (!res.ok) {
        setError(json.error || 'Failed to save education record.')
        return
      }
      setDirty(false)
      onOpenChange(false)
      onSaved(isEditing ? 'Education record updated.' : 'Education record added.')
    } catch {
      setError('Network error while saving education record.')
    } finally {
      setSaving(false)
    }
  }

  return (
    <Dialog open={open} onOpenChange={handleCloseAttempt}>
      <DialogContent className="sm:max-w-md max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{isEditing ? 'Edit Education' : 'Add Education'}</DialogTitle>
          <DialogDescription>
            Record academic qualification details. Only one qualification can be marked as highest.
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
            <Label htmlFor="edu-qualification">
              Qualification <span className="text-destructive">*</span>
            </Label>
            <Input
              id="edu-qualification"
              value={qualification}
              onChange={(e) => {
                setQualification(e.target.value)
                setDirty(true)
              }}
              placeholder="e.g. B.Tech, MBA, HSC"
              maxLength={120}
              required
              disabled={saving}
            />
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="edu-specialization">Specialization</Label>
            <Input
              id="edu-specialization"
              value={specialization}
              onChange={(e) => {
                setSpecialization(e.target.value)
                setDirty(true)
              }}
              placeholder="e.g. Computer Science (optional)"
              maxLength={120}
              disabled={saving}
            />
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="edu-institution">
              College / University <span className="text-destructive">*</span>
            </Label>
            <Input
              id="edu-institution"
              value={institution}
              onChange={(e) => {
                setInstitution(e.target.value)
                setDirty(true)
              }}
              placeholder="e.g. Savitribai Phule Pune University"
              maxLength={160}
              required
              disabled={saving}
            />
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="edu-year">
              Year of Passing <span className="text-destructive">*</span>
            </Label>
            <Input
              id="edu-year"
              type="number"
              inputMode="numeric"
              min={MIN_YEAR_OF_PASSING}
              max={maxYear}
              value={yearOfPassing}
              onChange={(e) => {
                setYearOfPassing(e.target.value)
                setDirty(true)
              }}
              placeholder="e.g. 2021"
              className="font-mono tabular-nums"
              required
              disabled={saving}
            />
          </div>

          <label className="flex items-start gap-2.5 rounded-md border border-border p-3 cursor-pointer hover:bg-muted/40 transition-colors">
            <input
              id="edu-is-highest"
              type="checkbox"
              checked={isHighest}
              onChange={(e) => {
                setIsHighest(e.target.checked)
                setDirty(true)
              }}
              disabled={saving}
              className="mt-0.5 h-4 w-4 accent-primary"
            />
            <span className="space-y-0.5">
              <span className="block text-sm font-medium text-foreground">
                Highest Qualification
              </span>
              <span className="block text-xs text-muted-foreground">
                Selecting this clears the highest flag from any other education record.
              </span>
            </span>
          </label>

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
              {isEditing ? 'Save Changes' : 'Add Education'}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}

export function EducationTab({ employeeId }: { employeeId: string }) {
  const [data, setData] = useState<EducationPayload | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)

  const [drawerOpen, setDrawerOpen] = useState(false)
  const [editingRecord, setEditingRecord] = useState<EducationRecordDTO | null>(null)
  const [deletingId, setDeletingId] = useState<string | null>(null)

  const load = useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      const res = await fetch(`/api/employees/${employeeId}/education`, { cache: 'no-store' })
      const json = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(json.error || 'Failed to load education records')
      setData(json.data)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load education records')
    } finally {
      setLoading(false)
    }
  }, [employeeId])

  useEffect(() => {
    void load()
  }, [load])

  async function handleDelete(record: EducationRecordDTO) {
    const ok = window.confirm(`Delete "${record.qualification}" from ${record.institution}?`)
    if (!ok) return

    setDeletingId(record.id)
    setError(null)
    setNotice(null)
    try {
      const res = await fetch(`/api/employees/${employeeId}/education/${record.id}`, {
        method: 'DELETE',
      })
      const json = await res.json().catch(() => ({}))
      if (!res.ok) {
        setError(json.error || 'Failed to delete education record.')
        return
      }
      setNotice('Education record removed.')
      await load()
    } catch {
      setError('Network error while deleting education record.')
    } finally {
      setDeletingId(null)
    }
  }

  if (loading) {
    return (
      <div className="flex items-center justify-center gap-2 py-12 text-sm text-muted-foreground">
        <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
        Loading education records...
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

  const records = data?.records ?? []
  const canEdit = Boolean(data?.permissions.canEdit)

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3 pb-3 border-b border-border">
        <div>
          <h3 className="text-sm font-semibold text-foreground">Education</h3>
          <p className="text-xs text-muted-foreground">
            Academic qualifications for this employee. Only one record can be marked as highest.
          </p>
        </div>
        {canEdit && (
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
            Add Education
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

      {records.length === 0 ? (
        <div className="rounded-md border border-dashed border-border px-6 py-10 text-center space-y-2">
          <GraduationCap className="h-6 w-6 mx-auto text-muted-foreground" aria-hidden="true" />
          <p className="text-sm font-medium text-foreground">No education records added yet</p>
          <p className="text-xs text-muted-foreground">
            {canEdit
              ? 'Use Add Education to record qualifications, institutions, and passing years.'
              : 'No academic qualifications have been recorded for your profile.'}
          </p>
        </div>
      ) : (
        <div className="divide-y divide-border border-y border-border">
          {records.map((rec) => (
            <div
              key={rec.id}
              data-testid={`education-row-${rec.id}`}
              className="py-4 flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between"
            >
              <div className="min-w-0 space-y-1">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-sm font-semibold text-foreground">
                    {rec.qualification}
                  </span>
                  {rec.isHighest && (
                    <Badge variant="secondary" data-testid="highest-qualification-badge">
                      Highest Qualification
                    </Badge>
                  )}
                </div>
                {rec.specialization && (
                  <p className="text-xs text-foreground/90">{rec.specialization}</p>
                )}
                <p className="text-xs text-muted-foreground">
                  {rec.institution}
                  {' · '}
                  <span className="font-mono tabular-nums text-foreground">
                    {rec.yearOfPassing}
                  </span>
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
                    aria-label={`Delete ${rec.qualification}`}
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

      <EducationDrawer
        open={drawerOpen}
        onOpenChange={setDrawerOpen}
        employeeId={employeeId}
        record={editingRecord}
        onSaved={(msg) => {
          setNotice(msg)
          void load()
        }}
      />
    </div>
  )
}
