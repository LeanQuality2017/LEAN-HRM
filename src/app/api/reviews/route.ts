import { Prisma } from '@prisma/client'
import { isOwnerRole } from '@/lib/employees/owner-eligibility'
import { db } from '@/lib/db'
import { requireAuth, handle, ApiError, getScopedCompanyIds } from '@/lib/api-auth'
import { MANAGEMENT_ROLES, REVIEW_STATUS } from '@/lib/constants'
import { validateBody, reviewsGetQuerySchema, reviewCreateSchema, reviewUpdateSchema } from '@/lib/validation'
import { resolveDisplayName } from '@/lib/display-name'
import { parseDiscretePaginationParams } from '@/lib/pagination'

// GET /api/reviews - list performance reviews (scoped, paginated)
export async function GET(req: Request) {
  return handle(async () => {
    const auth = await requireAuth()
    const url = new URL(req.url)
    const { page, pageSize, skip } = parseDiscretePaginationParams(url)
    const rawEmployeeId = url.searchParams.get('employeeId') || undefined
    const { employeeId } = reviewsGetQuerySchema.parse({ employeeId: rawEmployeeId })
    const scopedIds = await getScopedCompanyIds(auth)

    const where: Prisma.PerformanceReviewWhereInput = {}

    if (!MANAGEMENT_ROLES.includes(auth.role)) {
      if (employeeId && employeeId !== auth.employeeId) {
        throw new ApiError(403, 'Forbidden: cannot view reviews for other employees')
      }
      where.employeeId = auth.employeeId || 'none'
    } else {
      if (scopedIds) {
        where.employee = { assignments: { some: { companyId: { in: scopedIds }, isActive: true } } }
        if (employeeId) {
          where.employeeId = employeeId
        }
      } else {
        if (employeeId) {
          where.employeeId = employeeId
        }
      }
    }

    const [totalCount, data] = await Promise.all([
      typeof db.performanceReview?.count === 'function'
        ? db.performanceReview.count({ where })
        : Promise.resolve<number | undefined>(undefined),
      db.performanceReview.findMany({
        where,
        orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
        skip,
        take: pageSize,
        include: {
          employee: { select: { id: true, employeeCode: true, user: { select: { name: true, email: true } } } },
          reviewer: { select: { id: true, name: true, email: true } },
        },
      }),
    ])
    const total = typeof totalCount === 'number' ? totalCount : data.length
    return Response.json({ ok: true, data, page, pageSize, total })
  })
}

// POST /api/reviews - create performance review assignment (management)
export async function POST(req: Request) {
  return handle(async () => {
    const auth = await requireAuth(MANAGEMENT_ROLES)
    const body = validateBody(reviewCreateSchema, await req.json())

    // Block self-review
    if (auth.employeeId && body.employeeId === auth.employeeId) {
      throw new ApiError(400, 'Cannot assign performance review to yourself')
    }

    const emp = await db.employee.findUnique({
      where: { id: body.employeeId },
      include: {
        user: { select: { role: true } },
        assignments: { where: { isActive: true } },
      },
    })
    if (!emp) throw new ApiError(404, 'Employee not found')
    if (isOwnerRole(emp.user.role)) {
      throw new ApiError(403, 'Forbidden: business owner accounts are excluded from personal performance reviews')
    }

    const scopedIds = await getScopedCompanyIds(auth)
    if (scopedIds) {
      const inScope = emp.assignments.some((a) => scopedIds.includes(a.companyId))
      if (!inScope) throw new ApiError(403, 'Forbidden: employee out of scope')
    }



    const existing = await db.performanceReview.findFirst({
      where: { employeeId: body.employeeId, period: body.period },
    })
    if (existing) {
      throw new ApiError(409, `Review for ${body.period} already exists for this employee`)
    }

    const review = await db.performanceReview.create({
      data: { employeeId: body.employeeId, reviewerId: auth.userId, period: body.period, goals: body.goals },
    })
    const empUser = await db.employee.findUnique({
      where: { id: body.employeeId },
      select: {
        userId: true,
        firstName: true,
        preferredName: true,
        user: { select: { name: true, email: true } },
      },
    })
    if (empUser) {
      const displayName = resolveDisplayName({
        preferredName: empUser.preferredName,
        firstName: empUser.firstName,
        name: empUser.user?.name,
        email: empUser.user?.email,
      })
      await db.notification.create({
        data: { userId: empUser.userId, title: 'New performance review', message: `${displayName}, a new performance review was assigned for ${body.period}.`, link: '/performance' },
      })
    }
    return Response.json({ ok: true, data: review })
  })
}

// PATCH /api/reviews?id= - complete review with rating + comments
export async function PATCH(req: Request) {
  return handle(async () => {
    const auth = await requireAuth(MANAGEMENT_ROLES)
    const url = new URL(req.url)
    const id = url.searchParams.get('id')
    if (!id) throw new ApiError(400, 'id required')
    const body = validateBody(reviewUpdateSchema, await req.json())

    const review = await db.performanceReview.findUnique({
      where: { id },
      include: { employee: { include: { assignments: { where: { isActive: true } } } } },
    })
    if (!review) throw new ApiError(404, 'Review not found')

    if (auth.employeeId && review.employeeId === auth.employeeId) {
      throw new ApiError(403, 'Forbidden: cannot complete your own performance review')
    }

    const scopedIds = await getScopedCompanyIds(auth)
    if (scopedIds) {
      const inScope = review.employee.assignments.some((a) => scopedIds.includes(a.companyId))
      if (!inScope) throw new ApiError(403, 'Forbidden: review out of scope')
    }

    if (review.status === REVIEW_STATUS.COMPLETED) {
      throw new ApiError(400, 'Completed reviews are immutable')
    }

    const updated = await db.$transaction(async (tx) => {
      const claimed = await tx.performanceReview.updateMany({
        where: { id, status: { not: REVIEW_STATUS.COMPLETED } },
        data: {
          rating: body.rating != null ? Number(body.rating) : null,
          comments: body.comments ?? null,
          goals: body.goals ?? review.goals,
          status: REVIEW_STATUS.COMPLETED,
        },
      })
      if (claimed.count === 0) {
        throw new ApiError(409, 'Completed reviews are immutable')
      }
      const saved = await tx.performanceReview.findUniqueOrThrow({ where: { id } })
      const emp = await tx.employee.findUnique({
        where: { id: saved.employeeId },
        select: {
          userId: true,
          firstName: true,
          preferredName: true,
          user: { select: { name: true, email: true } },
        },
      })
      if (emp) {
        const displayName = resolveDisplayName({
          preferredName: emp.preferredName,
          firstName: emp.firstName,
          name: emp.user?.name,
          email: emp.user?.email,
        })
        await tx.notification.create({
          data: { userId: emp.userId, title: 'Review completed', message: `${displayName}, your ${saved.period} review was completed.`, link: '/performance' },
        })
      }
      return saved
    })
    return Response.json({ ok: true, data: updated })
  })
}
