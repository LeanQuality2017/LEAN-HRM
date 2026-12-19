'use client'

import { useState } from 'react'
import { AlertCircle, Loader2, RefreshCw } from 'lucide-react'
import { Button } from '@/components/ui/button'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import {
  STUDENT_STATUSES,
  STUDENT_TRAINING_MODES,
  fmtDate,
  fmtMoney,
  type StudentTrainingMode,
} from '@/lib/constants'
import {
  STUDENT_STATUS_LABELS,
  TRAINING_MODE_LABELS,
  type BatchOption,
  type CourseOption,
  type FieldErrorMap,
  type StudentRegistrationFormState,
} from '../registration-types'
import {
  FieldWrapper,
  OutlinedInput,
  REG_OUTLINE_BUTTON_CLASS,
  REG_SELECT_TRIGGER_CLASS,
  SectionHeading,
} from '../form-primitives'

const NONE_VALUE = '__none__'

export function TrainingStep({
  formState,
  initialCourses,
  initialBatches,
  initialLoadError,
  fieldErrors,
  onChange,
}: {
  formState: StudentRegistrationFormState
  initialCourses: ReadonlyArray<CourseOption>
  initialBatches: ReadonlyArray<BatchOption>
  initialLoadError?: string | null
  fieldErrors: FieldErrorMap
  onChange: (
    patch: Partial<StudentRegistrationFormState>,
    clearErrors?: string[]
  ) => void
}) {
  const [courses, setCourses] = useState<CourseOption[]>([...initialCourses])
  const [batches, setBatches] = useState<BatchOption[]>([...initialBatches])
  const [loadingOptions, setLoadingOptions] = useState(false)
  const [loadError, setLoadError] = useState<string | null>(initialLoadError ?? null)

  const companyCourses = courses.filter((c) => c.companyId === formState.companyId)
  const companyBatches = batches.filter((b) => b.companyId === formState.companyId)
  const filteredBatches = formState.courseId
    ? companyBatches.filter((b) => b.courseId === formState.courseId)
    : companyBatches

  const selectedCourse = companyCourses.find((c) => c.id === formState.courseId) ?? null
  const selectedBatch = companyBatches.find((b) => b.id === formState.batchId) ?? null

  async function refreshTrainingOptions() {
    setLoadingOptions(true)
    setLoadError(null)
    try {
      const [coursesRes, batchesRes] = await Promise.all([
        fetch('/api/courses', { cache: 'no-store' }),
        fetch('/api/batches', { cache: 'no-store' }),
      ])
      const coursesJson = await coursesRes.json().catch(() => ({}))
      const batchesJson = await batchesRes.json().catch(() => ({}))
      if (!coursesRes.ok || !batchesRes.ok) {
        setLoadError(
          coursesJson.error || batchesJson.error || 'Could not load courses and batches.'
        )
        return
      }
      const nextCourses = Array.isArray(coursesJson.data)
        ? (coursesJson.data as Array<{
            id: string
            companyId: string
            code: string
            name: string
            durationWeeks: number
            fee: string
          }>)
        : []
      const nextBatches = Array.isArray(batchesJson.data)
        ? (batchesJson.data as Array<{
            id: string
            companyId: string
            courseId: string
            name: string
            startDate: string
            endDate: string | null
            capacity: number
            status: string
            course?: { name: string; code: string }
          }>).map((b) => ({
            id: b.id,
            companyId: b.companyId,
            courseId: b.courseId,
            name: b.name,
            startDate: b.startDate,
            endDate: b.endDate,
            capacity: b.capacity,
            status: b.status,
            courseName: b.course?.name ?? '',
            courseCode: b.course?.code ?? '',
          }))
        : []
      setCourses(nextCourses)
      setBatches(nextBatches)
    } catch {
      setLoadError('Network error while loading courses and batches.')
    } finally {
      setLoadingOptions(false)
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <SectionHeading
          title="Training"
          subtitle="Select intended course or assign a batch upon final registration."
        />
        <Button
          type="button"
          variant="outline"
          onClick={() => void refreshTrainingOptions()}
          disabled={loadingOptions}
          className={REG_OUTLINE_BUTTON_CLASS}
        >
          {loadingOptions ? (
            <Loader2 className="h-4 w-4 mr-1.5 animate-spin motion-reduce:animate-none" aria-hidden="true" />
          ) : (
            <RefreshCw className="h-4 w-4 mr-1.5" aria-hidden="true" />
          )}
          Refresh
        </Button>
      </div>

      {loadError && (
        <div
          role="alert"
          className="flex flex-wrap items-center justify-between gap-3 rounded-[6px] border border-[#B91C1C]/30 bg-[#B91C1C]/5 dark:border-destructive/40 dark:bg-destructive/10 px-4 py-3 text-[13px] text-[#B91C1C] dark:text-destructive"
        >
          <span className="inline-flex items-center gap-2">
            <AlertCircle className="h-4 w-4 shrink-0" aria-hidden="true" />
            {loadError}
          </span>
          <Button
            type="button"
            variant="outline"
            onClick={() => void refreshTrainingOptions()}
            disabled={loadingOptions}
            className="min-h-9 h-9 rounded-[6px] text-[13px]"
          >
            Retry
          </Button>
        </div>
      )}

      {loadingOptions && companyCourses.length === 0 ? (
        <div aria-busy="true" className="py-8 flex items-center gap-2 text-[14px] text-[#52525B] dark:text-muted-foreground">
          <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
          Loading authorized institute courses and batches...
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-x-6 gap-y-5">
          <FieldWrapper
            id="reg-courseId"
            label="Intended Course"
            hint={
              companyCourses.length === 0
                ? 'No courses configured for this institute yet.'
                : selectedCourse
                  ? `${selectedCourse.durationWeeks} weeks · Fee ${fmtMoney(selectedCourse.fee)}`
                  : 'You may choose a course without assigning a batch yet.'
            }
            error={fieldErrors.courseId}
          >
            <Select
              value={formState.courseId || NONE_VALUE}
              disabled={companyCourses.length === 0}
              onValueChange={(value) => {
                const nextCourseId = value === NONE_VALUE ? '' : value
                const currentBatch = companyBatches.find((b) => b.id === formState.batchId)
                const keepBatch =
                  !nextCourseId || (currentBatch && currentBatch.courseId === nextCourseId)
                onChange(
                  {
                    courseId: nextCourseId,
                    ...(keepBatch ? {} : { batchId: '', enrolledAt: '' }),
                  },
                  ['courseId', 'batchId']
                )
              }}
            >
              <SelectTrigger
                id="reg-courseId"
                aria-invalid={Boolean(fieldErrors.courseId)}
                className={REG_SELECT_TRIGGER_CLASS}
              >
                <SelectValue
                  placeholder={
                    companyCourses.length === 0 ? 'No courses available' : 'Select course'
                  }
                />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={NONE_VALUE}>Not selected</SelectItem>
                {companyCourses.map((c) => (
                  <SelectItem key={c.id} value={c.id}>
                    {c.name} ({c.code})
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </FieldWrapper>

          <FieldWrapper
            id="reg-batchId"
            label="Batch"
            hint={
              filteredBatches.length === 0
                ? formState.courseId
                  ? 'No batches available for the selected course.'
                  : 'No batches available yet.'
                : selectedBatch
                  ? `Starts ${fmtDate(selectedBatch.startDate)} · Capacity ${selectedBatch.capacity} · ${selectedBatch.status}`
                  : 'Enrollment is created only when you submit registration.'
            }
            error={fieldErrors.batchId}
          >
            <Select
              value={formState.batchId || NONE_VALUE}
              disabled={filteredBatches.length === 0}
              onValueChange={(value) => {
                const nextBatchId = value === NONE_VALUE ? '' : value
                const matchedBatch = companyBatches.find((b) => b.id === nextBatchId)
                onChange(
                  {
                    batchId: nextBatchId,
                    ...(matchedBatch && !formState.courseId
                      ? { courseId: matchedBatch.courseId }
                      : {}),
                    ...(!nextBatchId ? { enrolledAt: '' } : {}),
                  },
                  ['batchId', 'courseId']
                )
              }}
            >
              <SelectTrigger
                id="reg-batchId"
                aria-invalid={Boolean(fieldErrors.batchId)}
                className={REG_SELECT_TRIGGER_CLASS}
              >
                <SelectValue
                  placeholder={
                    filteredBatches.length === 0 ? 'No batches available' : 'Assign batch later'
                  }
                />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={NONE_VALUE}>Assign later (No batch)</SelectItem>
                {filteredBatches.map((b) => (
                  <SelectItem key={b.id} value={b.id}>
                    {b.name} ({b.courseName})
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </FieldWrapper>

          <FieldWrapper
            id="reg-trainingMode"
            label="Training Mode"
            error={fieldErrors.trainingMode}
          >
            <Select
              value={formState.trainingMode || NONE_VALUE}
              onValueChange={(value) =>
                onChange(
                  {
                    trainingMode:
                      value === NONE_VALUE ? '' : (value as StudentTrainingMode),
                  },
                  ['trainingMode']
                )
              }
            >
              <SelectTrigger
                id="reg-trainingMode"
                aria-invalid={Boolean(fieldErrors.trainingMode)}
                className={REG_SELECT_TRIGGER_CLASS}
              >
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

          <FieldWrapper
            id="reg-enrolledAt"
            label="Enrollment Date"
            hint={
              formState.batchId
                ? 'Defaults to registration timestamp if left blank.'
                : 'Applicable when assigning a batch.'
            }
            error={fieldErrors.enrolledAt}
          >
            <OutlinedInput
              id="reg-enrolledAt"
              name="enrolledAt"
              type="date"
              disabled={!formState.batchId}
              value={formState.enrolledAt}
              hasError={Boolean(fieldErrors.enrolledAt)}
              onChange={(e) => onChange({ enrolledAt: e.target.value }, ['enrolledAt'])}
            />
          </FieldWrapper>

          <FieldWrapper
            id="reg-status"
            label="Training Status"
            hint="If Enquiry is selected with a batch, status updates to Enrolled on registration."
            error={fieldErrors.status}
          >
            <Select
              value={formState.status || 'ENQUIRY'}
              onValueChange={(value) => onChange({ status: value }, ['status'])}
            >
              <SelectTrigger
                id="reg-status"
                aria-invalid={Boolean(fieldErrors.status)}
                className={REG_SELECT_TRIGGER_CLASS}
              >
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {STUDENT_STATUSES.map((st) => (
                  <SelectItem key={st} value={st}>
                    {STUDENT_STATUS_LABELS[st] ?? st.replaceAll('_', ' ')}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </FieldWrapper>
        </div>
      )}
    </div>
  )
}
