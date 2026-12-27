import { z } from 'zod'
import { requireAuth, handle, ApiError, parseJsonBody, reconfirmSuperadminPassword } from '@/lib/api-auth'
import { ROLES } from '@/lib/constants'
import { validateBody } from '@/lib/validation'
import { getClientIp } from '@/lib/rate-limit'
import { evaluateOfficeNetworkAccess, OFFICE_NETWORK_ERROR_MESSAGE } from '@/lib/security/network-access'
import { disableSuperAdminMfa } from '@/lib/security/mfa-service'

const disableSchema = z.object({
  currentPassword: z.string().min(1, 'Current password is required'),
  code: z.string().trim().optional(),
  recoveryCode: z.string().trim().optional(),
}).refine((data) => Boolean(data.code || data.recoveryCode), {
  message: 'Enter a 6-digit authenticator code or a recovery code',
})

// POST /api/auth/mfa/disable
// Requires authorized office network (when enforced), password reconfirmation, and valid MFA proof.
// Invalidates all active sessions via tokenVersion increment.
export async function POST(req: Request) {
  return handle(async () => {
    const auth = await requireAuth([ROLES.SUPER_ADMIN])

    const network = evaluateOfficeNetworkAccess(req)
    if (!network.allowed) {
      throw new ApiError(403, OFFICE_NETWORK_ERROR_MESSAGE, { code: 'OFFICE_NETWORK_REQUIRED' })
    }

    const body = validateBody(disableSchema, await parseJsonBody(req))
    await reconfirmSuperadminPassword(auth, body.currentPassword, req)

    const result = await disableSuperAdminMfa(
      auth.userId,
      { totpCode: body.code, recoveryCode: body.recoveryCode },
      getClientIp(req)
    )
    if (!result.ok) {
      throw new ApiError(result.status, result.error)
    }

    return Response.json(
      { ok: true, data: { enabled: false, sessionInvalidated: true } },
      { headers: { 'Cache-Control': 'no-store' } }
    )
  })
}
