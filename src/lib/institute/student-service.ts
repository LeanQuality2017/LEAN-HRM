import { Prisma, type PrismaClient } from '@prisma/client'
import { ApiError } from '@/lib/api-auth'
import { logAudit } from '@/lib/audit'
import {
  AUDIT_ACTIONS,
  STUDENT_STATUS,
  todayISO,
} from '@/lib/constants'
import { serializeMoney } from '@/lib/shared/money'
import {
  getStudentResumeReadiness,
  type StudentDocumentSummary,
} from '@/lib/institute/student-documents'
import {
  deduplicateStringArray,
  formatCalendarDate,
  normalizeSkillName,
  parseCalendarDate,
  type StudentCareerPreferenceInput,
  type StudentCertificationInput,
  type StudentDraftPayloadInput,
  type StudentEducationInput,
  type StudentSkillInput,
} from '@/lib/institute/student-validation'

type DbClient = PrismaClient | Prisma.TransactionClient

export function isUniqueConstraintError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false
  return 'code' in err && (err as { code?: unknown }).code === 'P2002'
}

export function duplicateCodeMessage(archivedAt: Date | null): string {
  return archivedAt
    ? 'Student ID is already reserved by an archived student'
    : 'Student ID already exists'
}

export async function assertStudentCodeAvailable(
  client: DbClient,
  code: string,
  options: { excludeStudentId?: string; excludeDraftId?: string } = {}
): Promise<void> {
  if (typeof client.student?.findUnique === 'function') {
    const existingStudent = await client.student.findUnique({
      where: { code },
      select: { id: true, archivedAt: true },
    })
    if (existingStudent && existingStudent.id !== options.excludeStudentId) {
      throw new ApiError(409, duplicateCodeMessage(existingStudent.archivedAt), {
        field: 'code',
      })
    }
  }

  if (typeof client.studentDraft?.findFirst === 'function') {
    const existingDraft = await client.studentDraft.findFirst({
      where: {
        reservedCode: code,
        status: 'DRAFT',
        ...(options.excludeDraftId ? { id: { not: options.excludeDraftId } } : {}),
      },
      select: { id: true },
    })
    if (existingDraft) {
      throw new ApiError(
        409,
        'Student ID is currently reserved by another registration draft',
        { field: 'code' }
      )
    }
  }
}

export async function resolveCourseAndBatchSelection(
  client: DbClient,
  companyId: string,
  input: { courseId?: string | null; batchId?: string | null },
  options: { checkCapacity?: boolean } = {}
): Promise<{
  resolvedCourseId: string | null
  batchRecord: { id: string; companyId: string; courseId: string; capacity: number } | null
}> {
  let resolvedCourseId = input.courseId ?? null
  let batchRecord: { id: string; companyId: string; courseId: string; capacity: number } | null =
    null

  if (resolvedCourseId) {
    const course = await client.course.findUnique({
      where: { id: resolvedCourseId },
      select: { id: true, companyId: true },
    })
    if (!course) {
      throw new ApiError(400, 'Course not found', { field: 'courseId' })
    }
    if (course.companyId !== companyId) {
      throw new ApiError(400, 'Course must belong to the same institute company', {
        field: 'courseId',
      })
    }
  }

  if (input.batchId) {
    if (options.checkCapacity) {
      await client.$queryRaw`SELECT id FROM "Batch" WHERE id = ${input.batchId} FOR UPDATE`
    }
    const batch = await client.batch.findUnique({
      where: { id: input.batchId },
      select: { id: true, companyId: true, courseId: true, capacity: true, status: true },
    })
    if (!batch) {
      throw new ApiError(400, 'Batch not found', { field: 'batchId' })
    }
    if (batch.companyId !== companyId) {
      throw new ApiError(400, 'Batch must belong to the same institute company', {
        field: 'batchId',
      })
    }
    if (resolvedCourseId && batch.courseId !== resolvedCourseId) {
      throw new ApiError(400, 'Selected batch does not belong to the selected course', {
        field: 'batchId',
      })
    }
    if (options.checkCapacity && batch.status === 'COMPLETED') {
      throw new ApiError(409, 'Cannot enroll in a completed batch')
    }
    if (options.checkCapacity && typeof batch.capacity === 'number') {
      const activeCount = await client.studentEnrollment.count({
        where: { batchId: batch.id, status: 'ACTIVE' },
      })
      if (activeCount >= batch.capacity) {
        throw new ApiError(400, `Batch is full (capacity: ${batch.capacity})`, {
          field: 'batchId',
        })
      }
    }
    batchRecord = batch
    resolvedCourseId = batch.courseId ?? resolvedCourseId
  }

  return { resolvedCourseId, batchRecord }
}

