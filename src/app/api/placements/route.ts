import { db } from '@/lib/db'
import { requireAuth, handle, ApiError } from '@/lib/api-auth'
import { isInstituteEnabled } from '@/lib/feature-gates'
import { ROLES } from '@/lib/constants'
import { validateBody, placementCreateSchema, placementUpdateSchema } from '@/lib/validation'
import {
  getInstituteScope,
  buildInstituteCompanyFilter,
  assertRecordInInstituteScope,
  resolveCreateCompanyId,
} from '@/lib/institute/scope'

// GET /api/placements - list placements or fetch single placement (?id=)
export async function GET(req: Request) {
  return handle(async () => {
    const auth = await requireAuth([ROLES.SUPER_ADMIN, ROLES.COMPANY_ADMIN, ROLES.HR])
    if (!isInstituteEnabled()) {
      throw new ApiError(403, 'Institute module is disabled outside approved demo environments')
    }
    const scopeIds = await getInstituteScope(auth)
    const id = new URL(req.url).searchParams.get('id')

    if (id) {
      const placement = await db.placement.findUnique({
        where: { id },
        include: { student: { select: { name: true, code: true, qualification: true } } },
      })
      assertRecordInInstituteScope(placement, scopeIds, 'Placement')
      return Response.json({
        ok: true,
        data: { ...placement, salary: placement.salary != null ? Number(placement.salary) : null },
      })
    }

    const placements = await db.placement.findMany({
      where: buildInstituteCompanyFilter(scopeIds),
      orderBy: { placedAt: 'desc' },
      include: { student: { select: { name: true, code: true, qualification: true } } },
    })
    return Response.json({
      ok: true,
      data: placements.map((p) => ({ ...p, salary: p.salary != null ? Number(p.salary) : null })),
    })
  })
}

// POST /api/placements - record placement
export async function POST(req: Request) {
  return handle(async () => {
    const auth = await requireAuth([ROLES.SUPER_ADMIN, ROLES.COMPANY_ADMIN, ROLES.HR])
    if (!isInstituteEnabled()) {
      throw new ApiError(403, 'Institute module is disabled outside approved demo environments')
    }
    const scopeIds = await getInstituteScope(auth)

    const body = validateBody(placementCreateSchema, await req.json())
    const student = await db.student.findUnique({ where: { id: body.studentId } })
    if (!student) throw new ApiError(404, 'Student not found')

    const companyId = await resolveCreateCompanyId(scopeIds, {
      requestedCompanyId: body.companyId,
      parentCompanyId: student.companyId,
      parentLabel: 'Student',
    })

    const placement = await db.$transaction(async (tx) => {
      const created = await tx.placement.create({
        data: {
          companyId,
          studentId: body.studentId,
          companyName: body.companyName,
          role: body.role,
          salary: body.salary ? Number(body.salary) : null,
          placedAt: body.placedAt ? new Date(body.placedAt) : new Date(),
          status: body.status ?? 'PLACED',
        },
      })
      await tx.student.update({ where: { id: body.studentId }, data: { status: 'PLACED' } })
      if (student.userId) {
        await tx.notification.create({
          data: {
            userId: student.userId,
            title: '🎉 You are placed!',
            message: `${body.companyName}: ${body.role}`,
            link: '/profile',
          },
        })
      }
      return created
    })

    return Response.json({
      ok: true,
      data: { ...placement, salary: placement.salary != null ? Number(placement.salary) : null },
    })
  })
}

// PATCH /api/placements?id= - update placement
export async function PATCH(req: Request) {
  return handle(async () => {
    const auth = await requireAuth([ROLES.SUPER_ADMIN, ROLES.COMPANY_ADMIN, ROLES.HR])
    if (!isInstituteEnabled()) {
      throw new ApiError(403, 'Institute module is disabled outside approved demo environments')
    }
    const scopeIds = await getInstituteScope(auth)

    const id = new URL(req.url).searchParams.get('id')
    if (!id) throw new ApiError(400, 'id required')

    const existing = await db.placement.findUnique({ where: { id } })
    assertRecordInInstituteScope(existing, scopeIds, 'Placement')

    const body = validateBody(placementUpdateSchema, await req.json())
    const placement = await db.placement.update({
      where: { id },
      data: {
        companyName: body.companyName ?? undefined,
        role: body.role ?? undefined,
        salary: body.salary !== undefined ? (body.salary != null ? Number(body.salary) : null) : undefined,
        placedAt: body.placedAt ? new Date(body.placedAt) : undefined,
        status: body.status ?? undefined,
      },
    })
    return Response.json({
      ok: true,
      data: { ...placement, salary: placement.salary != null ? Number(placement.salary) : null },
    })
  })
}

// DELETE /api/placements?id= - delete placement
export async function DELETE(req: Request) {
  return handle(async () => {
    const auth = await requireAuth([ROLES.SUPER_ADMIN, ROLES.COMPANY_ADMIN, ROLES.HR])
    if (!isInstituteEnabled()) {
      throw new ApiError(403, 'Institute module is disabled outside approved demo environments')
    }
    const scopeIds = await getInstituteScope(auth)

    const id = new URL(req.url).searchParams.get('id')
    if (!id) throw new ApiError(400, 'id required')

    const existing = await db.placement.findUnique({ where: { id } })
    assertRecordInInstituteScope(existing, scopeIds, 'Placement')

    await db.placement.delete({ where: { id } })
    return Response.json({ ok: true })
  })
}
