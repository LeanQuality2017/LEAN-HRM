import { db } from '@/lib/db'
import { requireAuth, getCachedSession, handle, ApiError } from '@/lib/api-auth'
import { AUDIT_ACTIONS, STAFF_ROLES } from '@/lib/constants'
import { logAudit } from '@/lib/audit'
import { revokeUserSessionById } from '@/lib/security/session-service'

// POST /api/auth/sessions/[id]/revoke — revoke a single active session owned by the caller.
export async function POST(
  _req: Request,
  ctx: { params: Promise<{ id: string }> }
) {
  return handle(async () => {
    const auth = await requireAuth([...STAFF_ROLES], { allowPasswordChangePending: true })
    const { id } = await ctx.params
    const sessionId = (id || '').trim()
    if (!sessionId || sessionId.length > 64) {
      throw new ApiError(400, 'Invalid session id')
    }

    const session = await getCachedSession()
    const currentRecordId = (session as { sessionRecordId?: string } | null)?.sessionRecordId ?? null

    const result = await revokeUserSessionById(auth.userId, sessionId, 'USER_REVOKE_DEVICE')
    if (!result.revoked) {
      throw new ApiError(404, 'Session not found')
    }

    await logAudit(db, auth.userId, AUDIT_ACTIONS.SESSION_REVOKED, 'UserSession', sessionId, {
      reason: 'USER_REVOKE_DEVICE',
      isCurrentSession: currentRecordId === sessionId,
    }).catch(() => {})

    return Response.json(
      {
        ok: true,
        data: {
          revokedSessionId: sessionId,
          isCurrentSession: currentRecordId === sessionId,
        },
      },
      { headers: { 'Cache-Control': 'private, no-store' } }
    )
  })
}