export function deriveQualificationSummary(
  explicitQualification: string | null | undefined,
  educations?: ReadonlyArray<StudentEducationInput>
): string | null {
  if (explicitQualification) return explicitQualification
  if (!educations || educations.length === 0) return null
  const sorted = [...educations].sort((a, b) => (b.passingYear ?? 0) - (a.passingYear ?? 0))
  const top = sorted[0]
  const label = top.degreeName?.trim() || top.level
  return label.slice(0, 120)
}

export function buildEducationCreateRows(
  companyId: string,
  studentId: string,
  educations: ReadonlyArray<StudentEducationInput>
): Prisma.StudentEducationCreateManyInput[] {
  return educations.map((item, idx) => ({
    companyId,
    studentId,
    level: item.level,
    degreeName: item.degreeName ?? null,
    specialization: item.specialization ?? null,
    institution: item.institution ?? null,
    boardOrUniversity: item.boardOrUniversity ?? null,
    startYear: item.startYear ?? null,
    passingYear: item.passingYear ?? null,
    academicStatus: item.academicStatus ?? null,
    gradingSystem: item.gradingSystem ?? null,
    scoreValue: item.scoreValue != null ? new Prisma.Decimal(item.scoreValue) : null,
    maxScale: item.maxScale != null ? new Prisma.Decimal(item.maxScale) : null,
    activeBacklogs: item.activeBacklogs ?? null,
    remarks: item.remarks ?? null,
    sortOrder: item.sortOrder ?? idx,
  }))
}

export function buildCareerPreferenceData(
  pref: StudentCareerPreferenceInput
): Omit<Prisma.StudentCareerPreferenceUncheckedCreateInput, 'id' | 'companyId' | 'studentId'> {
  return {
    experienceType: pref.experienceType ?? 'FRESHER',
    totalExperienceYears:
      pref.totalExperienceYears != null ? new Prisma.Decimal(pref.totalExperienceYears) : null,
    previousCompany: pref.previousCompany ?? null,
    previousDesignation: pref.previousDesignation ?? null,
    currentCtcAmount:
      pref.currentCtcAmount != null ? new Prisma.Decimal(pref.currentCtcAmount) : null,
    currentCtcFrequency: pref.currentCtcAmount != null ? (pref.currentCtcFrequency ?? null) : null,
    expectedCtcAmount:
      pref.expectedCtcAmount != null ? new Prisma.Decimal(pref.expectedCtcAmount) : null,
    expectedCtcFrequency:
      pref.expectedCtcAmount != null ? (pref.expectedCtcFrequency ?? null) : null,
    preferredJobRoles: deduplicateStringArray(pref.preferredJobRoles),
    preferredLocations: deduplicateStringArray(pref.preferredLocations),
    willingToRelocate: pref.willingToRelocate ?? null,
    availabilityStatus: pref.availabilityStatus ?? null,
    noticePeriodDays: pref.noticePeriodDays ?? null,
    remarks: pref.remarks ?? null,
  }
}

export function buildSkillCreateRows(
  companyId: string,
  studentId: string,
  skills: ReadonlyArray<StudentSkillInput>
): Prisma.StudentSkillCreateManyInput[] {
  return skills.map((skill) => ({
    companyId,
    studentId,
    name: skill.name,
    normalizedName: normalizeSkillName(skill.name),
    category: skill.category ?? null,
    proficiencyLevel: skill.proficiencyLevel ?? null,
    duration: skill.duration ?? null,
  }))
}

