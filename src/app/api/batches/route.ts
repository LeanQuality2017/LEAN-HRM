import { db } from '@/lib/db'
import { requireAuth, handle, ApiError } from '@/lib/api-auth'
import { isInstituteEnabled } from '@/lib/feature-gates'
import { ROLES } from '@/lib/constants'
import { validateBody, batchCreateSchema, batchUpdateSchema } from '@/lib/validation'
import {
  getInstituteScope,
  buildInstituteCompanyFilter,
  assertRecordInInstituteScope,
  resolveCreateCompanyId,
} from '@/lib/institute/scope'

// GET /api/batches - list batches or fetch single batch (?id=)
export async function GET(req: Request) {
  return handle(async () => {
    const auth = await requireAuth([ROLES.SUPER_ADMIN, ROLES.COMPANY_ADMIN, ROLES.HR])
    if (!isInstituteEnabled()) {
      throw new ApiError(403, 'Institute module is disabled outside approved demo environments')
    }
    const scopeIds = await getInstituteScope(auth)
    const id = new URL(req.url).searchParams.get('id')

    if (id) {
      const batch = await db.batch.findUnique({
        where: { id },
        include: { course: { select: { name: true, code: true } } },
      })
      assertRecordInInstituteScope(batch, scopeIds, 'Batch')
      return Response.json({ ok: true, data: batch })
    }

    const batches = await db.batch.findMany({
      where: buildInstituteCompanyFilter(scopeIds),
      orderBy: { startDate: 'desc' },
      include: { course: { select: { name: true, code: true } } },
    })
    return Response.json({ ok: true, data: batches })
  })
}

// POST /api/batches - create batch
export async function POST(req: Request) {
  return handle(async () => {
    const auth = await requireAuth([ROLES.SUPER_ADMIN, ROLES.COMPANY_ADMIN, ROLES.HR])
    if (!isInstituteEnabled()) {
      throw new ApiError(403, 'Institute module is disabled outside approved demo environments')
    }
    const scopeIds = await getInstituteScope(auth)
    const body = validateBody(batchCreateSchema, await req.json())

    const course = await db.course.findUnique({
      where: { id: body.courseId },
      select: { id: true, companyId: true },
    })
    if (!course) {
      throw new ApiError(400, 'Course not found')
    }

    const companyId = await resolveCreateCompanyId(scopeIds, {
      requestedCompanyId: body.companyId,
      parentCompanyId: course.companyId,
      parentLabel: 'Course',
    })

    const startDate = new Date(body.startDate)
    if (!Number.isFinite(startDate.getTime())) {
      throw new ApiError(400, 'Invalid start date')
    }
    let endDate: Date | null = null
    if (body.endDate) {
      endDate = new Date(body.endDate)
      if (!Number.isFinite(endDate.getTime())) {
        throw new ApiError(400, 'Invalid end date')
      }
      if (endDate < startDate) {
        throw new ApiError(400, 'End date cannot be before start date')
      }
    }

    const batch = await db.batch.create({
      data: {
        companyId,
        courseId: body.courseId,
        name: body.name,
        startDate,
        endDate,
        capacity: Number(body.capacity),
        status: body.status ?? 'UPCOMING',
      },
    })
    return Response.json({ ok: true, data: batch })
  })
}

// PATCH /api/batches?id= - update status / dates
export async function PATCH(req: Request) {
  return handle(async () => {
    const auth = await requireAuth([ROLES.SUPER_ADMIN, ROLES.COMPANY_ADMIN, ROLES.HR])
    if (!isInstituteEnabled()) {
      throw new ApiError(403, 'Institute module is disabled outside approved demo environments')
    }
    const scopeIds = await getInstituteScope(auth)

    const id = new URL(req.url).searchParams.get('id')
    if (!id) throw new ApiError(400, 'id required')

    const existing = await db.batch.findUnique({ where: { id } })
    assertRecordInInstituteScope(existing, scopeIds, 'Batch')

    const body = validateBody(batchUpdateSchema, await req.json())

    let nextStartDate = existing.startDate
    if (body.startDate !== undefined) {
      nextStartDate = new Date(body.startDate)
      if (!Number.isFinite(nextStartDate.getTime())) {
        throw new ApiError(400, 'Invalid start date')
      }
    }
    let nextEndDate = existing.endDate
    if (body.endDate !== undefined) {
      if (body.endDate) {
        nextEndDate = new Date(body.endDate)
        if (!Number.isFinite(nextEndDate.getTime())) {
          throw new ApiError(400, 'Invalid end date')
        }
      } else {
        nextEndDate = null
      }
    }
    if (nextEndDate && nextEndDate < nextStartDate) {
      throw new ApiError(400, 'End date cannot be before start date')
    }

    const batch = await db.$transaction(async (tx) => {
      if (body.capacity != null) {
        const activeEnrollments = await tx.studentEnrollment.count({
          where: { batchId: id, status: 'ACTIVE' },
        })
        if (Number(body.capacity) < activeEnrollments) {
          throw new ApiError(
            409,
            `Cannot reduce capacity (${body.capacity}) below active enrollments (${activeEnrollments})`
          )
        }
      }

      return tx.batch.update({
        where: { id },
        data: {
          name: body.name ?? undefined,
          startDate: body.startDate !== undefined ? nextStartDate : undefined,
          endDate: body.endDate !== undefined ? nextEndDate : undefined,
          capacity: body.capacity != null ? Number(body.capacity) : undefined,
          status: body.status ?? undefined,
        },
      })
    })
    return Response.json({ ok: true, data: batch })
  })
}

// DELETE /api/batches?id= - delete batch
export async function DELETE(req: Request) {
  return handle(async () => {
    const auth = await requireAuth([ROLES.SUPER_ADMIN, ROLES.COMPANY_ADMIN, ROLES.HR])
    if (!isInstituteEnabled()) {
      throw new ApiError(403, 'Institute module is disabled outside approved demo environments')
    }
    const scopeIds = await getInstituteScope(auth)

    const id = new URL(req.url).searchParams.get('id')
    if (!id) throw new ApiError(400, 'id required')

    const existing = await db.batch.findUnique({ where: { id } })
    assertRecordInInstituteScope(existing, scopeIds, 'Batch')

    const [enrollmentCount, assessmentCount, attendanceCount] = await Promise.all([
      db.studentEnrollment.count({ where: { batchId: id } }),
      db.assessment.count({ where: { batchId: id } }),
      db.studentBatchAttendance.count({ where: { batchId: id } }),
    ])
    if (enrollmentCount > 0 || assessmentCount > 0 || attendanceCount > 0) {
      throw new ApiError(
        409,
        'Cannot delete batch with linked enrollments, assessments, or attendance records'
      )
    }

    await db.batch.delete({ where: { id } })
    return Response.json({ ok: true })
  })
}
