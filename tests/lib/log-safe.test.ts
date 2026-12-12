import { afterEach, describe, expect, it, vi } from 'vitest'
import { redactErrorForLog, redactSensitiveText } from '@/lib/log-safe'

describe('log-safe redaction', () => {
  afterEach(() => {
    vi.unstubAllEnvs()
  })

  it('redacts Prisma-like error meta, invocation text, and truncates message', () => {
    const fakePrismaError = {
      name: 'PrismaClientKnownRequestError',
      code: 'P2002',
      message:
        'Invalid `db.user.findUnique()` invocation in /srv/app/x.js:10:5\nUnique constraint failed on the fields: (`email`)',
      meta: { target: ['email'], value: 'hr1@unihr.com' },
    }

    const result = redactErrorForLog(fakePrismaError)
    expect(result.name).toBe('PrismaClientKnownRequestError')
    expect(result.code).toBe('P2002')
    expect(typeof result.message).toBe('string')

    const msg = result.message as string
    expect(msg.endsWith('…<truncated>')).toBe(true)
    const prefix = msg.slice(0, msg.length - '…<truncated>'.length)
    expect(prefix.length).toBeLessThanOrEqual(200)

    const serialized = JSON.stringify(result)
    expect(serialized).not.toContain('hr1@unihr.com')
    expect(serialized).not.toContain('findUnique()')
  })

  it('redacts database connection strings', () => {
    const out = redactSensitiveText('Failed connecting to postgresql://unihr:secret@127.0.0.1:5432/unihr')
    expect(out).not.toContain('secret')
    expect(out).toContain('<redacted-url>')
  })

  it('redacts secret key=value pairs case-insensitively', () => {
    const out = redactSensitiveText('Query failed: password=hunter2&token=abc123')
    expect(out).toContain('password=<redacted>')
    expect(out).toContain('token=<redacted>')
    expect(out).not.toContain('hunter2')
    expect(out).not.toContain('abc123')
  })

  it('redacts 6+ digit runs such as salaries and ids', () => {
    const out1 = redactSensitiveText('baseSalary 250000')
    expect(out1).toBe('baseSalary <redacted-number>')

    const out2 = redactSensitiveText('amount 250000.00')
    expect(out2).toBe('amount <redacted-number>.00')
  })

  it('omits stack in production and includes stack in test', () => {
    const err = new Error('Something broke')

    vi.stubEnv('NODE_ENV', 'production')
    const prodOut = redactErrorForLog(err)
    expect('stack' in prodOut).toBe(false)

    vi.stubEnv('NODE_ENV', 'test')
    const testOut = redactErrorForLog(err)
    expect('stack' in testOut).toBe(true)
    expect(typeof testOut.stack).toBe('string')
  })

  it('produces { name, message, stack } for a plain Error with no code', () => {
    vi.stubEnv('NODE_ENV', 'test')
    const err = new Error('Plain failure')
    const out = redactErrorForLog(err)

    expect(out.name).toBe('Error')
    expect(out.message).toBe('Plain failure')
    expect(typeof out.stack).toBe('string')
    expect('code' in out).toBe(false)
    expect('status' in out).toBe(false)
  })

  it('never contains "Invalid `db." in JSON.stringify output for any error starting with it', () => {
    vi.stubEnv('NODE_ENV', 'test')

    const samples: unknown[] = [
      new Error('Invalid `db.user.findUnique()` invocation in /srv/app/x.js:10:5\nArgument `where`: missing'),
      new Error('Invalid `db.payroll.create()` invocation:\n{\n  data: { baseSalary: 250000 }\n}'),
      {
        name: 'PrismaClientValidationError',
        message: 'Invalid `db.employee.update()` invocation in /app/route.ts:1:1',
        stack: 'Error: Invalid `db.employee.update()` invocation\n    at Object.<anonymous>',
      },
      new Error('Invalid `db.unclosed'),
    ]

    for (const sample of samples) {
      const serialized = JSON.stringify(redactErrorForLog(sample))
      expect(serialized).not.toContain('Invalid `db.')
    }
  })
})