export function buildCertificationCreateRows(
  companyId: string,
  studentId: string,
  certifications: ReadonlyArray<StudentCertificationInput>
): Prisma.StudentCertificationCreateManyInput[] {
  return certifications.map((cert) => ({
    companyId,
    studentId,
    name: cert.name,
    provider: cert.provider ?? null,
    completionDate: cert.completionDate ? parseCalendarDate(cert.completionDate) : null,
    credentialId: cert.credentialId ?? null,
    remarks: cert.remarks ?? null,
  }))
}

export interface CreateStudentInput {
  code: string
  name: string
  email?: string | null
  phone?: string | null
  dateOfBirth?: string | null
  gender?: string | null
  registrationDate?: string | null
  registrationSource?: string | null
  registrationSourceOther?: string | null
  internalRemarks?: string | null
  alternatePhone?: string | null
  addressLine1?: string | null
  addressLine2?: string | null
  city?: string | null
  district?: string | null
  state?: string | null
  postalCode?: string | null
  country?: string | null
  emergencyContactName?: string | null
  emergencyContactRelation?: string | null
  emergencyContactPhone?: string | null
  qualification?: string | null
  courseId?: string | null
  batchId?: string | null
  enrolledAt?: string | null
  trainingMode?: string | null
  status?: string
  languagesKnown?: string[]
  linkedinUrl?: string | null
  githubUrl?: string | null
  portfolioUrl?: string | null
  educations?: StudentEducationInput[]
  careerPreference?: StudentCareerPreferenceInput | null
  skills?: StudentSkillInput[]
  certifications?: StudentCertificationInput[]
}

