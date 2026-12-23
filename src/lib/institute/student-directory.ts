import { Prisma } from '@prisma/client'
import { z } from 'zod'
import { db } from '@/lib/db'
import {
  PLACEMENT_STATUSES,
  STUDENT_EDUCATION_LEVELS,
  STUDENT_REGISTRATION_SOURCES,
  fmtDate,
} from '@/lib/constants'
import {
  calculateStudentProfileCompletion,
  MISSING_INFO_FILTER_KEYS,
  type MissingInfoFilterKey,
  type StudentProfileCompletionResult,
} from '@/lib/institute/student-completion'
import type { StudentExportColumnDef } from '@/lib/institute/student-export'

export const DIRECTORY_TABS = ['active', 'drafts', 'archived'] as const
export type StudentDirectoryTab = (typeof DIRECTORY_TABS)[number]

export const DIRECTORY_PAGE_SIZES = [10, 20, 25, 50] as const
export type StudentDirectoryPageSize = (typeof DIRECTORY_PAGE_SIZES)[number]

export const DIRECTORY_SORT_FIELDS = [
  'registrationDate',
  'name',
  'code',
  'status',
  'completion',
  'updatedAt',
] as const
export type StudentDirectorySortField = (typeof DIRECTORY_SORT_FIELDS)[number]

export const DIRECTORY_COLUMN_KEYS = [
  'phone',
  'course',
  'batch',
  'status',
  'completion',
  'email',
  'registrationDate',
  'registrationSource',
  'education',
  'qualification',
  'resumeStatus',
  'trainingStatus',
  'placementStatus',
  'preferredLocation',
  'experienceType',
  'lastUpdated',
] as const
export type DirectoryOptionalColumnKey = (typeof DIRECTORY_COLUMN_KEYS)[number]

export const DEFAULT_VISIBLE_DIRECTORY_COLUMNS: ReadonlyArray<DirectoryOptionalColumnKey> = [
  'phone',
  'course',
  'batch',
  'status',
  'completion',
]

export interface DirectoryColumnMeta {
  key: DirectoryOptionalColumnKey
  label: string
  defaultVisible: boolean
  sortField?: StudentDirectorySortField
}

export const DIRECTORY_COLUMN_CATALOG: ReadonlyArray<DirectoryColumnMeta> = [
  { key: 'phone', label: 'Mobile Number', defaultVisible: true },
  { key: 'course', label: 'Course', defaultVisible: true },
  { key: 'batch', label: 'Batch', defaultVisible: true },
  { key: 'status', label: 'Status', defaultVisible: true, sortField: 'status' },
  { key: 'completion', label: 'Profile Completion', defaultVisible: true, sortField: 'completion' },
  { key: 'email', label: 'Email', defaultVisible: false },
  { key: 'registrationDate', label: 'Registration Date', defaultVisible: false, sortField: 'registrationDate' },
  { key: 'registrationSource', label: 'Registration Source', defaultVisible: false },
  { key: 'education', label: 'Education', defaultVisible: false },
  { key: 'qualification', label: 'Qualification', defaultVisible: false },
  { key: 'resumeStatus', label: 'Resume Status', defaultVisible: false },
  { key: 'trainingStatus', label: 'Training Status', defaultVisible: false },
  { key: 'placementStatus', label: 'Placement Status', defaultVisible: false },
  { key: 'preferredLocation', label: 'Preferred Location', defaultVisible: false },
  { key: 'experienceType', label: 'Experience Type', defaultVisible: false },
  { key: 'lastUpdated', label: 'Last Updated', defaultVisible: false, sortField: 'updatedAt' },
]

export const DIRECTORY_COLUMN_STORAGE_KEY = 'unihr.studentDirectory.visibleColumns.v1'

export interface StudentDirectoryFilters {
  courseId?: string
  batchId?: string
  trainingStatus?: 'ACTIVE' | 'COMPLETED' | 'DROPPED' | 'UNASSIGNED' | 'IN_TRAINING'
  registrationSource?: string
  regDateFrom?: string
  regDateTo?: string
  qualification?: string
  experienceType?: 'FRESHER' | 'EXPERIENCED'
  preferredLocation?: string
  skill?: string
  hasResume?: 'yes' | 'no'
  completionMin?: number
  completionMax?: number
  missing?: MissingInfoFilterKey[]
  placedJoinedOnly?: boolean
}

export interface StudentDirectoryQueryInput extends StudentDirectoryFilters {
  tab: StudentDirectoryTab
  page: number
  pageSize: StudentDirectoryPageSize
  sortBy: StudentDirectorySortField
  sortDir: 'asc' | 'desc'
  search?: string
}

const optionalDateStr = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, 'Invalid YYYY-MM-DD date')
  .optional()

export const studentDirectoryQuerySchema = z.object({
  tab: z.enum(DIRECTORY_TABS).default('active'),
  page: z.coerce.number().int().min(1).max(10000).default(1),
  pageSize: z.coerce
    .number()
    .int()
    .refine(
      (n): n is StudentDirectoryPageSize =>
        (DIRECTORY_PAGE_SIZES as ReadonlyArray<number>).includes(n),
      'Invalid pageSize'
    )
    .default(20),
  sortBy: z.enum(DIRECTORY_SORT_FIELDS).default('registrationDate'),
  sortDir: z.enum(['asc', 'desc']).default('desc'),
  search: z.string().trim().max(120).optional(),
  courseId: z.string().trim().min(1).max(64).optional(),
  batchId: z.string().trim().min(1).max(64).optional(),
  trainingStatus: z
    .enum(['ACTIVE', 'COMPLETED', 'DROPPED', 'UNASSIGNED', 'IN_TRAINING'])
    .optional(),
  registrationSource: z
    .enum(STUDENT_REGISTRATION_SOURCES)
    .optional(),
  regDateFrom: optionalDateStr,
  regDateTo: optionalDateStr,
  qualification: z.string().trim().min(1).max(64).optional(),
  experienceType: z.enum(['FRESHER', 'EXPERIENCED']).optional(),
  preferredLocation: z.string().trim().min(1).max(80).optional(),
  skill: z.string().trim().min(1).max(80).optional(),
  hasResume: z.enum(['yes', 'no']).optional(),
  completionMin: z.coerce.number().int().min(0).max(100).optional(),
  completionMax: z.coerce.number().int().min(0).max(100).optional(),
  missing: z
    .array(z.enum(MISSING_INFO_FILTER_KEYS))
    .optional(),
  placedJoinedOnly: z.boolean().optional(),
})

