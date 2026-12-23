'use client'

import { useEffect, useState, type FormEvent, type ReactNode } from 'react'
import { Loader2, Plus, Trash2, AlertTriangle, Check, X } from 'lucide-react'
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetTitle,
} from '@/components/ui/sheet'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'
import { Checkbox } from '@/components/ui/checkbox'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { toast } from '@/hooks/use-toast'
import {
  EMPLOYEE_BLOOD_GROUPS,
  EMPLOYEE_GENDERS,
  EMPLOYEE_GENDER_LABELS,
  EMPLOYEE_MARITAL_STATUSES,
  EMPLOYEE_MARITAL_STATUS_LABELS,
} from '@/lib/constants'
import type { EmployeeProfileDTO } from '@/lib/employees/profile-policy'
import type { EmployeeAddress, EmergencyContactInput } from '@/lib/employees/registration'

export interface ChangeRequestItem {
  id: string
  employeeId: string
  companyId: string
  requestedById: string
  reviewedById: string | null
  section: string
  status: string
  proposedData: Record<string, unknown>
  baselineData: Record<string, unknown>
  version: number
  decisionReason: string | null
  submittedAt: string
  reviewedAt: string | null
  employee?: {
    id: string
    employeeCode: string
    name: string
    email: string
  }
  company?: { id: string; code: string; name: string }
  requestedBy?: { id: string; name: string; role: string }
  reviewedBy?: { id: string; name: string; role: string } | null
}

function DrawerShell({
  open,
  onOpenChange,
  title,
  description,
  dirty,
  saving,
  error,
  onSubmit,
  submitLabel,
  children,
}: {
  open: boolean
  onOpenChange: (next: boolean) => void
  title: string
  description: string
  dirty: boolean
  saving: boolean
  error: string | null
  onSubmit: (e: FormEvent) => void
  submitLabel: string
  children: ReactNode
}) {
  const [confirmDiscard, setConfirmDiscard] = useState(false)

  useEffect(() => {
    if (!open) setConfirmDiscard(false)
  }, [open])

  function requestClose() {
    if (saving) return
    if (dirty && !confirmDiscard) {
      setConfirmDiscard(true)
      return
    }
    setConfirmDiscard(false)
    onOpenChange(false)
  }

  return (
    <Sheet
      open={open}
      onOpenChange={(next) => {
        if (!next) requestClose()
        else onOpenChange(true)
      }}
    >
      <SheetContent
        side="right"
        className="w-full sm:max-w-lg p-0 flex flex-col overflow-hidden"
        onInteractOutside={(e) => {
          if (dirty || saving) {
            e.preventDefault()
            if (dirty && !saving) setConfirmDiscard(true)
          }
        }}
        onEscapeKeyDown={(e) => {
          if (dirty || saving) {
            e.preventDefault()
            if (dirty && !saving) setConfirmDiscard(true)
          }
        }}
      >
        <SheetHeader className="border-b border-border px-5 py-4">
          <SheetTitle>{title}</SheetTitle>
          <SheetDescription>{description}</SheetDescription>
        </SheetHeader>

        <form onSubmit={onSubmit} className="flex flex-col flex-1 min-h-0">
          <div className="flex-1 overflow-y-auto px-5 py-4 space-y-4">
            {confirmDiscard && (
              <div
                role="alert"
                className="flex flex-col gap-2 rounded-md border border-warning/40 bg-warning/10 p-3 text-xs text-foreground"
              >
                <div className="flex items-start gap-2">
                  <AlertTriangle className="h-4 w-4 shrink-0 text-warning mt-0.5" aria-hidden="true" />
                  <span>You have unsaved changes. Discard them and close this drawer?</span>
                </div>
                <div className="flex gap-2 justify-end">
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    onClick={() => setConfirmDiscard(false)}
                  >
                    Keep editing
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    variant="destructive"
                    onClick={() => {
                      setConfirmDiscard(false)
                      onOpenChange(false)
                    }}
                  >
                    Discard changes
                  </Button>
                </div>
              </div>
            )}

            {error && (
              <p
                role="alert"
                aria-live="polite"
                className="rounded-md border border-destructive/30 bg-destructive/5 px-3 py-2 text-xs text-destructive"
              >
                {error}
              </p>
            )}

            {children}
          </div>

          <SheetFooter className="border-t border-border px-5 py-3 flex-row justify-end gap-2 bg-card">
            <Button
              type="button"
              variant="outline"
              onClick={requestClose}
              disabled={saving}
              className="min-h-11 active:scale-[0.98] transition-transform duration-150"
            >
              Cancel
            </Button>
            <Button
              type="submit"
              disabled={saving}
              className="min-h-11 active:scale-[0.98] transition-transform duration-150"
            >
              {saving && <Loader2 className="h-4 w-4 mr-2 animate-spin" aria-hidden="true" />}
              {submitLabel}
            </Button>
          </SheetFooter>
        </form>
      </SheetContent>
    </Sheet>
  )
}