export async function createStudentWithProfileTx(
  tx: Prisma.TransactionClient,
  params: {
    companyId: string
    actorUserId: string
    input: CreateStudentInput
    timeZone?: string
    excludeDraftId?: string
    deriveQualificationFromEducations?: boolean
  }
) {
  const {
    companyId,
    actorUserId,
    input,
    timeZone = 'Asia/Kolkata',
    excludeDraftId,
    deriveQualificationFromEducations = false,
  } = params

  await assertStudentCodeAvailable(tx, input.code, { excludeDraftId })

  const { resolvedCourseId, batchRecord } = await resolveCourseAndBatchSelection(
    tx,
    companyId,
    { courseId: input.courseId, batchId: input.batchId },
    { checkCapacity: Boolean(input.batchId) }
  )

  const registrationDateStr = input.registrationDate ?? todayISO(timeZone)
  const registrationSource = input.registrationSource ?? null
  const registrationSourceOther =
    registrationSource === 'OTHER' ? (input.registrationSourceOther ?? null) : null

  const qualification = deriveQualificationFromEducations
    ? deriveQualificationSummary(input.qualification, input.educations)
    : (input.qualification ?? null)

  if (input.status === 'PLACED' || input.status === 'DROPPED') {
    throw new ApiError(400, 'Use the training or joining workflow for this status')
  }
  const initialStatus = input.status ?? STUDENT_STATUS.ENQUIRY

  const createdStudent = await tx.student.create({
    data: {
      companyId,
      code: input.code,
      name: input.name,
      email: input.email ?? null,
      phone: input.phone ?? null,
      dateOfBirth: input.dateOfBirth ? parseCalendarDate(input.dateOfBirth) : null,
      gender: input.gender ?? null,
      registrationDate: parseCalendarDate(registrationDateStr),
      registrationSource,
      registrationSourceOther,
      internalRemarks: input.internalRemarks ?? null,
      alternatePhone: input.alternatePhone ?? null,
      addressLine1: input.addressLine1 ?? null,
      addressLine2: input.addressLine2 ?? null,
      city: input.city ?? null,
      district: input.district ?? null,
      state: input.state ?? null,
      postalCode: input.postalCode ?? null,
      country: input.country ?? null,
      emergencyContactName: input.emergencyContactName ?? null,
      emergencyContactRelation: input.emergencyContactRelation ?? null,
      emergencyContactPhone: input.emergencyContactPhone ?? null,
      qualification,
      intendedCourseId: resolvedCourseId,
      intendedTrainingMode: input.trainingMode ?? null,
      languagesKnown: deduplicateStringArray(input.languagesKnown),
      linkedinUrl: input.linkedinUrl ?? null,
      githubUrl: input.githubUrl ?? null,
      portfolioUrl: input.portfolioUrl ?? null,
      status: initialStatus,
      createdById: actorUserId,
      updatedById: actorUserId,
    },
  })

  if (input.educations && input.educations.length > 0 && typeof tx.studentEducation?.createMany === 'function') {
    await tx.studentEducation.createMany({
      data: buildEducationCreateRows(companyId, createdStudent.id, input.educations),
    })
  }

  if (input.careerPreference && typeof tx.studentCareerPreference?.create === 'function') {
    await tx.studentCareerPreference.create({
      data: {
        companyId,
        studentId: createdStudent.id,
        ...buildCareerPreferenceData(input.careerPreference),
      },
    })
  }

  if (input.skills && input.skills.length > 0 && typeof tx.studentSkill?.createMany === 'function') {
    await tx.studentSkill.createMany({
      data: buildSkillCreateRows(companyId, createdStudent.id, input.skills),
    })
  }

  if (
    input.certifications &&
    input.certifications.length > 0 &&
    typeof tx.studentCertification?.createMany === 'function'
  ) {
    await tx.studentCertification.createMany({
      data: buildCertificationCreateRows(companyId, createdStudent.id, input.certifications),
    })
  }

  if (batchRecord) {
    await tx.studentEnrollment.create({
      data: {
        companyId,
        studentId: createdStudent.id,
        batchId: batchRecord.id,
        trainingMode: input.trainingMode ?? null,
        enrolledAt: input.enrolledAt ? parseCalendarDate(input.enrolledAt) : new Date(),
      },
    })
    if (createdStudent.status === STUDENT_STATUS.ENQUIRY) {
      await tx.student.update({
        where: { id: createdStudent.id },
        data: { status: STUDENT_STATUS.ENROLLED },
      })
      createdStudent.status = STUDENT_STATUS.ENROLLED
    }
  }

  await logAudit(tx, actorUserId, AUDIT_ACTIONS.STUDENT_CREATE, 'Student', createdStudent.id, {
    companyId,
    code: createdStudent.code,
    name: createdStudent.name,
  })

  return createdStudent
}

export interface UpdateStudentInput {
  expectedUpdatedAt?: string
  code?: string
  name?: string
  email?: string | null
  phone?: string | null
  dateOfBirth?: string | null
  gender?: string | null
  registrationDate?: string | null
  registrationSource?: string | null
  registrationSourceOther?: string | null
  internalRemarks?: string | null
  alternatePhone?: string | null
  addressLine1?: string | null
  addressLine2?: string | null
  city?: string | null
  district?: string | null
  state?: string | null
  postalCode?: string | null
  country?: string | null
  emergencyContactName?: string | null
  emergencyContactRelation?: string | null
  emergencyContactPhone?: string | null
  qualification?: string | null
  courseId?: string | null
  trainingMode?: string | null
  status?: string
  languagesKnown?: string[]
  linkedinUrl?: string | null
  githubUrl?: string | null
  portfolioUrl?: string | null
  careerPreference?: StudentCareerPreferenceInput | null
}

export function assertStudentCodeChangeLocked(
  actorRole: string,
  existingCode: string,
  requestedCode: string | undefined
): void {
  if (requestedCode === undefined || requestedCode === existingCode) {
    return
  }
  if (actorRole !== 'SUPER_ADMIN') {
    throw new ApiError(
      403,
      'Student ID is locked after submission; only SUPER_ADMIN can correct it with a reason',
      { field: 'code' }
    )
  }
  throw new ApiError(
    400,
    'Student ID corrections require a reason and must use POST /api/students/[id]/correct-id',
    { field: 'code' }
  )
}

