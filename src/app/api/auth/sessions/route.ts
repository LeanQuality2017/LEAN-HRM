import { requireAuth, getCachedSession, handle } from '@/lib/api-auth'
import { STAFF_ROLES } from '@/lib/constants'
import { listActiveUserSessions, validateUserSessionByToken } from '@/lib/security/session-service'

// GET /api/auth/sessions — list current user's active devices and session timing metadata.
// Read-only: NEVER updates lastActivityAt.
export async function GET() {
  return handle(async () => {
    const auth = await requireAuth([...STAFF_ROLES], { allowPasswordChangePending: true })
    const session = await getCachedSession()
    const currentToken = (session as { sessionId?: string } | null)?.sessionId ?? null

    const [devices, currentCheck] = await Promise.all([
      listActiveUserSessions(auth.userId, currentToken),
      currentToken ? validateUserSessionByToken(currentToken, auth.userId) : Promise.resolve(null),
    ])

    return Response.json(
      {
        ok: true,
        data: {
          devices,
          currentSession: currentCheck?.valid ? currentCheck.meta : null,
        },
      },
      { headers: { 'Cache-Control': 'private, no-store' } }
    )
  })
}
