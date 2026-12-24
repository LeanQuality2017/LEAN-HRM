import { Prisma, type PrismaClient } from '@prisma/client'
import { ApiError } from '@/lib/api-auth'
import { logAudit } from '@/lib/audit'
import {
  AUDIT_ACTIONS,
  STUDENT_BATCH_ATTENDANCE_STATUSES,
  STUDENT_STATUS,
  STUDENT_TRAINING_MODES,
  todayISO,
} from '@/lib/constants'
import { assertSameInstituteCompany } from '@/lib/institute/scope'
import { assertStudentActive } from '@/lib/institute/student-policy'
import { parseCalendarDate } from '@/lib/institute/student-validation'
import { z } from 'zod'

export type DbClient = PrismaClient | Prisma.TransactionClient

export const TRAINING_UPDATABLE_STATUSES = [
  STUDENT_STATUS.ENQUIRY,
  STUDENT_STATUS.ENROLLED,
  STUDENT_STATUS.IN_TRAINING,
  STUDENT_STATUS.TRAINED,
  STUDENT_STATUS.DROPPED,
] as const

export const studentStatusUpdateSchema = z.object({
  status: z.enum(TRAINING_UPDATABLE_STATUSES),
  reason: z.string().trim().max(500).nullish(),
  batchId: z.string().trim().min(1).max(64).nullish(),
  trainingMode: z.enum(STUDENT_TRAINING_MODES).nullish(),
})

export const enrollmentCreateSchema = z.object({
  batchId: z.string().trim().min(1, 'Batch is required').max(64),
  trainingMode: z.enum(STUDENT_TRAINING_MODES).nullish(),
  remarks: z.string().trim().max(500).nullish(),
})

export const enrollmentActionSchema = z.object({
  enrollmentId: z.string().trim().min(1, 'Enrollment ID is required').max(64),
  action: z.enum(['COMPLETE', 'DROP', 'TRANSFER']),
  targetBatchId: z.string().trim().min(1).max(64).nullish(),
  trainingMode: z.enum(STUDENT_TRAINING_MODES).nullish(),
  reason: z.string().trim().max(500).nullish(),
  remarks: z.string().trim().max(500).nullish(),
})

export const batchAttendanceMarkSchema = z.object({
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Date must be YYYY-MM-DD'),
  records: z
    .array(
      z.object({
        studentId: z.string().trim().min(1).max(64),
        status: z.enum(STUDENT_BATCH_ATTENDANCE_STATUSES),
        remarks: z.string().trim().max(300).nullish(),
      })
    )
    .min(1, 'At least one attendance record is required')
    .max(500),
})

export function validateTrainingStatusTransition(params: {
  currentStatus: string
  nextStatus: string
  reason?: string | null
}): {
  isDropout: boolean
  isRejoin: boolean
  isTrainingCompleted: boolean
  normalizedReason: string | null
} {
  const { currentStatus, nextStatus, reason } = params
  const trimmedReason = reason?.trim() || null

  if (nextStatus === STUDENT_STATUS.PLACED) {
    throw new ApiError(400, 'Use the Placement workflow to mark a student as PLACED')
  }

  if (currentStatus === STUDENT_STATUS.PLACED) {
    throw new ApiError(
      409,
      'Placed status is preserved; manage additional courses through enrollments'
    )
  }

  if (nextStatus === STUDENT_STATUS.DROPPED && (!trimmedReason || trimmedReason.length < 3)) {
    throw new ApiError(400, 'Dropout reason must be at least 3 characters', {
      field: 'reason',
    })
  }

  const isRejoin =
    currentStatus === STUDENT_STATUS.DROPPED &&
    (nextStatus === STUDENT_STATUS.ENROLLED || nextStatus === STUDENT_STATUS.IN_TRAINING)

  return {
    isDropout: nextStatus === STUDENT_STATUS.DROPPED,
    isRejoin,
    isTrainingCompleted: nextStatus === STUDENT_STATUS.TRAINED,
    normalizedReason: trimmedReason,
  }
}

export function shouldMarkStudentTrainedAfterCompletion(
  remainingActiveEnrollments: number,
  currentStudentStatus: string
): boolean {
  return remainingActiveEnrollments === 0 && currentStudentStatus !== STUDENT_STATUS.PLACED
}

