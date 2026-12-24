'use client'

import { useState } from 'react'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { Textarea } from '@/components/ui/textarea'
import { STUDENT_STATUS, STUDENT_TRAINING_MODES } from '@/lib/constants'
import { mutateStudentEndpoint } from '@/lib/institute/student-profile-client-api'
import {
  STUDENT_STATUS_DISPLAY_LABELS,
  type StudentProfileBatchSummary,
  type StudentProfileDetail,
} from '@/lib/institute/student-profile-view'
import { FieldWrapper, REG_SELECT_TRIGGER_CLASS } from '../form-primitives'
import { TRAINING_MODE_LABELS } from '../registration-types'
import { StudentSectionDrawer } from './student-section-drawer'
import { useRunOnDrawerOpen } from './use-run-on-drawer-open'

const NONE_VALUE = '__none__'

export function EnrollBatchDrawer({
  open,
  onOpenChange,
  student,
  batches,
  onSaved,
}: {
  open: boolean
  onOpenChange: (next: boolean) => void
  student: StudentProfileDetail
  batches: ReadonlyArray<StudentProfileBatchSummary>
  onSaved: (message: string) => void
}) {
  const [batchId, setBatchId] = useState('')
  const [trainingMode, setTrainingMode] = useState(student.intendedTrainingMode ?? '')
  const [remarks, setRemarks] = useState('')
  const [formError, setFormError] = useState<string | null>(null)
  const [isSaving, setIsSaving] = useState(false)

  const eligibleBatches = batches.filter((b) => b.status !== 'COMPLETED')

  useRunOnDrawerOpen(
    open,
    () => {
      setBatchId('')
      setTrainingMode(student.intendedTrainingMode ?? '')
      setRemarks('')
      setFormError(null)
    },
    student.id
  )

  async function handleSubmit() {
    if (!batchId) {
      setFormError('Please select a batch.')
      return
    }
    setIsSaving(true)
    setFormError(null)

    const result = await mutateStudentEndpoint(
      `/api/students/${encodeURIComponent(student.id)}/enrollments`,
      'POST',
      {
        batchId,
        trainingMode: trainingMode || null,
        remarks: remarks.trim() || null,
      }
    )

    setIsSaving(false)
    if (!result.ok) {
      setFormError(result.error || 'Could not enroll student in batch.')
      return
    }

    onOpenChange(false)
    onSaved('Student enrolled in batch')
  }

  return (
    <StudentSectionDrawer
      open={open}
      onOpenChange={onOpenChange}
      title="Enroll in Batch"
      description="Assign the student to an active or upcoming training batch."
      isDirty={Boolean(batchId || remarks)}
      isSaving={isSaving}
      formError={formError}
      onSubmit={handleSubmit}
    >
      <div className="space-y-4">
        <FieldWrapper id="enroll-batch-select" label="Batch" required>
          <Select value={batchId || NONE_VALUE} onValueChange={(v) => setBatchId(v === NONE_VALUE ? '' : v)}>
            <SelectTrigger id="enroll-batch-select" className={REG_SELECT_TRIGGER_CLASS}>
              <SelectValue placeholder="Select batch" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={NONE_VALUE}>Select batch...</SelectItem>
              {eligibleBatches.map((b) => (
                <SelectItem key={b.id} value={b.id}>
                  {b.name} {b.course?.code ? `(${b.course.code})` : ''} · {b.status}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </FieldWrapper>

        <FieldWrapper id="enroll-training-mode" label="Training Mode">
          <Select value={trainingMode || NONE_VALUE} onValueChange={(v) => setTrainingMode(v === NONE_VALUE ? '' : v)}>
            <SelectTrigger id="enroll-training-mode" className={REG_SELECT_TRIGGER_CLASS}>
              <SelectValue placeholder="Select mode" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={NONE_VALUE}>Default</SelectItem>
              {STUDENT_TRAINING_MODES.map((m) => (
                <SelectItem key={m} value={m}>
                  {TRAINING_MODE_LABELS[m]}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </FieldWrapper>

        <FieldWrapper id="enroll-remarks" label="Remarks">
          <Textarea
            id="enroll-remarks"
            rows={3}
            value={remarks}
            onChange={(e) => setRemarks(e.target.value)}
            placeholder="Optional admission or batch notes"
          />
        </FieldWrapper>
      </div>
    </StudentSectionDrawer>
  )
}

export function EnrollmentManageDrawer({
  open,
  onOpenChange,
  studentId,
  enrollmentId,
  currentBatchName,
  batches,
  onSaved,
}: {
  open: boolean
  onOpenChange: (next: boolean) => void
  studentId: string
  enrollmentId: string | null
  currentBatchName: string
  batches: ReadonlyArray<StudentProfileBatchSummary>
  onSaved: (message: string) => void
}) {
  const [action, setAction] = useState<'COMPLETE' | 'DROP' | 'TRANSFER'>('COMPLETE')
  const [targetBatchId, setTargetBatchId] = useState('')
  const [reason, setReason] = useState('')
  const [formError, setFormError] = useState<string | null>(null)
  const [isSaving, setIsSaving] = useState(false)

  const transferBatches = batches.filter((b) => b.status !== 'COMPLETED')

  useRunOnDrawerOpen(
    open,
    () => {
      setAction('COMPLETE')
      setTargetBatchId('')
      setReason('')
      setFormError(null)
    },
    enrollmentId ?? ''
  )

  async function handleSubmit() {
    if (!enrollmentId) return
    setIsSaving(true)
    setFormError(null)

    const result = await mutateStudentEndpoint(
      `/api/students/${encodeURIComponent(studentId)}/enrollments`,
      'PATCH',
      {
        enrollmentId,
        action,
        targetBatchId: action === 'TRANSFER' ? targetBatchId || null : null,
        reason: reason.trim() || null,
      }
    )

    setIsSaving(false)
    if (!result.ok) {
      setFormError(result.error || 'Could not update enrollment.')
      return
    }

    onOpenChange(false)
    onSaved(
      action === 'COMPLETE'
        ? 'Batch enrollment marked completed'
        : action === 'DROP'
          ? 'Batch enrollment dropped'
          : 'Student transferred to new batch'
    )
  }

  return (
    <StudentSectionDrawer
      open={open}
      onOpenChange={onOpenChange}
      title="Manage Batch Enrollment"
      description={`Current batch: ${currentBatchName}`}
      isDirty={Boolean(reason || targetBatchId || action !== 'COMPLETE')}
      isSaving={isSaving}
      formError={formError}
      onSubmit={handleSubmit}
    >
      <div className="space-y-4">
        <FieldWrapper id="enrollment-action-select" label="Action" required>
          <Select value={action} onValueChange={(v) => setAction(v as 'COMPLETE' | 'DROP' | 'TRANSFER')}>
            <SelectTrigger id="enrollment-action-select" className={REG_SELECT_TRIGGER_CLASS}>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="COMPLETE">Mark Completed</SelectItem>
              <SelectItem value="TRANSFER">Transfer to Another Batch</SelectItem>
              <SelectItem value="DROP">Drop from Batch</SelectItem>
            </SelectContent>
          </Select>
        </FieldWrapper>

        {action === 'TRANSFER' && (
          <FieldWrapper id="transfer-batch-select" label="Target Batch" required>
            <Select value={targetBatchId || NONE_VALUE} onValueChange={(v) => setTargetBatchId(v === NONE_VALUE ? '' : v)}>
              <SelectTrigger id="transfer-batch-select" className={REG_SELECT_TRIGGER_CLASS}>
                <SelectValue placeholder="Select target batch" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={NONE_VALUE}>Select batch...</SelectItem>
                {transferBatches.map((b) => (
                  <SelectItem key={b.id} value={b.id}>
                    {b.name} {b.course?.code ? `(${b.course.code})` : ''}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </FieldWrapper>
        )}

        <FieldWrapper
          id="enrollment-reason"
          label={action === 'DROP' ? 'Drop Reason' : 'Remarks / Reason'}
          required={action === 'DROP'}
        >
          <Textarea
            id="enrollment-reason"
            rows={3}
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            placeholder={action === 'DROP' ? 'Minimum 3 characters required' : 'Optional note'}
          />
        </FieldWrapper>
      </div>
    </StudentSectionDrawer>
  )
}

const TRAINING_STATUS_OPTIONS = [
  STUDENT_STATUS.ENQUIRY,
  STUDENT_STATUS.ENROLLED,
  STUDENT_STATUS.IN_TRAINING,
  STUDENT_STATUS.TRAINED,
  STUDENT_STATUS.DROPPED,
] as const

export function StudentStatusDrawer({
  open,
  onOpenChange,
  student,
  batches,
  onSaved,
}: {
  open: boolean
  onOpenChange: (next: boolean) => void
  student: StudentProfileDetail
  batches: ReadonlyArray<StudentProfileBatchSummary>
  onSaved: (message: string, updated?: StudentProfileDetail) => void
}) {
  const initialStatus = TRAINING_STATUS_OPTIONS.includes(
    student.status as (typeof TRAINING_STATUS_OPTIONS)[number]
  )
    ? student.status
    : STUDENT_STATUS.IN_TRAINING
  const [status, setStatus] = useState(initialStatus)
  const [reason, setReason] = useState('')
  const [rejoinBatchId, setRejoinBatchId] = useState('')
  const [formError, setFormError] = useState<string | null>(null)
  const [isSaving, setIsSaving] = useState(false)

  const isRejoining =
    student.status === STUDENT_STATUS.DROPPED &&
    (status === STUDENT_STATUS.ENROLLED || status === STUDENT_STATUS.IN_TRAINING)
  const eligibleBatches = batches.filter((b) => b.status !== 'COMPLETED')

  useRunOnDrawerOpen(
    open,
    () => {
      setStatus(initialStatus)
      setReason('')
      setRejoinBatchId('')
      setFormError(null)
    },
    student.id
  )

  async function handleSubmit() {
    if (isRejoining && !rejoinBatchId) return setFormError('Select a batch to rejoin')
    setIsSaving(true)
    setFormError(null)

    const result = await mutateStudentEndpoint<StudentProfileDetail>(
      `/api/students/${encodeURIComponent(student.id)}/status`,
      'POST',
      {
        status,
        reason: reason.trim() || null,
        batchId: isRejoining && rejoinBatchId ? rejoinBatchId : null,
      }
    )

    setIsSaving(false)
    if (!result.ok) {
      setFormError(result.error || 'Could not update student status.')
      return
    }

    onOpenChange(false)
    onSaved('Student training status updated', result.data)
  }

  return (
    <StudentSectionDrawer
      open={open}
      onOpenChange={onOpenChange}
      title="Update Training Status"
      description="Transition training stage, record a dropout, or rejoin a dropped student."
      isDirty={status !== student.status || Boolean(reason || rejoinBatchId)}
      isSaving={isSaving}
      formError={formError}
      onSubmit={handleSubmit}
    >
      <div className="space-y-4">
        <FieldWrapper id="student-status-select" label="Training Status" required>
          <Select value={status} onValueChange={setStatus}>
            <SelectTrigger id="student-status-select" className={REG_SELECT_TRIGGER_CLASS}>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {TRAINING_STATUS_OPTIONS.map((s) => (
                <SelectItem key={s} value={s}>
                  {STUDENT_STATUS_DISPLAY_LABELS[s] ?? s}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </FieldWrapper>

        {isRejoining && (
          <FieldWrapper id="rejoin-batch-select" label="Select batch to rejoin (required)">
            <Select value={rejoinBatchId || NONE_VALUE} onValueChange={(v) => setRejoinBatchId(v === NONE_VALUE ? '' : v)}>
              <SelectTrigger id="rejoin-batch-select" className={REG_SELECT_TRIGGER_CLASS}>
                <SelectValue placeholder="Choose a batch" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={NONE_VALUE}>No batch yet</SelectItem>
                {eligibleBatches.map((b) => (
                  <SelectItem key={b.id} value={b.id}>
                    {b.name} {b.course?.code ? `(${b.course.code})` : ''}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </FieldWrapper>
        )}

        <FieldWrapper
          id="status-reason"
          label={status === STUDENT_STATUS.DROPPED ? 'Dropout Reason' : 'Reason / Remarks'}
          required={status === STUDENT_STATUS.DROPPED}
        >
          <Textarea
            id="status-reason"
            rows={3}
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            placeholder={
              status === STUDENT_STATUS.DROPPED
                ? 'Required: reason for dropping out (min 3 characters)'
                : 'Optional note for status change'
            }
          />
        </FieldWrapper>
      </div>
    </StudentSectionDrawer>
  )
}
