'use client'

import { useState } from 'react'
import { BookOpen, Download, Plus } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { fmtMoney } from '@/lib/constants'
import {
  formatBatchStatus,
  formatEnrollmentStatus,
  formatStudentCalendarDate,
  formatStudentStatus,
  formatTrainingMode,
  type StudentProfileBatchSummary,
  type StudentProfileCourseSummary,
  type StudentProfileDetail,
} from '@/lib/institute/student-profile-view'
import {
  EnrollBatchDrawer,
  EnrollmentManageDrawer,
  StudentStatusDrawer,
} from '../profile-edit/batch-enrollment-drawer'
import { SectionEditButton } from '../profile-edit/section-edit-button'
import { TrainingEditDrawer } from '../profile-edit/training-edit-drawer'
import {
  ProfileEmptyState,
  ProfileFieldRow,
  ProfileSectionHeading,
} from './profile-tab-primitives'

export function StudentTrainingTab({
  student,
  courses,
  batches = [],
  isArchived,
  onSaved,
  onReloadLatest,
}: {
  student: StudentProfileDetail
  courses: ReadonlyArray<StudentProfileCourseSummary>
  batches?: ReadonlyArray<StudentProfileBatchSummary>
  isArchived: boolean
  onSaved: (message: string, updated?: StudentProfileDetail) => void
  onReloadLatest: () => Promise<boolean | void>
}) {
  const [editOpen, setEditOpen] = useState(false)
  const [statusOpen, setStatusOpen] = useState(false)
  const [enrollOpen, setEnrollOpen] = useState(false)
  const [managingEnrollment, setManagingEnrollment] = useState<{
    id: string
    batchName: string
  } | null>(null)
  const enrollments = student.enrollments ?? []
  const intendedCourseLabel = student.intendedCourse
    ? `${student.intendedCourse.name} (${student.intendedCourse.code})`
    : '—'

  return (
    <div className="space-y-8">
      <section aria-labelledby="training-overview-heading" className="space-y-3">
        <ProfileSectionHeading
          id="training-overview-heading"
          title="Training Overview"
          action={
            !isArchived && (
              <div className="flex items-center gap-2">
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className="h-9 rounded-[6px]"
                  onClick={() => setStatusOpen(true)}
                >
                  Update Status
                </Button>
                <SectionEditButton
                  ariaLabel="Edit training preferences"
                  onClick={() => setEditOpen(true)}
                />
              </div>
            )
          }
        />
        <dl className="space-y-1">
          <ProfileFieldRow
            label="Training Status"
            value={formatStudentStatus(student.status)}
          />
          <ProfileFieldRow label="Intended Course" value={intendedCourseLabel} />
          <ProfileFieldRow
            label="Preferred Mode"
            value={formatTrainingMode(student.intendedTrainingMode)}
          />
        </dl>
      </section>

      <section aria-labelledby="training-enrollments-heading" className="space-y-3">
        <ProfileSectionHeading
          id="training-enrollments-heading"
          title="Batch Enrollments"
          count={enrollments.length}
          action={
            !isArchived &&
            batches.length > 0 && (
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="h-9 rounded-[6px]"
                onClick={() => setEnrollOpen(true)}
              >
                <Plus className="h-4 w-4 mr-1" /> Enroll in Batch
              </Button>
            )
          }
        />

        {enrollments.length === 0 ? (
          <ProfileEmptyState
            icon={BookOpen}
            title="No batch enrollments yet"
            description="This student is not currently enrolled in a training batch."
          />
        ) : (
          <ul className="divide-y divide-border/60">
            {enrollments.map((enrollment) => {
              const batch = enrollment.batch
              const course = batch?.course
              const scheduleStart = batch?.startDate
                ? formatStudentCalendarDate(batch.startDate)
                : null
              const scheduleEnd = batch?.endDate
                ? formatStudentCalendarDate(batch.endDate)
                : null
              const schedule =
                scheduleStart && scheduleStart !== '—'
                  ? scheduleEnd && scheduleEnd !== '—'
                    ? `${scheduleStart} - ${scheduleEnd}`
                    : `Starts ${scheduleStart}`
                  : '—'

              return (
                <li
                  key={enrollment.id}
                  className="py-5 first:pt-2 last:pb-0 space-y-3"
                >
                  <div className="flex flex-col gap-1 sm:flex-row sm:items-baseline sm:justify-between">
                    <div className="min-w-0">
                      <h3 className="text-[15px] font-semibold text-[#09090B] dark:text-foreground break-words">
                        {batch?.name ?? 'Assigned Batch'}
                      </h3>
                      <p className="mt-0.5 text-[13px] text-[#64615D] dark:text-muted-foreground break-words">
                        {course
                          ? `${course.name} (${course.code})`
                          : 'Course metadata unavailable'}
                      </p>
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      <span className="text-[13px] font-medium text-[#92400E] dark:text-amber-400">
                        {formatEnrollmentStatus(enrollment.status)}
                      </span>
                      {!isArchived && enrollment.status === 'ACTIVE' && (
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          className="h-8 rounded-[6px] text-xs"
                          onClick={() =>
                            setManagingEnrollment({
                              id: enrollment.id,
                              batchName: batch?.name ?? 'Assigned Batch',
                            })
                          }
                        >
                          Manage
                        </Button>
                      )}
                      {enrollment.status === 'COMPLETED' && (
                        <Button
                          asChild
                          type="button"
                          variant="outline"
                          size="sm"
                          className="h-8 rounded-[6px] text-xs"
                        >
                          <a
                            href={`/api/students/${encodeURIComponent(student.id)}/enrollments/${encodeURIComponent(enrollment.id)}/certificate`}
                            download
                          >
                            <Download className="h-3.5 w-3.5 mr-1" /> Certificate
                          </a>
                        </Button>
                      )}
                    </div>
                  </div>

                  <dl className="grid grid-cols-1 md:grid-cols-2 gap-x-8 gap-y-1">
                    <ProfileFieldRow
                      label="Enrolled On"
                      value={formatStudentCalendarDate(enrollment.enrolledAt)}
                      tabular={Boolean(enrollment.enrolledAt)}
                    />
                    <ProfileFieldRow
                      label="Training Mode"
                      value={formatTrainingMode(
                        enrollment.trainingMode ?? student.intendedTrainingMode
                      )}
                    />
                    <ProfileFieldRow
                      label="Batch Status"
                      value={formatBatchStatus(batch?.status)}
                    />
                    <ProfileFieldRow
                      label="Batch Schedule"
                      value={schedule}
                      tabular={schedule !== '—'}
                    />
                    {course?.durationWeeks !== undefined && (
                      <ProfileFieldRow
                        label="Course Duration"
                        value={`${course.durationWeeks} weeks`}
                        tabular
                      />
                    )}
                    {course?.fee !== undefined && course?.fee !== null && (
                      <ProfileFieldRow
                        label="Course Fee"
                        value={fmtMoney(course.fee)}
                        tabular
                      />
                    )}
                  </dl>
                </li>
              )
            })}
          </ul>
        )}
      </section>

      {!isArchived && (
        <>
          <TrainingEditDrawer
            open={editOpen}
            onOpenChange={setEditOpen}
            student={student}
            courses={courses}
            onSaved={onSaved}
            onReloadLatest={onReloadLatest}
          />
          <StudentStatusDrawer
            open={statusOpen}
            onOpenChange={setStatusOpen}
            student={student}
            batches={batches}
            onSaved={onSaved}
          />
          <EnrollBatchDrawer
            open={enrollOpen}
            onOpenChange={setEnrollOpen}
            student={student}
            batches={batches}
            onSaved={(msg) => {
              onSaved(msg)
              void onReloadLatest()
            }}
          />
          <EnrollmentManageDrawer
            open={Boolean(managingEnrollment)}
            onOpenChange={(next) => {
              if (!next) setManagingEnrollment(null)
            }}
            studentId={student.id}
            enrollmentId={managingEnrollment?.id ?? null}
            currentBatchName={managingEnrollment?.batchName ?? ''}
            batches={batches}
            onSaved={(msg) => {
              onSaved(msg)
              void onReloadLatest()
            }}
          />
        </>
      )}
    </div>
  )
}