export async function enrollStudentInBatchTx(
  tx: DbClient,
  params: {
    studentId: string
    batchId: string
    trainingMode?: string | null
    remarks?: string | null
    actorUserId: string
  }
) {
  await tx.$queryRaw`SELECT id FROM "Student" WHERE id = ${params.studentId} FOR UPDATE`
  const student = await tx.student.findUnique({
    where: { id: params.studentId },
    select: {
      id: true,
      companyId: true,
      status: true,
      archivedAt: true,
      intendedCourseId: true,
      intendedTrainingMode: true,
    },
  })
  if (!student) throw new ApiError(404, 'Student not found')
  assertStudentActive(student)

  if (student.status === STUDENT_STATUS.DROPPED) {
    throw new ApiError(409, 'Dropped students must be rejoined before enrolling in a batch')
  }

  await tx.$queryRaw`SELECT id FROM "Batch" WHERE id = ${params.batchId} FOR UPDATE`
  const batch = await tx.batch.findUnique({
    where: { id: params.batchId },
    select: { id: true, companyId: true, courseId: true, capacity: true, status: true, name: true },
  })
  if (!batch) throw new ApiError(404, 'Batch not found')
  assertSameInstituteCompany(student.companyId, batch.companyId, 'Student and Batch')

  if (batch.status === 'COMPLETED') {
    throw new ApiError(409, 'Cannot enroll a student into a completed batch')
  }

  const existingEnrollment = await tx.studentEnrollment.findFirst({
    where: { studentId: student.id, batchId: batch.id, status: 'ACTIVE' },
  })
  if (existingEnrollment && existingEnrollment.status === 'ACTIVE') {
    throw new ApiError(409, 'Student is already actively enrolled in this batch')
  }

  const activeCount = await tx.studentEnrollment.count({
    where: { batchId: batch.id, status: 'ACTIVE' },
  })
  if (activeCount >= batch.capacity) {
    throw new ApiError(409, `Batch is full (capacity: ${batch.capacity})`)
  }

  const effectiveMode = params.trainingMode ?? student.intendedTrainingMode ?? null
  const enrollment = await tx.studentEnrollment.create({
        data: {
          companyId: student.companyId,
          studentId: student.id,
          batchId: batch.id,
          trainingMode: effectiveMode,
          status: 'ACTIVE',
          remarks: params.remarks ?? null,
        },
      })

  const nextStudentStatus =
    student.status === STUDENT_STATUS.ENQUIRY
      ? batch.status === 'ONGOING'
        ? STUDENT_STATUS.IN_TRAINING
        : STUDENT_STATUS.ENROLLED
      : student.status === STUDENT_STATUS.ENROLLED && batch.status === 'ONGOING'
        ? STUDENT_STATUS.IN_TRAINING
        : student.status

  await tx.student.update({
    where: { id: student.id },
    data: {
      status: nextStudentStatus,
      intendedCourseId: student.intendedCourseId ?? batch.courseId,
      intendedTrainingMode: student.intendedTrainingMode ?? effectiveMode,
      updatedById: params.actorUserId,
    },
  })

  await logAudit(
    tx,
    params.actorUserId,
    AUDIT_ACTIONS.STUDENT_ENROLLMENT_CREATE,
    'StudentEnrollment',
    enrollment.id,
    {
      companyId: student.companyId,
      studentId: student.id,
      batchId: batch.id,
      batchName: batch.name,
      trainingMode: effectiveMode,
    }
  )

  return enrollment
}

