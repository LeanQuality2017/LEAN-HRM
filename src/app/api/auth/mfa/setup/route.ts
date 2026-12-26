import { z } from 'zod'
import { db } from '@/lib/db'
import { requireAuth, handle, ApiError, parseJsonBody, reconfirmSuperadminPassword } from '@/lib/api-auth'
import { ROLES } from '@/lib/constants'
import { validateBody } from '@/lib/validation'
import { getClientIp } from '@/lib/rate-limit'
import { evaluateOfficeNetworkAccess, OFFICE_NETWORK_ERROR_MESSAGE } from '@/lib/security/network-access'
import { beginMfaEnrollment, isSuperAdminMfaEnabled } from '@/lib/security/mfa-service'

const setupSchema = z.object({
  currentPassword: z.string().min(1, 'Current password is required'),
})

// POST /api/auth/mfa/setup
// Initiates TOTP enrollment or rotation after password reconfirmation.
// Blocks initial remote enrollment when office network enforcement is active so a
// compromised password alone cannot bind an attacker's authenticator remotely.
export async function POST(req: Request) {
  return handle(async () => {
    const auth = await requireAuth([ROLES.SUPER_ADMIN])
    const body = validateBody(setupSchema, await parseJsonBody(req))

    await reconfirmSuperadminPassword(auth, body.currentPassword, req)

    const alreadyEnabled = await isSuperAdminMfaEnabled(auth.userId)
    if (!alreadyEnabled) {
      const network = evaluateOfficeNetworkAccess(req)
      if (!network.allowed) {
        throw new ApiError(403, OFFICE_NETWORK_ERROR_MESSAGE, { code: 'OFFICE_NETWORK_REQUIRED' })
      }
    }

    const user = await db.user.findUnique({
      where: { id: auth.userId },
      select: { email: true },
    })
    if (!user) throw new ApiError(404, 'User not found')

    const ip = getClientIp(req)
    const enrollment = await beginMfaEnrollment(auth.userId, user.email, ip)

    return Response.json(
      { ok: true, data: enrollment },
      { headers: { 'Cache-Control': 'no-store' } }
    )
  })
}
