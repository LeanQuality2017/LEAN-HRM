import { db } from '@/lib/db'
import { requireAuth, getCachedSession, handle, parseJsonBody } from '@/lib/api-auth'
import { AUDIT_ACTIONS, STAFF_ROLES } from '@/lib/constants'
import { logAudit } from '@/lib/audit'
import { revokeAllUserSessions } from '@/lib/security/session-service'

function serializeClearedCookie(name: string, secure: boolean): string {
  return `${name}=; Path=/; Max-Age=0; HttpOnly; SameSite=Lax${secure ? '; Secure' : ''}`
}

// POST /api/auth/sessions/revoke-all — Logout All Devices for the authenticated user.
// Optional body: { keepCurrent?: boolean }
export async function POST(req: Request) {
  return handle(async () => {
    const auth = await requireAuth([...STAFF_ROLES], { allowPasswordChangePending: true })
    const session = await getCachedSession()
    const currentRecordId = (session as { sessionRecordId?: string } | null)?.sessionRecordId ?? null

    let keepCurrent = false
    const contentLength = req.headers.get('content-length')
    if (contentLength !== '0') {
      const rawText = await req.clone().text().catch(() => '')
      if (rawText.trim().length > 0) {
        const body = await parseJsonBody<{ keepCurrent?: unknown }>(req)
        keepCurrent = body?.keepCurrent === true
      }
    }

    const revokedCount = await revokeAllUserSessions(
      auth.userId,
      'LOGOUT_ALL',
      new Date(),
      keepCurrent && currentRecordId ? currentRecordId : null
    )

    await logAudit(db, auth.userId, AUDIT_ACTIONS.SESSION_REVOKED_ALL, 'User', auth.userId, {
      reason: 'LOGOUT_ALL',
      revokedCount,
      keepCurrent,
    }).catch(() => {})

    const headers = new Headers({ 'Cache-Control': 'private, no-store' })
    if (!keepCurrent) {
      const isHttps = Boolean(process.env.NEXTAUTH_URL?.startsWith('https://'))
      if (!isHttps) {
        headers.append('set-cookie', serializeClearedCookie('next-auth.session-token', false))
      }
      headers.append('set-cookie', serializeClearedCookie('__Secure-next-auth.session-token', true))
    }

    return Response.json(
      { ok: true, data: { revokedCount, signedOutCurrent: !keepCurrent } },
      { headers }
    )
  })
}
