'use client'

import { useState } from 'react'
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
} from '@/lib/constants'
import {
  extractFieldErrors,
  mutateStudentEndpoint,
} from '@/lib/institute/student-profile-client-api'
import {
  toIsoTimestamp,
  type StudentProfileEducationItem,
} from '@/lib/institute/student-profile-view'
import { studentEducationItemSchema } from '@/lib/institute/student-validation'
import {
  FieldWrapper,
  OutlinedInput,
  OutlinedTextarea,
  REG_SELECT_TRIGGER_CLASS,
} from '../form-primitives'
import {
  ACADEMIC_STATUS_LABELS,
  EDUCATION_LEVEL_LABELS,
  GRADING_SYSTEM_LABELS,
} from '../registration-types'
import { StudentSectionDrawer } from './student-section-drawer'
import {
  useDrawerReloadLatest,
  useRunOnDrawerOpen,
  type DrawerReloadLatestHandler,
} from './use-run-on-drawer-open'

const NONE_VALUE = '__none__'

interface EduFormState {
  level: string
  degreeName: string
  specialization: string
  institution: string
  boardOrUniversity: string
  startYear: string
  passingYear: string
  academicStatus: string
  gradingSystem: string
  scoreValue: string
  maxScale: string
  activeBacklogs: string
  remarks: string
}

function toInitialEduState(edu: StudentProfileEducationItem | null): EduFormState {
  if (!edu) {
    return {
      level: 'UG',
      degreeName: '',
      specialization: '',
      institution: '',
      boardOrUniversity: '',
      startYear: '',
      passingYear: '',
      academicStatus: 'COMPLETED',
      gradingSystem: 'PERCENTAGE',
      scoreValue: '',
      maxScale: '100',
      activeBacklogs: '',
      remarks: '',
    }
  }
  return {
    level: edu.level || 'UG',
    degreeName: edu.degreeName ?? '',
    specialization: edu.specialization ?? '',
    institution: edu.institution ?? '',
    boardOrUniversity: edu.boardOrUniversity ?? '',
    startYear: edu.startYear != null ? String(edu.startYear) : '',
    passingYear: edu.passingYear != null ? String(edu.passingYear) : '',
    academicStatus: edu.academicStatus ?? '',
    gradingSystem: edu.gradingSystem ?? '',
    scoreValue: edu.scoreValue != null ? String(edu.scoreValue) : '',
    maxScale: edu.maxScale != null ? String(edu.maxScale) : '',
    activeBacklogs: edu.activeBacklogs != null ? String(edu.activeBacklogs) : '',
    remarks: edu.remarks ?? '',
  }
}

function buildEducationPayload(values: EduFormState) {
  return {
    level: values.level,
    degreeName: values.degreeName.trim() || null,
    specialization: values.specialization.trim() || null,
    institution: values.institution.trim() || null,
    boardOrUniversity: values.boardOrUniversity.trim() || null,
    startYear: values.startYear.trim() ? Number(values.startYear.trim()) : null,
    passingYear: values.passingYear.trim() ? Number(values.passingYear.trim()) : null,
    academicStatus: values.academicStatus || null,
    gradingSystem: values.gradingSystem || null,
    scoreValue: values.scoreValue.trim() || null,
    maxScale:
      values.gradingSystem === 'PERCENTAGE'
        ? values.scoreValue.trim()
          ? '100'
          : null
        : values.maxScale.trim() || null,
    activeBacklogs: values.activeBacklogs.trim()
      ? Number(values.activeBacklogs.trim())
      : null,
    remarks: values.remarks.trim() || null,
  }
}

