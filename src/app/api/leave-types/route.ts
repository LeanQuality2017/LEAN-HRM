import { Prisma } from '@prisma/client'
import { db } from '@/lib/db'
import { requireAuth, handle, ApiError, getScopedCompanyIds, assertCompanyInScope, parseJsonBody } from '@/lib/api-auth'
import { AUDIT_ACTIONS, ROLES, STAFF_ROLES } from '@/lib/constants'
import { validateBody, leaveTypeCreateSchema } from '@/lib/validation'
import { logAudit } from '@/lib/audit'

// GET /api/leave-types?companyId=
// Leave types of the companies the caller is authorised for.
export async function GET(req: Request) {
  return handle(async () => {
    const auth = await requireAuth(STAFF_ROLES)
    const url = new URL(req.url)
    const companyId = url.searchParams.get('companyId') || undefined
    const includeInactive = url.searchParams.get('includeInactive') === 'true'
    const scopedIds = await getScopedCompanyIds(auth)

    if (companyId) {
      assertCompanyInScope(companyId, scopedIds)
    }

    const where: Prisma.LeaveTypeWhereInput = {}
    if (!includeInactive) {
      where.isActive = true
    }
    if (companyId) {
      where.companyId = companyId
    } else if (scopedIds !== null) {
      where.companyId = { in: scopedIds }
    }

    const data = await db.leaveType.findMany({
      where,
      orderBy: [{ companyId: 'asc' }, { name: 'asc' }],
      select: {
        id: true,
        companyId: true,
        name: true,
        daysPerYear: true,
        isUnpaid: true,
        isActive: true,
        isCarryForwardEligible: true,
        isEncashable: true,
        company: { select: { code: true, name: true } },
      },
    })

    return Response.json({ ok: true, data })
  })
}

// POST /api/leave-types - configure a leave type (annual entitlement + company applicability)
export async function POST(req: Request) {
  return handle(async () => {
    const auth = await requireAuth([ROLES.SUPER_ADMIN, ROLES.COMPANY_ADMIN])
    const body = validateBody(leaveTypeCreateSchema, await parseJsonBody(req))

    const scopedIds = await getScopedCompanyIds(auth)
    assertCompanyInScope(body.companyId, scopedIds)

    const company = await db.company.findUnique({
      where: { id: body.companyId },
      select: { id: true },
    })
    if (!company) throw new ApiError(404, 'Company not found')

    if (
      (body.isCarryForwardEligible !== undefined || body.isEncashable !== undefined) &&
      auth.role !== ROLES.SUPER_ADMIN
    ) {
      throw new ApiError(
        403,
        'Forbidden: only Super Admin can configure carry-forward or encashment eligibility'
      )
    }

    const isUnpaid = body.isUnpaid ?? false
    const isCarryForwardEligible = isUnpaid ? false : (body.isCarryForwardEligible ?? false)
    const isEncashable = isUnpaid ? false : (body.isEncashable ?? false)

    const existing = await db.leaveType.findUnique({
      where: { companyId_name: { companyId: body.companyId, name: body.name.trim() } },
    })
    if (existing) {
      throw new ApiError(409, 'A leave type with this name already exists for the company')
    }

    const created = await db.$transaction(async (tx) => {
      const leaveType = await tx.leaveType.create({
        data: {
          companyId: body.companyId,
          name: body.name.trim(),
          daysPerYear: body.daysPerYear,
          isUnpaid,
          isCarryForwardEligible,
          isEncashable,
        },
      })

      await logAudit(tx, auth.userId, AUDIT_ACTIONS.LEAVE_TYPE_CREATE, 'LeaveType', leaveType.id, {
        companyId: body.companyId,
        name: leaveType.name,
        daysPerYear: leaveType.daysPerYear,
        isUnpaid: leaveType.isUnpaid,
        isCarryForwardEligible: leaveType.isCarryForwardEligible,
        isEncashable: leaveType.isEncashable,
      })

      return leaveType
    })

    return Response.json({ ok: true, data: created }, { status: 201 })
  })
}