export function parseDirectorySearchParams(
  raw: Record<string, string | string[] | undefined>
): StudentDirectoryQueryInput {
  const first = (key: string): string | undefined => {
    const val = raw[key]
    if (Array.isArray(val)) return val[0]
    return val
  }

  const missingRaw = first('missing')
  const missingList = missingRaw
    ? missingRaw
        .split(',')
        .map((s) => s.trim())
        .filter((s): s is MissingInfoFilterKey =>
          (MISSING_INFO_FILTER_KEYS as ReadonlyArray<string>).includes(s)
        )
    : undefined

  const parsed = studentDirectoryQuerySchema.safeParse({
    tab: first('tab') || undefined,
    page: first('page') || undefined,
    pageSize: first('pageSize') || undefined,
    sortBy: first('sortBy') || undefined,
    sortDir: first('sortDir') || undefined,
    search: first('search') || undefined,
    courseId: first('courseId') || undefined,
    batchId: first('batchId') || undefined,
    trainingStatus: first('trainingStatus') || undefined,
    registrationSource: first('registrationSource') || undefined,
    regDateFrom: first('regDateFrom') || undefined,
    regDateTo: first('regDateTo') || undefined,
    qualification: first('qualification') || undefined,
    experienceType: first('experienceType') || undefined,
    preferredLocation: first('preferredLocation') || undefined,
    skill: first('skill') || undefined,
    hasResume: first('hasResume') || undefined,
    completionMin: first('completionMin') || undefined,
    completionMax: first('completionMax') || undefined,
    missing: missingList && missingList.length > 0 ? missingList : undefined,
    placedJoinedOnly: first('placedJoinedOnly') === '1' ? true : undefined,
  })

  if (parsed.success) {
    return parsed.data
  }

  return {
    tab: 'active',
    page: 1,
    pageSize: 20,
    sortBy: 'registrationDate',
    sortDir: 'desc',
  }
}

export interface StudentDirectoryStats {
  totalStudents: number
  inTraining: number
  placedJoined: number
  resumePending: number
}

export interface StudentDirectoryTabCounts {
  active: number
  drafts: number
  archived: number
}

export interface StudentDirectoryRow {
  id: string
  companyId: string
  code: string
  name: string
  gender: string | null
  phone: string | null
  email: string | null
  status: string
  archivedAt: string | null
  registrationDate: string
  registrationSource: string | null
  courseName: string | null
  courseCount: number
  batchName: string | null
  batchCount: number
  trainingStatus: string | null
  placementStatus: string | null
  placementCompanyName: string | null
  educationSummary: string | null
  qualification: string | null
  hasResume: boolean
  preferredLocations: string[]
  experienceType: string | null
  completionPercentage: number
  completedSections: StudentProfileCompletionResult['completedSections']
  incompleteSections: StudentProfileCompletionResult['incompleteSections']
  missingDescriptions: string[]
  updatedAt: string
}

export interface StudentDirectoryDraftRow {
  id: string
  reservedCode: string | null
  fullName: string | null
  primaryMobile: string | null
  email: string | null
  currentStep: string
  updatedAt: string
  updatedByName: string | null
}

export interface StudentDirectoryFilterOptions {
  courses: Array<{ id: string; name: string; code: string }>
  batches: Array<{ id: string; courseId: string; name: string; status: string }>
  qualifications: string[]
}

export interface StudentDirectoryResponse {
  tab: StudentDirectoryTab
  rows: StudentDirectoryRow[]
  drafts: StudentDirectoryDraftRow[]
  total: number
  page: number
  pageSize: StudentDirectoryPageSize
  totalPages: number
  stats: StudentDirectoryStats
  tabCounts: StudentDirectoryTabCounts
  filterOptions: StudentDirectoryFilterOptions
}

export interface StudentQuickPreviewData {
  id: string
  code: string
  name: string
  gender: string | null
  status: string
  archivedAt: string | null
  phone: string | null
  email: string | null
  registrationDate: string
  city: string | null
  state: string | null
  courseName: string | null
  batchSummary: string | null
  enrollments: Array<{
    id: string
    batchName: string
    courseName: string
    status: string
    enrolledAt: string
  }>
  latestEducation: string | null
  experienceType: string | null
  preferredRoles: string[]
  preferredLocations: string[]
  skills: string[]
  hasResume: boolean
  resumeCount: number
  totalDocuments: number
  placementOutcome: string | null
  completion: StudentProfileCompletionResult
}

const MEANINGFUL_EDUCATION_WHERE: Prisma.StudentEducationWhereInput = {
  OR: [
    { degreeName: { not: null } },
    { institution: { not: null } },
    { boardOrUniversity: { not: null } },
    { passingYear: { not: null } },
    { scoreValue: { not: null } },
  ],
}

const CAREER_COMPLETE_WHERE: Prisma.StudentCareerPreferenceWhereInput = {
  OR: [
    {
      experienceType: 'FRESHER',
      AND: [
        {
          OR: [
            { preferredJobRoles: { isEmpty: false } },
            { preferredLocations: { isEmpty: false } },
          ],
        },
        {
          OR: [
            { expectedCtcAmount: { not: null } },
            { availabilityStatus: { not: null } },
          ],
        },
      ],
    },
    {
      experienceType: 'EXPERIENCED',
      AND: [
        {
          OR: [
            { preferredJobRoles: { isEmpty: false } },
            { preferredLocations: { isEmpty: false } },
          ],
        },
        {
          OR: [
            { expectedCtcAmount: { not: null } },
            { availabilityStatus: { not: null } },
          ],
        },
        {
          OR: [
            { totalExperienceYears: { not: null } },
            { previousCompany: { not: null } },
            { previousDesignation: { not: null } },
            { noticePeriodDays: { not: null } },
          ],
        },
      ],
    },
  ],
}

