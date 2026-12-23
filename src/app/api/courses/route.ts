import { db } from '@/lib/db'
import { requireAuth, handle, ApiError } from '@/lib/api-auth'
import { isInstituteEnabled } from '@/lib/feature-gates'
import { ROLES } from '@/lib/constants'
import { validateBody, courseCreateSchema, courseUpdateSchema } from '@/lib/validation'
import { serializeMoney } from '@/lib/shared/money'
import {
  getInstituteScope,
  buildInstituteCompanyFilter,
  assertRecordInInstituteScope,
  resolveCreateCompanyId,
} from '@/lib/institute/scope'

// GET /api/courses - list courses or fetch single course (?id=)
export async function GET(req: Request) {
  return handle(async () => {
    const auth = await requireAuth([ROLES.SUPER_ADMIN, ROLES.COMPANY_ADMIN, ROLES.HR])
    if (!isInstituteEnabled()) {
      throw new ApiError(403, 'Institute module is disabled outside approved demo environments')
    }
    const scopeIds = await getInstituteScope(auth)
    const id = new URL(req.url).searchParams.get('id')

    if (id) {
      const course = await db.course.findUnique({ where: { id } })
      assertRecordInInstituteScope(course, scopeIds, 'Course')
      return Response.json({ ok: true, data: { ...course, fee: serializeMoney(course.fee) } })
    }

    const courses = await db.course.findMany({
      where: buildInstituteCompanyFilter(scopeIds),
      orderBy: { name: 'asc' },
    })
    return Response.json({
      ok: true,
      data: courses.map((c) => ({ ...c, fee: serializeMoney(c.fee) })),
    })
  })
}

// POST /api/courses - create course
export async function POST(req: Request) {
  return handle(async () => {
    const auth = await requireAuth([ROLES.SUPER_ADMIN, ROLES.COMPANY_ADMIN, ROLES.HR])
    if (!isInstituteEnabled()) {
      throw new ApiError(403, 'Institute module is disabled outside approved demo environments')
    }
    const scopeIds = await getInstituteScope(auth)
    const body = validateBody(courseCreateSchema, await req.json())
    const companyId = await resolveCreateCompanyId(scopeIds, {
      requestedCompanyId: body.companyId,
    })

    const exists = await db.course.findUnique({ where: { code: body.code.toUpperCase() } })
    if (exists) throw new ApiError(409, 'Course code already exists')

    const course = await db.course.create({
      data: {
        companyId,
        name: body.name,
        code: body.code.toUpperCase(),
        description: body.description ?? null,
        durationWeeks: Number(body.durationWeeks) || 8,
        fee: body.fee,
      },
    })
    return Response.json({ ok: true, data: { ...course, fee: serializeMoney(course.fee) } })
  })
}

// PATCH /api/courses?id= - update course
export async function PATCH(req: Request) {
  return handle(async () => {
    const auth = await requireAuth([ROLES.SUPER_ADMIN, ROLES.COMPANY_ADMIN, ROLES.HR])
    if (!isInstituteEnabled()) {
      throw new ApiError(403, 'Institute module is disabled outside approved demo environments')
    }
    const scopeIds = await getInstituteScope(auth)

    const id = new URL(req.url).searchParams.get('id')
    if (!id) throw new ApiError(400, 'id required')

    const existing = await db.course.findUnique({ where: { id } })
    assertRecordInInstituteScope(existing, scopeIds, 'Course')

    const body = validateBody(courseUpdateSchema, await req.json())
    const course = await db.course.update({
      where: { id },
      data: {
        name: body.name ?? undefined,
        description: body.description ?? undefined,
        durationWeeks: body.durationWeeks != null ? Number(body.durationWeeks) : undefined,
        fee: body.fee,
      },
    })
    return Response.json({ ok: true, data: { ...course, fee: serializeMoney(course.fee) } })
  })
}

// DELETE /api/courses?id= - delete course
export async function DELETE(req: Request) {
  return handle(async () => {
    const auth = await requireAuth([ROLES.SUPER_ADMIN, ROLES.COMPANY_ADMIN, ROLES.HR])
    if (!isInstituteEnabled()) {
      throw new ApiError(403, 'Institute module is disabled outside approved demo environments')
    }
    const scopeIds = await getInstituteScope(auth)

    const id = new URL(req.url).searchParams.get('id')
    if (!id) throw new ApiError(400, 'id required')

    const existing = await db.course.findUnique({ where: { id } })
    assertRecordInInstituteScope(existing, scopeIds, 'Course')

    const [
      batchCount,
      paymentCount,
      studentCount,
      feeAccountCount,
      feeChargeCount,
      feeInstallmentCount,
    ] = await Promise.all([
      db.batch.count({ where: { courseId: id } }),
      db.feePayment.count({ where: { courseId: id } }),
      db.student.count({ where: { intendedCourseId: id } }),
      db.studentFeeAccount.count({ where: { courseId: id } }),
      db.studentFeeCharge.count({ where: { courseId: id } }),
      db.studentFeeInstallment.count({ where: { courseId: id } }),
    ])
    if (
      batchCount > 0 ||
      paymentCount > 0 ||
      studentCount > 0 ||
      feeAccountCount > 0 ||
      feeChargeCount > 0 ||
      feeInstallmentCount > 0
    ) {
      throw new ApiError(
        409,
        'Cannot delete course with linked batches, fee records, or students'
      )
    }

    await db.course.delete({ where: { id } })
    return Response.json({ ok: true })
  })
}