export async function updateStudentEnrollmentTx(
  tx: DbClient,
  params: {
    studentId: string
    enrollmentId: string
    action: 'COMPLETE' | 'DROP' | 'TRANSFER'
    targetBatchId?: string | null
    trainingMode?: string | null
    reason?: string | null
    remarks?: string | null
    actorUserId: string
  }
) {
  await tx.$queryRaw`SELECT id FROM "Student" WHERE id = ${params.studentId} FOR UPDATE`
  const enrollment = await tx.studentEnrollment.findUnique({
    where: { id: params.enrollmentId },
    include: {
      student: { select: { id: true, companyId: true, status: true, archivedAt: true } },
      batch: { select: { id: true, name: true, courseId: true } },
    },
  })
  if (!enrollment || enrollment.studentId !== params.studentId) {
    throw new ApiError(404, 'Enrollment not found')
  }
  assertStudentActive(enrollment.student)

  if (enrollment.status !== 'ACTIVE') {
    throw new ApiError(409, 'Only active enrollments can be modified')
  }

  const now = new Date()

  if (params.action === 'COMPLETE') {
    const updated = await tx.studentEnrollment.update({
      where: { id: enrollment.id },
      data: {
        status: 'COMPLETED',
        completedAt: now,
        remarks: params.remarks ?? enrollment.remarks,
      },
    })

    const remainingActive = await tx.studentEnrollment.count({
      where: { studentId: enrollment.studentId, status: 'ACTIVE' },
    })
    if (shouldMarkStudentTrainedAfterCompletion(remainingActive, enrollment.student.status)) {
      await tx.student.update({
        where: { id: enrollment.studentId },
        data: {
          status: STUDENT_STATUS.TRAINED,
          trainingCompletedAt: now,
          updatedById: params.actorUserId,
        },
      })
    }

    await logAudit(
      tx,
      params.actorUserId,
      AUDIT_ACTIONS.STUDENT_ENROLLMENT_UPDATE,
      'StudentEnrollment',
      enrollment.id,
      {
        companyId: enrollment.companyId,
        studentId: enrollment.studentId,
        action: 'COMPLETE',
        batchId: enrollment.batchId,
      }
    )
    return updated
  }

  if (params.action === 'DROP') {
    const trimmedReason = params.reason?.trim() || null
    if (!trimmedReason || trimmedReason.length < 3) {
      throw new ApiError(400, 'Drop reason must be at least 3 characters', { field: 'reason' })
    }

    const updated = await tx.studentEnrollment.update({
      where: { id: enrollment.id },
      data: {
        status: 'DROPPED',
        droppedAt: now,
        dropReason: trimmedReason,
        remarks: params.remarks ?? enrollment.remarks,
      },
    })

    await logAudit(
      tx,
      params.actorUserId,
      AUDIT_ACTIONS.STUDENT_ENROLLMENT_UPDATE,
      'StudentEnrollment',
      enrollment.id,
      {
        companyId: enrollment.companyId,
        studentId: enrollment.studentId,
        action: 'DROP',
        batchId: enrollment.batchId,
        reason: trimmedReason,
      }
    )
    return updated
  }

  // TRANSFER
  if (!params.targetBatchId) {
    throw new ApiError(400, 'Target batch is required for transfer', { field: 'targetBatchId' })
  }
  if (params.targetBatchId === enrollment.batchId) {
    throw new ApiError(400, 'Target batch must be different from current batch', {
      field: 'targetBatchId',
    })
  }

  await tx.$queryRaw`SELECT id FROM "Batch" WHERE id = ${params.targetBatchId} FOR UPDATE`
  const targetBatch = await tx.batch.findUnique({
    where: { id: params.targetBatchId },
    select: { id: true, companyId: true, courseId: true, name: true, capacity: true, status: true },
  })
  if (!targetBatch) throw new ApiError(404, 'Target batch not found')
  assertSameInstituteCompany(enrollment.companyId, targetBatch.companyId, 'Enrollment and Target Batch')

  if (targetBatch.status === 'COMPLETED') {
    throw new ApiError(409, 'Cannot transfer into a completed batch')
  }

  const targetActiveCount = await tx.studentEnrollment.count({
    where: { batchId: targetBatch.id, status: 'ACTIVE' },
  })
  if (targetActiveCount >= targetBatch.capacity) {
    throw new ApiError(409, `Target batch is full (capacity: ${targetBatch.capacity})`)
  }

  const duplicateTarget = await tx.studentEnrollment.findFirst({
    where: { studentId: enrollment.studentId, batchId: targetBatch.id, status: 'ACTIVE' },
  })
  if (duplicateTarget) {
    throw new ApiError(409, 'Student is already in the target batch')
  }

  const transferReason = params.reason?.trim() || `Transferred to ${targetBatch.name}`
  await tx.studentEnrollment.update({
    where: { id: enrollment.id },
    data: {
      status: 'DROPPED',
      droppedAt: now,
      dropReason: transferReason,
    },
  })

  const nextMode = params.trainingMode ?? enrollment.trainingMode ?? null
  const nextEnrollment = await tx.studentEnrollment.create({
        data: {
          companyId: enrollment.companyId,
          studentId: enrollment.studentId,
          batchId: targetBatch.id,
          trainingMode: nextMode,
          status: 'ACTIVE',
          remarks: params.remarks ?? null,
        },
      })

  await logAudit(
    tx,
    params.actorUserId,
    AUDIT_ACTIONS.STUDENT_ENROLLMENT_UPDATE,
    'StudentEnrollment',
    nextEnrollment.id,
    {
      companyId: enrollment.companyId,
      studentId: enrollment.studentId,
      action: 'TRANSFER',
      fromEnrollmentId: enrollment.id,
      fromBatchId: enrollment.batchId,
      fromBatchName: enrollment.batch.name,
      toBatchId: targetBatch.id,
      toBatchName: targetBatch.name,
      reason: transferReason,
    }
  )

  return nextEnrollment
}