const DIRECTORY_ROW_SELECT = {
  id: true,
  companyId: true,
  code: true,
  name: true,
  dateOfBirth: true,
  gender: true,
  phone: true,
  email: true,
  addressLine1: true,
  city: true,
  status: true,
  archivedAt: true,
  registrationDate: true,
  registrationSource: true,
  qualification: true,
  intendedCourseId: true,
  updatedAt: true,
  intendedCourse: {
    select: { id: true, name: true },
  },
  enrollments: {
    orderBy: [{ enrolledAt: 'desc' as const }],
    select: {
      id: true,
      status: true,
      enrolledAt: true,
      batch: {
        select: {
          id: true,
          name: true,
          course: { select: { id: true, name: true } },
        },
      },
    },
  },
  educations: {
    orderBy: [{ sortOrder: 'asc' as const }, { passingYear: 'desc' as const }],
    select: {
      level: true,
      degreeName: true,
      institution: true,
      boardOrUniversity: true,
      passingYear: true,
      scoreValue: true,
      gradingSystem: true,
      maxScale: true,
    },
  },
  careerPreference: {
    select: {
      experienceType: true,
      totalExperienceYears: true,
      previousCompany: true,
      previousDesignation: true,
      expectedCtcAmount: true,
      preferredJobRoles: true,
      preferredLocations: true,
      availabilityStatus: true,
      noticePeriodDays: true,
    },
  },
  skills: {
    select: {
      name: true,
      normalizedName: true,
    },
  },
  placementReferrals: {
        where: { status: 'JOINED', actualJoiningDate: { not: null }, confirmedBy: { not: null } },
        orderBy: { actualJoiningDate: 'desc' as const },
        take: 1,
        select: { status: true, companyName: true, role: true },
      },
  placements: {
    where: { archivedAt: null },
    orderBy: [{ placedAt: 'desc' as const }],
    select: {
      status: true,
      companyName: true,
    },
  },
} satisfies Prisma.StudentSelect

type DirectoryDbRow = Prisma.StudentGetPayload<{ select: typeof DIRECTORY_ROW_SELECT }>

const COMPLETION_SCAN_SELECT = {
  id: true,
  code: true,
  name: true,
  dateOfBirth: true,
  gender: true,
  phone: true,
  email: true,
  addressLine1: true,
  city: true,
  intendedCourseId: true,
  educations: {
    select: {
      level: true,
      degreeName: true,
      institution: true,
      boardOrUniversity: true,
      passingYear: true,
      scoreValue: true,
    },
  },
  enrollments: {
    select: { status: true },
  },
  careerPreference: {
    select: {
      experienceType: true,
      totalExperienceYears: true,
      previousCompany: true,
      previousDesignation: true,
      expectedCtcAmount: true,
      preferredJobRoles: true,
      preferredLocations: true,
      availabilityStatus: true,
      noticePeriodDays: true,
    },
  },
  skills: {
    select: { name: true, normalizedName: true },
  },
} satisfies Prisma.StudentSelect

export function scopeWhere(scopeIds: string[] | null): { companyId?: { in: string[] } } {
  if (scopeIds === null) return {}
  return { companyId: { in: scopeIds } }
}

async function getResumeStudentIdsForIds(studentIds: string[]): Promise<Set<string>> {
  if (studentIds.length === 0) return new Set()
  const docs = await db.document.findMany({
    where: {
      ownerType: 'STUDENT',
      type: 'RESUME',
      ownerId: { in: studentIds },
    },
    distinct: ['ownerId'],
    select: { ownerId: true },
  })
  return new Set(docs.map((d) => d.ownerId))
}

function summarizeEnrollmentRelationship(row: DirectoryDbRow): {
  courseName: string | null
  courseCount: number
  batchName: string | null
  batchCount: number
  trainingStatus: string | null
} {
  const rankStatus = (status: string) => {
    if (status === 'ACTIVE') return 0
    if (status === 'COMPLETED') return 1
    return 2
  }

  const ordered = [...row.enrollments].sort(
    (a, b) =>
      rankStatus(a.status) - rankStatus(b.status) ||
      b.enrolledAt.getTime() - a.enrolledAt.getTime()
  )

  const distinctBatches = Array.from(
    new Set(ordered.map((e) => e.batch.id))
  )
  const distinctCourseNames = Array.from(
    new Set(
      [
        ...ordered.map((e) => e.batch.course.name),
        ...(row.intendedCourse?.name ? [row.intendedCourse.name] : []),
      ].filter(Boolean)
    )
  )

  const primary = ordered[0]
  if (!primary) {
    return {
      courseName: row.intendedCourse?.name ?? null,
      courseCount: row.intendedCourse?.name ? 1 : 0,
      batchName: null,
      batchCount: 0,
      trainingStatus: row.intendedCourseId ? 'ASSIGNED_COURSE_ONLY' : 'UNASSIGNED',
    }
  }

  return {
    courseName: primary.batch.course.name ?? row.intendedCourse?.name ?? null,
    courseCount: Math.max(1, distinctCourseNames.length),
    batchName: primary.batch.name,
    batchCount: distinctBatches.length,
    trainingStatus: primary.status,
  }
}

function summarizeLatestEducation(
  educations: DirectoryDbRow['educations'],
  fallbackQualification: string | null
): string | null {
  if (!educations.length) return fallbackQualification || null
  const primary = educations[0]
  const label = primary.degreeName?.trim() || primary.level
  return primary.passingYear ? `${label} (${primary.passingYear})` : label
}

function summarizePlacementOutcome(
  placements: DirectoryDbRow['placements']
): { status: string | null; companyName: string | null } {
  if (!placements.length) return { status: null, companyName: null }
  const joined = placements.find((p) => p.status === PLACEMENT_STATUSES[1]) // JOINED
  if (joined) return { status: 'JOINED', companyName: joined.companyName }
  const latest = placements[0]
  return { status: latest.status, companyName: latest.companyName }
}

