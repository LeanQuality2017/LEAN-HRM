'use client'

import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import {
  STUDENT_GENDERS,
  STUDENT_REGISTRATION_SOURCES,
  todayISO,
  type StudentGender,
  type StudentRegistrationSource,
} from '@/lib/constants'
import {
  optionalDobStringSchema,
  requiredPhoneSchema,
  studentCodeSchema,
  studentNameSchema,
} from '@/lib/institute/student-validation'
import {
  GENDER_LABELS,
  REGISTRATION_SOURCE_LABELS,
  type FieldErrorMap,
  type InstituteCompanyOption,
  type StudentRegistrationFormState,
} from '../registration-types'
import {
  FieldWrapper,
  OutlinedInput,
  OutlinedTextarea,
  REG_SELECT_TRIGGER_CLASS,
  SectionHeading,
} from '../form-primitives'

const NONE_VALUE = '__none__'

export function PersonalDetailsStep({
  formState,
  companies,
  draftPersisted,
  fieldErrors,
  onChange,
  onBlurFieldError,
}: {
  formState: StudentRegistrationFormState
  companies: ReadonlyArray<InstituteCompanyOption>
  draftPersisted: boolean
  fieldErrors: FieldErrorMap
  onChange: (
    patch: Partial<StudentRegistrationFormState>,
    clearErrors?: string[]
  ) => void
  onBlurFieldError: (field: string, message: string | null) => void
}) {
  const showCompanySelect = companies.length > 1 && !draftPersisted
  const today = todayISO()

  function validateCodeOnBlur(value: string) {
    const res = studentCodeSchema.safeParse(value)
    onBlurFieldError('code', res.success ? null : (res.error.issues[0]?.message ?? 'Student ID is required'))
  }

  function validateNameOnBlur(value: string) {
    const res = studentNameSchema.safeParse(value)
    onBlurFieldError('name', res.success ? null : (res.error.issues[0]?.message ?? 'Full Name is required'))
  }

  function validatePhoneOnBlur(value: string) {
    const res = requiredPhoneSchema.safeParse(value)
    onBlurFieldError('phone', res.success ? null : (res.error.issues[0]?.message ?? 'Primary mobile number is required'))
  }

  function validateDobOnBlur(value: string) {
    const res = optionalDobStringSchema.safeParse(value)
    onBlurFieldError('dateOfBirth', res.success ? null : (res.error.issues[0]?.message ?? 'Invalid date of birth'))
  }

  function validateOtherSourceOnBlur(value: string) {
    if (formState.registrationSource === 'OTHER' && !value.trim()) {
      onBlurFieldError(
        'registrationSourceOther',
        'Please specify registration source details when Other is selected'
      )
    } else {
      onBlurFieldError('registrationSourceOther', null)
    }
  }

  return (
    <div className="space-y-6">
      <SectionHeading title="Personal Details" />

      <div className="grid grid-cols-1 md:grid-cols-2 gap-x-6 gap-y-5">
        {showCompanySelect && (
          <FieldWrapper
            id="reg-companyId"
            label="Institute"
            required
            error={fieldErrors.companyId}
            className="md:col-span-2"
          >
            <Select
              value={formState.companyId || undefined}
              onValueChange={(value) => onChange({ companyId: value }, ['companyId'])}
            >
              <SelectTrigger id="reg-companyId" className={REG_SELECT_TRIGGER_CLASS}>
                <SelectValue placeholder="Select institute" />
              </SelectTrigger>
              <SelectContent>
                {companies.map((c) => (
                  <SelectItem key={c.id} value={c.id}>
                    {c.code} - {c.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </FieldWrapper>
        )}

        <FieldWrapper
          id="reg-code"
          label="Manual Student ID"
          required
          hint="Preserves leading zeros (e.g. 00125 or YBW-2026-01)"
          error={fieldErrors.code}
        >
          <OutlinedInput
            id="reg-code"
            name="code"
            type="text"
            inputMode="text"
            autoComplete="off"
            data-field="code"
            placeholder="e.g. 00125"
            value={formState.code}
            hasError={Boolean(fieldErrors.code)}
            hintId="reg-code-hint"
            className="font-mono"
            onChange={(e) => onChange({ code: e.target.value }, ['code'])}
            onBlur={(e) => validateCodeOnBlur(e.target.value)}
          />
        </FieldWrapper>

        <FieldWrapper
          id="reg-name"
          label="Full Name"
          required
          error={fieldErrors.name}
        >
          <OutlinedInput
            id="reg-name"
            name="name"
            type="text"
            autoComplete="name"
            data-field="name"
            placeholder="e.g. Aarav Sharma"
            value={formState.name}
            hasError={Boolean(fieldErrors.name)}
            onChange={(e) => onChange({ name: e.target.value }, ['name'])}
            onBlur={(e) => validateNameOnBlur(e.target.value)}
          />
        </FieldWrapper>

        <FieldWrapper
          id="reg-phone"
          label="Primary Mobile Number"
          required
          hint="7 to 15 digits, optional leading +"
          error={fieldErrors.phone}
        >
          <OutlinedInput
            id="reg-phone"
            name="phone"
            type="tel"
            inputMode="tel"
            autoComplete="tel"
            data-field="phone"
            placeholder="e.g. +91 9876543210"
            value={formState.phone}
            hasError={Boolean(fieldErrors.phone)}
            hintId="reg-phone-hint"
            onChange={(e) => onChange({ phone: e.target.value }, ['phone'])}
            onBlur={(e) => validatePhoneOnBlur(e.target.value)}
          />
        </FieldWrapper>

        <FieldWrapper
          id="reg-gender"
          label="Gender"
          error={fieldErrors.gender}
        >
          <Select
            value={formState.gender || NONE_VALUE}
            onValueChange={(value) =>
              onChange(
                { gender: value === NONE_VALUE ? '' : (value as StudentGender) },
                ['gender']
              )
            }
          >
            <SelectTrigger
              id="reg-gender"
              aria-invalid={Boolean(fieldErrors.gender)}
              className={REG_SELECT_TRIGGER_CLASS}
            >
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

        <FieldWrapper
          id="reg-dateOfBirth"
          label="Date of Birth"
          error={fieldErrors.dateOfBirth}
        >
          <OutlinedInput
            id="reg-dateOfBirth"
            name="dateOfBirth"
            type="date"
            max={today}
            autoComplete="bday"
            data-field="dateOfBirth"
            value={formState.dateOfBirth}
            hasError={Boolean(fieldErrors.dateOfBirth)}
            onChange={(e) => onChange({ dateOfBirth: e.target.value }, ['dateOfBirth'])}
            onBlur={(e) => validateDobOnBlur(e.target.value)}
          />
        </FieldWrapper>

        <FieldWrapper
          id="reg-registrationDate"
          label="Registration Date"
          error={fieldErrors.registrationDate}
        >
          <OutlinedInput
            id="reg-registrationDate"
            name="registrationDate"
            type="date"
            data-field="registrationDate"
            value={formState.registrationDate}
            hasError={Boolean(fieldErrors.registrationDate)}
            onChange={(e) => onChange({ registrationDate: e.target.value }, ['registrationDate'])}
          />
        </FieldWrapper>

        <FieldWrapper
          id="reg-registrationSource"
          label="Registration Source"
          error={fieldErrors.registrationSource}
        >
          <Select
            value={formState.registrationSource || NONE_VALUE}
            onValueChange={(value) => {
              const nextSource =
                value === NONE_VALUE ? '' : (value as StudentRegistrationSource)
              onChange(
                {
                  registrationSource: nextSource,
                  ...(nextSource !== 'OTHER' ? { registrationSourceOther: '' } : {}),
                },
                ['registrationSource', 'registrationSourceOther']
              )
            }}
          >
            <SelectTrigger
              id="reg-registrationSource"
              aria-invalid={Boolean(fieldErrors.registrationSource)}
              className={REG_SELECT_TRIGGER_CLASS}
            >
              <SelectValue placeholder="Select source" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={NONE_VALUE}>Not specified</SelectItem>
              {STUDENT_REGISTRATION_SOURCES.map((source) => (
                <SelectItem key={source} value={source}>
                  {REGISTRATION_SOURCE_LABELS[source]}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </FieldWrapper>

        {formState.registrationSource === 'OTHER' && (
          <FieldWrapper
            id="reg-registrationSourceOther"
            label="Registration Source Details"
            required
            error={fieldErrors.registrationSourceOther}
          >
            <OutlinedInput
              id="reg-registrationSourceOther"
              name="registrationSourceOther"
              type="text"
              data-field="registrationSourceOther"
              placeholder="Specify referral partner, event, or channel"
              value={formState.registrationSourceOther}
              hasError={Boolean(fieldErrors.registrationSourceOther)}
              onChange={(e) =>
                onChange({ registrationSourceOther: e.target.value }, [
                  'registrationSourceOther',
                ])
              }
              onBlur={(e) => validateOtherSourceOnBlur(e.target.value)}
            />
          </FieldWrapper>
        )}

        <FieldWrapper
          id="reg-internalRemarks"
          label="Internal Remarks"
          error={fieldErrors.internalRemarks}
          className="md:col-span-2"
        >
          <OutlinedTextarea
            id="reg-internalRemarks"
            name="internalRemarks"
            rows={3}
            data-field="internalRemarks"
            placeholder="Counselor notes or admission context (optional)"
            value={formState.internalRemarks}
            hasError={Boolean(fieldErrors.internalRemarks)}
            onChange={(e) => onChange({ internalRemarks: e.target.value }, ['internalRemarks'])}
          />
        </FieldWrapper>
      </div>
    </div>
  )
}
