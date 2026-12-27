import { Prisma } from '@prisma/client'
import { db } from '@/lib/db'
import { requireAuth, handle, ApiError } from '@/lib/api-auth'
import { parseDiscretePaginationParams } from '@/lib/pagination'
import {
  buildInstituteCompanyFilter,
  assertRecordInInstituteScope,
  resolveCreateCompanyId,
} from '@/lib/institute/scope'
import {
  assertStudentActive,
  requireStudentManagementScope,
} from '@/lib/institute/student-policy'
import {
  getStudentResumeCountsMap,
  listOwnedDocumentsMetadata,
} from '@/lib/institute/student-documents'
import {
  studentCreateSchema,
  studentUpdateSchema,
  validateStudentBody,
} from '@/lib/institute/student-validation'
import {
  assertStudentCodeAvailable,
  createStudentWithProfileTx,
  duplicateCodeMessage,
  isUniqueConstraintError,
  serializeStudentProfile,
  STUDENT_PROFILE_INCLUDE,
  updateStudentProfileTx,
} from '@/lib/institute/student-service'

const STUDENT_SORT_FIELDS = ['code', 'name', 'registrationDate', 'createdAt', 'updatedAt'] as const
type StudentSortField = (typeof STUDENT_SORT_FIELDS)[number]

function buildStudentListOrderBy(
  sortBy: StudentSortField,
  sortDir: 'asc' | 'desc'
): Prisma.StudentOrderByWithRelationInput[] {
  switch (sortBy) {
    case 'name':
      return [{ name: sortDir }, { id: 'asc' }]
    case 'registrationDate':
      return [{ registrationDate: sortDir }, { id: 'asc' }]
    case 'createdAt':
      return [{ createdAt: sortDir }, { id: 'asc' }]
    case 'updatedAt':
      return [{ updatedAt: sortDir }, { id: 'asc' }]
    case 'code':
    default:
      return [{ code: sortDir }, { id: 'asc' }]
  }
}

// GET /api/students - paginated institute students (?view=active|archived|all, ?q=, ?status=, ?page=, ?pageSize=) or fetch single student (?id=)
export async function GET(req: Request) {
  return handle(async () => {
    const auth = await requireAuth()
    const scopeIds = await requireStudentManagementScope(auth)

    const url = new URL(req.url)
    const id = url.searchParams.get('id')

    if (id) {
      const student = await db.student.findUnique({
        where: { id },
        include: STUDENT_PROFILE_INCLUDE,
      })
      assertRecordInInstituteScope(student, scopeIds, 'Student')
      const docs = await listOwnedDocumentsMetadata('STUDENT', id, db)
      return Response.json({ ok: true, data: serializeStudentProfile(student, docs) })
    }

    const { page, pageSize, skip } = parseDiscretePaginationParams(url)

    const viewParam = url.searchParams.get('view') ?? 'active'
    if (viewParam !== 'active' && viewParam !== 'archived' && viewParam !== 'all') {
      throw new ApiError(400, 'Invalid view parameter; expected active, archived, or all')
    }

    const statusParam = url.searchParams.get('status')?.trim() || ''
    const sortByRaw = url.searchParams.get('sortBy')?.trim() || 'code'
    const sortDirRaw = url.searchParams.get('sortDir')?.trim().toLowerCase() || 'asc'

    if (!(STUDENT_SORT_FIELDS as readonly string[]).includes(sortByRaw)) {
      throw new ApiError(400, `Invalid sortBy; expected ${STUDENT_SORT_FIELDS.join(', ')}`)
    }
    if (sortDirRaw !== 'asc' && sortDirRaw !== 'desc') {
      throw new ApiError(400, 'Invalid sortDir; expected asc or desc')
    }

    const q = url.searchParams.get('q')?.trim() ?? ''
    const where: Prisma.StudentWhereInput = {
      ...buildInstituteCompanyFilter(scopeIds),
      ...(viewParam === 'active'
        ? { archivedAt: null }
        : viewParam === 'archived'
          ? { archivedAt: { not: null } }
          : {}),
      ...(statusParam ? { status: statusParam } : {}),
      ...(q
        ? {
            OR: [
              { name: { contains: q, mode: 'insensitive' } },
              { code: { contains: q, mode: 'insensitive' } },
              { email: { contains: q, mode: 'insensitive' } },
              { phone: { contains: q, mode: 'insensitive' } },
              { qualification: { contains: q, mode: 'insensitive' } },
            ],
          }
        : {}),
    }

    const [totalCount, data] = await Promise.all([
      typeof db.student?.count === 'function'
        ? db.student.count({ where })
        : Promise.resolve<number | undefined>(undefined),
      db.student.findMany({
        where,
        orderBy: buildStudentListOrderBy(sortByRaw as StudentSortField, sortDirRaw),
        skip,
        take: pageSize,
        include: {
          archivedBy: { select: { id: true, name: true } },
          enrollments: { include: { batch: { include: { course: true } } } },
          payments: true,
        },
      }),
    ])

    const resumeCounts = await getStudentResumeCountsMap(
      data.map((student) => student.id),
      db
    )

    const total = typeof totalCount === 'number' ? totalCount : data.length
    return Response.json({
      ok: true,
      data: data.map((student) => ({
        ...serializeStudentProfile(student),
        hasResume: (resumeCounts.get(student.id) ?? 0) > 0,
      })),
      page,
      pageSize,
      total,
    })
  })
}