function serializeDirectoryRow(
  row: DirectoryDbRow,
  hasResume: boolean
): StudentDirectoryRow {
  const completion = calculateStudentProfileCompletion({
    code: row.code,
    name: row.name,
    dateOfBirth: row.dateOfBirth,
    gender: row.gender,
    phone: row.phone,
    email: row.email,
    addressLine1: row.addressLine1,
    city: row.city,
    intendedCourseId: row.intendedCourseId,
    educations: row.educations,
    enrollments: row.enrollments,
    careerPreference: row.careerPreference,
    skills: row.skills,
    hasResume,
  })

  const rel = summarizeEnrollmentRelationship(row)
  const placement = summarizePlacementOutcome([...(row.placementReferrals ?? []), ...row.placements])
  const eduSummary = summarizeLatestEducation(row.educations, row.qualification)

  return {
    id: row.id,
    companyId: row.companyId,
    code: row.code,
    name: row.name,
    gender: row.gender,
    phone: row.phone,
    email: row.email,
    status: row.status,
    archivedAt: row.archivedAt ? row.archivedAt.toISOString() : null,
    registrationDate: row.registrationDate.toISOString(),
    registrationSource: row.registrationSource,
    courseName: rel.courseName,
    courseCount: rel.courseCount,
    batchName: rel.batchName,
    batchCount: rel.batchCount,
    trainingStatus: rel.trainingStatus,
    placementStatus: placement.status,
    placementCompanyName: placement.companyName,
    educationSummary: eduSummary,
    qualification: row.qualification,
    hasResume,
    preferredLocations: row.careerPreference?.preferredLocations ?? [],
    experienceType: row.careerPreference?.experienceType ?? null,
    completionPercentage: completion.percentage,
    completedSections: completion.completedSections,
    incompleteSections: completion.incompleteSections,
    missingDescriptions: completion.missingDescriptions,
    updatedAt: row.updatedAt.toISOString(),
  }
}

export function buildStudentWhereFromFilters(
  scopeIds: string[] | null,
  input: StudentDirectoryFilters & { tab?: StudentDirectoryTab; search?: string },
  resumeIdSetForTab?: Set<string>
): Prisma.StudentWhereInput {
  const andConditions: Prisma.StudentWhereInput[] = []

  if (scopeIds !== null) {
    andConditions.push({ companyId: { in: scopeIds } })
  }

  if (input.tab === 'archived') {
    andConditions.push({ archivedAt: { not: null } })
  } else {
    andConditions.push({ archivedAt: null })
  }

  const search = input.search?.trim()
  if (search) {
    andConditions.push({
      OR: [
        { name: { contains: search, mode: 'insensitive' } },
        { code: { contains: search, mode: 'insensitive' } },
        { phone: { contains: search, mode: 'insensitive' } },
        { email: { contains: search, mode: 'insensitive' } },
      ],
    })
  }

  if (input.courseId) {
    andConditions.push({
      OR: [
        { intendedCourseId: input.courseId },
        { enrollments: { some: { batch: { courseId: input.courseId } } } },
      ],
    })
  }

  if (input.batchId) {
    andConditions.push({
      enrollments: { some: { batchId: input.batchId } },
    })
  }

  if (input.trainingStatus) {
    if (input.trainingStatus === 'UNASSIGNED') {
      andConditions.push({
        intendedCourseId: null,
        NOT: { enrollments: { some: { status: { in: ['ACTIVE', 'COMPLETED'] } } } },
      })
    } else if (input.trainingStatus === 'IN_TRAINING') {
      andConditions.push({
        OR: [
          { status: 'IN_TRAINING' },
          { enrollments: { some: { status: 'ACTIVE' } } },
        ],
      })
    } else {
      andConditions.push({
        enrollments: { some: { status: input.trainingStatus } },
      })
    }
  }

  if (input.registrationSource) {
    andConditions.push({ registrationSource: input.registrationSource })
  }

  if (input.regDateFrom || input.regDateTo) {
    const dateFilter: Prisma.DateTimeFilter = {}
    if (input.regDateFrom) {
      dateFilter.gte = new Date(`${input.regDateFrom}T00:00:00.000Z`)
    }
    if (input.regDateTo) {
      dateFilter.lte = new Date(`${input.regDateTo}T23:59:59.999Z`)
    }
    andConditions.push({ registrationDate: dateFilter })
  }

  if (input.qualification) {
    const q = input.qualification.trim()
    if ((STUDENT_EDUCATION_LEVELS as ReadonlyArray<string>).includes(q)) {
      andConditions.push({
        OR: [
          { educations: { some: { level: q } } },
          { qualification: { contains: q, mode: 'insensitive' } },
        ],
      })
    } else {
      andConditions.push({
        OR: [
          { educations: { some: { degreeName: { contains: q, mode: 'insensitive' } } } },
          { qualification: { contains: q, mode: 'insensitive' } },
        ],
      })
    }
  }

  if (input.experienceType) {
    andConditions.push({
      careerPreference: { experienceType: input.experienceType },
    })
  }

  if (input.preferredLocation) {
    const loc = input.preferredLocation.trim()
    if (loc) {
      andConditions.push({
        careerPreference: {
          preferredLocations: { has: loc },
        },
      })
    }
  }

  if (input.skill) {
    const skillQuery = input.skill.trim().toLowerCase()
    if (skillQuery) {
      andConditions.push({
        skills: {
          some: {
            OR: [
              { normalizedName: { contains: skillQuery, mode: 'insensitive' } },
              { name: { contains: input.skill.trim(), mode: 'insensitive' } },
            ],
          },
        },
      })
    }
  }

  if (input.placedJoinedOnly) {
    andConditions.push({
      OR: [
        { placements: { some: { status: 'JOINED', archivedAt: null } } },
        { placementReferrals: { some: { status: 'JOINED', actualJoiningDate: { not: null }, confirmedBy: { not: null } } } },
      ],
    })
  }

  const missingSet = new Set<MissingInfoFilterKey>(input.missing ?? [])

  if (input.hasResume === 'no' || missingSet.has('RESUME_MISSING')) {
    if (resumeIdSetForTab && resumeIdSetForTab.size > 0) {
      andConditions.push({ id: { notIn: Array.from(resumeIdSetForTab) } })
    }
  } else if (input.hasResume === 'yes') {
    if (resumeIdSetForTab) {
      andConditions.push({ id: { in: Array.from(resumeIdSetForTab) } })
    }
  }

  if (missingSet.has('EDUCATION_MISSING')) {
    andConditions.push({
      NOT: { educations: { some: MEANINGFUL_EDUCATION_WHERE } },
    })
  }

  if (missingSet.has('EMAIL_MISSING')) {
    andConditions.push({
      OR: [{ email: null }, { email: '' }],
    })
  }

  if (missingSet.has('CONTACT_INCOMPLETE')) {
    andConditions.push({
      OR: [
        { phone: null },
        { phone: '' },
        { email: null },
        { email: '' },
        { addressLine1: null },
        { addressLine1: '' },
        { city: null },
        { city: '' },
      ],
    })
  }

  if (missingSet.has('TRAINING_UNASSIGNED')) {
    andConditions.push({
      intendedCourseId: null,
      NOT: { enrollments: { some: { status: { in: ['ACTIVE', 'COMPLETED'] } } } },
    })
  }

  if (missingSet.has('CAREER_INCOMPLETE')) {
    andConditions.push({
      OR: [
        { careerPreference: { is: null } },
        { careerPreference: { isNot: CAREER_COMPLETE_WHERE } },
      ],
    })
  }

  if (missingSet.has('SKILLS_MISSING')) {
    andConditions.push({
      skills: { none: {} },
    })
  }

  return andConditions.length === 1 ? andConditions[0] : { AND: andConditions }
}