export async function updateStudentTrainingStatusTx(
  tx: DbClient,
  params: {
    studentId: string
    status: string
    reason?: string | null
    batchId?: string | null
    trainingMode?: string | null
    actorUserId: string
  }
) {
  await tx.$queryRaw`SELECT id FROM "Student" WHERE id = ${params.studentId} FOR UPDATE`
  const student = await tx.student.findUnique({
    where: { id: params.studentId },
    select: {
      id: true,
      companyId: true,
      status: true,
      archivedAt: true,
      trainingCompletedAt: true,
    },
  })
  if (!student) throw new ApiError(404, 'Student not found')
  assertStudentActive(student)

  const transition = validateTrainingStatusTransition({
    currentStatus: student.status,
    nextStatus: params.status,
    reason: params.reason,
  })

  const now = new Date()

  if (transition.isRejoin && !params.batchId) throw new ApiError(400, 'Select a batch to rejoin')
  if (student.status === STUDENT_STATUS.DROPPED && !transition.isRejoin) {
    throw new ApiError(409, 'Rejoin the student in a batch first')
  }
  if (transition.isDropout) {
    await tx.studentEnrollment.updateMany({
      where: { studentId: student.id, status: 'ACTIVE' },
      data: {
        status: 'DROPPED',
        droppedAt: now,
        dropReason: transition.normalizedReason ?? 'Student dropped out',
      },
    })
  }

  const updated = await tx.student.update({
    where: { id: student.id },
    data: {
      status: params.status,
      ...(transition.isDropout
        ? {
            dropoutReason: transition.normalizedReason,
            droppedAt: now,
          }
        : {}),
      ...(transition.isRejoin
        ? {
            rejoinedAt: now,
          }
        : {}),
      ...(transition.isTrainingCompleted && !student.trainingCompletedAt
        ? {
            trainingCompletedAt: now,
          }
        : {}),
      updatedById: params.actorUserId,
    },
  })

  if (transition.isRejoin && params.batchId) {
    await enrollStudentInBatchTx(tx, {
      studentId: student.id,
      batchId: params.batchId,
      trainingMode: params.trainingMode,
      remarks: transition.normalizedReason,
      actorUserId: params.actorUserId,
    })
  }

  await logAudit(
    tx,
    params.actorUserId,
    AUDIT_ACTIONS.STUDENT_STATUS_UPDATE,
    'Student',
    student.id,
    {
      companyId: student.companyId,
      previousStatus: student.status,
      newStatus: params.status,
      reason: transition.normalizedReason,
      isRejoin: transition.isRejoin,
    }
  )

  return updated
}

export async function markBatchAttendanceTx(
  tx: DbClient,
  params: {
    batchId: string
    date: string
    records: ReadonlyArray<{ studentId: string; status: string; remarks?: string | null }>
    actorUserId: string
  }
) {
  await tx.$queryRaw`SELECT id FROM "Batch" WHERE id = ${params.batchId} FOR UPDATE`
  const batch = await tx.batch.findUnique({
    where: { id: params.batchId },
    select: { id: true, companyId: true, name: true, company: { select: { timezone: true } } },
  })
  if (!batch) throw new ApiError(404, 'Batch not found')

  const attendanceDate = parseCalendarDate(params.date)
  if (!attendanceDate) {
    throw new ApiError(400, 'Invalid attendance date')
  }

  const timeZone = batch.company?.timezone ?? 'Asia/Kolkata'
  if (params.date > todayISO(timeZone)) {
    throw new ApiError(400, 'Attendance date cannot be in the future')
  }

  const studentIds = Array.from(new Set(params.records.map((r) => r.studentId)))
  const activeEnrollments = await tx.studentEnrollment.findMany({
    where: {
      batchId: batch.id,
      studentId: { in: studentIds },
      status: 'ACTIVE',
      student: { archivedAt: null },
    },
    select: { studentId: true },
  })
  const enrolledSet = new Set(activeEnrollments.map((e) => e.studentId))
  for (const sid of studentIds) {
    if (!enrolledSet.has(sid)) {
      throw new ApiError(400, 'All attendance students must be actively enrolled in this batch')
    }
  }

  const saved: Array<{ id: string }> = []
  for (const rec of params.records) {
    const row = await tx.studentBatchAttendance.upsert({
      where: {
        batchId_studentId_date: {
          batchId: batch.id,
          studentId: rec.studentId,
          date: attendanceDate,
        },
      },
      create: {
        companyId: batch.companyId,
        batchId: batch.id,
        studentId: rec.studentId,
        date: attendanceDate,
        status: rec.status,
        remarks: rec.remarks?.trim() || null,
        markedById: params.actorUserId,
      },
      update: {
        status: rec.status,
        remarks: rec.remarks?.trim() || null,
        markedById: params.actorUserId,
      },
    })
    saved.push(row)
  }

  await logAudit(
    tx,
    params.actorUserId,
    AUDIT_ACTIONS.STUDENT_BATCH_ATTENDANCE_MARK,
    'Batch',
    batch.id,
    {
      companyId: batch.companyId,
      batchName: batch.name,
      date: params.date,
      count: saved.length,
    }
  )

  return saved
}
