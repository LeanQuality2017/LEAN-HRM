import { z } from 'zod'
import { requireAuth, handle, ApiError, parseJsonBody, reconfirmSuperadminPassword } from '@/lib/api-auth'
import { ROLES } from '@/lib/constants'
import { validateBody } from '@/lib/validation'
import { getClientIp } from '@/lib/rate-limit'
import { regenerateMfaRecoveryCodes } from '@/lib/security/mfa-service'

const regenerateSchema = z.object({
  currentPassword: z.string().min(1, 'Current password is required'),
  code: z.string().trim().regex(/^\d{6}$/, 'Enter the 6-digit code from your authenticator app'),
})

// POST /api/auth/mfa/recovery-codes
// Requires password reconfirmation + valid TOTP code. Invalidates all old recovery codes.
export async function POST(req: Request) {
  return handle(async () => {
    const auth = await requireAuth([ROLES.SUPER_ADMIN])
    const body = validateBody(regenerateSchema, await parseJsonBody(req))

    await reconfirmSuperadminPassword(auth, body.currentPassword, req)

    const result = await regenerateMfaRecoveryCodes(auth.userId, body.code, getClientIp(req))
    if (!result.ok) {
      throw new ApiError(result.status, result.error)
    }

    return Response.json(
      { ok: true, data: { recoveryCodes: result.recoveryCodes } },
      { headers: { 'Cache-Control': 'no-store' } }
    )
  })
}