function buildOrderBy(
  sortBy: StudentDirectorySortField,
  sortDir: 'asc' | 'desc'
): Prisma.StudentOrderByWithRelationInput[] {
  const dir = sortDir
  switch (sortBy) {
    case 'name':
      return [{ name: dir }, { id: 'asc' }]
    case 'code':
      return [{ code: dir }, { id: 'asc' }]
    case 'status':
      return [{ status: dir }, { id: 'asc' }]
    case 'updatedAt':
      return [{ updatedAt: dir }, { id: 'asc' }]
    case 'registrationDate':
    default:
      return [{ registrationDate: dir }, { createdAt: dir }, { id: 'asc' }]
  }
}

export async function getDirectoryFilterOptions(
  scopeIds: string[] | null
): Promise<StudentDirectoryFilterOptions> {
  const companyFilter = scopeIds === null ? {} : { companyId: { in: scopeIds } }
  const [courses, batches] = await Promise.all([
    db.course.findMany({
      where: companyFilter,
      orderBy: [{ name: 'asc' }],
      select: { id: true, name: true, code: true },
    }),
    db.batch.findMany({
      where: companyFilter,
      orderBy: [{ startDate: 'desc' }, { name: 'asc' }],
      select: { id: true, courseId: true, name: true, status: true },
    }),
  ])

  return {
    courses,
    batches,
    qualifications: [...STUDENT_EDUCATION_LEVELS],
  }
}

export async function getStatsAndTabCounts(
  scopeIds: string[] | null
): Promise<{
  stats: StudentDirectoryStats
  tabCounts: StudentDirectoryTabCounts
  activeResumeIdSet: Set<string>
}> {
  const baseScope = scopeWhere(scopeIds)

  const [
    activeStudentIds,
    archivedCount,
    draftsCount,
    inTraining,
    placedJoined,
  ] = await Promise.all([
    db.student.findMany({
      where: { ...baseScope, archivedAt: null },
      select: { id: true },
    }),
    db.student.count({
      where: { ...baseScope, archivedAt: { not: null } },
    }),
    db.studentDraft.count({
      where: { ...baseScope, status: 'DRAFT' },
    }),
    db.student.count({
      where: {
        ...baseScope,
        archivedAt: null,
        OR: [
          { status: 'IN_TRAINING' },
          { enrollments: { some: { status: 'ACTIVE' } } },
        ],
      },
    }),
    db.student.count({
      where: {
        ...baseScope,
        archivedAt: null,
        OR: [
        { placements: { some: { status: 'JOINED', archivedAt: null } } },
        { placementReferrals: { some: { status: 'JOINED', actualJoiningDate: { not: null }, confirmedBy: { not: null } } } },
      ],
      },
    }),
  ])

  const ids = activeStudentIds.map((s) => s.id)
  const activeResumeIdSet = await getResumeStudentIdsForIds(ids)
  const totalStudents = ids.length
  const resumePending = Math.max(0, totalStudents - activeResumeIdSet.size)

  return {
    stats: {
      totalStudents,
      inTraining,
      placedJoined,
      resumePending,
    },
    tabCounts: {
      active: totalStudents,
      drafts: draftsCount,
      archived: archivedCount,
    },
    activeResumeIdSet,
  }
}

