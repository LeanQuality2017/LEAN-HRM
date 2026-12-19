'use client'

import {
  optionalPhoneSchema,
  optionalPostalCodeSchema,
  optionalStudentEmailSchema,
} from '@/lib/institute/student-validation'
import type { FieldErrorMap, StudentRegistrationFormState } from '../registration-types'
import { FieldWrapper, OutlinedInput, SectionHeading } from '../form-primitives'

export function ContactAddressStep({
  formState,
  fieldErrors,
  onChange,
  onBlurFieldError,
}: {
  formState: StudentRegistrationFormState
  fieldErrors: FieldErrorMap
  onChange: (
    patch: Partial<StudentRegistrationFormState>,
    clearErrors?: string[]
  ) => void
  onBlurFieldError: (field: string, message: string | null) => void
}) {
  function validatePhoneField(field: 'alternatePhone' | 'emergencyContactPhone', value: string) {
    const res = optionalPhoneSchema.safeParse(value)
    onBlurFieldError(field, res.success ? null : (res.error.issues[0]?.message ?? 'Invalid phone number'))
  }

  function validateEmailOnBlur(value: string) {
    const res = optionalStudentEmailSchema.safeParse(value)
    onBlurFieldError('email', res.success ? null : (res.error.issues[0]?.message ?? 'Enter a valid email address.'))
  }

  function validatePostalOnBlur(value: string) {
    const res = optionalPostalCodeSchema.safeParse(value)
    onBlurFieldError('postalCode', res.success ? null : (res.error.issues[0]?.message ?? 'Invalid postal code'))
  }

  return (
    <div className="space-y-8">
      <div className="space-y-6">
        <SectionHeading title="Contact & Address" />

        <div className="grid grid-cols-1 md:grid-cols-2 gap-x-6 gap-y-5">
          <FieldWrapper
            id="reg-email"
            label="Email Address"
            error={fieldErrors.email}
          >
            <OutlinedInput
              id="reg-email"
              name="email"
              type="email"
              inputMode="email"
              autoComplete="email"
              data-field="email"
              placeholder="e.g. aarav.sharma@example.com"
              value={formState.email}
              hasError={Boolean(fieldErrors.email)}
              onChange={(e) => onChange({ email: e.target.value }, ['email'])}
              onBlur={(e) => validateEmailOnBlur(e.target.value)}
            />
          </FieldWrapper>

          <FieldWrapper
            id="reg-alternatePhone"
            label="Alternate Mobile Number"
            error={fieldErrors.alternatePhone}
          >
            <OutlinedInput
              id="reg-alternatePhone"
              name="alternatePhone"
              type="tel"
              inputMode="tel"
              autoComplete="tel"
              data-field="alternatePhone"
              placeholder="Optional secondary number"
              value={formState.alternatePhone}
              hasError={Boolean(fieldErrors.alternatePhone)}
              onChange={(e) => onChange({ alternatePhone: e.target.value }, ['alternatePhone'])}
              onBlur={(e) => validatePhoneField('alternatePhone', e.target.value)}
            />
          </FieldWrapper>

          <FieldWrapper
            id="reg-addressLine1"
            label="Address Line 1"
            error={fieldErrors.addressLine1}
            className="md:col-span-2"
          >
            <OutlinedInput
              id="reg-addressLine1"
              name="addressLine1"
              type="text"
              autoComplete="address-line1"
              data-field="addressLine1"
              placeholder="House / Flat no., Building, Street"
              value={formState.addressLine1}
              hasError={Boolean(fieldErrors.addressLine1)}
              onChange={(e) => onChange({ addressLine1: e.target.value }, ['addressLine1'])}
            />
          </FieldWrapper>

          <FieldWrapper
            id="reg-addressLine2"
            label="Address Line 2"
            error={fieldErrors.addressLine2}
            className="md:col-span-2"
          >
            <OutlinedInput
              id="reg-addressLine2"
              name="addressLine2"
              type="text"
              autoComplete="address-line2"
              data-field="addressLine2"
              placeholder="Area, Locality, Landmark (optional)"
              value={formState.addressLine2}
              hasError={Boolean(fieldErrors.addressLine2)}
              onChange={(e) => onChange({ addressLine2: e.target.value }, ['addressLine2'])}
            />
          </FieldWrapper>

          <FieldWrapper
            id="reg-city"
            label="City"
            error={fieldErrors.city}
          >
            <OutlinedInput
              id="reg-city"
              name="city"
              type="text"
              autoComplete="address-level2"
              data-field="city"
              placeholder="e.g. Pune"
              value={formState.city}
              hasError={Boolean(fieldErrors.city)}
              onChange={(e) => onChange({ city: e.target.value }, ['city'])}
            />
          </FieldWrapper>

          <FieldWrapper
            id="reg-district"
            label="District"
            error={fieldErrors.district}
          >
            <OutlinedInput
              id="reg-district"
              name="district"
              type="text"
              data-field="district"
              placeholder="e.g. Pune"
              value={formState.district}
              hasError={Boolean(fieldErrors.district)}
              onChange={(e) => onChange({ district: e.target.value }, ['district'])}
            />
          </FieldWrapper>

          <FieldWrapper
            id="reg-state"
            label="State"
            error={fieldErrors.state}
          >
            <OutlinedInput
              id="reg-state"
              name="state"
              type="text"
              autoComplete="address-level1"
              data-field="state"
              placeholder="e.g. Maharashtra"
              value={formState.state}
              hasError={Boolean(fieldErrors.state)}
              onChange={(e) => onChange({ state: e.target.value }, ['state'])}
            />
          </FieldWrapper>

          <FieldWrapper
            id="reg-postalCode"
            label="Postal Code / PIN Code"
            error={fieldErrors.postalCode}
          >
            <OutlinedInput
              id="reg-postalCode"
              name="postalCode"
              type="text"
              inputMode="text"
              autoComplete="postal-code"
              data-field="postalCode"
              placeholder="e.g. 411001"
              value={formState.postalCode}
              hasError={Boolean(fieldErrors.postalCode)}
              onChange={(e) => onChange({ postalCode: e.target.value }, ['postalCode'])}
              onBlur={(e) => validatePostalOnBlur(e.target.value)}
            />
          </FieldWrapper>

          <FieldWrapper
            id="reg-country"
            label="Country"
            error={fieldErrors.country}
          >
            <OutlinedInput
              id="reg-country"
              name="country"
              type="text"
              autoComplete="country-name"
              data-field="country"
              placeholder="e.g. India"
              value={formState.country}
              hasError={Boolean(fieldErrors.country)}
              onChange={(e) => onChange({ country: e.target.value }, ['country'])}
            />
          </FieldWrapper>
        </div>
      </div>

      <div className="space-y-5 pt-2">
        <h3 className="text-[16px] font-semibold text-[#18181B] dark:text-foreground">
          Emergency Contact
        </h3>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-x-6 gap-y-5">
          <FieldWrapper
            id="reg-emergencyContactName"
            label="Contact Name"
            error={fieldErrors.emergencyContactName}
          >
            <OutlinedInput
              id="reg-emergencyContactName"
              name="emergencyContactName"
              type="text"
              data-field="emergencyContactName"
              placeholder="Parent, guardian, or relative"
              value={formState.emergencyContactName}
              hasError={Boolean(fieldErrors.emergencyContactName)}
              onChange={(e) =>
                onChange({ emergencyContactName: e.target.value }, ['emergencyContactName'])
              }
            />
          </FieldWrapper>

          <FieldWrapper
            id="reg-emergencyContactRelation"
            label="Relationship"
            error={fieldErrors.emergencyContactRelation}
          >
            <OutlinedInput
              id="reg-emergencyContactRelation"
              name="emergencyContactRelation"
              type="text"
              data-field="emergencyContactRelation"
              placeholder="e.g. Mother, Father, Spouse"
              value={formState.emergencyContactRelation}
              hasError={Boolean(fieldErrors.emergencyContactRelation)}
              onChange={(e) =>
                onChange({ emergencyContactRelation: e.target.value }, [
                  'emergencyContactRelation',
                ])
              }
            />
          </FieldWrapper>

          <FieldWrapper
            id="reg-emergencyContactPhone"
            label="Mobile Number"
            error={fieldErrors.emergencyContactPhone}
          >
            <OutlinedInput
              id="reg-emergencyContactPhone"
              name="emergencyContactPhone"
              type="tel"
              inputMode="tel"
              data-field="emergencyContactPhone"
              placeholder="e.g. +91 9876543211"
              value={formState.emergencyContactPhone}
              hasError={Boolean(fieldErrors.emergencyContactPhone)}
              onChange={(e) =>
                onChange({ emergencyContactPhone: e.target.value }, ['emergencyContactPhone'])
              }
              onBlur={(e) => validatePhoneField('emergencyContactPhone', e.target.value)}
            />
          </FieldWrapper>
        </div>
      </div>
    </div>
  )
}
