import { resolveAndEnforceTestDbEnv } from '../e2e/test-env'

// Fail closed before any test module or Prisma client is imported.
// Resolves TEST_DATABASE_URL from process.env (if defined) or .env.test/.env,
// never falling back to DATABASE_URL from any file.
resolveAndEnforceTestDbEnv()
