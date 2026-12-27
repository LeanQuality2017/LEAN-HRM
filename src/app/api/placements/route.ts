import { Prisma } from '@prisma/client'
import { db } from '@/lib/db'
import { requireAuth, handle, ApiError } from '@/lib/api-auth'
import { isInstituteEnabled } from '@/lib/feature-gates'
import { AUDIT_ACTIONS, HR_ROLES } from '@/lib/constants'
import { validateBody, placementCreateSchema, placementUpdateSchema } from '@/lib/validation'
import { parseDiscretePaginationParams } from '@/lib/pagination'
import { logAudit } from '@/lib/audit'
import {
  getInstituteScope,
  buildInstituteCompanyFilter,
  assertRecordInInstituteScope,
  resolveCreateCompanyId,
} from '@/lib/institute/scope'
import { assertStudentActive } from '@/lib/institute/student-policy'
import {
  assertStudentResumeReady,
  assertNotFutureDate,
  assertPlacementManageAccess,
  canViewSalaryForCompany,
  parseOptionalDate,
  serializeMoneyOrNull,
} from '@/lib/institute/placement-service'

function serializeLegacyPlacement<T extends { companyId: string; salary: Prisma.Decimal | null }>(
  placement: T,
  canViewSalary: boolean
) {
  return {
    ...placement,
    salary: canViewSalary ? serializeMoneyOrNull(placement.salary) : null,
    salaryVisible: canViewSalary,
  }
}

function resolveJoiningEvidence(input: {
  status: string
  actualJoiningDate?: string | null
  confirmedBy?: string | null
  existing?: { actualJoiningDate: Date | null; confirmedBy: string | null }
  requireEvidence?: boolean
}) {
  if (input.status !== 'JOINED') {
    return { actualJoiningDate: undefined, confirmedBy: undefined }
  }
  const actualJoiningDate =
    input.actualJoiningDate !== undefined
      ? parseOptionalDate(input.actualJoiningDate, 'Actual joining date')
      : input.existing?.actualJoiningDate ?? null
  const confirmedBy =
    input.confirmedBy !== undefined
      ? (input.confirmedBy ?? '').trim() || null
      : input.existing?.confirmedBy ?? null
  const requireEvidence = input.requireEvidence !== false
  if (!requireEvidence && input.actualJoiningDate === undefined && input.confirmedBy === undefined) {
    return { actualJoiningDate, confirmedBy }
  }
  if (!actualJoiningDate) {
    throw new ApiError(400, 'Actual joining date is required to confirm joining')
  }
  assertNotFutureDate(actualJoiningDate, 'Actual joining date')
  if (!confirmedBy) {
    throw new ApiError(400, 'confirmedBy is required to confirm joining')
  }
  return { actualJoiningDate, confirmedBy }
}

// GET /api/placements - paginated legacy placement records or fetch single placement (?id=)
export async function GET(req: Request) {
  return handle(async () => {
    const auth = await requireAuth(HR_ROLES)
    if (!isInstituteEnabled()) {
      throw new ApiError(403, 'Institute module is disabled outside approved demo environments')
    }
    const scopeIds = await getInstituteScope(auth)
    const url = new URL(req.url)
    const id = url.searchParams.get('id')

    if (id) {
      const placement = await db.placement.findUnique({
        where: { id },
        include: { student: { select: { name: true, code: true, qualification: true } } },
      })
      assertRecordInInstituteScope(placement, scopeIds, 'Placement')
      assertPlacementManageAccess(auth, scopeIds, placement.companyId)
      const canViewSalary = canViewSalaryForCompany(auth, scopeIds, placement.companyId)
      return Response.json({
        ok: true,
        data: serializeLegacyPlacement(placement, canViewSalary),
      })
    }

    const { page, pageSize, skip } = parseDiscretePaginationParams(url)
    const where: Prisma.PlacementWhereInput = {
      ...buildInstituteCompanyFilter(scopeIds),
      archivedAt: null,
    }

    const [totalCount, placements] = await Promise.all([
      typeof db.placement?.count === 'function'
        ? db.placement.count({ where })
        : Promise.resolve<number | undefined>(undefined),
      db.placement.findMany({
        where,
        orderBy: [{ placedAt: 'desc' }, { id: 'asc' }],
        skip,
        take: pageSize,
        include: { student: { select: { name: true, code: true, qualification: true } } },
      }),
    ])
    const total = typeof totalCount === 'number' ? totalCount : placements.length
    return Response.json({
      ok: true,
      data: placements.map((placement) =>
        serializeLegacyPlacement(
          placement,
          canViewSalaryForCompany(auth, scopeIds, placement.companyId)
        )
      ),
      page,
      pageSize,
      total,
    })
  })
}

