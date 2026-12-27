import crypto from 'node:crypto'
import { db } from '@/lib/db'
import { requireAuth, handle, ApiError, parseJsonBody } from '@/lib/api-auth'
import { ADMIN_ROLES, AUDIT_ACTIONS, ROLES } from '@/lib/constants'
import { logAudit } from '@/lib/audit'
import { biometricSyncSchema } from '@/lib/validation'
import { persistBiometricPunch, preloadBiometricBatchContext } from '@/lib/attendance/punch-service'

// NOTE: POST /api/attendance/sync is a machine-to-machine biometric device endpoint
// exempt from NextAuth session authentication BY DESIGN; authenticated exclusively via x-api-key header.

// Timing-safe constant-time API key verification
function verifyApiKey(req: Request): boolean {
  const headerKey = req.headers.get('x-api-key')
  const envKey = process.env.BIOMETRIC_API_KEY
  if (!headerKey || !envKey) return false

  const bufA = Buffer.from(headerKey, 'utf-8')
  const bufB = Buffer.from(envKey, 'utf-8')
  if (bufA.length !== bufB.length) return false

  return crypto.timingSafeEqual(bufA, bufB)
}


// POST /api/attendance/sync - device biometric attendance push
export async function POST(req: Request) {
  // Constant-time key check; never echo key or internal reason
  if (!verifyApiKey(req)) {
    return Response.json({ error: 'Unauthorized' }, { status: 401 })
  }

  let body: unknown
  try {
    body = await parseJsonBody(req)
  } catch (err) {
    if (err instanceof ApiError) {
      return Response.json({ error: err.message }, { status: err.status })
    }
    return Response.json({ error: 'Invalid JSON body' }, { status: 400 })
  }

  // Pre-check for batch size cap > 500
  if (body && typeof body === 'object' && 'punches' in body && Array.isArray((body as { punches: unknown }).punches)) {
    if ((body as { punches: unknown[] }).punches.length > 500) {
      return Response.json({ error: 'Batch size exceeds maximum limit of 500 punches' }, { status: 400 })
    }
  }

  const parsed = biometricSyncSchema.safeParse(body)
  if (!parsed.success) {
    const issue = parsed.error.issues[0]
    const path = issue?.path?.length ? `${issue.path.join('.')}: ` : ''
    return Response.json({ error: `${path}${issue?.message || 'Invalid input'}` }, { status: 400 })
  }

  const { punches } = parsed.data
  const deviceId = (body as { deviceId?: string } | null)?.deviceId ?? null
  let created = 0
  let updated = 0
  let skipped = 0
  const errors: Array<{ employeeCode: string; index: number; reason: string }> = []

  const preloaded = await preloadBiometricBatchContext(punches).catch(() => null)

  // Process punches per-item: individual row isolation ensures one bad row does not fail the batch
  for (let i = 0; i < punches.length; i++) {
    const punch = punches[i]

    try {
      const res = await persistBiometricPunch({ punch, deviceId, preloaded })
      if (res.outcome === 'created') {
        created++
      } else if (res.outcome === 'updated') {
        updated++
      } else if (res.outcome === 'skipped') {
        if (res.errorReason) {
          errors.push({ employeeCode: punch.employeeCode, index: i, reason: res.errorReason })
        }
        skipped++
      }
    } catch (err: unknown) {
      const errorMsg = err instanceof Error ? err.message : 'Transaction error'
      errors.push({
        employeeCode: punch.employeeCode,
        index: i,
        reason: errorMsg,
      })
      skipped++
    }
  }

  // Single logAudit row per sync call recording summary counts only.
  // Lock the selected SUPER_ADMIN row FOR KEY SHARE inside the same transaction
  // so concurrent deletion of that user cannot cause AuditLog_userId_fkey (P2003).
  await db.$transaction(async (tx) => {
    const systemUsers = await tx.$queryRaw<Array<{ id: string }>>`
      SELECT id
      FROM "User"
      WHERE role = ${ROLES.SUPER_ADMIN}
      ORDER BY "isActive" DESC, "createdAt" ASC, id ASC
      LIMIT 1
      FOR KEY SHARE
    `
    const systemUser = systemUsers[0]
    if (systemUser) {
      await logAudit(tx, systemUser.id, AUDIT_ACTIONS.ATTENDANCE_SYNC, 'Attendance', null, {
        total: punches.length,
        created,
        updated,
        skipped,
        errorCount: errors.length,
      })
    }
  })

  return Response.json({
    created,
    updated,
    skipped,
    errors,
  })
}

// GET /api/attendance/sync - list last 20 sync audit events (admin-only)
export async function GET() {
  return handle(async () => {
    await requireAuth(ADMIN_ROLES)

    const data = await db.auditLog.findMany({
      where: { action: AUDIT_ACTIONS.ATTENDANCE_SYNC },
      orderBy: { createdAt: 'desc' },
      take: 20,
      include: {
        user: { select: { id: true, name: true, email: true, role: true } },
      },
    })

    return Response.json({ ok: true, data })
  })
}

