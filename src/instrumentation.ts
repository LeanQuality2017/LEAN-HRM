export async function register() {
  if (process.env.NEXT_RUNTIME !== 'nodejs') return
  if (process.env.NODE_ENV === 'test') return
  if (process.env.NEXT_PHASE === 'phase-production-build') return

  const { assertValidProductionStartupEnv } = await import(
    '@/lib/security/startup-env'
  )
  assertValidProductionStartupEnv(process.env)

  const { startCompanyMailBackgroundSync } = await import(
    '@/lib/company-mail/background-sync'
  )
  startCompanyMailBackgroundSync()
}
