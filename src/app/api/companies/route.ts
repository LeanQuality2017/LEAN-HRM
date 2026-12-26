import { z } from 'zod'
import { db } from '@/lib/db'
import { requireAuth, handle, ApiError, getScopedCompanyIds, parseJsonBody } from '@/lib/api-auth'
import { logAudit } from '@/lib/audit'
import { AUDIT_ACTIONS, ROLES } from '@/lib/constants'
import { validateBody } from '@/lib/validation'

const companyPatchSchema = z
  .record(z.string(), z.unknown())
  .superRefine((obj, ctx) => {
    if (Object.keys(obj).some((k) => k !== 'isActive')) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'Only isActive can be changed',
      })
      return
    }
    if (typeof obj.isActive !== 'boolean') {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'isActive boolean required',
      })
    }
  })
  .transform((obj) => ({ isActive: obj.isActive as boolean }))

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

    const { isActive } = validateBody(companyPatchSchema, await parseJsonBody(req))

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