export async function updateStudentProfileTx(
  tx: Prisma.TransactionClient,
  params: {
    existing: {
      id: string
      companyId: string
      code: string
      registrationSource: string | null
      registrationSourceOther: string | null
      updatedAt?: Date
    }
    actorUserId: string
    actorRole: string
    input: UpdateStudentInput
  }
) {
  const { existing, actorUserId, actorRole, input } = params

  if (input.status !== undefined) {
    const current = await tx.student.findUniqueOrThrow({where:{id:existing.id},select:{status:true}})
    if (current.status !== input.status && (
      ['PLACED', 'DROPPED', 'TRAINED'].includes(input.status) ||
      ['PLACED', 'DROPPED'].includes(current.status)
    )) throw new ApiError(409, 'Use the training or joining workflow for status changes')
  }
  assertStudentCodeChangeLocked(actorRole, existing.code, input.code)

  if (input.expectedUpdatedAt && existing.updatedAt) {
    const expectedMs = new Date(input.expectedUpdatedAt).getTime()
    if (Number.isFinite(expectedMs) && expectedMs !== existing.updatedAt.getTime()) {
      throw new ApiError(
        409,
        'This student profile was updated by another session. Reload the latest details before saving.',
        { code: 'STALE_STUDENT' }
      )
    }
  }

  if (input.courseId) {
    await resolveCourseAndBatchSelection(tx, existing.companyId, { courseId: input.courseId })
  }

  let registrationSource = input.registrationSource
  let registrationSourceOther = input.registrationSourceOther
  if (registrationSource !== undefined && registrationSource !== 'OTHER') {
    registrationSourceOther = null
  } else if (
    registrationSource === undefined &&
    existing.registrationSource === 'OTHER' &&
    registrationSourceOther === null
  ) {
    throw new ApiError(
      400,
      'Please specify registration source details when Other is selected',
      { field: 'registrationSourceOther' }
    )
  } else if (
    registrationSource === undefined &&
    existing.registrationSource !== 'OTHER' &&
    registrationSourceOther !== undefined
  ) {
    registrationSourceOther = registrationSourceOther === null ? null : registrationSourceOther
  }

  const updateWhere =
    input.expectedUpdatedAt && existing.updatedAt
      ? { id: existing.id, archivedAt: null, updatedAt: new Date(input.expectedUpdatedAt) }
      : { id: existing.id }

  let updated
  try {
    updated = await tx.student.update({
      where: updateWhere,
      data: {
      name: input.name ?? undefined,
      email: input.email === undefined ? undefined : input.email,
      phone: input.phone === undefined ? undefined : input.phone,
      dateOfBirth:
        input.dateOfBirth === undefined
          ? undefined
          : input.dateOfBirth
            ? parseCalendarDate(input.dateOfBirth)
            : null,
      gender: input.gender === undefined ? undefined : input.gender,
      registrationDate:
        input.registrationDate === undefined
          ? undefined
          : input.registrationDate
            ? parseCalendarDate(input.registrationDate)
            : undefined,
      registrationSource: registrationSource === undefined ? undefined : registrationSource,
      registrationSourceOther:
        registrationSourceOther === undefined ? undefined : registrationSourceOther,
      internalRemarks:
        input.internalRemarks === undefined ? undefined : input.internalRemarks,
      alternatePhone: input.alternatePhone === undefined ? undefined : input.alternatePhone,
      addressLine1: input.addressLine1 === undefined ? undefined : input.addressLine1,
      addressLine2: input.addressLine2 === undefined ? undefined : input.addressLine2,
      city: input.city === undefined ? undefined : input.city,
      district: input.district === undefined ? undefined : input.district,
      state: input.state === undefined ? undefined : input.state,
      postalCode: input.postalCode === undefined ? undefined : input.postalCode,
      country: input.country === undefined ? undefined : input.country,
      emergencyContactName:
        input.emergencyContactName === undefined ? undefined : input.emergencyContactName,
      emergencyContactRelation:
        input.emergencyContactRelation === undefined
          ? undefined
          : input.emergencyContactRelation,
      emergencyContactPhone:
        input.emergencyContactPhone === undefined ? undefined : input.emergencyContactPhone,
      qualification: input.qualification === undefined ? undefined : input.qualification,
      intendedCourseId: input.courseId === undefined ? undefined : input.courseId,
      intendedTrainingMode:
        input.trainingMode === undefined ? undefined : input.trainingMode,
      languagesKnown:
        input.languagesKnown === undefined
          ? undefined
          : deduplicateStringArray(input.languagesKnown),
      linkedinUrl: input.linkedinUrl === undefined ? undefined : input.linkedinUrl,
      githubUrl: input.githubUrl === undefined ? undefined : input.githubUrl,
      portfolioUrl: input.portfolioUrl === undefined ? undefined : input.portfolioUrl,
      status: input.status,
      updatedById: actorUserId,
    },
  })
  } catch (err) {
    if (
      input.expectedUpdatedAt &&
      err &&
      typeof err === 'object' &&
      'code' in err &&
      (err as { code?: unknown }).code === 'P2025'
    ) {
      throw new ApiError(
        409,
        'This student profile was updated by another session. Reload the latest details before saving.',
        { code: 'STALE_STUDENT' }
      )
    }
    throw err
  }

  if (input.careerPreference !== undefined && typeof tx.studentCareerPreference?.upsert === 'function') {
    if (input.careerPreference === null) {
      await tx.studentCareerPreference.deleteMany({ where: { studentId: existing.id } })
    } else {
      const prefData = buildCareerPreferenceData(input.careerPreference)
      await tx.studentCareerPreference.upsert({
        where: { studentId: existing.id },
        create: {
          companyId: existing.companyId,
          studentId: existing.id,
          ...prefData,
        },
        update: prefData,
      })
    }
  }

  await logAudit(tx, actorUserId, AUDIT_ACTIONS.STUDENT_UPDATE, 'Student', existing.id, {
    companyId: existing.companyId,
    code: updated.code,
    status: updated.status,
  })

  return updated
}

