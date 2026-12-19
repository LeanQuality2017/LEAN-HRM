'use client'

import { useState } from 'react'
import { Plus } from 'lucide-react'
import { Button } from '@/components/ui/button'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { STUDENT_SKILL_PROFICIENCIES, type StudentSkillProficiency } from '@/lib/constants'
import { optionalHttpUrlSchema } from '@/lib/institute/student-validation'
import {
  SKILL_PROFICIENCY_LABELS,
  createEmptyCertificationItem,
  createEmptySkillItem,
  hasDuplicateSkillName,
  type CertificationFormItem,
  type FieldErrorMap,
  type SkillFormItem,
  type StudentRegistrationFormState,
} from '../registration-types'
import {
  FieldWrapper,
  OutlinedInput,
  OutlinedTextarea,
  REG_OUTLINE_BUTTON_CLASS,
  REG_PRIMARY_BUTTON_CLASS,
  REG_SELECT_TRIGGER_CLASS,
  SectionHeading,
} from '../form-primitives'
import { MultiValueInput } from '../multi-value-input'

const NONE_VALUE = '__none__'

const LANGUAGE_SUGGESTIONS = ['English', 'Hindi', 'Marathi', 'Tamil', 'Telugu', 'Kannada'] as const

export function TechnicalSkillsStep({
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
  const [editingSkillKey, setEditingSkillKey] = useState<string | null>(null)
  const [skillErrors, setSkillErrors] = useState<Record<string, string>>({})
  const [editingCertKey, setEditingCertKey] = useState<string | null>(null)
  const [certErrors, setCertErrors] = useState<Record<string, string>>({})

  function handleAddSkill() {
    const item = createEmptySkillItem()
    onChange({ skills: [...formState.skills, item] }, ['skills'])
    setEditingSkillKey(item.clientKey)
  }

  function handleUpdateSkill(clientKey: string, patch: Partial<SkillFormItem>) {
    const next = formState.skills.map((s) =>
      s.clientKey === clientKey ? { ...s, ...patch } : s
    )
    onChange({ skills: next }, ['skills'])
    if (patch.name !== undefined) {
      if (hasDuplicateSkillName(next, patch.name, clientKey)) {
        setSkillErrors((prev) => ({
          ...prev,
          [clientKey]: 'Duplicate skill (case and spacing variants are not allowed)',
        }))
      } else {
        setSkillErrors((prev) => {
          const copy = { ...prev }
          delete copy[clientKey]
          return copy
        })
      }
    }
  }

  function handleSaveSkill(item: SkillFormItem) {
    if (!item.name.trim()) {
      setSkillErrors((prev) => ({ ...prev, [item.clientKey]: 'Skill name is required' }))
      return
    }
    if (hasDuplicateSkillName(formState.skills, item.name, item.clientKey)) {
      setSkillErrors((prev) => ({
        ...prev,
        [item.clientKey]: 'Duplicate skill (case and spacing variants are not allowed)',
      }))
      return
    }
    setSkillErrors((prev) => {
      const copy = { ...prev }
      delete copy[item.clientKey]
      return copy
    })
    setEditingSkillKey(null)
  }

  function handleRemoveSkill(clientKey: string) {
    onChange({ skills: formState.skills.filter((s) => s.clientKey !== clientKey) }, ['skills'])
    if (editingSkillKey === clientKey) setEditingSkillKey(null)
  }

  function handleAddCert() {
    const item = createEmptyCertificationItem()
    onChange({ certifications: [...formState.certifications, item] }, ['certifications'])
    setEditingCertKey(item.clientKey)
  }

  function handleUpdateCert(clientKey: string, patch: Partial<CertificationFormItem>) {
    const next = formState.certifications.map((c) =>
      c.clientKey === clientKey ? { ...c, ...patch } : c
    )
    onChange({ certifications: next }, ['certifications'])
    if (patch.name !== undefined && patch.name.trim()) {
      setCertErrors((prev) => {
        const copy = { ...prev }
        delete copy[clientKey]
        return copy
      })
    }
  }

  function handleSaveCert(item: CertificationFormItem) {
    if (!item.name.trim()) {
      setCertErrors((prev) => ({
        ...prev,
        [item.clientKey]: 'Certification name is required',
      }))
      return
    }
    setCertErrors((prev) => {
      const copy = { ...prev }
      delete copy[item.clientKey]
      return copy
    })
    setEditingCertKey(null)
  }

  function handleRemoveCert(clientKey: string) {
    onChange(
      { certifications: formState.certifications.filter((c) => c.clientKey !== clientKey) },
      ['certifications']
    )
    if (editingCertKey === clientKey) setEditingCertKey(null)
  }

  function validateUrlOnBlur(
    field: 'linkedinUrl' | 'githubUrl' | 'portfolioUrl',
    value: string
  ) {
    const res = optionalHttpUrlSchema.safeParse(value)
    onBlurFieldError(
      field,
      res.success ? null : (res.error.issues[0]?.message ?? 'Enter a valid URL starting with https://')
    )
  }

  return (
    <div className="space-y-8">
      {/* Technical Skills */}
      <div className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <SectionHeading
            title="Technical Skills"
            subtitle="Skills, certifications, languages, and public profile links."
          />
          <Button
            type="button"
            variant="outline"
            onClick={handleAddSkill}
            className={REG_OUTLINE_BUTTON_CLASS}
          >
            <Plus className="h-4 w-4 mr-1.5" aria-hidden="true" />
            Add Skill
          </Button>
        </div>

        {formState.skills.length === 0 ? (
          <p className="text-[14px] text-[#52525B] dark:text-muted-foreground py-2">
            No technical skills added yet.
          </p>
        ) : (
          <div className="divide-y divide-border/60">
            {formState.skills.map((skill, idx) => {
              const isEditing = editingSkillKey === skill.clientKey
              const err =
                skillErrors[skill.clientKey] ?? fieldErrors[`skills.${idx}.name`]

              if (!isEditing) {
                return (
                  <div
                    key={skill.clientKey}
                    className="py-3 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2"
                  >
                    <div className="min-w-0 space-y-0.5">
                      <div className="text-[15px] font-medium text-[#18181B] dark:text-foreground">
                        {skill.name.trim() || 'Untitled skill'}
                      </div>
                      <div className="text-[13px] text-[#52525B] dark:text-muted-foreground">
                        {[
                          skill.category.trim() || null,
                          skill.proficiencyLevel
                            ? SKILL_PROFICIENCY_LABELS[skill.proficiencyLevel]
                            : null,
                          skill.duration.trim() || null,
                        ]
                          .filter(Boolean)
                          .join(' · ') || 'No proficiency specified'}
                      </div>
                      {err && (
                        <p role="alert" className="text-[13px] text-[#B91C1C] dark:text-destructive">
                          {err}
                        </p>
                      )}
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0">
                      <Button
                        type="button"
                        variant="ghost"
                        onClick={() => setEditingSkillKey(skill.clientKey)}
                        className="min-h-11 px-3 text-[14px] font-medium"
                      >
                        Edit
                      </Button>
                      <Button
                        type="button"
                        variant="ghost"
                        onClick={() => handleRemoveSkill(skill.clientKey)}
                        className="min-h-11 px-3 text-[14px] font-medium text-[#B91C1C] dark:text-destructive hover:text-[#B91C1C]"
                      >
                        Remove
                      </Button>
                    </div>
                  </div>
                )
              }

              const prefix = `skill-${skill.clientKey}`
              return (
                <div key={skill.clientKey} className="py-4 space-y-4">
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-x-6 gap-y-4">
                    <FieldWrapper
                      id={`${prefix}-name`}
                      label="Skill Name"
                      required
                      error={err}
                    >
                      <OutlinedInput
                        id={`${prefix}-name`}
                        type="text"
                        placeholder="e.g. TypeScript, SQL, React"
                        value={skill.name}
                        hasError={Boolean(err)}
                        onChange={(e) =>
                          handleUpdateSkill(skill.clientKey, { name: e.target.value })
                        }
                      />
                    </FieldWrapper>

                    <FieldWrapper id={`${prefix}-category`} label="Category">
                      <OutlinedInput
                        id={`${prefix}-category`}
                        type="text"
                        placeholder="e.g. Language, Framework, Database"
                        value={skill.category}
                        onChange={(e) =>
                          handleUpdateSkill(skill.clientKey, { category: e.target.value })
                        }
                      />
                    </FieldWrapper>

                    <FieldWrapper id={`${prefix}-proficiency`} label="Proficiency">
                      <Select
                        value={skill.proficiencyLevel || NONE_VALUE}
                        onValueChange={(value) =>
                          handleUpdateSkill(skill.clientKey, {
                            proficiencyLevel:
                              value === NONE_VALUE
                                ? ''
                                : (value as StudentSkillProficiency),
                          })
                        }
                      >
                        <SelectTrigger
                          id={`${prefix}-proficiency`}
                          className={REG_SELECT_TRIGGER_CLASS}
                        >
                          <SelectValue placeholder="Select proficiency" />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value={NONE_VALUE}>Not specified</SelectItem>
                          {STUDENT_SKILL_PROFICIENCIES.map((lvl) => (
                            <SelectItem key={lvl} value={lvl}>
                              {SKILL_PROFICIENCY_LABELS[lvl]}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </FieldWrapper>

                    <FieldWrapper id={`${prefix}-duration`} label="Experience / Duration">
                      <OutlinedInput
                        id={`${prefix}-duration`}
                        type="text"
                        placeholder="e.g. 1.5 years, 6 months"
                        value={skill.duration}
                        onChange={(e) =>
                          handleUpdateSkill(skill.clientKey, { duration: e.target.value })
                        }
                      />
                    </FieldWrapper>
                  </div>

                  <div className="flex items-center justify-end gap-2">
                    <Button
                      type="button"
                      variant="ghost"
                      onClick={() => handleRemoveSkill(skill.clientKey)}
                      className="min-h-11 px-3 text-[13px] font-medium text-[#B91C1C] dark:text-destructive"
                    >
                      Remove
                    </Button>
                    <Button
                      type="button"
                      onClick={() => handleSaveSkill(skill)}
                      className={REG_PRIMARY_BUTTON_CLASS}
                    >
                      Save Skill
                    </Button>
                  </div>
                </div>
              )
            })}
          </div>
        )}
      </div>

      {/* Certifications */}
      <div className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h3 className="text-[16px] font-semibold text-[#18181B] dark:text-foreground">
            Certifications
          </h3>
          <Button
            type="button"
            variant="outline"
            onClick={handleAddCert}
            className={REG_OUTLINE_BUTTON_CLASS}
          >
            <Plus className="h-4 w-4 mr-1.5" aria-hidden="true" />
            Add Certification
          </Button>
        </div>

        {formState.certifications.length === 0 ? (
          <p className="text-[14px] text-[#52525B] dark:text-muted-foreground py-2">
            No certifications added yet.
          </p>
        ) : (
          <div className="divide-y divide-border/60">
            {formState.certifications.map((cert, idx) => {
              const isEditing = editingCertKey === cert.clientKey
              const err =
                certErrors[cert.clientKey] ?? fieldErrors[`certifications.${idx}.name`]

              if (!isEditing) {
                return (
                  <div
                    key={cert.clientKey}
                    className="py-3 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2"
                  >
                    <div className="min-w-0 space-y-0.5">
                      <div className="text-[15px] font-medium text-[#18181B] dark:text-foreground">
                        {cert.name.trim() || 'Untitled certification'}
                      </div>
                      <div className="text-[13px] text-[#52525B] dark:text-muted-foreground tabular-nums">
                        {[
                          cert.provider.trim() || null,
                          cert.completionDate || null,
                          cert.credentialId.trim() ? `ID: ${cert.credentialId.trim()}` : null,
                        ]
                          .filter(Boolean)
                          .join(' · ') || 'No provider details'}
                      </div>
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0">
                      <Button
                        type="button"
                        variant="ghost"
                        onClick={() => setEditingCertKey(cert.clientKey)}
                        className="min-h-11 px-3 text-[14px] font-medium"
                      >
                        Edit
                      </Button>
                      <Button
                        type="button"
                        variant="ghost"
                        onClick={() => handleRemoveCert(cert.clientKey)}
                        className="min-h-11 px-3 text-[14px] font-medium text-[#B91C1C] dark:text-destructive hover:text-[#B91C1C]"
                      >
                        Remove
                      </Button>
                    </div>
                  </div>
                )
              }

              const prefix = `cert-${cert.clientKey}`
              return (
                <div key={cert.clientKey} className="py-4 space-y-4">
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-x-6 gap-y-4">
                    <FieldWrapper
                      id={`${prefix}-name`}
                      label="Certification Name"
                      required
                      error={err}
                    >
                      <OutlinedInput
                        id={`${prefix}-name`}
                        type="text"
                        placeholder="e.g. AWS Certified Cloud Practitioner"
                        value={cert.name}
                        hasError={Boolean(err)}
                        onChange={(e) =>
                          handleUpdateCert(cert.clientKey, { name: e.target.value })
                        }
                      />
                    </FieldWrapper>

                    <FieldWrapper id={`${prefix}-provider`} label="Certification Provider">
                      <OutlinedInput
                        id={`${prefix}-provider`}
                        type="text"
                        placeholder="e.g. Amazon Web Services, Coursera"
                        value={cert.provider}
                        onChange={(e) =>
                          handleUpdateCert(cert.clientKey, { provider: e.target.value })
                        }
                      />
                    </FieldWrapper>

                    <FieldWrapper id={`${prefix}-completionDate`} label="Completion Date">
                      <OutlinedInput
                        id={`${prefix}-completionDate`}
                        type="date"
                        value={cert.completionDate}
                        onChange={(e) =>
                          handleUpdateCert(cert.clientKey, { completionDate: e.target.value })
                        }
                      />
                    </FieldWrapper>

                    <FieldWrapper id={`${prefix}-credentialId`} label="Credential ID">
                      <OutlinedInput
                        id={`${prefix}-credentialId`}
                        type="text"
                        placeholder="Optional certificate ID"
                        value={cert.credentialId}
                        onChange={(e) =>
                          handleUpdateCert(cert.clientKey, { credentialId: e.target.value })
                        }
                      />
                    </FieldWrapper>

                    <FieldWrapper
                      id={`${prefix}-remarks`}
                      label="Remarks"
                      className="md:col-span-2"
                    >
                      <OutlinedTextarea
                        id={`${prefix}-remarks`}
                        rows={2}
                        placeholder="Optional notes"
                        value={cert.remarks}
                        onChange={(e) =>
                          handleUpdateCert(cert.clientKey, { remarks: e.target.value })
                        }
                      />
                    </FieldWrapper>
                  </div>

                  <div className="flex items-center justify-end gap-2">
                    <Button
                      type="button"
                      variant="ghost"
                      onClick={() => handleRemoveCert(cert.clientKey)}
                      className="min-h-11 px-3 text-[13px] font-medium text-[#B91C1C] dark:text-destructive"
                    >
                      Remove
                    </Button>
                    <Button
                      type="button"
                      onClick={() => handleSaveCert(cert)}
                      className={REG_PRIMARY_BUTTON_CLASS}
                    >
                      Save Certification
                    </Button>
                  </div>
                </div>
              )
            })}
          </div>
        )}
      </div>

      {/* Languages & Links */}
      <div className="space-y-5">
        <MultiValueInput
          id="reg-languagesKnown"
          label="Languages Known"
          placeholder="Type a language and press Enter"
          values={formState.languagesKnown}
          suggestions={LANGUAGE_SUGGESTIONS}
          error={fieldErrors.languagesKnown}
          onChange={(next) => onChange({ languagesKnown: next }, ['languagesKnown'])}
        />

        <div className="grid grid-cols-1 md:grid-cols-2 gap-x-6 gap-y-5">
          <FieldWrapper
            id="reg-linkedinUrl"
            label="LinkedIn URL"
            error={fieldErrors.linkedinUrl}
          >
            <OutlinedInput
              id="reg-linkedinUrl"
              name="linkedinUrl"
              type="url"
              placeholder="https://linkedin.com/in/username"
              value={formState.linkedinUrl}
              hasError={Boolean(fieldErrors.linkedinUrl)}
              onChange={(e) => onChange({ linkedinUrl: e.target.value }, ['linkedinUrl'])}
              onBlur={(e) => validateUrlOnBlur('linkedinUrl', e.target.value)}
            />
          </FieldWrapper>

          <FieldWrapper
            id="reg-githubUrl"
            label="GitHub URL"
            error={fieldErrors.githubUrl}
          >
            <OutlinedInput
              id="reg-githubUrl"
              name="githubUrl"
              type="url"
              placeholder="https://github.com/username"
              value={formState.githubUrl}
              hasError={Boolean(fieldErrors.githubUrl)}
              onChange={(e) => onChange({ githubUrl: e.target.value }, ['githubUrl'])}
              onBlur={(e) => validateUrlOnBlur('githubUrl', e.target.value)}
            />
          </FieldWrapper>

          <FieldWrapper
            id="reg-portfolioUrl"
            label="Portfolio URL"
            error={fieldErrors.portfolioUrl}
            className="md:col-span-2"
          >
            <OutlinedInput
              id="reg-portfolioUrl"
              name="portfolioUrl"
              type="url"
              placeholder="https://portfolio.example.com"
              value={formState.portfolioUrl}
              hasError={Boolean(fieldErrors.portfolioUrl)}
              onChange={(e) => onChange({ portfolioUrl: e.target.value }, ['portfolioUrl'])}
              onBlur={(e) => validateUrlOnBlur('portfolioUrl', e.target.value)}
            />
          </FieldWrapper>
        </div>
      </div>
    </div>
  )
}
