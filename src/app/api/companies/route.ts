import { db } from '@/lib/db'
import { requireAuth, handle, ApiError, getScopedCompanyIds } from '@/lib/api-auth'
import { logAudit } from '@/lib/audit'
import { AUDIT_ACTIONS, ROLES } from '@/lib/constants'

// GET /api/companies - list companies (scoped to user)
export async function GET() {
  return handle(async () => {
    const auth = await requireAuth()
    const scopedIds = await getScopedCompanyIds(auth)
    const where = scopedIds ? { id: { in: scopedIds } } : {}
    const data = await db.company.findMany({
      where,
      orderBy: { createdAt: 'asc' },
    })
    return Response.json({ ok: true, data })
  })
}

// PATCH /api/companies?id= - toggle isActive only (SUPER_ADMIN only)
export async function PATCH(req: Request) {
  return handle(async () => {
    const auth = await requireAuth([ROLES.SUPER_ADMIN])
    const id = new URL(req.url).searchParams.get('id')
    if (!id) throw new ApiError(400, 'id required')

    const raw = await req.json().catch(() => null)
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
      throw new ApiError(400, 'Invalid JSON body')
    }

    const body = raw as Record<string, unknown>
    if (Object.keys(body).some((k) => k !== 'isActive')) {
      throw new ApiError(400, 'Only isActive can be changed')
    }
    if (typeof body.isActive !== 'boolean') {
      throw new ApiError(400, 'isActive boolean required')
    }
    const isActive = body.isActive

    const data = await db.$transaction(async (tx) => {
      const existing = await tx.company.findUnique({ where: { id } })
      if (!existing) throw new ApiError(404, 'Company not found')

      const updated = await tx.company.update({
        where: { id },
        data: { isActive },
      })

      await logAudit(tx, auth.userId, AUDIT_ACTIONS.COMPANY_UPDATE, 'Company', id, {
        previousIsActive: existing.isActive,
        isActive,
      })

      return updated
    })
    return Response.json({ ok: true, data })
  })
}
