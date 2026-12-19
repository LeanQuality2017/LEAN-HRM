'use client'

import { useState } from 'react'
import { BookOpen } from 'lucide-react'
import { fmtMoney } from '@/lib/constants'
import {
  formatBatchStatus,
  formatEnrollmentStatus,
  formatStudentCalendarDate,
  formatStudentStatus,
  formatTrainingMode,
  type StudentProfileCourseSummary,
  type StudentProfileDetail,
} from '@/lib/institute/student-profile-view'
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
  isArchived,
  onSaved,
  onReloadLatest,
}: {
  student: StudentProfileDetail
  courses: ReadonlyArray<StudentProfileCourseSummary>
  isArchived: boolean
  onSaved: (message: string, updated?: StudentProfileDetail) => void
  onReloadLatest: () => Promise<boolean | void>
}) {
  const [editOpen, setEditOpen] = useState(false)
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
              <SectionEditButton
                ariaLabel="Edit training preferences"
                onClick={() => setEditOpen(true)}
              />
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
                    <span className="shrink-0 text-[13px] font-medium text-[#92400E] dark:text-amber-400">
                      {formatEnrollmentStatus(enrollment.status)}
                    </span>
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
        <TrainingEditDrawer
          open={editOpen}
          onOpenChange={setEditOpen}
          student={student}
          courses={courses}
          onSaved={onSaved}
          onReloadLatest={onReloadLatest}
        />
      )}
    </div>
  )
}
