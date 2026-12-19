import { describe, expect, it } from 'vitest'
import {
  buildApiPayloadFromFormState,
  createDefaultFormState,
  createEmptyEducationItem,
  getMissingMandatoryFields,
  hasDuplicateSkillName,
  isStepCompleted,
  mapDraftPayloadToFormState,
  mapFieldToStep,
  validateFinalSubmitClient,
  validateQuickRegistrationEssentials,
} from '@/components/institute/students/registration-types'

describe('Phase 02B: Student Registration UI state & validation helpers', () => {
  it('preserves leading zeros in Student ID and postal code across form <-> API mapping', () => {
    const form = createDefaultFormState('cmp_ybw')
    form.code = '00125'
    form.name = 'Aarav Rao'
    form.phone = '09876543210'
    form.postalCode = '011001'

    const payload = buildApiPayloadFromFormState(form)
    expect(payload.code).toBe('00125')
    expect(payload.postalCode).toBe('011001')

    const roundTrip = mapDraftPayloadToFormState(payload, 'cmp_ybw')
    expect(roundTrip.code).toBe('00125')
    expect(roundTrip.postalCode).toBe('011001')
  })

  it('omits hidden previous-employment fields when Fresher is selected while keeping expected CTC', () => {
    const form = createDefaultFormState('cmp_ybw')
    form.careerPreference = {
      ...form.careerPreference,
      experienceType: 'FRESHER',
      totalExperienceYears: '2.5',
      previousCompany: 'Old Corp',
      previousDesignation: 'Developer',
      currentCtcAmount: '450000',
      currentCtcFrequency: 'ANNUAL',
      expectedCtcAmount: '600000',
      expectedCtcFrequency: 'ANNUAL',
      preferredJobRoles: ['Backend Developer'],
    }

    const payload = buildApiPayloadFromFormState(form)
    const cp = payload.careerPreference as Record<string, unknown>
    expect(cp).not.toBeNull()
    expect(cp.experienceType).toBe('FRESHER')
    expect(cp.previousCompany).toBeNull()
    expect(cp.currentCtcAmount).toBeNull()
    expect(cp.expectedCtcAmount).toBe('600000')
    expect(cp.expectedCtcFrequency).toBe('ANNUAL')
  })

  it('validates quick registration essentials and Registration Source Other', () => {
    const form = createDefaultFormState('cmp_ybw')
    expect(validateQuickRegistrationEssentials(form).valid).toBe(false)

    form.code = '00126'
    form.name = 'Meera Nair'
    form.phone = '+91 9811122334'
    expect(validateQuickRegistrationEssentials(form).valid).toBe(true)

    form.registrationSource = 'OTHER'
    expect(validateQuickRegistrationEssentials(form).valid).toBe(false)

    form.registrationSourceOther = 'Campus Career Fair'
    expect(validateQuickRegistrationEssentials(form).valid).toBe(true)
  })

  it('prevents duplicate skills using normalized names and routes validation errors to exact steps', () => {
    const skills = [
      { clientKey: '1', name: 'React JS', category: '', proficiencyLevel: '' as const, duration: '' },
    ]
    expect(hasDuplicateSkillName(skills, '  react   js ')).toBe(true)
    expect(hasDuplicateSkillName(skills, 'react js', '1')).toBe(false)
    expect(hasDuplicateSkillName(skills, 'TypeScript')).toBe(false)

    expect(mapFieldToStep('code')).toBe('PERSONAL')
    expect(mapFieldToStep('email')).toBe('CONTACT')
    expect(mapFieldToStep('educations.0.passingYear')).toBe('EDUCATION')
    expect(mapFieldToStep('batchId')).toBe('TRAINING')
    expect(mapFieldToStep('careerPreference.expectedCtcAmount')).toBe('CAREER')
    expect(mapFieldToStep('skills.0.name')).toBe('SKILLS')
  })

  it('identifies missing mandatory fields and step completion accurately', () => {
    const form = createDefaultFormState('cmp_ybw')
    expect(getMissingMandatoryFields(form).map((m) => m.field)).toEqual([
      'code',
      'name',
      'phone',
    ])

    const submitFail = validateFinalSubmitClient(form)
    expect(submitFail.valid).toBe(false)
    expect(submitFail.firstStep).toBe('PERSONAL')
    expect(submitFail.firstField).toBe('code')

    const edu = createEmptyEducationItem('UG')
    edu.degreeName = 'B.E. Computer Science'
    form.educations = [edu]
    expect(isStepCompleted('EDUCATION', form, [])).toBe(true)
    expect(isStepCompleted('PERSONAL', form, [])).toBe(false)
  })
})
