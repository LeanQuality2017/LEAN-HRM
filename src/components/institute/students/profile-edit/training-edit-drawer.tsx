'use client'

import { useState } from 'react'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { STUDENT_TRAINING_MODES } from '@/lib/constants'
import {
  extractFieldErrors,
  mutateStudentEndpoint,
} from '@/lib/institute/student-profile-client-api'
import {
  toIsoTimestamp,
  type StudentProfileCourseSummary,
  type StudentProfileDetail,
} from '@/lib/institute/student-profile-view'
import { FieldWrapper, REG_SELECT_TRIGGER_CLASS } from '../form-primitives'
import { TRAINING_MODE_LABELS } from '../registration-types'
import { StudentSectionDrawer } from './student-section-drawer'
import {
  useDrawerReloadLatest,
  useRunOnDrawerOpen,
  type DrawerReloadLatestHandler,
} from './use-run-on-drawer-open'

const NONE_VALUE = '__none__'

export function TrainingEditDrawer({
  open,
  onOpenChange,
  student,
  courses,
  onSaved,
  onReloadLatest,
}: {
  open: boolean
  onOpenChange: (next: boolean) => void
  student: StudentProfileDetail
  courses: ReadonlyArray<StudentProfileCourseSummary>
  onSaved: (message: string, updated?: StudentProfileDetail) => void
  onReloadLatest: DrawerReloadLatestHandler
}) {
  const [baseline, setBaseline] = useState(() => ({
    courseId: student.intendedCourseId ?? '',
    trainingMode: student.intendedTrainingMode ?? '',
  }))
  const [courseId, setCourseId] = useState(baseline.courseId)
  const [trainingMode, setTrainingMode] = useState(baseline.trainingMode)
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [formError, setFormError] = useState<string | null>(null)
  const [isConflict, setIsConflict] = useState(false)
  const [isSaving, setIsSaving] = useState(false)
  const { reloadSeq, handleReloadLatest } = useDrawerReloadLatest(onReloadLatest, setFormError)

  useRunOnDrawerOpen(
    open,
    () => {
      const next = {
        courseId: student.intendedCourseId ?? '',
        trainingMode: student.intendedTrainingMode ?? '',
      }
      setBaseline(next)
      setCourseId(next.courseId)
      setTrainingMode(next.trainingMode)
      setErrors({})
      setFormError(null)
      setIsConflict(false)
    },
    `${student.id}:${reloadSeq}`
  )

  const isDirty = courseId !== baseline.courseId || trainingMode !== baseline.trainingMode

  async function handleSubmit() {
    setIsSaving(true)
    setFormError(null)
    setIsConflict(false)

    const result = await mutateStudentEndpoint<StudentProfileDetail>(
      `/api/students/${encodeURIComponent(student.id)}`,
      'PATCH',
      {
        expectedUpdatedAt: toIsoTimestamp(student.updatedAt),
        courseId: courseId || null,
        trainingMode: trainingMode || null,
      }
    )

    setIsSaving(false)
    if (!result.ok) {
      setErrors((prev) => ({ ...prev, ...extractFieldErrors(result) }))
      setFormError(result.error || 'Could not update training preferences.')
      setIsConflict(Boolean(result.isConflict))
      return
    }

    onOpenChange(false)
    onSaved('Training preferences updated', result.data)
  }

  return (
    <StudentSectionDrawer
      open={open}
      onOpenChange={onOpenChange}
      title="Edit Training Preferences"
      description="Updates intended course and preferred mode only. Batch enrollments and fees are managed separately."
      isDirty={isDirty}
      isSaving={isSaving}
      formError={formError}
      isConflict={isConflict}
      onReloadLatest={() => void handleReloadLatest()}
      onSubmit={handleSubmit}
    >
      <div className="space-y-4">
        <FieldWrapper
          id="edit-training-course"
          label="Intended Course"
          error={errors.courseId}
        >
          <Select
            value={courseId || NONE_VALUE}
            onValueChange={(val) => setCourseId(val === NONE_VALUE ? '' : val)}
          >
            <SelectTrigger id="edit-training-course" className={REG_SELECT_TRIGGER_CLASS}>
              <SelectValue placeholder="Select course" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={NONE_VALUE}>Not assigned</SelectItem>
              {courses.map((c) => (
                <SelectItem key={c.id} value={c.id}>
                  {c.name} ({c.code})
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </FieldWrapper>

        <FieldWrapper
          id="edit-training-mode"
          label="Preferred Training Mode"
          error={errors.trainingMode}
        >
          <Select
            value={trainingMode || NONE_VALUE}
            onValueChange={(val) => setTrainingMode(val === NONE_VALUE ? '' : val)}
          >
            <SelectTrigger id="edit-training-mode" className={REG_SELECT_TRIGGER_CLASS}>
              <SelectValue placeholder="Select mode" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={NONE_VALUE}>Not specified</SelectItem>
              {STUDENT_TRAINING_MODES.map((m) => (
                <SelectItem key={m} value={m}>
                  {TRAINING_MODE_LABELS[m]}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </FieldWrapper>
      </div>
    </StudentSectionDrawer>
  )
}
