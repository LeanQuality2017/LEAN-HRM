import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import {
  resolveAndEnforceTestDbEnv,
  validateIsolatedTestDatabaseUrl,
} from '../../e2e/test-env'

const VALID_URL = 'postgresql://unihr_tester:synthetic_pw_only@127.0.0.1:5433/unihr_test'
const FAKE_SECRET = 'do_not_echo_this_secret_value_12345'

describe('Permanent Test Database Isolation Guard (T6.4.1)', () => {
  const originalCwd = process.cwd()
  const originalTestDb = process.env.TEST_DATABASE_URL
  const originalDb = process.env.DATABASE_URL
  const tempDirs: string[] = []

  afterEach(() => {
    process.chdir(originalCwd)
    if (originalTestDb === undefined) {
      delete process.env.TEST_DATABASE_URL
    } else {
      process.env.TEST_DATABASE_URL = originalTestDb
    }
    if (originalDb === undefined) {
      delete process.env.DATABASE_URL
    } else {
      process.env.DATABASE_URL = originalDb
    }
    while (tempDirs.length > 0) {
      const dir = tempDirs.pop()
      if (dir && fs.existsSync(dir)) {
        fs.rmSync(dir, { recursive: true, force: true })
      }
    }
  })

  function makeTempDir(files: Record<string, string> = {}): string {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'unihr-db-guard-'))
    tempDirs.push(dir)
    for (const [name, content] of Object.entries(files)) {
      fs.writeFileSync(path.join(dir, name), content, 'utf8')
    }
    return dir
  }

  it('accepts strictly valid isolated test database URL', () => {
    const validated = validateIsolatedTestDatabaseUrl(VALID_URL)
    expect(validated).toEqual({
      url: VALID_URL,
      host: '127.0.0.1',
      port: '5433',
      database: 'unihr_test',
      user: 'unihr_tester',
    })
  })

  it('rejects missing, empty, or whitespace URLs', () => {
    expect(() => validateIsolatedTestDatabaseUrl(undefined)).toThrow(/missing/i)
    expect(() => validateIsolatedTestDatabaseUrl('')).toThrow(/missing/i)
    expect(() => validateIsolatedTestDatabaseUrl('   ')).toThrow(/missing/i)
  })

  it('rejects malformed URLs and non-PostgreSQL protocols without echoing secrets', () => {
    expect(() => validateIsolatedTestDatabaseUrl(`not-a-url-${FAKE_SECRET}`)).toThrow(
      /not a valid PostgreSQL connection URL/i
    )
    try {
      validateIsolatedTestDatabaseUrl(`mysql://unihr_tester:${FAKE_SECRET}@127.0.0.1:5433/unihr_test`)
      expect.unreachable('should have thrown')
    } catch (err) {
      const msg = (err as Error).message
      expect(msg).toMatch(/protocol/i)
      expect(msg).not.toContain(FAKE_SECRET)
    }
  })

  it('rejects development database URL (unihr:5432)', () => {
    try {
      validateIsolatedTestDatabaseUrl(`postgresql://unihr:${FAKE_SECRET}@127.0.0.1:5432/unihr`)
      expect.unreachable('should have thrown')
    } catch (err) {
      const msg = (err as Error).message
      expect(msg).toMatch(/port/i)
      expect(msg).not.toContain(FAKE_SECRET)
    }
  })

  it('rejects production-like remote URL without leaking password', () => {
    try {
      validateIsolatedTestDatabaseUrl(
        `postgresql://unihr_tester:${FAKE_SECRET}@db.prod.example.com:5433/unihr_test`
      )
      expect.unreachable('should have thrown')
    } catch (err) {
      const msg = (err as Error).message
      expect(msg).toMatch(/host/i)
      expect(msg).not.toContain(FAKE_SECRET)
    }
  })

  it('rejects localhost host (must be exclusively 127.0.0.1)', () => {
    expect(() =>
      validateIsolatedTestDatabaseUrl(`postgresql://unihr_tester:${FAKE_SECRET}@localhost:5433/unihr_test`)
    ).toThrow(/expected 127\.0\.0\.1/i)
  })

  it('rejects wrong port, wrong database, and wrong user', () => {
    expect(() =>
      validateIsolatedTestDatabaseUrl(`postgresql://unihr_tester:${FAKE_SECRET}@127.0.0.1:5434/unihr_test`)
    ).toThrow(/port/i)
    expect(() =>
      validateIsolatedTestDatabaseUrl(`postgresql://unihr_tester:${FAKE_SECRET}@127.0.0.1:5433/unihr`)
    ).toThrow(/database/i)
    expect(() =>
      validateIsolatedTestDatabaseUrl(`postgresql://postgres:${FAKE_SECRET}@127.0.0.1:5433/unihr_test`)
    ).toThrow(/user/i)
    expect(() =>
      validateIsolatedTestDatabaseUrl(`postgresql://127.0.0.1:5433/unihr_test`)
    ).toThrow(/user/i)
  })

  it('rejects query-string overrides that could redirect the connection', () => {
    expect(() =>
      validateIsolatedTestDatabaseUrl(`${VALID_URL}?host=10.0.0.5`)
    ).toThrow(/query parameter "host"/i)
    expect(() =>
      validateIsolatedTestDatabaseUrl(`${VALID_URL}?port=5432`)
    ).toThrow(/query parameter "port"/i)
    expect(() =>
      validateIsolatedTestDatabaseUrl(`${VALID_URL}?dbname=unihr`)
    ).toThrow(/query parameter "dbname"/i)
    expect(() =>
      validateIsolatedTestDatabaseUrl(`${VALID_URL}?user=postgres`)
    ).toThrow(/query parameter "user"/i)
    expect(() =>
      validateIsolatedTestDatabaseUrl(`${VALID_URL}?options=-c%20search_path%3Dother`)
    ).toThrow(/query parameter "options"/i)
  })

  it('fails closed in an isolated directory with no TEST_DATABASE_URL even when DATABASE_URL exists in .env', () => {
    const dir = makeTempDir({
      '.env': `DATABASE_URL="postgresql://dev_user:${FAKE_SECRET}@127.0.0.1:5432/unihr"\n`,
    })
    delete process.env.TEST_DATABASE_URL
    delete process.env.DATABASE_URL
    process.chdir(dir)

    expect(() => resolveAndEnforceTestDbEnv()).toThrow(/TEST_DATABASE_URL is missing/i)
  })

  it('fails closed when TEST_DATABASE_URL is explicitly empty even if .env defines a valid one', () => {
    const dir = makeTempDir({
      '.env': `TEST_DATABASE_URL="${VALID_URL}"\n`,
    })
    process.env.TEST_DATABASE_URL = ''
    delete process.env.DATABASE_URL
    process.chdir(dir)

    expect(() => resolveAndEnforceTestDbEnv()).toThrow(/TEST_DATABASE_URL is missing/i)
  })

  it('auto-loads TEST_DATABASE_URL from .env when unset in process.env and ignores .env DATABASE_URL', () => {
    const dir = makeTempDir({
      '.env': [
        `DATABASE_URL="postgresql://dev_user:${FAKE_SECRET}@127.0.0.1:5432/unihr"`,
        `TEST_DATABASE_URL="${VALID_URL}"`,
      ].join('\n'),
    })
    delete process.env.TEST_DATABASE_URL
    delete process.env.DATABASE_URL
    process.chdir(dir)

    const resolved = resolveAndEnforceTestDbEnv()
    expect(resolved.url).toBe(VALID_URL)
    expect(process.env.TEST_DATABASE_URL).toBe(VALID_URL)
    expect(process.env.DATABASE_URL).toBe(VALID_URL)
  })

  it('prefers .env.test over .env for TEST_DATABASE_URL', () => {
    const dir = makeTempDir({
      '.env': `TEST_DATABASE_URL="postgresql://dev_user:${FAKE_SECRET}@127.0.0.1:5432/unihr"\n`,
      '.env.test': `TEST_DATABASE_URL="${VALID_URL}"\n`,
    })
    delete process.env.TEST_DATABASE_URL
    delete process.env.DATABASE_URL
    process.chdir(dir)

    const resolved = resolveAndEnforceTestDbEnv()
    expect(resolved.url).toBe(VALID_URL)
    expect(process.env.DATABASE_URL).toBe(VALID_URL)
  })

  it('rejects conflicting DATABASE_URL in process.env before any test executes', () => {
    process.env.TEST_DATABASE_URL = VALID_URL
    process.env.DATABASE_URL = `postgresql://unihr:${FAKE_SECRET}@127.0.0.1:5432/unihr`

    expect(() => resolveAndEnforceTestDbEnv()).toThrow(/DATABASE_URL port/i)
  })
})