export const STUDENT_PROFILE_OVERVIEW_INCLUDE = {
  company: { select: { id: true, code: true, name: true, timezone: true } },
  intendedCourse: { select: { id: true, code: true, name: true } },
  archivedBy: { select: { id: true, name: true, email: true } },
  createdBy: { select: { id: true, name: true, email: true } },
  updatedBy: { select: { id: true, name: true, email: true } },
  enrollments: {
    include: { batch: { include: { course: true } } },
    orderBy: { enrolledAt: 'desc' as const },
  },
  placements: { orderBy: { placedAt: 'desc' as const } },
  educations: { orderBy: [{ sortOrder: 'asc' as const }, { passingYear: 'desc' as const }, { createdAt: 'asc' as const }] },
  careerPreference: true,
  skills: { orderBy: { createdAt: 'asc' as const } },
  certifications: { orderBy: [{ completionDate: 'desc' as const }, { createdAt: 'asc' as const }] },
} satisfies Prisma.StudentInclude

export const STUDENT_PROFILE_INCLUDE = {
  ...STUDENT_PROFILE_OVERVIEW_INCLUDE,
  payments: { orderBy: { paidAt: 'desc' as const } },
  results: {
    include: {
      assessment: { select: { id: true, title: true, date: true, maxScore: true } },
    },
    orderBy: { assessment: { date: 'desc' as const } },
  },
} satisfies Prisma.StudentInclude

export function mergeDraftPayload(
  existingRaw: unknown,
  incoming: StudentDraftPayloadInput
): StudentDraftPayloadInput {
  const existing =
    existingRaw && typeof existingRaw === 'object' && !Array.isArray(existingRaw)
      ? (existingRaw as Record<string, unknown>)
      : {}
  const next: Record<string, unknown> = { ...existing }

  for (const [key, value] of Object.entries(incoming)) {
    if (value !== undefined) {
      next[key] = value
    }
  }

  if (next.registrationSource && next.registrationSource !== 'OTHER') {
    next.registrationSourceOther = null
  }

  return next as StudentDraftPayloadInput
}

