import { requireAuth, getCachedSession, handle, ApiError } from '@/lib/api-auth'
import { STAFF_ROLES } from '@/lib/constants'
import { touchUserSessionActivity } from '@/lib/security/session-service'

// POST /api/auth/sessions/activity — explicit user interaction / "Continue Session" heartbeat.
// Resets the 30-minute inactivity window ONLY; NEVER extends the 12-hour absolute lifetime.
export async function POST() {
  return handle(async () => {
    const auth = await requireAuth([...STAFF_ROLES], { allowPasswordChangePending: true })
    const session = await getCachedSession()
    const currentToken = (session as { sessionId?: string } | null)?.sessionId ?? null

    if (!currentToken) {
      throw new ApiError(401, 'Session expired. Please sign in again.', {
        code: 'SESSION_EXPIRED',
      })
    }

    const result = await touchUserSessionActivity(currentToken, auth.userId)
    if (!result.ok || !result.meta) {
      throw new ApiError(401, 'Session expired. Please sign in again.', {
        code: result.status === 'REVOKED' ? 'SESSION_REVOKED' : 'SESSION_EXPIRED',
      })
    }

    return Response.json(
      { ok: true, data: result.meta },
      { headers: { 'Cache-Control': 'private, no-store' } }
    )
  })
}
