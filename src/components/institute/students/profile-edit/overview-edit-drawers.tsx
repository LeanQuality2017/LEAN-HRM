'use client'

import { useState } from 'react'
import { Checkbox } from '@/components/ui/checkbox'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import {
  STUDENT_GENDERS,
  STUDENT_ID_CORRECTION_REASON_MIN,
  STUDENT_REGISTRATION_SOURCES,
  todayISO,
} from '@/lib/constants'
import {
  extractFieldErrors,
  mutateStudentEndpoint,
} from '@/lib/institute/student-profile-client-api'
import {
  toIsoTimestamp,
  type StudentProfileDetail,
} from '@/lib/institute/student-profile-view'
import {
  optionalDobStringSchema,
  optionalPhoneSchema,
  optionalPostalCodeSchema,
  optionalStudentEmailSchema,
  parseCalendarDate,
  requiredPhoneSchema,
  studentCodeSchema,
  studentIdCorrectionSchema,
  studentNameSchema,
} from '@/lib/institute/student-validation'
import {
  FieldWrapper,
  OutlinedInput,
  OutlinedTextarea,
  REG_SELECT_TRIGGER_CLASS,
} from '../form-primitives'
import {
  GENDER_LABELS,
  REGISTRATION_SOURCE_LABELS,
} from '../registration-types'
import { StudentSectionDrawer } from './student-section-drawer'
import {
  useDrawerReloadLatest,
  useRunOnDrawerOpen,
  type DrawerReloadLatestHandler,
} from './use-run-on-drawer-open'

const NONE_VALUE = '__none__'

interface DrawerCommonProps {
  open: boolean
  onOpenChange: (next: boolean) => void
  student: StudentProfileDetail
  onSaved: (message: string, updated?: StudentProfileDetail) => void
  onReloadLatest: DrawerReloadLatestHandler
}