type SerializableStudentInput = {
  id: string
  dateOfBirth?: Date | string | null
  registrationDate?: Date | string | null
  enrollments?: Array<{
    batch: {
      course: {
        fee: Prisma.Decimal
        [key: string]: unknown
      }
      [key: string]: unknown
    }
    [key: string]: unknown
  }>
  payments?: Array<{ amount: Prisma.Decimal; [key: string]: unknown }>
  placements?: Array<{ salary: Prisma.Decimal | null; [key: string]: unknown }>
  educations?: Array<{
    scoreValue: Prisma.Decimal | null
    maxScale: Prisma.Decimal | null
    [key: string]: unknown
  }>
  careerPreference?: {
    totalExperienceYears: Prisma.Decimal | null
    currentCtcAmount: Prisma.Decimal | null
    expectedCtcAmount: Prisma.Decimal | null
    [key: string]: unknown
  } | null
  certifications?: Array<{
    completionDate: Date | string | null
    [key: string]: unknown
  }>
  [key: string]: unknown
}

export function serializeStudentProfile(
  student: SerializableStudentInput,
  documents?: StudentDocumentSummary[]
) {
  const serializedDocs = documents
    ? documents.map((doc) => ({
        ...doc,
        expiryDate: doc.expiryDate ? doc.expiryDate.toISOString() : null,
        createdAt: doc.createdAt.toISOString(),
        updatedAt: doc.updatedAt.toISOString(),
      }))
    : undefined

  return {
    ...student,
    ...(student.dateOfBirth !== undefined
      ? { dateOfBirth: formatCalendarDate(student.dateOfBirth) }
      : {}),
    ...(student.registrationDate !== undefined
      ? { registrationDate: formatCalendarDate(student.registrationDate) }
      : {}),
    payments: (student.payments ?? []).map((payment) => ({
      ...payment,
      amount: serializeMoney(payment.amount),
    })),
    enrollments: (student.enrollments ?? []).map((enrollment) => ({
      ...enrollment,
      batch: {
        ...enrollment.batch,
        course: {
          ...enrollment.batch.course,
          fee: serializeMoney(enrollment.batch.course.fee),
        },
      },
    })),
    ...(student.placements
      ? {
          placements: student.placements.map((placement) => ({
            ...placement,
            salary: placement.salary != null ? serializeMoney(placement.salary) : null,
          })),
        }
      : {}),
    ...(student.educations
      ? {
          educations: student.educations.map((edu) => ({
            ...edu,
            scoreValue:
              edu.scoreValue != null
                ? edu.scoreValue.toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP).toFixed(2)
                : null,
            maxScale:
              edu.maxScale != null
                ? edu.maxScale.toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP).toFixed(2)
                : null,
          })),
        }
      : {}),
    ...(student.careerPreference !== undefined
      ? {
          careerPreference: student.careerPreference
            ? {
                ...student.careerPreference,
                totalExperienceYears:
                  student.careerPreference.totalExperienceYears != null
                    ? student.careerPreference.totalExperienceYears.toString()
                    : null,
                currentCtcAmount:
                  student.careerPreference.currentCtcAmount != null
                    ? serializeMoney(student.careerPreference.currentCtcAmount)
                    : null,
                expectedCtcAmount:
                  student.careerPreference.expectedCtcAmount != null
                    ? serializeMoney(student.careerPreference.expectedCtcAmount)
                    : null,
              }
            : null,
        }
      : {}),
    ...(student.certifications
      ? {
          certifications: student.certifications.map((cert) => ({
            ...cert,
            completionDate: formatCalendarDate(cert.completionDate),
          })),
        }
      : {}),
    ...(serializedDocs
      ? {
          documents: serializedDocs,
          resumeAvailability: getStudentResumeReadiness(documents!),
        }
      : {}),
  }
}