export async function queryStudentDirectory(
  scopeIds: string[] | null,
  input: StudentDirectoryQueryInput
): Promise<StudentDirectoryResponse> {
  const [{ stats, tabCounts, activeResumeIdSet }, filterOptions] = await Promise.all([
    getStatsAndTabCounts(scopeIds),
    getDirectoryFilterOptions(scopeIds),
  ])

  // Drafts tab uses StudentDraft table exclusively; never mixed into official student stats
  if (input.tab === 'drafts') {
    const baseScope = scopeWhere(scopeIds)
    const draftWhere: Prisma.StudentDraftWhereInput = {
      ...baseScope,
      status: 'DRAFT',
      ...(input.search
        ? {
            OR: [
              { reservedCode: { contains: input.search, mode: 'insensitive' } },
              { fullName: { contains: input.search, mode: 'insensitive' } },
              { primaryMobile: { contains: input.search, mode: 'insensitive' } },
              { email: { contains: input.search, mode: 'insensitive' } },
            ],
          }
        : {}),
    }

    const total = await db.studentDraft.count({ where: draftWhere })
    const totalPages = Math.max(1, Math.ceil(total / input.pageSize))
    const safePage = Math.min(input.page, totalPages)
    const skip = (safePage - 1) * input.pageSize

    const rawDrafts = await db.studentDraft.findMany({
      where: draftWhere,
      orderBy: [{ updatedAt: 'desc' }, { id: 'asc' }],
      skip,
      take: input.pageSize,
      select: {
        id: true,
        reservedCode: true,
        fullName: true,
        primaryMobile: true,
        email: true,
        currentStep: true,
        updatedAt: true,
        updatedBy: { select: { name: true } },
      },
    })

    return {
      tab: 'drafts',
      rows: [],
      drafts: rawDrafts.map((d) => ({
        id: d.id,
        reservedCode: d.reservedCode,
        fullName: d.fullName,
        primaryMobile: d.primaryMobile,
        email: d.email,
        currentStep: d.currentStep,
        updatedAt: d.updatedAt.toISOString(),
        updatedByName: d.updatedBy?.name ?? null,
      })),
      total,
      page: safePage,
      pageSize: input.pageSize,
      totalPages,
      stats,
      tabCounts,
      filterOptions,
    }
  }

  let tabResumeIdSet = activeResumeIdSet
  if (input.tab === 'archived' && (input.hasResume || input.missing?.includes('RESUME_MISSING'))) {
    const archivedIds = (
      await db.student.findMany({
        where: { ...scopeWhere(scopeIds), archivedAt: { not: null } },
        select: { id: true },
      })
    ).map((s) => s.id)
    tabResumeIdSet = await getResumeStudentIdsForIds(archivedIds)
  }

  const where = buildStudentWhereFromFilters(scopeIds, input, tabResumeIdSet)
  const needsCompletionScan =
    input.completionMin !== undefined ||
    input.completionMax !== undefined ||
    input.sortBy === 'completion'

  let pagedRows: DirectoryDbRow[] = []
  let pageResumeSet: Set<string> = new Set()
  let total = 0
  let totalPages = 1
  let safePage = 1

  if (!needsCompletionScan) {
    total = await db.student.count({ where })
    totalPages = Math.max(1, Math.ceil(total / input.pageSize))
    safePage = Math.min(input.page, totalPages)
    const skip = (safePage - 1) * input.pageSize

    pagedRows = await db.student.findMany({
      where,
      orderBy: buildOrderBy(input.sortBy, input.sortDir),
      skip,
      take: input.pageSize,
      select: DIRECTORY_ROW_SELECT,
    })

    pageResumeSet =
      input.tab === 'active'
        ? activeResumeIdSet
        : await getResumeStudentIdsForIds(pagedRows.map((r) => r.id))
  } else {
    const candidates = await db.student.findMany({
      where,
      orderBy: [{ id: 'asc' }],
      select: COMPLETION_SCAN_SELECT,
    })

    const resumeSet =
      input.tab === 'active'
        ? activeResumeIdSet
        : await getResumeStudentIdsForIds(candidates.map((c) => c.id))

    const scored = candidates
      .map((c) => ({
        id: c.id,
        percentage: calculateStudentProfileCompletion({
          code: c.code,
          name: c.name,
          dateOfBirth: c.dateOfBirth,
          gender: c.gender,
          phone: c.phone,
          email: c.email,
          addressLine1: c.addressLine1,
          city: c.city,
          intendedCourseId: c.intendedCourseId,
          educations: c.educations,
          enrollments: c.enrollments,
          careerPreference: c.careerPreference,
          skills: c.skills,
          hasResume: resumeSet.has(c.id),
        }).percentage,
      }))
      .filter((item) => {
        if (input.completionMin !== undefined && item.percentage < input.completionMin) {
          return false
        }
        if (input.completionMax !== undefined && item.percentage > input.completionMax) {
          return false
        }
        return true
      })

    if (input.sortBy === 'completion') {
      scored.sort((a, b) => {
        const diff = input.sortDir === 'asc' ? a.percentage - b.percentage : b.percentage - a.percentage
        return diff !== 0 ? diff : a.id.localeCompare(b.id)
      })
    } else {
      // Preserve SQL order by querying matching IDs when non-completion sort + completion filter are combined
      const filteredIds = scored.map((s) => s.id)
      total = filteredIds.length
      totalPages = Math.max(1, Math.ceil(total / input.pageSize))
      safePage = Math.min(input.page, totalPages)
      const skip = (safePage - 1) * input.pageSize

      pagedRows = filteredIds.length
        ? await db.student.findMany({
            where: { id: { in: filteredIds } },
            orderBy: buildOrderBy(input.sortBy, input.sortDir),
            skip,
            take: input.pageSize,
            select: DIRECTORY_ROW_SELECT,
          })
        : []

      pageResumeSet = resumeSet
      const rows = pagedRows.map((row) =>
        serializeDirectoryRow(row, pageResumeSet.has(row.id))
      )
      return {
        tab: input.tab,
        rows,
        drafts: [],
        total,
        page: safePage,
        pageSize: input.pageSize,
        totalPages,
        stats,
        tabCounts,
        filterOptions,
      }
    }

    total = scored.length
    totalPages = Math.max(1, Math.ceil(total / input.pageSize))
    safePage = Math.min(input.page, totalPages)
    const skip = (safePage - 1) * input.pageSize
    const pageIds = scored.slice(skip, skip + input.pageSize).map((s) => s.id)

    if (pageIds.length > 0) {
      const unordered = await db.student.findMany({
        where: { id: { in: pageIds } },
        select: DIRECTORY_ROW_SELECT,
      })
      const byId = new Map(unordered.map((r) => [r.id, r]))
      pagedRows = pageIds
        .map((id) => byId.get(id))
        .filter((r): r is DirectoryDbRow => r !== undefined)
    }
    pageResumeSet = resumeSet
  }

  const rows = pagedRows.map((row) =>
    serializeDirectoryRow(row, pageResumeSet.has(row.id))
  )

  return {
    tab: input.tab,
    rows,
    drafts: [],
    total,
    page: safePage,
    pageSize: input.pageSize,
    totalPages,
    stats,
    tabCounts,
    filterOptions,
  }
}

