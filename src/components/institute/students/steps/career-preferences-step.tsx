'use client'

import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import {
  STUDENT_AVAILABILITY_STATUSES,
  STUDENT_CTC_FREQUENCIES,
  STUDENT_EXPERIENCE_TYPES,
  type StudentAvailabilityStatus,
  type StudentCtcFrequency,
  type StudentExperienceType,
} from '@/lib/constants'
import { studentCareerPreferenceSchema } from '@/lib/institute/student-validation'
import { cn } from '@/lib/utils'
import {
  AVAILABILITY_LABELS,
  CTC_FREQUENCY_LABELS,
  EXPERIENCE_TYPE_LABELS,
  type CareerPreferenceFormState,
  type FieldErrorMap,
} from '../registration-types'
import {
  FieldWrapper,
  OutlinedInput,
  OutlinedTextarea,
  REG_SELECT_TRIGGER_CLASS,
  SectionHeading,
} from '../form-primitives'
import { MultiValueInput } from '../multi-value-input'

const NONE_VALUE = '__none__'

const ROLE_SUGGESTIONS = [
  'Software Engineer',
  'Full Stack Developer',
  'Frontend Developer',
  'Backend Developer',
  'Data Analyst',
  'QA Engineer',
] as const

const LOCATION_SUGGESTIONS = [
  'Pune',
  'Bengaluru',
  'Hyderabad',
  'Mumbai',
  'Chennai',
  'Remote',
] as const

