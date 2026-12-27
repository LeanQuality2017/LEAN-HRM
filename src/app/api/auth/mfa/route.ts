import { requireAuth, handle } from '@/lib/api-auth'
import { ROLES } from '@/lib/constants'
import { getMfaStatus } from '@/lib/security/mfa-service'

// GET /api/auth/mfa - returns sanitized MFA status for the authenticated SUPER_ADMIN.
// Never returns secrets, pending secrets, otpauth URIs, or recovery codes.
export async function GET() {
  return handle(async () => {
    const auth = await requireAuth([ROLES.SUPER_ADMIN])
    const status = await getMfaStatus(auth.userId)
    return Response.json(
      { ok: true, data: status },
      { headers: { 'Cache-Control': 'no-store' } }
    )
  })
}
