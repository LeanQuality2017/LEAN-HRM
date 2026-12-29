import { db } from '@/lib/db'
import { isProductionStartupEnvInvalid } from '@/lib/security/startup-env'

export const dynamic = 'force-dynamic'

const HEALTH_TIMEOUT_MS = 2000
const NO_STORE_HEADERS = { 'Cache-Control': 'no-store' }

class HealthTimeoutError extends Error {}

export async function GET() {
  if (isProductionStartupEnvInvalid()) {
    return Response.json(
      { ok: false, config: 'invalid' },
      { status: 503, headers: NO_STORE_HEADERS }
    )
  }

  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    const timeoutPromise = new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new HealthTimeoutError()), HEALTH_TIMEOUT_MS)
    })
    await Promise.race([db.$queryRaw`SELECT 1`, timeoutPromise])
    return Response.json({ ok: true, db: 'up' }, { status: 200, headers: NO_STORE_HEADERS })
  } catch (err) {
    const dbStatus = err instanceof HealthTimeoutError ? 'timeout' : 'down'
    return Response.json({ ok: false, db: dbStatus }, { status: 503, headers: NO_STORE_HEADERS })
  } finally {
    if (timer !== undefined) clearTimeout(timer)
  }
}