// POST /api/students - register student with manual Student ID
export async function POST(req: Request) {
  return handle(async () => {
    const auth = await requireAuth()
    const scopeIds = await requireStudentManagementScope(auth)
    const body = validateStudentBody(studentCreateSchema, await req.json())

    await assertStudentCodeAvailable(db, body.code)

    let batchRecord: { id: string; companyId: string } | null = null
    if (body.batchId) {
      batchRecord = await db.batch.findUnique({
        where: { id: body.batchId },
        select: { id: true, companyId: true },
      })
      if (!batchRecord) {
        throw new ApiError(400, 'Batch not found', { field: 'batchId' })
      }
    }

    let courseRecord: { id: string; companyId: string } | null = null
    if (!batchRecord && body.courseId) {
      courseRecord = await db.course.findUnique({
        where: { id: body.courseId },
        select: { id: true, companyId: true },
      })
      if (!courseRecord) {
        throw new ApiError(400, 'Course not found', { field: 'courseId' })
      }
    }

    const companyId = await resolveCreateCompanyId(scopeIds, {
      requestedCompanyId: body.companyId,
      parentCompanyId: batchRecord?.companyId ?? courseRecord?.companyId,
      parentLabel: batchRecord ? 'Batch' : 'Course',
    })

    const company =
      typeof db.company?.findUnique === 'function'
        ? await db.company.findUnique({
            where: { id: companyId },
            select: { timezone: true },
          })
        : null

    try {
      const student = await db.$transaction((tx) =>
        createStudentWithProfileTx(tx, {
          companyId,
          actorUserId: auth.userId,
          input: body,
          timeZone: company?.timezone ?? 'Asia/Kolkata',
        })
      )

      return Response.json({ ok: true, data: serializeStudentProfile(student) })
    } catch (err) {
      if (isUniqueConstraintError(err)) {
        const conflict = await db.student.findUnique({
          where: { code: body.code },
          select: { archivedAt: true },
        })
        throw new ApiError(409, duplicateCodeMessage(conflict?.archivedAt ?? null), {
          field: 'code',
        })
      }
      throw err
    }
  })
}

// PATCH /api/students?id= - update active student record (Student ID is locked after submission)
export async function PATCH(req: Request) {
  return handle(async () => {
    const auth = await requireAuth()
    const scopeIds = await requireStudentManagementScope(auth)

    const id = new URL(req.url).searchParams.get('id')
    if (!id) throw new ApiError(400, 'id required')

    const existing = await db.student.findUnique({ where: { id } })
    assertRecordInInstituteScope(existing, scopeIds, 'Student')
    assertStudentActive(existing)

    const body = validateStudentBody(studentUpdateSchema, await req.json())

    const updated = await db.$transaction((tx) =>
      updateStudentProfileTx(tx, {
        existing,
        actorUserId: auth.userId,
        actorRole: auth.role,
        input: body,
      })
    )

    return Response.json({ ok: true, data: serializeStudentProfile(updated) })
  })
}

// DELETE /api/students — permanent delete is disabled; use POST /api/students/[id]/archive
export async function DELETE(_req: Request) {
  return handle(async () => {
    const auth = await requireAuth()
    await requireStudentManagementScope(auth)
    throw new ApiError(405, 'Students cannot be permanently deleted; use archive instead')
  })
}