export function EducationEditDrawer({
  open,
  onOpenChange,
  studentId,
  education,
  defaultSortOrder,
  onSaved,
  onReloadLatest,
}: {
  open: boolean
  onOpenChange: (next: boolean) => void
  studentId: string
  education: StudentProfileEducationItem | null
  defaultSortOrder: number
  onSaved: (message: string) => void
  onReloadLatest: DrawerReloadLatestHandler
}) {
  const isEditing = Boolean(education?.id)
  const [baseline, setBaseline] = useState<EduFormState>(() => toInitialEduState(education))
  const [values, setValues] = useState<EduFormState>(baseline)
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [formError, setFormError] = useState<string | null>(null)
  const [isConflict, setIsConflict] = useState(false)
  const [isSaving, setIsSaving] = useState(false)
  const { reloadSeq, handleReloadLatest } = useDrawerReloadLatest(onReloadLatest, setFormError)

  useRunOnDrawerOpen(
    open,
    () => {
      const next = toInitialEduState(education)
      setBaseline(next)
      setValues(next)
      setErrors({})
      setFormError(null)
      setIsConflict(false)
    },
    `${studentId}:${education?.id ?? 'new'}:${reloadSeq}`
  )

  const isDirty =
    values.level !== baseline.level ||
    values.degreeName !== baseline.degreeName ||
    values.specialization !== baseline.specialization ||
    values.institution !== baseline.institution ||
    values.boardOrUniversity !== baseline.boardOrUniversity ||
    values.startYear !== baseline.startYear ||
    values.passingYear !== baseline.passingYear ||
    values.academicStatus !== baseline.academicStatus ||
    values.gradingSystem !== baseline.gradingSystem ||
    values.scoreValue !== baseline.scoreValue ||
    values.maxScale !== baseline.maxScale ||
    values.activeBacklogs !== baseline.activeBacklogs ||
    values.remarks !== baseline.remarks

  function validateForm(nextValues: EduFormState): Record<string, string> {
    const parsed = studentEducationItemSchema.safeParse(buildEducationPayload(nextValues))
    if (parsed.success) return {}
    const nextErrors: Record<string, string> = {}
    for (const issue of parsed.error.issues) {
      const key = String(issue.path[0] ?? 'level')
      if (!nextErrors[key]) nextErrors[key] = issue.message
    }
    return nextErrors
  }

  function handleBlurField(field: keyof EduFormState) {
    const allErrors = validateForm(values)
    setErrors((prev) => {
      const next = { ...prev }
      if (allErrors[field]) next[field] = allErrors[field]
      else delete next[field]
      return next
    })
  }

  async function handleSubmit() {
    const nextErrors = validateForm(values)
    if (Object.keys(nextErrors).length > 0) {
      setErrors(nextErrors)
      return
    }

    setIsSaving(true)
    setFormError(null)
    setIsConflict(false)

    const payload = buildEducationPayload(values)
    const result =
      isEditing && education?.id
        ? await mutateStudentEndpoint(
            `/api/students/${encodeURIComponent(studentId)}/educations/${encodeURIComponent(education.id)}`,
            'PATCH',
            {
              ...payload,
              expectedUpdatedAt: toIsoTimestamp(education.updatedAt),
            }
          )
        : await mutateStudentEndpoint(
            `/api/students/${encodeURIComponent(studentId)}/educations`,
            'POST',
            {
              ...payload,
              sortOrder: defaultSortOrder,
            }
          )

    setIsSaving(false)
    if (!result.ok) {
      setErrors((prev) => ({ ...prev, ...extractFieldErrors(result) }))
      setFormError(result.error || 'Could not save educational qualification.')
      setIsConflict(Boolean(result.isConflict))
      return
    }

    onOpenChange(false)
    onSaved(isEditing ? 'Qualification updated' : 'Qualification added')
  }

  return (
    <StudentSectionDrawer
      open={open}
      onOpenChange={onOpenChange}
      wide
      title={isEditing ? 'Edit Qualification' : 'Add Qualification'}
      description="Changes apply only to this qualification entry."
      isDirty={isDirty}
      isSaving={isSaving}
      formError={formError}
      isConflict={isConflict}
      onReloadLatest={() => void handleReloadLatest()}
      onSubmit={handleSubmit}
    >
      <div className="space-y-4">
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <FieldWrapper id="edu-level" label="Education Level" required error={errors.level}>
            <Select
              value={values.level}
              onValueChange={(val) => {
                setValues((p) => ({ ...p, level: val }))
                setErrors((p) => {
                  const n = { ...p }
                  delete n.level
                  return n
                })
              }}
            >
              <SelectTrigger id="edu-level" className={REG_SELECT_TRIGGER_CLASS}>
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

          <FieldWrapper
            id="edu-academic-status"
            label="Academic Status"
            error={errors.academicStatus}
          >
            <Select
              value={values.academicStatus || NONE_VALUE}
              onValueChange={(val) =>
                setValues((p) => ({
                  ...p,
                  academicStatus: val === NONE_VALUE ? '' : val,
                }))
              }
            >
              <SelectTrigger id="edu-academic-status" className={REG_SELECT_TRIGGER_CLASS}>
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
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <FieldWrapper
            id="edu-degree"
            label="Course / Degree Name"
            error={errors.degreeName}
          >
            <OutlinedInput
              id="edu-degree"
              name="degreeName"
              placeholder="e.g. B.E. Computer Science"
              value={values.degreeName}
              hasError={Boolean(errors.degreeName)}
              onChange={(e) => setValues((p) => ({ ...p, degreeName: e.target.value }))}
            />
          </FieldWrapper>

          <FieldWrapper
            id="edu-specialization"
            label="Specialization / Stream"
            error={errors.specialization}
          >
            <OutlinedInput
              id="edu-specialization"
              name="specialization"
              placeholder="e.g. Computer Science"
              value={values.specialization}
              hasError={Boolean(errors.specialization)}
              onChange={(e) =>
                setValues((p) => ({ ...p, specialization: e.target.value }))
              }
            />
          </FieldWrapper>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <FieldWrapper
            id="edu-institution"
            label="Institution / School"
            error={errors.institution}
          >
            <OutlinedInput
              id="edu-institution"
              name="institution"
              value={values.institution}
              hasError={Boolean(errors.institution)}
              onChange={(e) => setValues((p) => ({ ...p, institution: e.target.value }))}
            />
          </FieldWrapper>

          <FieldWrapper
            id="edu-board"
            label="Board / University"
            error={errors.boardOrUniversity}
          >
            <OutlinedInput
              id="edu-board"
              name="boardOrUniversity"
              value={values.boardOrUniversity}
              hasError={Boolean(errors.boardOrUniversity)}
              onChange={(e) =>
                setValues((p) => ({ ...p, boardOrUniversity: e.target.value }))
              }
            />
          </FieldWrapper>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <FieldWrapper id="edu-start-year" label="Start Year" error={errors.startYear}>
            <OutlinedInput
              id="edu-start-year"
              name="startYear"
              type="number"
              inputMode="numeric"
              min={1950}
              max={2100}
              placeholder="e.g. 2020"
              value={values.startYear}
              hasError={Boolean(errors.startYear)}
              onChange={(e) => setValues((p) => ({ ...p, startYear: e.target.value }))}
              onBlur={() => handleBlurField('startYear')}
            />
          </FieldWrapper>

          <FieldWrapper
            id="edu-passing-year"
            label="Passing Year"
            error={errors.passingYear}
          >
            <OutlinedInput
              id="edu-passing-year"
              name="passingYear"
              type="number"
              inputMode="numeric"
              min={1950}
              max={2100}
              placeholder="e.g. 2024"
              value={values.passingYear}
              hasError={Boolean(errors.passingYear)}
              onChange={(e) => setValues((p) => ({ ...p, passingYear: e.target.value }))}
              onBlur={() => handleBlurField('passingYear')}
            />
          </FieldWrapper>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <FieldWrapper
            id="edu-grading-system"
            label="Grading System"
            error={errors.gradingSystem}
          >
            <Select
              value={values.gradingSystem || NONE_VALUE}
              onValueChange={(val) => {
                const nextSystem = val === NONE_VALUE ? '' : val
                setValues((p) => ({
                  ...p,
                  gradingSystem: nextSystem,
                  maxScale:
                    nextSystem === 'PERCENTAGE'
                      ? '100'
                      : nextSystem === 'CGPA'
                        ? p.maxScale && p.maxScale !== '100'
                          ? p.maxScale
                          : '10'
                        : '',
                }))
                setErrors((p) => {
                  const n = { ...p }
                  delete n.gradingSystem
                  delete n.scoreValue
                  delete n.maxScale
                  return n
                })
              }}
            >
              <SelectTrigger id="edu-grading-system" className={REG_SELECT_TRIGGER_CLASS}>
                <SelectValue placeholder="Select" />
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

          <FieldWrapper
            id="edu-score"
            label={values.gradingSystem === 'PERCENTAGE' ? 'Percentage (%)' : 'Score'}
            error={errors.scoreValue}
          >
            <OutlinedInput
              id="edu-score"
              name="scoreValue"
              inputMode="decimal"
              placeholder={values.gradingSystem === 'CGPA' ? 'e.g. 8.5' : 'e.g. 86.5'}
              value={values.scoreValue}
              hasError={Boolean(errors.scoreValue)}
              onChange={(e) => {
                setValues((p) => ({ ...p, scoreValue: e.target.value }))
                setErrors((prev) => {
                  const next = { ...prev }
                  delete next.scoreValue
                  return next
                })
              }}
              onBlur={() => handleBlurField('scoreValue')}
            />
          </FieldWrapper>

          {values.gradingSystem === 'CGPA' ? (
            <FieldWrapper
              id="edu-max-scale"
              label="CGPA Scale"
              required
              error={errors.maxScale}
            >
              <OutlinedInput
                id="edu-max-scale"
                name="maxScale"
                inputMode="decimal"
                placeholder="10"
                value={values.maxScale}
                hasError={Boolean(errors.maxScale)}
                onChange={(e) => {
                  setValues((p) => ({ ...p, maxScale: e.target.value }))
                  setErrors((prev) => {
                    const next = { ...prev }
                    delete next.maxScale
                    return next
                  })
                }}
                onBlur={() => handleBlurField('maxScale')}
              />
            </FieldWrapper>
          ) : (
            <FieldWrapper
              id="edu-backlogs"
              label="Active Backlogs"
              error={errors.activeBacklogs}
            >
              <OutlinedInput
                id="edu-backlogs"
                name="activeBacklogs"
                type="number"
                inputMode="numeric"
                min={0}
                max={50}
                placeholder="0"
                value={values.activeBacklogs}
                hasError={Boolean(errors.activeBacklogs)}
                onChange={(e) =>
                  setValues((p) => ({ ...p, activeBacklogs: e.target.value }))
                }
                onBlur={() => handleBlurField('activeBacklogs')}
              />
            </FieldWrapper>
          )}
        </div>

        {values.gradingSystem === 'CGPA' && (
          <FieldWrapper
            id="edu-backlogs-cgpa"
            label="Active Backlogs"
            error={errors.activeBacklogs}
          >
            <OutlinedInput
              id="edu-backlogs-cgpa"
              name="activeBacklogs"
              type="number"
              inputMode="numeric"
              min={0}
              max={50}
              placeholder="0"
              value={values.activeBacklogs}
              hasError={Boolean(errors.activeBacklogs)}
              onChange={(e) =>
                setValues((p) => ({ ...p, activeBacklogs: e.target.value }))
              }
              onBlur={() => handleBlurField('activeBacklogs')}
            />
          </FieldWrapper>
        )}

        <FieldWrapper id="edu-remarks" label="Remarks" error={errors.remarks}>
          <OutlinedTextarea
            id="edu-remarks"
            name="remarks"
            placeholder="Optional notes"
            value={values.remarks}
            hasError={Boolean(errors.remarks)}
            onChange={(e) => setValues((p) => ({ ...p, remarks: e.target.value }))}
          />
        </FieldWrapper>
      </div>
    </StudentSectionDrawer>
  )
}