export function PersonalInfoDrawer({
  open,
  onOpenChange,
  student,
  onSaved,
  onReloadLatest,
}: DrawerCommonProps) {
  const today = todayISO()
  const [baseline, setBaseline] = useState(() => ({
    name: student.name ?? '',
    dateOfBirth: student.dateOfBirth ?? '',
    gender: student.gender ?? '',
    registrationDate: student.registrationDate ?? '',
    registrationSource: student.registrationSource ?? '',
    registrationSourceOther: student.registrationSourceOther ?? '',
  }))

  const [values, setValues] = useState(baseline)
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [formError, setFormError] = useState<string | null>(null)
  const [isConflict, setIsConflict] = useState(false)
  const [isSaving, setIsSaving] = useState(false)
  const { reloadSeq, handleReloadLatest } = useDrawerReloadLatest(onReloadLatest, setFormError)

  useRunOnDrawerOpen(
    open,
    () => {
      const next = {
        name: student.name ?? '',
        dateOfBirth: student.dateOfBirth ?? '',
        gender: student.gender ?? '',
        registrationDate: student.registrationDate ?? '',
        registrationSource: student.registrationSource ?? '',
        registrationSourceOther: student.registrationSourceOther ?? '',
      }
      setBaseline(next)
      setValues(next)
      setErrors({})
      setFormError(null)
      setIsConflict(false)
    },
    `${student.id}:${reloadSeq}`
  )

  const isDirty =
    values.name !== baseline.name ||
    values.dateOfBirth !== baseline.dateOfBirth ||
    values.gender !== baseline.gender ||
    values.registrationDate !== baseline.registrationDate ||
    values.registrationSource !== baseline.registrationSource ||
    values.registrationSourceOther !== baseline.registrationSourceOther

  function validateField(field: keyof typeof values, nextVal: string): string | null {
    if (field === 'name') {
      const res = studentNameSchema.safeParse(nextVal)
      return res.success ? null : (res.error.issues[0]?.message ?? 'Full Name is required')
    }
    if (field === 'dateOfBirth') {
      const res = optionalDobStringSchema.safeParse(nextVal)
      return res.success ? null : (res.error.issues[0]?.message ?? 'Invalid date of birth')
    }
    if (field === 'registrationDate') {
      if (!nextVal.trim()) return 'Registration date is required'
      try {
        parseCalendarDate(nextVal)
        return null
      } catch (err) {
        return err instanceof Error ? err.message : 'Invalid registration date'
      }
    }
    if (field === 'registrationSourceOther') {
      if (values.registrationSource === 'OTHER' && !nextVal.trim()) {
        return 'Please specify registration source details when Other is selected'
      }
      return null
    }
    return null
  }

  function handleBlur(field: keyof typeof values, nextVal: string) {
    const msg = validateField(field, nextVal)
    setErrors((prev) => {
      const next = { ...prev }
      if (msg) next[field] = msg
      else delete next[field]
      return next
    })
  }

  async function handleSubmit() {
    const nextErrors: Record<string, string> = {}
    for (const key of ['name', 'dateOfBirth', 'registrationDate', 'registrationSourceOther'] as const) {
      const msg = validateField(key, values[key])
      if (msg) nextErrors[key] = msg
    }
    if (Object.keys(nextErrors).length > 0) {
      setErrors(nextErrors)
      return
    }

    setIsSaving(true)
    setFormError(null)
    setIsConflict(false)

    const result = await mutateStudentEndpoint<StudentProfileDetail>(
      `/api/students/${encodeURIComponent(student.id)}`,
      'PATCH',
      {
        expectedUpdatedAt: toIsoTimestamp(student.updatedAt),
        name: values.name.trim(),
        dateOfBirth: values.dateOfBirth.trim() || null,
        gender: values.gender || null,
        registrationDate: values.registrationDate.trim(),
        registrationSource: values.registrationSource || null,
        registrationSourceOther:
          values.registrationSource === 'OTHER'
            ? values.registrationSourceOther.trim() || null
            : null,
      }
    )

    setIsSaving(false)
    if (!result.ok) {
      setErrors((prev) => ({ ...prev, ...extractFieldErrors(result) }))
      setFormError(result.error || 'Could not update personal information.')
      setIsConflict(Boolean(result.isConflict))
      return
    }

    onOpenChange(false)
    onSaved('Personal information updated', result.data)
  }

  return (
    <StudentSectionDrawer
      open={open}
      onOpenChange={onOpenChange}
      title="Edit Personal Information"
      description="Student ID stays locked during standard profile edits."
      isDirty={isDirty}
      isSaving={isSaving}
      formError={formError}
      isConflict={isConflict}
      onReloadLatest={() => void handleReloadLatest()}
      onSubmit={handleSubmit}
    >
      <div className="space-y-4">
        <div className="space-y-1">
          <span className="block text-[12px] font-medium text-[#64615D] dark:text-muted-foreground">
            Student ID (Locked)
          </span>
          <p className="font-mono tabular-nums text-[14px] text-[#09090B] dark:text-foreground">
            {student.code}
          </p>
        </div>

        <FieldWrapper id="edit-personal-name" label="Full Name" required error={errors.name}>
          <OutlinedInput
            id="edit-personal-name"
            name="name"
            value={values.name}
            hasError={Boolean(errors.name)}
            onChange={(e) => {
              setValues((prev) => ({ ...prev, name: e.target.value }))
              setErrors((prev) => {
                const next = { ...prev }
                delete next.name
                return next
              })
            }}
            onBlur={(e) => handleBlur('name', e.target.value)}
          />
        </FieldWrapper>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <FieldWrapper
            id="edit-personal-dob"
            label="Date of Birth"
            error={errors.dateOfBirth}
          >
            <OutlinedInput
              id="edit-personal-dob"
              name="dateOfBirth"
              type="date"
              max={today}
              value={values.dateOfBirth}
              hasError={Boolean(errors.dateOfBirth)}
              onChange={(e) => {
                setValues((prev) => ({ ...prev, dateOfBirth: e.target.value }))
                setErrors((prev) => {
                  const next = { ...prev }
                  delete next.dateOfBirth
                  return next
                })
              }}
              onBlur={(e) => handleBlur('dateOfBirth', e.target.value)}
            />
          </FieldWrapper>

          <FieldWrapper id="edit-personal-gender" label="Gender" error={errors.gender}>
            <Select
              value={values.gender || NONE_VALUE}
              onValueChange={(val) =>
                setValues((prev) => ({ ...prev, gender: val === NONE_VALUE ? '' : val }))
              }
            >
              <SelectTrigger id="edit-personal-gender" className={REG_SELECT_TRIGGER_CLASS}>
                <SelectValue placeholder="Select gender" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={NONE_VALUE}>Not specified</SelectItem>
                {STUDENT_GENDERS.map((g) => (
                  <SelectItem key={g} value={g}>
                    {GENDER_LABELS[g]}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </FieldWrapper>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <FieldWrapper
            id="edit-personal-reg-date"
            label="Registration Date"
            required
            error={errors.registrationDate}
          >
            <OutlinedInput
              id="edit-personal-reg-date"
              name="registrationDate"
              type="date"
              value={values.registrationDate}
              hasError={Boolean(errors.registrationDate)}
              onChange={(e) => {
                setValues((prev) => ({ ...prev, registrationDate: e.target.value }))
                setErrors((prev) => {
                  const next = { ...prev }
                  delete next.registrationDate
                  return next
                })
              }}
              onBlur={(e) => handleBlur('registrationDate', e.target.value)}
            />
          </FieldWrapper>

          <FieldWrapper
            id="edit-personal-reg-source"
            label="Registration Source"
            error={errors.registrationSource}
          >
            <Select
              value={values.registrationSource || NONE_VALUE}
              onValueChange={(val) => {
                const nextSource = val === NONE_VALUE ? '' : val
                setValues((prev) => ({
                  ...prev,
                  registrationSource: nextSource,
                  registrationSourceOther:
                    nextSource === 'OTHER' ? prev.registrationSourceOther : '',
                }))
                setErrors((prev) => {
                  const next = { ...prev }
                  delete next.registrationSourceOther
                  return next
                })
              }}
            >
              <SelectTrigger id="edit-personal-reg-source" className={REG_SELECT_TRIGGER_CLASS}>
                <SelectValue placeholder="Select source" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={NONE_VALUE}>Not specified</SelectItem>
                {STUDENT_REGISTRATION_SOURCES.map((src) => (
                  <SelectItem key={src} value={src}>
                    {REGISTRATION_SOURCE_LABELS[src]}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </FieldWrapper>
        </div>

        {values.registrationSource === 'OTHER' && (
          <FieldWrapper
            id="edit-personal-reg-source-other"
            label="Registration Source Details"
            required
            error={errors.registrationSourceOther}
          >
            <OutlinedInput
              id="edit-personal-reg-source-other"
              name="registrationSourceOther"
              placeholder="Specify registration source"
              value={values.registrationSourceOther}
              hasError={Boolean(errors.registrationSourceOther)}
              onChange={(e) => {
                setValues((prev) => ({ ...prev, registrationSourceOther: e.target.value }))
                setErrors((prev) => {
                  const next = { ...prev }
                  delete next.registrationSourceOther
                  return next
                })
              }}
              onBlur={(e) => handleBlur('registrationSourceOther', e.target.value)}
            />
          </FieldWrapper>
        )}
      </div>
    </StudentSectionDrawer>
  )
}

export function ContactDetailsDrawer({
  open,
  onOpenChange,
  student,
  onSaved,
  onReloadLatest,
}: DrawerCommonProps) {
  const [baseline, setBaseline] = useState(() => ({
    phone: student.phone ?? '',
    alternatePhone: student.alternatePhone ?? '',
    email: student.email ?? '',
  }))
  const [values, setValues] = useState(baseline)
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [formError, setFormError] = useState<string | null>(null)
  const [isConflict, setIsConflict] = useState(false)
  const [isSaving, setIsSaving] = useState(false)
  const { reloadSeq, handleReloadLatest } = useDrawerReloadLatest(onReloadLatest, setFormError)

  useRunOnDrawerOpen(
    open,
    () => {
      const next = {
        phone: student.phone ?? '',
        alternatePhone: student.alternatePhone ?? '',
        email: student.email ?? '',
      }
      setBaseline(next)
      setValues(next)
      setErrors({})
      setFormError(null)
      setIsConflict(false)
    },
    `${student.id}:${reloadSeq}`
  )

  const isDirty =
    values.phone !== baseline.phone ||
    values.alternatePhone !== baseline.alternatePhone ||
    values.email !== baseline.email

  function validateField(field: keyof typeof values, nextVal: string): string | null {
    if (field === 'phone') {
      const res = requiredPhoneSchema.safeParse(nextVal)
      return res.success
        ? null
        : (res.error.issues[0]?.message ?? 'Primary mobile number is required')
    }
    if (field === 'alternatePhone') {
      const res = optionalPhoneSchema.safeParse(nextVal)
      return res.success ? null : (res.error.issues[0]?.message ?? 'Invalid phone number')
    }
    if (field === 'email') {
      const res = optionalStudentEmailSchema.safeParse(nextVal)
      return res.success ? null : (res.error.issues[0]?.message ?? 'Enter a valid email address.')
    }
    return null
  }

  function handleBlur(field: keyof typeof values, nextVal: string) {
    const msg = validateField(field, nextVal)
    setErrors((prev) => {
      const next = { ...prev }
      if (msg) next[field] = msg
      else delete next[field]
      return next
    })
  }

  async function handleSubmit() {
    const nextErrors: Record<string, string> = {}
    for (const key of ['phone', 'alternatePhone', 'email'] as const) {
      const msg = validateField(key, values[key])
      if (msg) nextErrors[key] = msg
    }
    if (Object.keys(nextErrors).length > 0) {
      setErrors(nextErrors)
      return
    }

    setIsSaving(true)
    setFormError(null)
    setIsConflict(false)

    const result = await mutateStudentEndpoint<StudentProfileDetail>(
      `/api/students/${encodeURIComponent(student.id)}`,
      'PATCH',
      {
        expectedUpdatedAt: toIsoTimestamp(student.updatedAt),
        phone: values.phone.trim(),
        alternatePhone: values.alternatePhone.trim() || null,
        email: values.email.trim() || null,
      }
    )

    setIsSaving(false)
    if (!result.ok) {
      setErrors((prev) => ({ ...prev, ...extractFieldErrors(result) }))
      setFormError(result.error || 'Could not update contact details.')
      setIsConflict(Boolean(result.isConflict))
      return
    }

    onOpenChange(false)
    onSaved('Contact details updated', result.data)
  }

  return (
    <StudentSectionDrawer
      open={open}
      onOpenChange={onOpenChange}
      title="Edit Contact Details"
      description="Leading zeros are preserved. Leave optional fields blank to clear them."
      isDirty={isDirty}
      isSaving={isSaving}
      formError={formError}
      isConflict={isConflict}
      onReloadLatest={() => void handleReloadLatest()}
      onSubmit={handleSubmit}
    >
      <div className="space-y-4">
        <FieldWrapper
          id="edit-contact-phone"
          label="Primary Mobile Number"
          required
          error={errors.phone}
        >
          <OutlinedInput
            id="edit-contact-phone"
            name="phone"
            type="tel"
            inputMode="tel"
            value={values.phone}
            hasError={Boolean(errors.phone)}
            onChange={(e) => {
              setValues((prev) => ({ ...prev, phone: e.target.value }))
              setErrors((prev) => {
                const next = { ...prev }
                delete next.phone
                return next
              })
            }}
            onBlur={(e) => handleBlur('phone', e.target.value)}
          />
        </FieldWrapper>

        <FieldWrapper
          id="edit-contact-alt-phone"
          label="Alternate Mobile Number"
          error={errors.alternatePhone}
        >
          <OutlinedInput
            id="edit-contact-alt-phone"
            name="alternatePhone"
            type="tel"
            inputMode="tel"
            placeholder="Optional secondary number"
            value={values.alternatePhone}
            hasError={Boolean(errors.alternatePhone)}
            onChange={(e) => {
              setValues((prev) => ({ ...prev, alternatePhone: e.target.value }))
              setErrors((prev) => {
                const next = { ...prev }
                delete next.alternatePhone
                return next
              })
            }}
            onBlur={(e) => handleBlur('alternatePhone', e.target.value)}
          />
        </FieldWrapper>

        <FieldWrapper
          id="edit-contact-email"
          label="Email Address"
          error={errors.email}
        >
          <OutlinedInput
            id="edit-contact-email"
            name="email"
            type="email"
            inputMode="email"
            placeholder="Optional email address"
            value={values.email}
            hasError={Boolean(errors.email)}
            onChange={(e) => {
              setValues((prev) => ({ ...prev, email: e.target.value }))
              setErrors((prev) => {
                const next = { ...prev }
                delete next.email
                return next
              })
            }}
            onBlur={(e) => handleBlur('email', e.target.value)}
          />
        </FieldWrapper>
      </div>
    </StudentSectionDrawer>
  )
}

export function AddressDrawer({
  open,
  onOpenChange,
  student,
  onSaved,
  onReloadLatest,
}: DrawerCommonProps) {
  const [baseline, setBaseline] = useState(() => ({
    addressLine1: student.addressLine1 ?? '',
    addressLine2: student.addressLine2 ?? '',
    city: student.city ?? '',
    district: student.district ?? '',
    state: student.state ?? '',
    postalCode: student.postalCode ?? '',
    country: student.country ?? '',
  }))
  const [values, setValues] = useState(baseline)
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [formError, setFormError] = useState<string | null>(null)
  const [isConflict, setIsConflict] = useState(false)
  const [isSaving, setIsSaving] = useState(false)
  const { reloadSeq, handleReloadLatest } = useDrawerReloadLatest(onReloadLatest, setFormError)

  useRunOnDrawerOpen(
    open,
    () => {
      const next = {
        addressLine1: student.addressLine1 ?? '',
        addressLine2: student.addressLine2 ?? '',
        city: student.city ?? '',
        district: student.district ?? '',
        state: student.state ?? '',
        postalCode: student.postalCode ?? '',
        country: student.country ?? '',
      }
      setBaseline(next)
      setValues(next)
      setErrors({})
      setFormError(null)
      setIsConflict(false)
    },
    `${student.id}:${reloadSeq}`
  )

  const isDirty =
    values.addressLine1 !== baseline.addressLine1 ||
    values.addressLine2 !== baseline.addressLine2 ||
    values.city !== baseline.city ||
    values.district !== baseline.district ||
    values.state !== baseline.state ||
    values.postalCode !== baseline.postalCode ||
    values.country !== baseline.country

  function validatePostal(val: string): string | null {
    const res = optionalPostalCodeSchema.safeParse(val)
    return res.success ? null : (res.error.issues[0]?.message ?? 'Invalid postal code')
  }

  async function handleSubmit() {
    const postalErr = validatePostal(values.postalCode)
    if (postalErr) {
      setErrors({ postalCode: postalErr })
      return
    }

    setIsSaving(true)
    setFormError(null)
    setIsConflict(false)

    const result = await mutateStudentEndpoint<StudentProfileDetail>(
      `/api/students/${encodeURIComponent(student.id)}`,
      'PATCH',
      {
        expectedUpdatedAt: toIsoTimestamp(student.updatedAt),
        addressLine1: values.addressLine1.trim() || null,
        addressLine2: values.addressLine2.trim() || null,
        city: values.city.trim() || null,
        district: values.district.trim() || null,
        state: values.state.trim() || null,
        postalCode: values.postalCode.trim() || null,
        country: values.country.trim() || null,
      }
    )

    setIsSaving(false)
    if (!result.ok) {
      setErrors((prev) => ({ ...prev, ...extractFieldErrors(result) }))
      setFormError(result.error || 'Could not update address details.')
      setIsConflict(Boolean(result.isConflict))
      return
    }

    onOpenChange(false)
    onSaved('Address updated', result.data)
  }

  return (
    <StudentSectionDrawer
      open={open}
      onOpenChange={onOpenChange}
      title="Edit Address"
      description="Clear any optional field to remove it from the profile."
      isDirty={isDirty}
      isSaving={isSaving}
      formError={formError}
      isConflict={isConflict}
      onReloadLatest={() => void handleReloadLatest()}
      onSubmit={handleSubmit}
    >
      <div className="space-y-4">
        <FieldWrapper
          id="edit-address-line1"
          label="Address Line 1"
          error={errors.addressLine1}
        >
          <OutlinedInput
            id="edit-address-line1"
            name="addressLine1"
            value={values.addressLine1}
            hasError={Boolean(errors.addressLine1)}
            onChange={(e) => setValues((p) => ({ ...p, addressLine1: e.target.value }))}
          />
        </FieldWrapper>

        <FieldWrapper
          id="edit-address-line2"
          label="Address Line 2"
          error={errors.addressLine2}
        >
          <OutlinedInput
            id="edit-address-line2"
            name="addressLine2"
            value={values.addressLine2}
            hasError={Boolean(errors.addressLine2)}
            onChange={(e) => setValues((p) => ({ ...p, addressLine2: e.target.value }))}
          />
        </FieldWrapper>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <FieldWrapper id="edit-address-city" label="City" error={errors.city}>
            <OutlinedInput
              id="edit-address-city"
              name="city"
              value={values.city}
              hasError={Boolean(errors.city)}
              onChange={(e) => setValues((p) => ({ ...p, city: e.target.value }))}
            />
          </FieldWrapper>

          <FieldWrapper
            id="edit-address-district"
            label="District"
            error={errors.district}
          >
            <OutlinedInput
              id="edit-address-district"
              name="district"
              value={values.district}
              hasError={Boolean(errors.district)}
              onChange={(e) => setValues((p) => ({ ...p, district: e.target.value }))}
            />
          </FieldWrapper>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <FieldWrapper id="edit-address-state" label="State" error={errors.state}>
            <OutlinedInput
              id="edit-address-state"
              name="state"
              value={values.state}
              hasError={Boolean(errors.state)}
              onChange={(e) => setValues((p) => ({ ...p, state: e.target.value }))}
            />
          </FieldWrapper>

          <FieldWrapper
            id="edit-address-postal"
            label="Postal Code"
            error={errors.postalCode}
          >
            <OutlinedInput
              id="edit-address-postal"
              name="postalCode"
              value={values.postalCode}
              hasError={Boolean(errors.postalCode)}
              onChange={(e) => {
                setValues((p) => ({ ...p, postalCode: e.target.value }))
                setErrors((prev) => {
                  const next = { ...prev }
                  delete next.postalCode
                  return next
                })
              }}
              onBlur={(e) => {
                const msg = validatePostal(e.target.value)
                setErrors((prev) => {
                  const next = { ...prev }
                  if (msg) next.postalCode = msg
                  else delete next.postalCode
                  return next
                })
              }}
            />
          </FieldWrapper>
        </div>

        <FieldWrapper id="edit-address-country" label="Country" error={errors.country}>
          <OutlinedInput
            id="edit-address-country"
            name="country"
            value={values.country}
            hasError={Boolean(errors.country)}
            onChange={(e) => setValues((p) => ({ ...p, country: e.target.value }))}
          />
        </FieldWrapper>
      </div>
    </StudentSectionDrawer>
  )
}

export function EmergencyContactDrawer({
  open,
  onOpenChange,
  student,
  onSaved,
  onReloadLatest,
}: DrawerCommonProps) {
  const [baseline, setBaseline] = useState(() => ({
    emergencyContactName: student.emergencyContactName ?? '',
    emergencyContactRelation: student.emergencyContactRelation ?? '',
    emergencyContactPhone: student.emergencyContactPhone ?? '',
  }))
  const [values, setValues] = useState(baseline)
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [formError, setFormError] = useState<string | null>(null)
  const [isConflict, setIsConflict] = useState(false)
  const [isSaving, setIsSaving] = useState(false)
  const { reloadSeq, handleReloadLatest } = useDrawerReloadLatest(onReloadLatest, setFormError)

  useRunOnDrawerOpen(
    open,
    () => {
      const next = {
        emergencyContactName: student.emergencyContactName ?? '',
        emergencyContactRelation: student.emergencyContactRelation ?? '',
        emergencyContactPhone: student.emergencyContactPhone ?? '',
      }
      setBaseline(next)
      setValues(next)
      setErrors({})
      setFormError(null)
      setIsConflict(false)
    },
    `${student.id}:${reloadSeq}`
  )

  const isDirty =
    values.emergencyContactName !== baseline.emergencyContactName ||
    values.emergencyContactRelation !== baseline.emergencyContactRelation ||
    values.emergencyContactPhone !== baseline.emergencyContactPhone

  function validatePhone(val: string): string | null {
    const res = optionalPhoneSchema.safeParse(val)
    return res.success ? null : (res.error.issues[0]?.message ?? 'Invalid phone number')
  }

  async function handleSubmit() {
    const phoneErr = validatePhone(values.emergencyContactPhone)
    if (phoneErr) {
      setErrors({ emergencyContactPhone: phoneErr })
      return
    }

    setIsSaving(true)
    setFormError(null)
    setIsConflict(false)

    const result = await mutateStudentEndpoint<StudentProfileDetail>(
      `/api/students/${encodeURIComponent(student.id)}`,
      'PATCH',
      {
        expectedUpdatedAt: toIsoTimestamp(student.updatedAt),
        emergencyContactName: values.emergencyContactName.trim() || null,
        emergencyContactRelation: values.emergencyContactRelation.trim() || null,
        emergencyContactPhone: values.emergencyContactPhone.trim() || null,
      }
    )

    setIsSaving(false)
    if (!result.ok) {
      setErrors((prev) => ({ ...prev, ...extractFieldErrors(result) }))
      setFormError(result.error || 'Could not update emergency contact.')
      setIsConflict(Boolean(result.isConflict))
      return
    }

    onOpenChange(false)
    onSaved('Emergency contact updated', result.data)
  }

  return (
    <StudentSectionDrawer
      open={open}
      onOpenChange={onOpenChange}
      title="Edit Emergency Contact"
      description="Clear fields intentionally to remove emergency contact details."
      isDirty={isDirty}
      isSaving={isSaving}
      formError={formError}
      isConflict={isConflict}
      onReloadLatest={() => void handleReloadLatest()}
      onSubmit={handleSubmit}
    >
      <div className="space-y-4">
        <FieldWrapper
          id="edit-emergency-name"
          label="Contact Name"
          error={errors.emergencyContactName}
        >
          <OutlinedInput
            id="edit-emergency-name"
            name="emergencyContactName"
            value={values.emergencyContactName}
            hasError={Boolean(errors.emergencyContactName)}
            onChange={(e) =>
              setValues((p) => ({ ...p, emergencyContactName: e.target.value }))
            }
          />
        </FieldWrapper>

        <FieldWrapper
          id="edit-emergency-relation"
          label="Relationship"
          error={errors.emergencyContactRelation}
        >
          <OutlinedInput
            id="edit-emergency-relation"
            name="emergencyContactRelation"
            placeholder="e.g. Parent, Guardian"
            value={values.emergencyContactRelation}
            hasError={Boolean(errors.emergencyContactRelation)}
            onChange={(e) =>
              setValues((p) => ({ ...p, emergencyContactRelation: e.target.value }))
            }
          />
        </FieldWrapper>

        <FieldWrapper
          id="edit-emergency-phone"
          label="Mobile Number"
          error={errors.emergencyContactPhone}
        >
          <OutlinedInput
            id="edit-emergency-phone"
            name="emergencyContactPhone"
            type="tel"
            inputMode="tel"
            value={values.emergencyContactPhone}
            hasError={Boolean(errors.emergencyContactPhone)}
            onChange={(e) => {
              setValues((p) => ({ ...p, emergencyContactPhone: e.target.value }))
              setErrors((prev) => {
                const next = { ...prev }
                delete next.emergencyContactPhone
                return next
              })
            }}
            onBlur={(e) => {
              const msg = validatePhone(e.target.value)
              setErrors((prev) => {
                const next = { ...prev }
                if (msg) next.emergencyContactPhone = msg
                else delete next.emergencyContactPhone
                return next
              })
            }}
          />
        </FieldWrapper>
      </div>
    </StudentSectionDrawer>
  )
}

export function CorrectStudentIdDrawer({
  open,
  onOpenChange,
  student,
  onSaved,
  onReloadLatest,
}: DrawerCommonProps) {
  const [newCode, setNewCode] = useState('')
  const [reason, setReason] = useState('')
  const [confirmed, setConfirmed] = useState(false)
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [formError, setFormError] = useState<string | null>(null)
  const [isSaving, setIsSaving] = useState(false)
  const { reloadSeq, handleReloadLatest } = useDrawerReloadLatest(onReloadLatest, setFormError)

  useRunOnDrawerOpen(
    open,
    () => {
      setNewCode('')
      setReason('')
      setConfirmed(false)
      setErrors({})
      setFormError(null)
    },
    `${student.id}:${reloadSeq}`
  )

  const isDirty = newCode !== '' || reason !== '' || confirmed

  async function handleSubmit() {
    const nextErrors: Record<string, string> = {}
    const codeCheck = studentCodeSchema.safeParse(newCode)
    if (!codeCheck.success) {
      nextErrors.newCode = codeCheck.error.issues[0]?.message ?? 'New Student ID is required'
    } else if (codeCheck.data === student.code) {
      nextErrors.newCode = 'New Student ID must differ from the current Student ID'
    }

    const payloadCheck = studentIdCorrectionSchema.safeParse({
      newCode,
      reason,
    })
    if (!payloadCheck.success) {
      for (const issue of payloadCheck.error.issues) {
        const key = String(issue.path[0] ?? 'newCode')
        if (!nextErrors[key]) nextErrors[key] = issue.message
      }
    }

    if (!confirmed) {
      nextErrors.confirmed = 'Please confirm that you want to update the Student ID'
    }

    if (Object.keys(nextErrors).length > 0) {
      setErrors(nextErrors)
      return
    }

    setIsSaving(true)
    setFormError(null)

    const result = await mutateStudentEndpoint(
      `/api/students/${encodeURIComponent(student.id)}/correct-id`,
      'POST',
      {
        newCode: newCode.trim(),
        reason: reason.trim(),
      }
    )

    setIsSaving(false)
    if (!result.ok) {
      setErrors((prev) => ({ ...prev, ...extractFieldErrors(result) }))
      setFormError(result.error || 'Could not correct Student ID.')
      return
    }

    onOpenChange(false)
    onSaved('Student ID corrected')
  }

  return (
    <StudentSectionDrawer
      open={open}
      onOpenChange={onOpenChange}
      title="Correct Student ID"
      description="Super Admin action. Keeps all enrollments, fees, assessments, and documents linked."
      isDirty={isDirty}
      isSaving={isSaving}
      saveLabel="Confirm ID Correction"
      formError={formError}
      onReloadLatest={() => void handleReloadLatest()}
      onSubmit={handleSubmit}
    >
      <div className="space-y-4">
        <div className="space-y-1">
          <span className="block text-[12px] font-medium text-[#64615D] dark:text-muted-foreground">
            Current Student ID
          </span>
          <p className="font-mono tabular-nums text-[14px] font-medium text-[#09090B] dark:text-foreground">
            {student.code}
          </p>
        </div>

        <FieldWrapper
          id="correct-id-new-code"
          label="New Student ID"
          required
          hint="Leading zeros are preserved."
          error={errors.newCode}
        >
          <OutlinedInput
            id="correct-id-new-code"
            name="newCode"
            placeholder="Enter corrected Student ID"
            value={newCode}
            hasError={Boolean(errors.newCode)}
            onChange={(e) => {
              setNewCode(e.target.value)
              setErrors((prev) => {
                const next = { ...prev }
                delete next.newCode
                return next
              })
            }}
          />
        </FieldWrapper>

        <FieldWrapper
          id="correct-id-reason"
          label="Correction Reason"
          required
          hint={`Minimum ${STUDENT_ID_CORRECTION_REASON_MIN} characters. Logged to the audit trail.`}
          error={errors.reason}
        >
          <OutlinedTextarea
            id="correct-id-reason"
            name="reason"
            placeholder="Explain why the Student ID is being corrected"
            value={reason}
            hasError={Boolean(errors.reason)}
            onChange={(e) => {
              setReason(e.target.value)
              setErrors((prev) => {
                const next = { ...prev }
                delete next.reason
                return next
              })
            }}
          />
        </FieldWrapper>

        <div className="space-y-1.5 pt-1">
          <div className="flex items-start gap-2.5">
            <Checkbox
              id="correct-id-confirm"
              checked={confirmed}
              onCheckedChange={(checked) => {
                setConfirmed(checked === true)
                setErrors((prev) => {
                  const next = { ...prev }
                  delete next.confirmed
                  return next
                })
              }}
              className="mt-0.5"
            />
            <label
              htmlFor="correct-id-confirm"
              className="text-[13px] leading-snug text-[#09090B] dark:text-foreground cursor-pointer"
            >
              I confirm this Student ID change should be applied and recorded in the audit log.
            </label>
          </div>
          {errors.confirmed && (
            <p role="alert" className="text-[13px] text-[#B91C1C] dark:text-destructive">
              {errors.confirmed}
            </p>
          )}
        </div>
      </div>
    </StudentSectionDrawer>
  )
}
