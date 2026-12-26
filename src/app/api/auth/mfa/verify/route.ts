import { z } from 'zod'
import { requireAuth, handle, ApiError, parseJsonBody } from '@/lib/api-auth'
import { ROLES } from '@/lib/constants'
import { validateBody } from '@/lib/validation'
import { getClientIp } from '@/lib/rate-limit'
import { verifyAndActivateMfa } from '@/lib/security/mfa-service'

const verifySchema = z.object({
  code: z.string().trim().regex(/^\d{6}$/, 'Enter the 6-digit code from your authenticator app'),
})

// POST /api/auth/mfa/verify
// Verifies pending TOTP secret, activates MFA, rotates session (tokenVersion++),
// and returns 10 single-use recovery codes ONCE (Cache-Control: no-store).
export async function POST(req: Request) {
  return handle(async () => {
    const auth = await requireAuth([ROLES.SUPER_ADMIN])
    const body = validateBody(verifySchema, await parseJsonBody(req))
    const ip = getClientIp(req)

    const result = await verifyAndActivateMfa(auth.userId, body.code, ip)
    if (!result.ok) {
      throw new ApiError(result.status, result.error)
    }

    return Response.json(
      {
        ok: true,
        data: {
          enabled: true,
          rotated: result.rotated,
          recoveryCodes: result.recoveryCodes,
          sessionInvalidated: true,
        },
      },
      { headers: { 'Cache-Control': 'no-store' } }
    )
  })
}
