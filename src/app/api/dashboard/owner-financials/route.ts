import { NextResponse } from 'next/server'
import { z } from 'zod'
import { ApiError, handle, requireAuth } from '@/lib/api-auth'
import { ROLES } from '@/lib/constants'
import { loadOwnerFinancials } from '@/lib/dashboard/owner-queries'

const querySchema = z.object({
  companyId: z.string().trim().min(1).max(128).optional(),
})

/**
 * Authenticated financial reveal endpoint for the Super Admin Owner Dashboard.
 *
 * Monetary values (payroll expenses, institute fee collections, outstanding fees)
 * are never embedded in the initial Owner Dashboard SSR/RSC payload. They are
 * loaded exclusively on explicit eye-button reveal through this SUPER_ADMIN-only
 * endpoint with `Cache-Control: no-store`.
 */
export function GET(req: Request) {
  return handle(async () => {
    const auth = await requireAuth([ROLES.SUPER_ADMIN])
    const url = new URL(req.url)
    const rawCompanyId = url.searchParams.get('companyId')?.trim() || undefined

    const parsed = querySchema.safeParse({ companyId: rawCompanyId })
    if (!parsed.success) {
      throw new ApiError(400, 'Invalid companyId parameter')
    }

    const data = await loadOwnerFinancials(auth, parsed.data.companyId)

    return NextResponse.json(
      { ok: true, data },
      {
        status: 200,
        headers: {
          'Cache-Control': 'no-store, no-cache, must-revalidate, private',
          Pragma: 'no-cache',
        },
      }
    )
  })
}