function emptyAddress(): EmployeeAddress {
  return {
    line1: '',
    line2: '',
    city: '',
    district: '',
    state: '',
    postalCode: '',
    country: 'India',
  }
}

export function SelfContactDrawer({
  open,
  onOpenChange,
  profile,
  onSaved,
}: {
  open: boolean
  onOpenChange: (next: boolean) => void
  profile: EmployeeProfileDTO
  onSaved: () => void
}) {
  const [personalEmail, setPersonalEmail] = useState(profile.personalEmail ?? '')
  const [alternatePhone, setAlternatePhone] = useState(profile.alternatePhone ?? '')
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    if (open) {
      setPersonalEmail(profile.personalEmail ?? '')
      setAlternatePhone(profile.alternatePhone ?? '')
      setError(null)
    }
  }, [open, profile.personalEmail, profile.alternatePhone])

  const dirty =
    personalEmail !== (profile.personalEmail ?? '') ||
    alternatePhone !== (profile.alternatePhone ?? '')

  async function handleSubmit(e: FormEvent) {
    e.preventDefault()
    setError(null)
    setSaving(true)
    try {
      const res = await fetch(`/api/employees/${profile.id}/profile`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          section: 'contact',
          data: {
            personalEmail: personalEmail.trim() || null,
            alternatePhone: alternatePhone.trim() || null,
          },
        }),
      })
      const json = await res.json().catch(() => ({}))
      if (!res.ok) {
        setError(json.error || 'Failed to update contact details')
        return
      }
      toast({ title: 'Contact details updated' })
      onOpenChange(false)
      onSaved()
    } catch {
      setError('Network error while saving contact details')
    } finally {
      setSaving(false)
    }
  }

  return (
    <DrawerShell
      open={open}
      onOpenChange={onOpenChange}
      title="Edit Contact Details"
      description="Personal email and alternate mobile update immediately without approval."
      dirty={dirty}
      saving={saving}
      error={error}
      onSubmit={handleSubmit}
      submitLabel="Save Contact"
    >
      <div className="space-y-1.5">
        <Label htmlFor="edit-personal-email">Personal Email</Label>
        <Input
          id="edit-personal-email"
          type="email"
          className="min-h-11"
          value={personalEmail}
          onChange={(e) => setPersonalEmail(e.target.value)}
          placeholder="you@example.com"
        />
        <p className="text-xs text-muted-foreground">Must be different from your official login email.</p>
      </div>
      <div className="space-y-1.5">
        <Label htmlFor="edit-alt-phone">Alternate Mobile</Label>
        <Input
          id="edit-alt-phone"
          type="tel"
          className="min-h-11 font-mono"
          value={alternatePhone}
          onChange={(e) => setAlternatePhone(e.target.value)}
          placeholder="+91 9876543210"
        />
        <p className="text-xs text-muted-foreground">Optional backup contact number (7–15 digits).</p>
      </div>
    </DrawerShell>
  )
}

