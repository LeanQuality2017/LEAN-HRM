/**
 * Explicit, idempotent production Super Admin bootstrap command.
 *
 * Usage (explicit operator invocation only; never run automatically on startup):
 *   SUPER_ADMIN_EMAIL="admin@company.example" \
 *   SUPER_ADMIN_INITIAL_PASSWORD="<strong-random-password>" \
 *   npx tsx scripts/bootstrap-superadmin.ts
 *
 * Never prints passwords or hashes. Never overwrites an existing administrator.
 */
import { PrismaClient } from '@prisma/client'
import { bootstrapSuperAdmin } from '../src/lib/bootstrap-superadmin'

async function main() {
  const prisma = new PrismaClient()
  try {
    const result = await bootstrapSuperAdmin(prisma, process.env)
    if (result.status === 'ALREADY_EXISTS') {
      console.log(`[bootstrap-superadmin] Active Super Admin already exists (${result.email}); no changes made.`)
    } else {
      console.log(`[bootstrap-superadmin] Created initial Super Admin (${result.email}). Password change is required on first login.`)
    }
  } finally {
    await prisma.$disconnect()
  }
}

main().catch((err: unknown) => {
  const message = err instanceof Error ? err.message : 'Bootstrap failed.'
  console.error(`[bootstrap-superadmin] ${message}`)
  process.exit(1)
})
