import { resolveAndEnforceTestDbEnv } from '../e2e/test-env'

export default function setup(): void {
  // Abort Vitest immediately before spawning workers or executing tests
  // if TEST_DATABASE_URL is missing, malformed, or not the isolated test DB.
  resolveAndEnforceTestDbEnv()
}