export async function queryStudentsForExport(
  scopeIds: string[] | null,
  params: {
    tab: 'active' | 'archived'
    scope: 'selected' | 'filtered'
    selectedIds?: string[]
    filters: StudentDirectoryQueryInput
  }
): Promise<StudentDirectoryRow[]> {
  let targetIds: string[] | undefined

  if (params.scope === 'selected') {
    const requestedIds = Array.from(new Set((params.selectedIds ?? []).filter(Boolean)))
    if (requestedIds.length === 0) return []
    targetIds = requestedIds
  }

  const archivedFilter: Prisma.StudentWhereInput =
    params.tab === 'archived' ? { archivedAt: { not: null } } : { archivedAt: null }

  const activeIdsScope = await db.student.findMany({
    where: {
      ...scopeWhere(scopeIds),
      ...archivedFilter,
      ...(targetIds ? { id: { in: targetIds } } : {}),
    },
    select: { id: true },
  })
  const resumeSet = await getResumeStudentIdsForIds(activeIdsScope.map((s) => s.id))

  if (params.scope === 'selected') {
    if (!activeIdsScope.length) return []
    const rows = await db.student.findMany({
      where: {
        id: { in: activeIdsScope.map((s) => s.id) },
      },
      orderBy: [{ name: 'asc' }, { id: 'asc' }],
      select: DIRECTORY_ROW_SELECT,
    })
    return rows.map((row) => serializeDirectoryRow(row, resumeSet.has(row.id)))
  }

  const where = buildStudentWhereFromFilters(
    scopeIds,
    { ...params.filters, tab: params.tab },
    resumeSet
  )

  const candidates = await db.student.findMany({
    where,
    orderBy: buildOrderBy(
      params.filters.sortBy === 'completion' ? 'registrationDate' : params.filters.sortBy,
      params.filters.sortDir
    ),
    take: 5000, // Bounded export safety limit
    select: DIRECTORY_ROW_SELECT,
  })

  let serialized = candidates.map((row) => serializeDirectoryRow(row, resumeSet.has(row.id)))
  if (params.filters.completionMin !== undefined || params.filters.completionMax !== undefined) {
    serialized = serialized.filter((row) => {
      if (
        params.filters.completionMin !== undefined &&
        row.completionPercentage < params.filters.completionMin
      ) {
        return false
      }
      if (
        params.filters.completionMax !== undefined &&
        row.completionPercentage > params.filters.completionMax
      ) {
        return false
      }
      return true
    })
  }
  if (params.filters.sortBy === 'completion') {
    serialized.sort((a, b) => {
      const diff =
        params.filters.sortDir === 'asc'
          ? a.completionPercentage - b.completionPercentage
          : b.completionPercentage - a.completionPercentage
      return diff !== 0 ? diff : a.id.localeCompare(b.id)
    })
  }

  return serialized
}

export function resolveStudentExportColumns(
  requestedColumns: ReadonlyArray<string> | undefined
): ReadonlyArray<StudentExportColumnDef<StudentDirectoryRow>> {
  const availableMap: Record<string, StudentExportColumnDef<StudentDirectoryRow>> = {
    code: {
      key: 'code',
      header: 'Student ID',
      type: 'text',
      getValue: (r) => r.code,
    },
    name: {
      key: 'name',
      header: 'Full Name',
      type: 'text',
      getValue: (r) => r.name,
    },
    phone: {
      key: 'phone',
      header: 'Mobile Number',
      type: 'text',
      getValue: (r) => r.phone ?? '',
    },
    course: {
      key: 'course',
      header: 'Course',
      type: 'text',
      getValue: (r) =>
        r.courseName
          ? r.courseCount > 1
            ? `${r.courseName} (+${r.courseCount - 1})`
            : r.courseName
          : '',
    },
    batch: {
      key: 'batch',
      header: 'Batch',
      type: 'text',
      getValue: (r) =>
        r.batchName
          ? r.batchCount > 1
            ? `${r.batchName} (+${r.batchCount - 1})`
            : r.batchName
          : '',
    },
    status: {
      key: 'status',
      header: 'Student Status',
      type: 'text',
      getValue: (r) => (r.archivedAt ? `ARCHIVED (${r.status})` : r.status.replaceAll('_', ' ')),
    },
    completion: {
      key: 'completion',
      header: 'Profile Completion (%)',
      type: 'number',
      getValue: (r) => r.completionPercentage,
    },
    email: {
      key: 'email',
      header: 'Email',
      type: 'text',
      getValue: (r) => r.email ?? '',
    },
    registrationDate: {
      key: 'registrationDate',
      header: 'Registration Date',
      type: 'text',
      getValue: (r) => fmtDate(r.registrationDate),
    },
    registrationSource: {
      key: 'registrationSource',
      header: 'Registration Source',
      type: 'text',
      getValue: (r) => (r.registrationSource ? r.registrationSource.replaceAll('_', ' ') : ''),
    },
    education: {
      key: 'education',
      header: 'Education',
      type: 'text',
      getValue: (r) => r.educationSummary ?? '',
    },
    qualification: {
      key: 'qualification',
      header: 'Qualification',
      type: 'text',
      getValue: (r) => r.qualification ?? '',
    },
    resumeStatus: {
      key: 'resumeStatus',
      header: 'Resume Status',
      type: 'text',
      getValue: (r) => (r.hasResume ? 'Uploaded' : 'Pending'),
    },
    trainingStatus: {
      key: 'trainingStatus',
      header: 'Training Status',
      type: 'text',
      getValue: (r) =>
        r.trainingStatus ? r.trainingStatus.replaceAll('_', ' ') : '',
    },
    placementStatus: {
      key: 'placementStatus',
      header: 'Placement Status',
      type: 'text',
      getValue: (r) =>
        r.placementStatus === 'JOINED'
          ? `Joined${r.placementCompanyName ? ` (${r.placementCompanyName})` : ''}`
          : r.placementStatus
            ? r.placementStatus.replaceAll('_', ' ')
            : '',
    },
    preferredLocation: {
      key: 'preferredLocation',
      header: 'Preferred Location',
      type: 'text',
      getValue: (r) => r.preferredLocations.join(', '),
    },
    experienceType: {
      key: 'experienceType',
      header: 'Experience Type',
      type: 'text',
      getValue: (r) => r.experienceType ?? '',
    },
    lastUpdated: {
      key: 'lastUpdated',
      header: 'Last Updated',
      type: 'text',
      getValue: (r) => fmtDate(r.updatedAt),
    },
  }

  const chosenKeys =
    requestedColumns && requestedColumns.length > 0
      ? requestedColumns.filter((k) => k in availableMap && k !== 'code' && k !== 'name')
      : [...DEFAULT_VISIBLE_DIRECTORY_COLUMNS]

  const finalDefs: Array<StudentExportColumnDef<StudentDirectoryRow>> = [
    availableMap.code,
    availableMap.name,
  ]

  for (const key of chosenKeys) {
    const def = availableMap[key]
    if (def) finalDefs.push(def)
  }

  return finalDefs
}