export function CareerPreferencesStep({
  careerPreference,
  fieldErrors,
  onChangeCareerPreference,
  onBlurFieldError,
}: {
  careerPreference: CareerPreferenceFormState
  fieldErrors: FieldErrorMap
  onChangeCareerPreference: (
    patch: Partial<CareerPreferenceFormState>,
    clearFields?: string[]
  ) => void
  onBlurFieldError: (field: string, message: string | null) => void
}) {
  const isExperienced = careerPreference.experienceType === 'EXPERIENCED'

  function getErr(subField: string): string | undefined {
    return fieldErrors[`careerPreference.${subField}`]
  }

  function validateSubFieldOnBlur(subField: keyof CareerPreferenceFormState) {
    const cp = careerPreference
    const candidate = {
      experienceType: cp.experienceType,
      totalExperienceYears: isExperienced ? cp.totalExperienceYears.trim() || null : null,
      previousCompany: isExperienced ? cp.previousCompany.trim() || null : null,
      previousDesignation: isExperienced ? cp.previousDesignation.trim() || null : null,
      currentCtcAmount: isExperienced ? cp.currentCtcAmount.trim() || null : null,
      currentCtcFrequency:
        isExperienced && cp.currentCtcAmount.trim() ? cp.currentCtcFrequency : null,
      expectedCtcAmount: cp.expectedCtcAmount.trim() || null,
      expectedCtcFrequency: cp.expectedCtcAmount.trim() ? cp.expectedCtcFrequency : null,
      preferredJobRoles: cp.preferredJobRoles,
      preferredLocations: cp.preferredLocations,
      willingToRelocate:
        cp.willingToRelocate === 'YES'
          ? true
          : cp.willingToRelocate === 'NO'
            ? false
            : null,
      availabilityStatus: cp.availabilityStatus || null,
      noticePeriodDays: cp.noticePeriodDays.trim() ? Number(cp.noticePeriodDays.trim()) : null,
      remarks: cp.remarks.trim() || null,
    }
    const parsed = studentCareerPreferenceSchema.safeParse(candidate)
    if (parsed.success) {
      onBlurFieldError(`careerPreference.${subField}`, null)
      return
    }
    const match = parsed.error.issues.find((issue) => issue.path[0] === subField)
    onBlurFieldError(`careerPreference.${subField}`, match ? match.message : null)
  }

  return (
    <div className="space-y-6">
      <SectionHeading
        title="Career Preferences"
        subtitle="Prior experience, compensation expectations, and job preferences."
      />

      <div className="space-y-2">
        <span className="block text-[14px] font-medium text-[#18181B] dark:text-foreground">
          Candidate Experience Level
        </span>
        <div className="inline-flex rounded-[6px] border border-[#D4D4D8] dark:border-input bg-card p-1 gap-1">
          {STUDENT_EXPERIENCE_TYPES.map((type) => {
            const active = careerPreference.experienceType === type
            return (
              <button
                key={type}
                type="button"
                aria-pressed={active}
                onClick={() =>
                  onChangeCareerPreference(
                    { experienceType: type as StudentExperienceType },
                    [
                      'careerPreference.totalExperienceYears',
                      'careerPreference.previousCompany',
                      'careerPreference.previousDesignation',
                      'careerPreference.currentCtcAmount',
                      'careerPreference.currentCtcFrequency',
                    ]
                  )
                }
                className={cn(
                  'min-h-10 rounded-[4px] px-4 text-[14px] font-medium transition-colors duration-150 motion-reduce:transition-none focus-visible:outline-2 focus-visible:outline-[#B45309]',
                  active
                    ? 'bg-[#18181B] text-white dark:bg-primary dark:text-primary-foreground'
                    : 'text-[#52525B] dark:text-muted-foreground hover:text-[#18181B] dark:hover:text-foreground'
                )}
              >
                {EXPERIENCE_TYPE_LABELS[type]}
              </button>
            )
          })}
        </div>
      </div>

      {isExperienced && (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-x-6 gap-y-5">
          <FieldWrapper
            id="reg-totalExperienceYears"
            label="Total Experience (Years)"
            hint="Up to 1 decimal place (e.g. 2.5)"
            error={getErr('totalExperienceYears')}
          >
            <OutlinedInput
              id="reg-totalExperienceYears"
              type="text"
              inputMode="decimal"
              placeholder="e.g. 2.5"
              value={careerPreference.totalExperienceYears}
              hasError={Boolean(getErr('totalExperienceYears'))}
              onChange={(e) =>
                onChangeCareerPreference(
                  { totalExperienceYears: e.target.value },
                  ['careerPreference.totalExperienceYears']
                )
              }
              onBlur={() => validateSubFieldOnBlur('totalExperienceYears')}
            />
          </FieldWrapper>

          <FieldWrapper
            id="reg-previousCompany"
            label="Previous Company"
            error={getErr('previousCompany')}
          >
            <OutlinedInput
              id="reg-previousCompany"
              type="text"
              placeholder="Most recent employer"
              value={careerPreference.previousCompany}
              hasError={Boolean(getErr('previousCompany'))}
              onChange={(e) =>
                onChangeCareerPreference(
                  { previousCompany: e.target.value },
                  ['careerPreference.previousCompany']
                )
              }
            />
          </FieldWrapper>

          <FieldWrapper
            id="reg-previousDesignation"
            label="Previous Designation"
            error={getErr('previousDesignation')}
          >
            <OutlinedInput
              id="reg-previousDesignation"
              type="text"
              placeholder="e.g. Junior Software Engineer"
              value={careerPreference.previousDesignation}
              hasError={Boolean(getErr('previousDesignation'))}
              onChange={(e) =>
                onChangeCareerPreference(
                  { previousDesignation: e.target.value },
                  ['careerPreference.previousDesignation']
                )
              }
            />
          </FieldWrapper>

          <div className="grid grid-cols-1 sm:grid-cols-[1fr_160px] gap-3">
            <FieldWrapper
              id="reg-currentCtcAmount"
              label="Current CTC (₹)"
              error={getErr('currentCtcAmount')}
            >
              <OutlinedInput
                id="reg-currentCtcAmount"
                type="text"
                inputMode="decimal"
                placeholder={
                  careerPreference.currentCtcFrequency === 'MONTHLY'
                    ? 'e.g. 35000'
                    : 'e.g. 420000'
                }
                value={careerPreference.currentCtcAmount}
                hasError={Boolean(getErr('currentCtcAmount'))}
                onChange={(e) =>
                  onChangeCareerPreference(
                    { currentCtcAmount: e.target.value },
                    ['careerPreference.currentCtcAmount']
                  )
                }
                onBlur={() => validateSubFieldOnBlur('currentCtcAmount')}
              />
            </FieldWrapper>

            <FieldWrapper
              id="reg-currentCtcFrequency"
              label="Current Cycle"
              error={getErr('currentCtcFrequency')}
            >
              <Select
                value={careerPreference.currentCtcFrequency}
                onValueChange={(value) =>
                  onChangeCareerPreference(
                    { currentCtcFrequency: value as StudentCtcFrequency },
                    ['careerPreference.currentCtcFrequency']
                  )
                }
              >
                <SelectTrigger id="reg-currentCtcFrequency" className={REG_SELECT_TRIGGER_CLASS}>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {STUDENT_CTC_FREQUENCIES.map((freq) => (
                    <SelectItem key={freq} value={freq}>
                      {freq === 'ANNUAL' ? 'Annual' : 'Monthly'}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </FieldWrapper>
          </div>
        </div>
      )}

      <div className="grid grid-cols-1 md:grid-cols-2 gap-x-6 gap-y-5">
        <div className="grid grid-cols-1 sm:grid-cols-[1fr_160px] gap-3">
          <FieldWrapper
            id="reg-expectedCtcAmount"
            label="Expected CTC (₹)"
            hint={CTC_FREQUENCY_LABELS[careerPreference.expectedCtcFrequency]}
            error={getErr('expectedCtcAmount')}
          >
            <OutlinedInput
              id="reg-expectedCtcAmount"
              type="text"
              inputMode="decimal"
              placeholder={
                careerPreference.expectedCtcFrequency === 'MONTHLY'
                  ? 'e.g. 40000'
                  : 'e.g. 500000'
              }
              value={careerPreference.expectedCtcAmount}
              hasError={Boolean(getErr('expectedCtcAmount'))}
              onChange={(e) =>
                onChangeCareerPreference(
                  { expectedCtcAmount: e.target.value },
                  ['careerPreference.expectedCtcAmount']
                )
              }
              onBlur={() => validateSubFieldOnBlur('expectedCtcAmount')}
            />
          </FieldWrapper>

          <FieldWrapper
            id="reg-expectedCtcFrequency"
            label="Expected Cycle"
            error={getErr('expectedCtcFrequency')}
          >
            <Select
              value={careerPreference.expectedCtcFrequency}
              onValueChange={(value) =>
                onChangeCareerPreference(
                  { expectedCtcFrequency: value as StudentCtcFrequency },
                  ['careerPreference.expectedCtcFrequency']
                )
              }
            >
              <SelectTrigger id="reg-expectedCtcFrequency" className={REG_SELECT_TRIGGER_CLASS}>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {STUDENT_CTC_FREQUENCIES.map((freq) => (
                  <SelectItem key={freq} value={freq}>
                    {freq === 'ANNUAL' ? 'Annual' : 'Monthly'}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </FieldWrapper>
        </div>

        <FieldWrapper
          id="reg-willingToRelocate"
          label="Willingness to Relocate"
          error={getErr('willingToRelocate')}
        >
          <Select
            value={careerPreference.willingToRelocate}
            onValueChange={(value) =>
              onChangeCareerPreference({
                willingToRelocate: value as 'YES' | 'NO' | 'UNSPECIFIED',
              })
            }
          >
            <SelectTrigger id="reg-willingToRelocate" className={REG_SELECT_TRIGGER_CLASS}>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="UNSPECIFIED">Not specified</SelectItem>
              <SelectItem value="YES">Yes, willing to relocate</SelectItem>
              <SelectItem value="NO">No, preferred cities only</SelectItem>
            </SelectContent>
          </Select>
        </FieldWrapper>

        <FieldWrapper
          id="reg-availabilityStatus"
          label="Availability"
          error={getErr('availabilityStatus')}
        >
          <Select
            value={careerPreference.availabilityStatus || NONE_VALUE}
            onValueChange={(value) =>
              onChangeCareerPreference(
                {
                  availabilityStatus:
                    value === NONE_VALUE ? '' : (value as StudentAvailabilityStatus),
                },
                ['careerPreference.availabilityStatus']
              )
            }
          >
            <SelectTrigger id="reg-availabilityStatus" className={REG_SELECT_TRIGGER_CLASS}>
              <SelectValue placeholder="Select availability" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={NONE_VALUE}>Not specified</SelectItem>
              {STUDENT_AVAILABILITY_STATUSES.map((st) => (
                <SelectItem key={st} value={st}>
                  {AVAILABILITY_LABELS[st]}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </FieldWrapper>

        <FieldWrapper
          id="reg-noticePeriodDays"
          label="Notice Period (Days)"
          error={getErr('noticePeriodDays')}
        >
          <OutlinedInput
            id="reg-noticePeriodDays"
            type="text"
            inputMode="numeric"
            placeholder="e.g. 30"
            value={careerPreference.noticePeriodDays}
            hasError={Boolean(getErr('noticePeriodDays'))}
            onChange={(e) =>
              onChangeCareerPreference(
                { noticePeriodDays: e.target.value },
                ['careerPreference.noticePeriodDays']
              )
            }
            onBlur={() => validateSubFieldOnBlur('noticePeriodDays')}
          />
        </FieldWrapper>

        <div className="md:col-span-2">
          <MultiValueInput
            id="reg-preferredJobRoles"
            label="Preferred Job Roles"
            placeholder="Type a role and press Enter"
            values={careerPreference.preferredJobRoles}
            suggestions={ROLE_SUGGESTIONS}
            error={getErr('preferredJobRoles')}
            onChange={(next) =>
              onChangeCareerPreference({ preferredJobRoles: next }, [
                'careerPreference.preferredJobRoles',
              ])
            }
          />
        </div>

        <div className="md:col-span-2">
          <MultiValueInput
            id="reg-preferredLocations"
            label="Preferred Locations"
            placeholder="Type a city and press Enter"
            values={careerPreference.preferredLocations}
            suggestions={LOCATION_SUGGESTIONS}
            error={getErr('preferredLocations')}
            onChange={(next) =>
              onChangeCareerPreference({ preferredLocations: next }, [
                'careerPreference.preferredLocations',
              ])
            }
          />
        </div>

        <FieldWrapper
          id="reg-careerRemarks"
          label="Career Remarks"
          error={getErr('remarks')}
          className="md:col-span-2"
        >
          <OutlinedTextarea
            id="reg-careerRemarks"
            rows={3}
            placeholder="Shift constraints, domain preferences, or counselor notes"
            value={careerPreference.remarks}
            hasError={Boolean(getErr('remarks'))}
            onChange={(e) =>
              onChangeCareerPreference({ remarks: e.target.value }, ['careerPreference.remarks'])
            }
          />
        </FieldWrapper>
      </div>
    </div>
  )
}