// POST /api/placements - record legacy placement (does NOT auto-mark student PLACED or fabricate joining)
export async function POST(req: Request) {
  return handle(async () => {
    const auth = await requireAuth(HR_ROLES)
    if (!isInstituteEnabled()) {
      throw new ApiError(403, 'Institute module is disabled outside approved demo environments')
    }
    const scopeIds = await getInstituteScope(auth)

    const body = validateBody(placementCreateSchema, await req.json())
    const student = await db.student.findUnique({ where: { id: body.studentId } })
    if (!student) throw new ApiError(404, 'Student not found')
    assertStudentActive(student)

    const companyId = await resolveCreateCompanyId(scopeIds, {
      requestedCompanyId: body.companyId,
      parentCompanyId: student.companyId,
      parentLabel: 'Student',
    })
    assertPlacementManageAccess(auth, scopeIds, companyId)

    await assertStudentResumeReady(student.id)
    const status = body.status ?? 'PLACED'
    const joining = resolveJoiningEvidence({
      status,
      actualJoiningDate: body.actualJoiningDate,
      confirmedBy: body.status === 'JOINED' ? auth.userId : undefined,
    })
    const placedAt = parseOptionalDate(body.placedAt, 'Placed date') ?? new Date()

    const placement = await db.$transaction(async (tx) => {
      const created = await tx.placement.create({
        data: {
          companyId,
          studentId: body.studentId,
          companyName: body.companyName,
          role: body.role,
          salary: body.salary ?? null,
          placedAt,
          status,
          actualJoiningDate: joining.actualJoiningDate ?? null,
          confirmedBy: joining.confirmedBy ?? null,
          createdById: auth.userId,
          updatedById: auth.userId,
        },
      })
      if (status === 'JOINED') {
        await tx.student.update({ where: { id: student.id }, data: { status: 'PLACED' } })
      }
      await logAudit(tx, auth.userId, AUDIT_ACTIONS.PLACEMENT_CREATE, 'Placement', created.id, {
        companyId,
        studentId: body.studentId,
        status,
      })
      return created
    })

    return Response.json({
      ok: true,
      data: serializeLegacyPlacement(placement, canViewSalaryForCompany(auth, scopeIds, placement.companyId)),
    })
  })
}

// PATCH /api/placements?id= - update legacy placement without destroying history
export async function PATCH(req: Request) {
  return handle(async () => {
    const auth = await requireAuth(HR_ROLES)
    if (!isInstituteEnabled()) {
      throw new ApiError(403, 'Institute module is disabled outside approved demo environments')
    }
    const scopeIds = await getInstituteScope(auth)

    const id = new URL(req.url).searchParams.get('id')
    if (!id) throw new ApiError(400, 'id required')

    const existing = await db.placement.findUnique({ where: { id } })
    assertRecordInInstituteScope(existing, scopeIds, 'Placement')
    assertPlacementManageAccess(auth, scopeIds, existing.companyId)

    const body = validateBody(placementUpdateSchema, await req.json())
    if (existing.archivedAt) throw new ApiError(409, 'Archived record')
    if (existing.status === 'JOINED' && ((body.status && body.status !== 'JOINED') || body.actualJoiningDate !== undefined)) {
      throw new ApiError(409, 'Confirmed joining is historical')
    }
    if (body.status === 'JOINED' && existing.status !== 'JOINED') {
      const student = await db.student.findUnique({
        where: { id: existing.studentId },
        select: { archivedAt: true },
      })
      if (!student) throw new ApiError(404, 'Student not found')
      assertStudentActive(student)
      await assertStudentResumeReady(existing.studentId)
    }
    const nextStatus = body.status ?? existing.status
    const joining = resolveJoiningEvidence({
      status: nextStatus,
      actualJoiningDate: body.actualJoiningDate,
      confirmedBy: body.status === 'JOINED' ? auth.userId : undefined,
      existing,
      requireEvidence: existing.status !== 'JOINED',
    })
    const placedAt =
      body.placedAt !== undefined
        ? parseOptionalDate(body.placedAt, 'Placed date') ?? existing.placedAt
        : undefined

    const placement = await db.$transaction(async (tx) => {
      if (nextStatus === 'JOINED' && existing.status !== 'JOINED') {
        await tx.student.update({where:{id:existing.studentId},data:{status:'PLACED'}})
      }
      const updated = await tx.placement.update({
        where: { id },
        data: {
          companyName: body.companyName ?? undefined,
          role: body.role ?? undefined,
          salary: body.salary,
          placedAt,
          status: body.status ?? undefined,
          actualJoiningDate: joining.actualJoiningDate,
          confirmedBy: joining.confirmedBy,
          updatedById: auth.userId,
        },
      })
      await logAudit(tx, auth.userId, AUDIT_ACTIONS.PLACEMENT_UPDATE, 'Placement', id, {
        companyId: existing.companyId,
        status: nextStatus,
        fields: Object.keys(body).filter((key) => key !== 'salary'),
      })
      return updated
    })

    return Response.json({
      ok: true,
      data: serializeLegacyPlacement(placement, canViewSalaryForCompany(auth, scopeIds, placement.companyId)),
    })
  })
}

// DELETE /api/placements?id= - soft archive; historical outcomes are preserved
export async function DELETE(req: Request) {
  return handle(async () => {
    const auth = await requireAuth(HR_ROLES)
    if (!isInstituteEnabled()) {
      throw new ApiError(403, 'Institute module is disabled outside approved demo environments')
    }
    const scopeIds = await getInstituteScope(auth)

    const id = new URL(req.url).searchParams.get('id')
    if (!id) throw new ApiError(400, 'id required')

    const existing = await db.placement.findUnique({ where: { id } })
    assertRecordInInstituteScope(existing, scopeIds, 'Placement')
    assertPlacementManageAccess(auth, scopeIds, existing.companyId)

    await db.$transaction(async (tx) => {
      await tx.placement.update({
        where: { id },
        data: { archivedAt: existing.archivedAt ?? new Date(), updatedById: auth.userId },
      })
      await logAudit(tx, auth.userId, AUDIT_ACTIONS.PLACEMENT_ARCHIVE, 'Placement', id, {
        companyId: existing.companyId,
      })
    })
    return Response.json({ ok: true })
  })
}