export function EmergencyContactsDrawer({
  open,
  onOpenChange,
  profile,
  onSaved,
}: {
  open: boolean
  onOpenChange: (next: boolean) => void
  profile: EmployeeProfileDTO
  onSaved: () => void
}) {
  const initialContacts = (): EmergencyContactInput[] =>
    profile.emergencyContacts.length > 0
      ? profile.emergencyContacts.map((c) => ({ ...c }))
      : [{ name: '', relationship: '', mobile: '' }]

  const [contacts, setContacts] = useState<EmergencyContactInput[]>(initialContacts)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    if (open) {
      setContacts(initialContacts())
      setError(null)
    }
  }, [open, profile.id])

  const dirty = JSON.stringify(contacts) !== JSON.stringify(initialContacts())

  function updateRow(idx: number, key: keyof EmergencyContactInput, val: string) {
    setContacts((prev) => prev.map((row, i) => (i === idx ? { ...row, [key]: val } : row)))
  }

  async function handleSubmit(e: FormEvent) {
    e.preventDefault()
    setError(null)
    setSaving(true)
    try {
      const res = await fetch(`/api/employees/${profile.id}/profile`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          section: 'emergency',
          data: { emergencyContacts: contacts },
        }),
      })
      const json = await res.json().catch(() => ({}))
      if (!res.ok) {
        setError(json.error || 'Failed to update emergency contacts')
        return
      }
      toast({ title: 'Emergency contacts updated' })
      onOpenChange(false)
      onSaved()
    } catch {
      setError('Network error while saving emergency contacts')
    } finally {
      setSaving(false)
    }
  }

  return (
    <DrawerShell
      open={open}
      onOpenChange={onOpenChange}
      title="Edit Emergency Contacts"
      description="Maintain up to 5 emergency contacts. Changes save immediately."
      dirty={dirty}
      saving={saving}
      error={error}
      onSubmit={handleSubmit}
      submitLabel="Save Contacts"
    >
      <div className="space-y-4">
        {contacts.map((c, idx) => (
          <div key={idx} className="space-y-3 border-b border-border pb-4 last:border-b-0">
            <div className="flex items-center justify-between">
              <span className="text-xs font-medium text-muted-foreground">Contact {idx + 1}</span>
              {contacts.length > 1 && (
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  onClick={() => setContacts((prev) => prev.filter((_, i) => i !== idx))}
                  aria-label={`Remove emergency contact ${idx + 1}`}
                >
                  <Trash2 className="h-3.5 w-3.5 mr-1" aria-hidden="true" />
                  Remove
                </Button>
              )}
            </div>
            <div className="space-y-1.5">
              <Label htmlFor={`ec-name-${idx}`}>Full Name</Label>
              <Input
                id={`ec-name-${idx}`}
                className="min-h-11"
                value={c.name}
                onChange={(e) => updateRow(idx, 'name', e.target.value)}
                required
              />
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <Label htmlFor={`ec-rel-${idx}`}>Relationship</Label>
                <Input
                  id={`ec-rel-${idx}`}
                  className="min-h-11"
                  value={c.relationship}
                  onChange={(e) => updateRow(idx, 'relationship', e.target.value)}
                  placeholder="Spouse, Parent, Sibling..."
                  required
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor={`ec-mob-${idx}`}>Mobile</Label>
                <Input
                  id={`ec-mob-${idx}`}
                  type="tel"
                  className="min-h-11 font-mono"
                  value={c.mobile}
                  onChange={(e) => updateRow(idx, 'mobile', e.target.value)}
                  required
                />
              </div>
            </div>
          </div>
        ))}
        {contacts.length < 5 && (
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => setContacts((prev) => [...prev, { name: '', relationship: '', mobile: '' }])}
            className="min-h-10"
          >
            <Plus className="h-4 w-4 mr-1.5" aria-hidden="true" />
            Add Emergency Contact
          </Button>
        )}
      </div>
    </DrawerShell>
  )
}

export function PreferredNameDrawer({
  open,
  onOpenChange,
  profile,
  onSaved,
}: {
  open: boolean
  onOpenChange: (next: boolean) => void
  profile: EmployeeProfileDTO
  onSaved: () => void
}) {
  const [preferredName, setPreferredName] = useState(profile.preferredName ?? '')
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    if (open) {
      setPreferredName(profile.preferredName ?? '')
      setError(null)
    }
  }, [open, profile.preferredName])

  const dirty = preferredName !== (profile.preferredName ?? '')

  async function handleSubmit(e: FormEvent) {
    e.preventDefault()
    setError(null)
    setSaving(true)
    try {
      const res = await fetch(`/api/employees/${profile.id}/profile`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          section: 'personal_self',
          data: { preferredName: preferredName.trim() || null },
        }),
      })
      const json = await res.json().catch(() => ({}))
      if (!res.ok) {
        setError(json.error || 'Failed to update preferred name')
        return
      }
      toast({ title: 'Preferred name updated' })
      onOpenChange(false)
      onSaved()
    } catch {
      setError('Network error while saving preferred name')
    } finally {
      setSaving(false)
    }
  }

  return (
    <DrawerShell
      open={open}
      onOpenChange={onOpenChange}
      title="Edit Preferred Name"
      description="Your preferred name updates immediately without approval and is never overwritten by personal change approvals."
      dirty={dirty}
      saving={saving}
      error={error}
      onSubmit={handleSubmit}
      submitLabel="Save Preferred Name"
    >
      <div className="space-y-1.5">
        <Label htmlFor="edit-preferred-name">Preferred Name</Label>
        <Input
          id="edit-preferred-name"
          className="min-h-11"
          value={preferredName}
          onChange={(e) => setPreferredName(e.target.value)}
          placeholder="Optional nickname or preferred name"
          maxLength={100}
        />
      </div>
    </DrawerShell>
  )
}

