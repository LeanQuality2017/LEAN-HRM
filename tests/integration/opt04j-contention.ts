import type { Prisma } from '@prisma/client'
import { db } from '@/lib/db'

// Commit the winning transaction only after PostgreSQL confirms a blocked request.
export async function contend(
  hold: (tx: Prisma.TransactionClient) => Promise<void>,
  request: () => Promise<Response>
) {
  let pending!: Promise<Response>
  let blocked = false
  await db.$transaction(async (tx) => {
    await hold(tx)
    let finished = false
    pending = request().finally(() => { finished = true })
    const deadline = performance.now() + 3000
    while (!finished && performance.now() < deadline) {
      const [row] = await tx.$queryRaw<Array<{ waiting: boolean }>>`
        SELECT EXISTS (
          SELECT 1 FROM pg_stat_activity
          WHERE pg_backend_pid() = ANY(pg_blocking_pids(pid))
        ) AS waiting
      `
      if (row.waiting) {
        blocked = true
        break
      }
      await new Promise(resolve => setTimeout(resolve, 10))
    }
  })
  return { blocked, response: await pending }
}
