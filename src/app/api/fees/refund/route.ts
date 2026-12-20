import { requireAuth, handle, ApiError } from '@/lib/api-auth'
import { isInstituteEnabled } from '@/lib/feature-gates'

// POST /api/fees/refund - new refunds are disabled for all roles by policy
export async function POST(_req: Request) {
  return handle(async () => {
    await requireAuth()
    if (!isInstituteEnabled()) {
      throw new ApiError(403, 'Institute module is disabled outside approved demo environments')
    }
    throw new ApiError(
      403,
      'New fee refunds are disabled by policy. Historical refund records remain intact; use void for eligible corrections.'
    )
  })
}