export function PersonalRequestDrawer({
  open,
  onOpenChange,
  profile,
  mode = 'request',
  onSubmitted,
}: {
  open: boolean
  onOpenChange: (next: boolean) => void
  profile: EmployeeProfileDTO
  mode?: 'request' | 'correct'
  onSubmitted: () => void
}) {
  const isCorrection = mode === 'correct'
  const baseline = {
    firstName: profile.firstName ?? '',
    middleName: profile.middleName ?? '',
    lastName: profile.lastName ?? '',
    dateOfBirth: profile.dateOfBirth ?? '',
    gender: profile.gender ?? '',
    maritalStatus: profile.maritalStatus ?? '',
    bloodGroup: profile.bloodGroup ?? '',
  }
  const [form, setForm] = useState(baseline)
  const [reason, setReason] = useState('')
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    if (open) {
      setForm({
        firstName: profile.firstName ?? '',
        middleName: profile.middleName ?? '',
        lastName: profile.lastName ?? '',
        dateOfBirth: profile.dateOfBirth ?? '',
        gender: profile.gender ?? '',
        maritalStatus: profile.maritalStatus ?? '',
        bloodGroup: profile.bloodGroup ?? '',
      })
      setReason('')
      setError(null)
    }
  }, [
    open,
    profile.firstName,
    profile.middleName,
    profile.lastName,
    profile.dateOfBirth,
    profile.gender,
    profile.maritalStatus,
    profile.bloodGroup,
  ])

  const dirty = JSON.stringify(form) !== JSON.stringify(baseline) || (isCorrection && reason.trim().length > 0)

  async function handleSubmit(e: FormEvent) {
    e.preventDefault()
    setError(null)
    if (isCorrection && reason.trim().length < 5) {
      setError('A correction reason of at least 5 characters is required.')
      return
    }
    setSaving(true)
    try {
      const payloadData = {
        ...form,
        middleName: form.middleName || null,
        maritalStatus: form.maritalStatus || null,
        bloodGroup: form.bloodGroup || null,
      }
      const res = await fetch(
        isCorrection
          ? `/api/employees/${profile.id}/profile/correct`
          : '/api/profile-change-requests',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(
            isCorrection
              ? { section: 'PERSONAL', reason: reason.trim(), data: payloadData }
              : { employeeId: profile.id, section: 'PERSONAL', proposedData: payloadData }
          ),
        }
      )
      const json = await res.json().catch(() => ({}))
      if (!res.ok) {
        setError(json.error || (isCorrection ? 'Failed to apply correction' : 'Failed to submit change request'))
        return
      }
      toast({
        title: isCorrection
          ? 'Personal details corrected'
          : 'Personal change request submitted for review',
      })
      onOpenChange(false)
      onSubmitted()
    } catch {
      setError('Network error while saving personal details')
    } finally {
      setSaving(false)
    }
  }

  return (
    <DrawerShell
      open={open}
      onOpenChange={onOpenChange}
      title={isCorrection ? 'Direct Correction: Personal Details' : 'Request Personal Details Change'}
      description={
        isCorrection
          ? 'Super Admin direct correction applies immediately with mandatory reason and audit. Preferred name is unaffected.'
          : 'Changes to legal name, date of birth, or personal details require HR/Admin approval before updating your profile.'
      }
      dirty={dirty}
      saving={saving}
      error={error}
      onSubmit={handleSubmit}
      submitLabel={isCorrection ? 'Apply Correction' : 'Submit Request'}
    >
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <div className="space-y-1.5">
          <Label htmlFor="req-first-name">First Name</Label>
          <Input
            id="req-first-name"
            className="min-h-11"
            value={form.firstName}
            onChange={(e) => setForm({ ...form, firstName: e.target.value })}
            required
          />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="req-middle-name">Middle Name</Label>
          <Input
            id="req-middle-name"
            className="min-h-11"
            value={form.middleName}
            onChange={(e) => setForm({ ...form, middleName: e.target.value })}
          />
        </div>
        <div className="space-y-1.5 sm:col-span-2">
          <Label htmlFor="req-last-name">Last Name</Label>
          <Input
            id="req-last-name"
            className="min-h-11"
            value={form.lastName}
            onChange={(e) => setForm({ ...form, lastName: e.target.value })}
            required
          />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="req-dob">Date of Birth</Label>
          <Input
            id="req-dob"
            type="date"
            className="min-h-11 font-mono"
            value={form.dateOfBirth}
            onChange={(e) => setForm({ ...form, dateOfBirth: e.target.value })}
            required
          />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="req-gender">Gender</Label>
          <Select value={form.gender} onValueChange={(v) => setForm({ ...form, gender: v })}>
            <SelectTrigger id="req-gender" className="min-h-11 w-full">
              <SelectValue placeholder="Select gender" />
            </SelectTrigger>
            <SelectContent>
              {EMPLOYEE_GENDERS.map((g) => (
                <SelectItem key={g} value={g}>
                  {EMPLOYEE_GENDER_LABELS[g]}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="req-marital">Marital Status (optional)</Label>
          <Select
            value={form.maritalStatus || 'NONE'}
            onValueChange={(v) => setForm({ ...form, maritalStatus: v === 'NONE' ? '' : v })}
          >
            <SelectTrigger id="req-marital" className="min-h-11 w-full">
              <SelectValue placeholder="Select status" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="NONE">Not specified</SelectItem>
              {EMPLOYEE_MARITAL_STATUSES.map((m) => (
                <SelectItem key={m} value={m}>
                  {EMPLOYEE_MARITAL_STATUS_LABELS[m]}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="req-blood">Blood Group (optional)</Label>
          <Select
            value={form.bloodGroup || 'NONE'}
            onValueChange={(v) => setForm({ ...form, bloodGroup: v === 'NONE' ? '' : v })}
          >
            <SelectTrigger id="req-blood" className="min-h-11 w-full">
              <SelectValue placeholder="Select blood group" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="NONE">Not specified</SelectItem>
              {EMPLOYEE_BLOOD_GROUPS.map((b) => (
                <SelectItem key={b} value={b}>
                  {b}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      </div>
      {isCorrection && (
        <div className="space-y-1.5 border-t border-border pt-3">
          <Label htmlFor="corr-personal-reason">Correction Reason (required)</Label>
          <Textarea
            id="corr-personal-reason"
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            placeholder="Explain why this direct correction is required..."
            rows={3}
            required
          />
        </div>
      )}
    </DrawerShell>
  )
}

export function PrimaryMobileRequestDrawer({
  open,
  onOpenChange,
  profile,
  mode = 'request',
  onSubmitted,
}: {
  open: boolean
  onOpenChange: (next: boolean) => void
  profile: EmployeeProfileDTO
  mode?: 'request' | 'correct'
  onSubmitted: () => void
}) {
  const isCorrection = mode === 'correct'
  const [primaryMobile, setPrimaryMobile] = useState(profile.primaryMobile ?? '')
  const [reason, setReason] = useState('')
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    if (open) {
      setPrimaryMobile(profile.primaryMobile ?? '')
      setReason('')
      setError(null)
    }
  }, [open, profile.primaryMobile])

  const dirty = primaryMobile !== (profile.primaryMobile ?? '') || (isCorrection && reason.trim().length > 0)

  async function handleSubmit(e: FormEvent) {
    e.preventDefault()
    setError(null)
    if (isCorrection && reason.trim().length < 5) {
      setError('A correction reason of at least 5 characters is required.')
      return
    }
    setSaving(true)
    try {
      const res = await fetch(
        isCorrection
          ? `/api/employees/${profile.id}/profile/correct`
          : '/api/profile-change-requests',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(
            isCorrection
              ? { section: 'CONTACT', reason: reason.trim(), data: { primaryMobile } }
              : { employeeId: profile.id, section: 'CONTACT', proposedData: { primaryMobile } }
          ),
        }
      )
      const json = await res.json().catch(() => ({}))
      if (!res.ok) {
        setError(json.error || (isCorrection ? 'Failed to apply correction' : 'Failed to submit mobile change request'))
        return
      }
      toast({
        title: isCorrection
          ? 'Primary mobile corrected'
          : 'Primary mobile change request submitted',
      })
      onOpenChange(false)
      onSubmitted()
    } catch {
      setError('Network error while saving primary mobile')
    } finally {
      setSaving(false)
    }
  }

  return (
    <DrawerShell
      open={open}
      onOpenChange={onOpenChange}
      title={isCorrection ? 'Direct Correction: Primary Mobile' : 'Request Primary Mobile Change'}
      description={
        isCorrection
          ? 'Current value: ' + (profile.primaryMobile || '—') + '. Direct correction applies immediately with audit.'
          : 'Your primary mobile requires HR/Admin approval before updating.'
      }
      dirty={dirty}
      saving={saving}
      error={error}
      onSubmit={handleSubmit}
      submitLabel={isCorrection ? 'Apply Correction' : 'Submit Request'}
    >
      <div className="space-y-1.5">
        <Label htmlFor="req-primary-mobile">New Primary Mobile</Label>
        <Input
          id="req-primary-mobile"
          type="tel"
          className="min-h-11 font-mono"
          value={primaryMobile}
          onChange={(e) => setPrimaryMobile(e.target.value)}
          placeholder="+91 9876543210"
          required
        />
      </div>
      {isCorrection && (
        <div className="space-y-1.5 border-t border-border pt-3">
          <Label htmlFor="corr-mobile-reason">Correction Reason (required)</Label>
          <Textarea
            id="corr-mobile-reason"
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            placeholder="Explain why this direct correction is required..."
            rows={3}
            required
          />
        </div>
      )}
    </DrawerShell>
  )
}

function AddressFields({
  prefix,
  value,
  onChange,
  disabled,
}: {
  prefix: string
  value: EmployeeAddress
  onChange: (next: EmployeeAddress) => void
  disabled?: boolean
}) {
  return (
    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
      <div className="space-y-1.5 sm:col-span-2">
        <Label htmlFor={`${prefix}-line1`}>Address Line 1</Label>
        <Input
          id={`${prefix}-line1`}
          className="min-h-11"
          value={value.line1}
          disabled={disabled}
          onChange={(e) => onChange({ ...value, line1: e.target.value })}
          required={!disabled}
        />
      </div>
      <div className="space-y-1.5 sm:col-span-2">
        <Label htmlFor={`${prefix}-line2`}>Address Line 2 (optional)</Label>
        <Input
          id={`${prefix}-line2`}
          className="min-h-11"
          value={value.line2 ?? ''}
          disabled={disabled}
          onChange={(e) => onChange({ ...value, line2: e.target.value })}
        />
      </div>
      <div className="space-y-1.5">
        <Label htmlFor={`${prefix}-city`}>City</Label>
        <Input
          id={`${prefix}-city`}
          className="min-h-11"
          value={value.city}
          disabled={disabled}
          onChange={(e) => onChange({ ...value, city: e.target.value })}
          required={!disabled}
        />
      </div>
      <div className="space-y-1.5">
        <Label htmlFor={`${prefix}-district`}>District</Label>
        <Input
          id={`${prefix}-district`}
          className="min-h-11"
          value={value.district}
          disabled={disabled}
          onChange={(e) => onChange({ ...value, district: e.target.value })}
          required={!disabled}
        />
      </div>
      <div className="space-y-1.5">
        <Label htmlFor={`${prefix}-state`}>State</Label>
        <Input
          id={`${prefix}-state`}
          className="min-h-11"
          value={value.state}
          disabled={disabled}
          onChange={(e) => onChange({ ...value, state: e.target.value })}
          required={!disabled}
        />
      </div>
      <div className="space-y-1.5">
        <Label htmlFor={`${prefix}-postal`}>Postal Code</Label>
        <Input
          id={`${prefix}-postal`}
          className="min-h-11 font-mono"
          value={value.postalCode}
          disabled={disabled}
          onChange={(e) => onChange({ ...value, postalCode: e.target.value })}
          required={!disabled}
        />
      </div>
      <div className="space-y-1.5 sm:col-span-2">
        <Label htmlFor={`${prefix}-country`}>Country</Label>
        <Input
          id={`${prefix}-country`}
          className="min-h-11"
          value={value.country}
          disabled={disabled}
          onChange={(e) => onChange({ ...value, country: e.target.value })}
          required={!disabled}
        />
      </div>
    </div>
  )
}

export function AddressRequestDrawer({
  open,
  onOpenChange,
  profile,
  mode = 'request',
  onSubmitted,
}: {
  open: boolean
  onOpenChange: (next: boolean) => void
  profile: EmployeeProfileDTO
  mode?: 'request' | 'correct'
  onSubmitted: () => void
}) {
  const isCorrection = mode === 'correct'
  const initialPerm = profile.permanentAddress ? { ...profile.permanentAddress } : emptyAddress()
  const initialCurr = profile.currentAddress ? { ...profile.currentAddress } : emptyAddress()
  const [permanentAddress, setPermanentAddress] = useState<EmployeeAddress>(initialPerm)
  const [currentAddress, setCurrentAddress] = useState<EmployeeAddress>(initialCurr)
  const [sameAsPermanent, setSameAsPermanent] = useState<boolean>(profile.sameAsPermanent)
  const [reason, setReason] = useState('')
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    if (open) {
      setPermanentAddress(profile.permanentAddress ? { ...profile.permanentAddress } : emptyAddress())
      setCurrentAddress(profile.currentAddress ? { ...profile.currentAddress } : emptyAddress())
      setSameAsPermanent(profile.sameAsPermanent)
      setReason('')
      setError(null)
    }
  }, [open, profile.id])

  const dirty =
    sameAsPermanent !== profile.sameAsPermanent ||
    JSON.stringify(permanentAddress) !== JSON.stringify(initialPerm) ||
    (!sameAsPermanent && JSON.stringify(currentAddress) !== JSON.stringify(initialCurr)) ||
    (isCorrection && reason.trim().length > 0)

  async function handleSubmit(e: FormEvent) {
    e.preventDefault()
    setError(null)
    if (isCorrection && reason.trim().length < 5) {
      setError('A correction reason of at least 5 characters is required.')
      return
    }
    setSaving(true)
    try {
      const addressData = {
        permanentAddress,
        sameAsPermanent,
        currentAddress: sameAsPermanent ? permanentAddress : currentAddress,
      }
      const res = await fetch(
        isCorrection
          ? `/api/employees/${profile.id}/profile/correct`
          : '/api/profile-change-requests',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(
            isCorrection
              ? { section: 'ADDRESS', reason: reason.trim(), data: addressData }
              : { employeeId: profile.id, section: 'ADDRESS', proposedData: addressData }
          ),
        }
      )
      const json = await res.json().catch(() => ({}))
      if (!res.ok) {
        setError(json.error || (isCorrection ? 'Failed to apply correction' : 'Failed to submit address change request'))
        return
      }
      toast({
        title: isCorrection
          ? 'Addresses corrected'
          : 'Address change request submitted for review',
      })
      onOpenChange(false)
      onSubmitted()
    } catch {
      setError('Network error while saving addresses')
    } finally {
      setSaving(false)
    }
  }

  return (
    <DrawerShell
      open={open}
      onOpenChange={onOpenChange}
      title={isCorrection ? 'Direct Correction: Addresses' : 'Request Address Change'}
      description={
        isCorrection
          ? 'Super Admin direct correction applies immediately with mandatory reason and audit.'
          : 'Address updates require HR/Admin approval before taking effect.'
      }
      dirty={dirty}
      saving={saving}
      error={error}
      onSubmit={handleSubmit}
      submitLabel={isCorrection ? 'Apply Correction' : 'Submit Request'}
    >
      <div className="space-y-4">
        <div>
          <h3 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground mb-2">
            Permanent Address
          </h3>
          <AddressFields
            prefix="perm"
            value={permanentAddress}
            onChange={setPermanentAddress}
          />
        </div>

        <div className="flex items-center gap-2 border-t border-border pt-3">
          <Checkbox
            id="same-as-permanent"
            checked={sameAsPermanent}
            onCheckedChange={(checked) => setSameAsPermanent(Boolean(checked))}
          />
          <Label htmlFor="same-as-permanent" className="text-sm font-normal cursor-pointer">
            Current address is the same as permanent address
          </Label>
        </div>

        {!sameAsPermanent && (
          <div>
            <h3 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground mb-2">
              Current Address
            </h3>
            <AddressFields
              prefix="curr"
              value={currentAddress}
              onChange={setCurrentAddress}
            />
          </div>
        )}
        {isCorrection && (
          <div className="space-y-1.5 border-t border-border pt-3">
            <Label htmlFor="corr-address-reason">Correction Reason (required)</Label>
            <Textarea
              id="corr-address-reason"
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              placeholder="Explain why this direct correction is required..."
              rows={3}
              required
            />
          </div>
        )}
      </div>
    </DrawerShell>
  )
}

function formatDiffValue(val: unknown): string {
  if (val === null || val === undefined || val === '') return '—'
  if (typeof val === 'boolean') return val ? 'Yes' : 'No'
  if (typeof val === 'object') {
    const o = val as Record<string, unknown>
    return [o.line1, o.line2, o.city, o.district, o.state, o.postalCode, o.country]
      .filter((p) => typeof p === 'string' && p.trim())
      .join(', ') || '—'
  }
  return String(val)
}

export function ReviewRequestDrawer({
  open,
  onOpenChange,
  request,
  canReview,
  canCancel,
  onResolved,
}: {
  open: boolean
  onOpenChange: (next: boolean) => void
  request: ChangeRequestItem | null
  canReview: boolean
  canCancel: boolean
  onResolved: () => void
}) {
  const [reason, setReason] = useState('')
  const [submitting, setSubmitting] = useState<'APPROVE' | 'REJECT' | 'CANCEL' | null>(null)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    if (open) {
      setReason('')
      setError(null)
    }
  }, [open, request?.id])

  if (!request) return null

  const fields = Array.from(
    new Set([...Object.keys(request.baselineData ?? {}), ...Object.keys(request.proposedData ?? {})])
  )

  async function act(action: 'APPROVE' | 'REJECT' | 'CANCEL') {
    if (!request) return
    setError(null)
    if (action === 'REJECT' && reason.trim().length < 5) {
      setError('Please enter a rejection reason (at least 5 characters).')
      return
    }
    setSubmitting(action)
    try {
      const res = await fetch(`/api/profile-change-requests/${request.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action,
          version: request.version,
          decisionReason: reason.trim() || undefined,
        }),
      })
      const json = await res.json().catch(() => ({}))
      if (!res.ok) {
        setError(json.error || `Failed to ${action.toLowerCase()} request`)
        return
      }
      toast({
        title:
          action === 'APPROVE'
            ? 'Change request approved'
            : action === 'REJECT'
              ? 'Change request rejected'
              : 'Change request cancelled',
      })
      onOpenChange(false)
      onResolved()
    } catch {
      setError('Network error while updating request')
    } finally {
      setSubmitting(null)
    }
  }

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent side="right" className="w-full sm:max-w-xl p-0 flex flex-col overflow-hidden">
        <SheetHeader className="border-b border-border px-5 py-4">
          <SheetTitle>Review {request.section.toLowerCase()} change request</SheetTitle>
          <SheetDescription>
            Compare current approved values with proposed updates before deciding.
          </SheetDescription>
        </SheetHeader>

        <div className="flex-1 overflow-y-auto px-5 py-4 space-y-4">
          {error && (
            <p
              role="alert"
              className="rounded-md border border-destructive/30 bg-destructive/5 px-3 py-2 text-xs text-destructive"
            >
              {error}
            </p>
          )}

          <div className="divide-y divide-border border-y border-border text-sm">
            {fields.map((key) => {
              const current = formatDiffValue(request.baselineData?.[key])
              const proposed = formatDiffValue(request.proposedData?.[key])
              const changed = current !== proposed
              return (
                <div key={key} className="py-3 grid grid-cols-1 sm:grid-cols-3 gap-2">
                  <div className="text-xs font-medium text-muted-foreground capitalize">
                    {key.replace(/([A-Z])/g, ' $1')}
                  </div>
                  <div className="text-xs text-muted-foreground break-words">
                    <span className="block text-[11px] uppercase tracking-wide">Current</span>
                    <span className="text-foreground">{current}</span>
                  </div>
                  <div className="text-xs break-words">
                    <span className="block text-[11px] uppercase tracking-wide text-muted-foreground">
                      Proposed
                    </span>
                    <span className={changed ? 'font-medium text-primary' : 'text-foreground'}>
                      {proposed}
                    </span>
                  </div>
                </div>
              )
            })}
          </div>

          {request.decisionReason && request.status !== 'PENDING' && (
            <div className="text-sm border-l-2 border-border pl-3">
              <span className="block text-xs text-muted-foreground">Decision Reason</span>
              <p className="mt-0.5 text-foreground">{request.decisionReason}</p>
            </div>
          )}

          {request.status === 'PENDING' && canReview && (
            <div className="space-y-1.5">
              <Label htmlFor="review-reason">
                Decision Reason (required when rejecting)
              </Label>
              <Textarea
                id="review-reason"
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                placeholder="Add context or reason for rejection..."
                rows={3}
              />
            </div>
          )}
        </div>

        <SheetFooter className="border-t border-border px-5 py-3 flex-row flex-wrap justify-end gap-2 bg-card">
          <Button type="button" variant="outline" onClick={() => onOpenChange(false)} className="min-h-11">
            Close
          </Button>
          {request.status === 'PENDING' && canCancel && (
            <Button
              type="button"
              variant="outline"
              disabled={submitting !== null}
              onClick={() => act('CANCEL')}
              className="min-h-11"
            >
              {submitting === 'CANCEL' && <Loader2 className="h-4 w-4 mr-2 animate-spin" aria-hidden="true" />}
              Cancel Request
            </Button>
          )}
          {request.status === 'PENDING' && canReview && (
            <>
              <Button
                type="button"
                variant="destructive"
                disabled={submitting !== null}
                onClick={() => act('REJECT')}
                className="min-h-11"
              >
                {submitting === 'REJECT' ? (
                  <Loader2 className="h-4 w-4 mr-2 animate-spin" aria-hidden="true" />
                ) : (
                  <X className="h-4 w-4 mr-2" aria-hidden="true" />
                )}
                Reject
              </Button>
              <Button
                type="button"
                disabled={submitting !== null}
                onClick={() => act('APPROVE')}
                className="min-h-11"
              >
                {submitting === 'APPROVE' ? (
                  <Loader2 className="h-4 w-4 mr-2 animate-spin" aria-hidden="true" />
                ) : (
                  <Check className="h-4 w-4 mr-2" aria-hidden="true" />
                )}
                Approve
              </Button>
            </>
          )}
        </SheetFooter>
      </SheetContent>
    </Sheet>
  )
}
