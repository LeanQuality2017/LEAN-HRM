'use client'

import { useState } from 'react'
import { ArrowDown, ArrowUp, Plus } from 'lucide-react'
import { Button } from '@/components/ui/button'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import {
  STUDENT_ACADEMIC_STATUSES,
  STUDENT_EDUCATION_LEVELS,
  STUDENT_GRADING_SYSTEMS,
  type StudentAcademicStatus,
  type StudentEducationLevel,
  type StudentGradingSystem,
} from '@/lib/constants'
import { studentEducationItemSchema } from '@/lib/institute/student-validation'
import {
  ACADEMIC_STATUS_LABELS,
  EDUCATION_LEVEL_LABELS,
  GRADING_SYSTEM_LABELS,
  createEmptyEducationItem,
  type EducationFormItem,
  type FieldErrorMap,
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

const NONE_VALUE = '__none__'

function formatEducationSummaryMeta(item: EducationFormItem): string {
  const parts: string[] = []
  if (item.startYear || item.passingYear) {
    parts.push(`${item.startYear || '?'}-${item.passingYear || '?'}`)
  }
  if (item.scoreValue.trim()) {
    if (item.gradingSystem === 'CGPA') {
      parts.push(`CGPA ${item.scoreValue.trim()}${item.maxScale.trim() ? `/${item.maxScale.trim()}` : ''}`)
    } else if (item.gradingSystem === 'PERCENTAGE') {
      parts.push(`${item.scoreValue.trim()}%`)
    } else {
      parts.push(item.scoreValue.trim())
    }
  }
  if (item.institution.trim()) {
    parts.push(item.institution.trim())
  }
  return parts.join(' · ') || EDUCATION_LEVEL_LABELS[item.level]
}

function validateEducationItem(item: EducationFormItem): FieldErrorMap {
  const parsed = studentEducationItemSchema.safeParse({
    level: item.level,
    degreeName: item.degreeName.trim() || null,
    specialization: item.specialization.trim() || null,
    institution: item.institution.trim() || null,
    boardOrUniversity: item.boardOrUniversity.trim() || null,
    startYear: item.startYear.trim() ? Number(item.startYear.trim()) : null,
    passingYear: item.passingYear.trim() ? Number(item.passingYear.trim()) : null,
    academicStatus: item.academicStatus || null,
    gradingSystem: item.gradingSystem || null,
    scoreValue: item.scoreValue.trim() || null,
    maxScale:
      item.gradingSystem === 'PERCENTAGE'
        ? item.scoreValue.trim()
          ? '100'
          : null
        : item.maxScale.trim() || null,
    activeBacklogs: item.activeBacklogs.trim() ? Number(item.activeBacklogs.trim()) : null,
    remarks: item.remarks.trim() || null,
  })

  if (parsed.success) return {}
  const errors: FieldErrorMap = {}
  for (const issue of parsed.error.issues) {
    const key = issue.path.join('.') || 'level'
    if (!errors[key]) errors[key] = issue.message
  }
  return errors
}

export function EducationStep({
  educations,
  fieldErrors,
  onChangeEducations,
}: {
  educations: EducationFormItem[]
  fieldErrors: FieldErrorMap
  onChangeEducations: (next: EducationFormItem[], clearPrefix?: string) => void
}) {
  const [editingKey, setEditingKey] = useState<string | null>(() =>
    educations.length === 1 && !educations[0].degreeName && !educations[0].institution
      ? educations[0].clientKey
      : null
  )
  const [localErrors, setLocalErrors] = useState<Record<string, FieldErrorMap>>({})

  function handleAdd() {
    const nextItem = createEmptyEducationItem(
      educations.length === 0 ? 'UG' : 'HSC'
    )
    const nextList = [...educations, nextItem]
    onChangeEducations(nextList, 'educations')
    setEditingKey(nextItem.clientKey)
  }

  function handleUpdate(clientKey: string, patch: Partial<EducationFormItem>) {
    const nextList = educations.map((item) =>
      item.clientKey === clientKey ? { ...item, ...patch } : item
    )
    onChangeEducations(nextList, 'educations')
    setLocalErrors((prev) => {
      const existing = prev[clientKey]
      if (!existing) return prev
      const copy = { ...existing }
      for (const k of Object.keys(patch)) {
        delete copy[k]
      }
      return { ...prev, [clientKey]: copy }
    })
  }

  function handleRemove(clientKey: string) {
    const nextList = educations.filter((item) => item.clientKey !== clientKey)
    onChangeEducations(nextList, 'educations')
    if (editingKey === clientKey) setEditingKey(null)
  }

  function handleMove(index: number, direction: -1 | 1) {
    const target = index + direction
    if (target < 0 || target >= educations.length) return
    const copy = [...educations]
    const [moved] = copy.splice(index, 1)
    copy.splice(target, 0, moved)
    onChangeEducations(copy, 'educations')
  }

  function handleDoneEditing(item: EducationFormItem) {
    const errs = validateEducationItem(item)
    if (Object.keys(errs).length > 0) {
      setLocalErrors((prev) => ({ ...prev, [item.clientKey]: errs }))
      return
    }
    setLocalErrors((prev) => {
      const copy = { ...prev }
      delete copy[item.clientKey]
      return copy
    })
    setEditingKey(null)
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <SectionHeading
          title="Education"
          subtitle="Optional during initial registration. Add one or more qualifications."
        />
        <Button
          type="button"
          variant="outline"
          onClick={handleAdd}
          className={REG_OUTLINE_BUTTON_CLASS}
        >
          <Plus className="h-4 w-4 mr-1.5" aria-hidden="true" />
          Add Qualification
        </Button>
      </div>

      {educations.length === 0 ? (
        <div className="py-8 text-left space-y-2">
          <p className="text-[15px] text-[#52525B] dark:text-muted-foreground">
            No educational qualifications added yet.
          </p>
        </div>
      ) : (
        <ul className="divide-y divide-border/60">
          {educations.map((item, idx) => {
            const isEditing = editingKey === item.clientKey
            const itemLocalErrors = localErrors[item.clientKey] ?? {}
            const getErr = (subField: string) =>
              itemLocalErrors[subField] ?? fieldErrors[`educations.${idx}.${subField}`]

            if (!isEditing) {
              return (
                <li
                  key={item.clientKey}
                  className="py-4 first:pt-1 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3"
                >
                  <div className="min-w-0 space-y-0.5">
                    <div className="text-[15px] font-medium text-[#18181B] dark:text-foreground">
                      {item.degreeName.trim() || EDUCATION_LEVEL_LABELS[item.level]}
                      {item.specialization.trim() ? `, ${item.specialization.trim()}` : ''}
                    </div>
                    <div className="text-[13px] text-[#52525B] dark:text-muted-foreground tabular-nums">
                      {formatEducationSummaryMeta(item)}
                    </div>
                    {Object.keys(itemLocalErrors).length > 0 && (
                      <p role="alert" className="text-[13px] text-[#B91C1C] dark:text-destructive">
                        {Object.values(itemLocalErrors)[0]}
                      </p>
                    )}
                  </div>

                  <div className="flex items-center gap-1.5 shrink-0">
                    {educations.length > 1 && (
                      <>
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon"
                          disabled={idx === 0}
                          onClick={() => handleMove(idx, -1)}
                          aria-label={`Move ${item.degreeName || EDUCATION_LEVEL_LABELS[item.level]} up`}
                          className="min-h-11 min-w-11"
                        >
                          <ArrowUp className="h-4 w-4" />
                        </Button>
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon"
                          disabled={idx === educations.length - 1}
                          onClick={() => handleMove(idx, 1)}
                          aria-label={`Move ${item.degreeName || EDUCATION_LEVEL_LABELS[item.level]} down`}
                          className="min-h-11 min-w-11"
                        >
                          <ArrowDown className="h-4 w-4" />
                        </Button>
                      </>
                    )}
                    <Button
                      type="button"
                      variant="ghost"
                      onClick={() => setEditingKey(item.clientKey)}
                      className="min-h-11 px-3 text-[14px] font-medium text-[#18181B] dark:text-foreground"
                    >
                      Edit
                    </Button>
                    <Button
                      type="button"
                      variant="ghost"
                      onClick={() => handleRemove(item.clientKey)}
                      className="min-h-11 px-3 text-[14px] font-medium text-[#B91C1C] dark:text-destructive hover:text-[#B91C1C]"
                    >
                      Remove
                    </Button>
                  </div>
                </li>
              )
            }

            const prefix = `edu-${item.clientKey}`

            return (
              <li key={item.clientKey} className="py-5 first:pt-1 space-y-5">
                <div className="flex items-center justify-between gap-3">
                  <span className="text-[14px] font-semibold text-[#92400E] dark:text-amber-400">
                    Qualification {idx + 1}
                  </span>
                  <div className="flex items-center gap-2">
                    <Button
                      type="button"
                      variant="ghost"
                      onClick={() => handleRemove(item.clientKey)}
                      className="min-h-10 px-3 text-[13px] font-medium text-[#B91C1C] dark:text-destructive"
                    >
                      Remove
                    </Button>
                  </div>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-x-6 gap-y-5">
                  <FieldWrapper id={`${prefix}-level`} label="Qualification Level" required error={getErr('level')}>
                    <Select
                      value={item.level}
                      onValueChange={(value) =>
                        handleUpdate(item.clientKey, { level: value as StudentEducationLevel })
                      }
                    >
                      <SelectTrigger id={`${prefix}-level`} className={REG_SELECT_TRIGGER_CLASS}>
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        {STUDENT_EDUCATION_LEVELS.map((lvl) => (
                          <SelectItem key={lvl} value={lvl}>
                            {EDUCATION_LEVEL_LABELS[lvl]}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </FieldWrapper>

                  <FieldWrapper id={`${prefix}-degreeName`} label="Degree / Qualification" error={getErr('degreeName')}>
                    <OutlinedInput
                      id={`${prefix}-degreeName`}
                      type="text"
                      placeholder="e.g. B.E. Computer Science, Higher Secondary"
                      value={item.degreeName}
                      hasError={Boolean(getErr('degreeName'))}
                      onChange={(e) => handleUpdate(item.clientKey, { degreeName: e.target.value })}
                    />
                  </FieldWrapper>

                  <FieldWrapper id={`${prefix}-specialization`} label="Specialization" error={getErr('specialization')}>
                    <OutlinedInput
                      id={`${prefix}-specialization`}
                      type="text"
                      placeholder="e.g. Computer Science, Commerce"
                      value={item.specialization}
                      hasError={Boolean(getErr('specialization'))}
                      onChange={(e) => handleUpdate(item.clientKey, { specialization: e.target.value })}
                    />
                  </FieldWrapper>

                  <FieldWrapper id={`${prefix}-institution`} label="Institution / College" error={getErr('institution')}>
                    <OutlinedInput
                      id={`${prefix}-institution`}
                      type="text"
                      placeholder="College or school name"
                      value={item.institution}
                      hasError={Boolean(getErr('institution'))}
                      onChange={(e) => handleUpdate(item.clientKey, { institution: e.target.value })}
                    />
                  </FieldWrapper>

                  <FieldWrapper id={`${prefix}-boardOrUniversity`} label="University / Board" error={getErr('boardOrUniversity')}>
                    <OutlinedInput
                      id={`${prefix}-boardOrUniversity`}
                      type="text"
                      placeholder="e.g. Pune University, CBSE"
                      value={item.boardOrUniversity}
                      hasError={Boolean(getErr('boardOrUniversity'))}
                      onChange={(e) =>
                        handleUpdate(item.clientKey, { boardOrUniversity: e.target.value })
                      }
                    />
                  </FieldWrapper>

                  <FieldWrapper id={`${prefix}-academicStatus`} label="Academic Status" error={getErr('academicStatus')}>
                    <Select
                      value={item.academicStatus || NONE_VALUE}
                      onValueChange={(value) =>
                        handleUpdate(item.clientKey, {
                          academicStatus:
                            value === NONE_VALUE ? '' : (value as StudentAcademicStatus),
                        })
                      }
                    >
                      <SelectTrigger id={`${prefix}-academicStatus`} className={REG_SELECT_TRIGGER_CLASS}>
                        <SelectValue placeholder="Select status" />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value={NONE_VALUE}>Not specified</SelectItem>
                        {STUDENT_ACADEMIC_STATUSES.map((st) => (
                          <SelectItem key={st} value={st}>
                            {ACADEMIC_STATUS_LABELS[st]}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </FieldWrapper>

                  <FieldWrapper id={`${prefix}-startYear`} label="Start Year" error={getErr('startYear')}>
                    <OutlinedInput
                      id={`${prefix}-startYear`}
                      type="text"
                      inputMode="numeric"
                      placeholder="e.g. 2022"
                      value={item.startYear}
                      hasError={Boolean(getErr('startYear'))}
                      onChange={(e) => handleUpdate(item.clientKey, { startYear: e.target.value })}
                      onBlur={() => {
                        const errs = validateEducationItem(item)
                        if (errs.startYear || errs.passingYear) {
                          setLocalErrors((prev) => ({
                            ...prev,
                            [item.clientKey]: { ...prev[item.clientKey], ...errs },
                          }))
                        }
                      }}
                    />
                  </FieldWrapper>

                  <FieldWrapper id={`${prefix}-passingYear`} label="Passing Year" error={getErr('passingYear')}>
                    <OutlinedInput
                      id={`${prefix}-passingYear`}
                      type="text"
                      inputMode="numeric"
                      placeholder="e.g. 2026"
                      value={item.passingYear}
                      hasError={Boolean(getErr('passingYear'))}
                      onChange={(e) => handleUpdate(item.clientKey, { passingYear: e.target.value })}
                      onBlur={() => {
                        const errs = validateEducationItem(item)
                        if (errs.passingYear) {
                          setLocalErrors((prev) => ({
                            ...prev,
                            [item.clientKey]: {
                              ...prev[item.clientKey],
                              passingYear: errs.passingYear,
                            },
                          }))
                        }
                      }}
                    />
                  </FieldWrapper>

                  <FieldWrapper id={`${prefix}-gradingSystem`} label="Grading System" error={getErr('gradingSystem')}>
                    <Select
                      value={item.gradingSystem || NONE_VALUE}
                      onValueChange={(value) => {
                        const nextSystem =
                          value === NONE_VALUE ? '' : (value as StudentGradingSystem)
                        handleUpdate(item.clientKey, {
                          gradingSystem: nextSystem,
                          maxScale:
                            nextSystem === 'CGPA' && !item.maxScale.trim()
                              ? '10'
                              : nextSystem === 'PERCENTAGE'
                                ? '100'
                                : '',
                        })
                      }}
                    >
                      <SelectTrigger id={`${prefix}-gradingSystem`} className={REG_SELECT_TRIGGER_CLASS}>
                        <SelectValue placeholder="Select grading system" />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value={NONE_VALUE}>Not specified</SelectItem>
                        {STUDENT_GRADING_SYSTEMS.map((gs) => (
                          <SelectItem key={gs} value={gs}>
                            {GRADING_SYSTEM_LABELS[gs]}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </FieldWrapper>

                  {item.gradingSystem === 'PERCENTAGE' && (
                    <FieldWrapper id={`${prefix}-scoreValue`} label="Percentage (%)" error={getErr('scoreValue')}>
                      <OutlinedInput
                        id={`${prefix}-scoreValue`}
                        type="text"
                        inputMode="decimal"
                        placeholder="e.g. 85.5"
                        value={item.scoreValue}
                        hasError={Boolean(getErr('scoreValue'))}
                        onChange={(e) => handleUpdate(item.clientKey, { scoreValue: e.target.value })}
                        onBlur={() => {
                          const errs = validateEducationItem(item)
                          if (errs.scoreValue) {
                            setLocalErrors((prev) => ({
                              ...prev,
                              [item.clientKey]: {
                                ...prev[item.clientKey],
                                scoreValue: errs.scoreValue,
                              },
                            }))
                          }
                        }}
                      />
                    </FieldWrapper>
                  )}

                  {item.gradingSystem === 'CGPA' && (
                    <>
                      <FieldWrapper id={`${prefix}-scoreValue`} label="CGPA" error={getErr('scoreValue')}>
                        <OutlinedInput
                          id={`${prefix}-scoreValue`}
                          type="text"
                          inputMode="decimal"
                          placeholder="e.g. 8.5"
                          value={item.scoreValue}
                          hasError={Boolean(getErr('scoreValue'))}
                          onChange={(e) => handleUpdate(item.clientKey, { scoreValue: e.target.value })}
                          onBlur={() => {
                            const errs = validateEducationItem(item)
                            if (errs.scoreValue || errs.maxScale) {
                              setLocalErrors((prev) => ({
                                ...prev,
                                [item.clientKey]: { ...prev[item.clientKey], ...errs },
                              }))
                            }
                          }}
                        />
                      </FieldWrapper>

                      <FieldWrapper id={`${prefix}-maxScale`} label="Maximum CGPA Scale" error={getErr('maxScale')}>
                        <OutlinedInput
                          id={`${prefix}-maxScale`}
                          type="text"
                          inputMode="decimal"
                          placeholder="e.g. 10"
                          value={item.maxScale}
                          hasError={Boolean(getErr('maxScale'))}
                          onChange={(e) => handleUpdate(item.clientKey, { maxScale: e.target.value })}
                          onBlur={() => {
                            const errs = validateEducationItem(item)
                            if (errs.maxScale || errs.scoreValue) {
                              setLocalErrors((prev) => ({
                                ...prev,
                                [item.clientKey]: { ...prev[item.clientKey], ...errs },
                              }))
                            }
                          }}
                        />
                      </FieldWrapper>
                    </>
                  )}

                  {(item.gradingSystem === 'GRADE' || item.gradingSystem === 'OTHER') && (
                    <FieldWrapper id={`${prefix}-scoreValue`} label="Score / Grade Value" error={getErr('scoreValue')}>
                      <OutlinedInput
                        id={`${prefix}-scoreValue`}
                        type="text"
                        inputMode="decimal"
                        placeholder="Numeric score if applicable"
                        value={item.scoreValue}
                        hasError={Boolean(getErr('scoreValue'))}
                        onChange={(e) => handleUpdate(item.clientKey, { scoreValue: e.target.value })}
                      />
                    </FieldWrapper>
                  )}

                  <FieldWrapper id={`${prefix}-activeBacklogs`} label="Active Backlogs" error={getErr('activeBacklogs')}>
                    <OutlinedInput
                      id={`${prefix}-activeBacklogs`}
                      type="text"
                      inputMode="numeric"
                      placeholder="e.g. 0"
                      value={item.activeBacklogs}
                      hasError={Boolean(getErr('activeBacklogs'))}
                      onChange={(e) =>
                        handleUpdate(item.clientKey, { activeBacklogs: e.target.value })
                      }
                    />
                  </FieldWrapper>

                  <FieldWrapper
                    id={`${prefix}-remarks`}
                    label="Remarks"
                    error={getErr('remarks')}
                    className="md:col-span-2"
                  >
                    <OutlinedTextarea
                      id={`${prefix}-remarks`}
                      rows={2}
                      placeholder="Optional academic notes"
                      value={item.remarks}
                      hasError={Boolean(getErr('remarks'))}
                      onChange={(e) => handleUpdate(item.clientKey, { remarks: e.target.value })}
                    />
                  </FieldWrapper>
                </div>

                <div className="flex justify-end">
                  <Button
                    type="button"
                    onClick={() => handleDoneEditing(item)}
                    className={REG_PRIMARY_BUTTON_CLASS}
                  >
                    Save Qualification
                  </Button>
                </div>
              </li>
            )
          })}
        </ul>
      )}
    </div>
  )
}
