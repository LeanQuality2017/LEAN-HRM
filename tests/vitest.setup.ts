const testDatabaseUrl = process.env.TEST_DATABASE_URL?.trim()
if (testDatabaseUrl) {
  process.env.DATABASE_URL = testDatabaseUrl
}