export async function getStudentQuickPreview(
  studentId: string,
  scopeIds: string[] | null
): Promise<StudentQuickPreviewData | null> {
  const student = await db.student.findFirst({
    where: {
      id: studentId,
      ...scopeWhere(scopeIds),
    },
    select: {
      id: true,
      code: true,
      name: true,
      dateOfBirth: true,
      gender: true,
      status: true,
      archivedAt: true,
      phone: true,
      email: true,
      addressLine1: true,
      city: true,
      state: true,
      registrationDate: true,
      qualification: true,
      intendedCourseId: true,
      intendedCourse: { select: { name: true } },
      enrollments: {
        orderBy: [{ enrolledAt: 'desc' }],
        select: {
          id: true,
          status: true,
          enrolledAt: true,
          batch: {
            select: {
              name: true,
              course: { select: { name: true } },
            },
          },
        },
      },
      educations: {
        orderBy: [{ sortOrder: 'asc' }, { passingYear: 'desc' }],
        select: {
          level: true,
          degreeName: true,
          institution: true,
          boardOrUniversity: true,
          passingYear: true,
          scoreValue: true,
          gradingSystem: true,
          maxScale: true,
        },
      },
      careerPreference: {
        select: {
          experienceType: true,
          totalExperienceYears: true,
          previousCompany: true,
          previousDesignation: true,
          expectedCtcAmount: true,
          preferredJobRoles: true,
          preferredLocations: true,
          availabilityStatus: true,
          noticePeriodDays: true,
        },
      },
      skills: {
        orderBy: [{ createdAt: 'asc' }],
        select: {
          name: true,
          normalizedName: true,
        },
      },
      placementReferrals: {
        where: { status: 'JOINED', actualJoiningDate: { not: null }, confirmedBy: { not: null } },
        orderBy: { actualJoiningDate: 'desc' as const },
        take: 1,
        select: { status: true, companyName: true, role: true },
      },
      placements: {
        where: { archivedAt: null },
        orderBy: [{ placedAt: 'desc' }],
        select: {
          status: true,
          companyName: true,
          role: true,
        },
      },
    },
  })

  if (!student) return null

  const studentDocs = await db.document.findMany({
    where: {
      ownerType: 'STUDENT',
      ownerId: student.id,
    },
    select: { type: true },
  })

  let resumeCount = 0
  const totalDocuments = studentDocs.length
  for (const doc of studentDocs) {
    if (doc.type === 'RESUME') resumeCount++
  }

  const hasResume = resumeCount > 0
  const completion = calculateStudentProfileCompletion({
    code: student.code,
    name: student.name,
    dateOfBirth: student.dateOfBirth,
    gender: student.gender,
    phone: student.phone,
    email: student.email,
    addressLine1: student.addressLine1,
    city: student.city,
    intendedCourseId: student.intendedCourseId,
    educations: student.educations,
    enrollments: student.enrollments,
    careerPreference: student.careerPreference,
    skills: student.skills,
    hasResume,
  })

  const rankStatus = (s: string) => (s === 'ACTIVE' ? 0 : s === 'COMPLETED' ? 1 : 2)
  const orderedEnrollments = [...student.enrollments].sort(
    (a, b) =>
      rankStatus(a.status) - rankStatus(b.status) ||
      b.enrolledAt.getTime() - a.enrolledAt.getTime()
  )
  const primaryEnrollment = orderedEnrollments[0]
  const courseName =
    primaryEnrollment?.batch.course.name ?? student.intendedCourse?.name ?? null

  const latestEdu = student.educations[0]
  let latestEducation: string | null = student.qualification || null
  if (latestEdu) {
    const degreeLabel = latestEdu.degreeName?.trim() || latestEdu.level
    const yearPart = latestEdu.passingYear ? ` (${latestEdu.passingYear})` : ''
    const instPart = latestEdu.institution ? ` · ${latestEdu.institution}` : ''
    latestEducation = `${degreeLabel}${yearPart}${instPart}`
  }

  const joinedPlacement = student.placementReferrals?.[0] ?? student.placements.find((p) => p.status === 'JOINED')
  const placementOutcome = joinedPlacement
    ? `Joined ${joinedPlacement.companyName} (${joinedPlacement.role})`
    : student.placements[0]
      ? `${student.placements[0].status.replaceAll('_', ' ')} — ${student.placements[0].companyName}`
      : null

  return {
    id: student.id,
    code: student.code,
    name: student.name,
    gender: student.gender,
    status: student.status,
    archivedAt: student.archivedAt ? student.archivedAt.toISOString() : null,
    phone: student.phone,
    email: student.email,
    registrationDate: student.registrationDate.toISOString(),
    city: student.city,
    state: student.state,
    courseName,
    batchSummary: primaryEnrollment
      ? orderedEnrollments.length > 1
        ? `${primaryEnrollment.batch.name} (+${orderedEnrollments.length - 1})`
        : primaryEnrollment.batch.name
      : null,
    enrollments: orderedEnrollments.map((en) => ({
      id: en.id,
      batchName: en.batch.name,
      courseName: en.batch.course.name,
      status: en.status,
      enrolledAt: en.enrolledAt.toISOString(),
    })),
    latestEducation,
    experienceType: student.careerPreference?.experienceType ?? null,
    preferredRoles: student.careerPreference?.preferredJobRoles ?? [],
    preferredLocations: student.careerPreference?.preferredLocations ?? [],
    skills: student.skills.map((s) => s.name),
    hasResume,
    resumeCount,
    totalDocuments,
    placementOutcome,
    completion,
  }
}
