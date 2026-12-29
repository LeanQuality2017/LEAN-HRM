import { afterEach, describe, expect, it, vi } from 'vitest'
import { ApiError } from '@/lib/api-auth'
import { sanitizeProviderError } from '@/lib/company-mail/zoho'
import { redactErrorForLog, redactSensitiveText } from '@/lib/log-safe'

describe('log-safe redaction', () => {
  afterEach(() => {
    vi.unstubAllEnvs()
  })

  it('redacts Prisma-like error meta, invocation text, and truncates long message', () => {
    const fakePrismaError = {
      name: 'PrismaClientKnownRequestError',
      code: 'P2002',
      message:
        'Invalid `db.user.findUnique()` invocation in /srv/app/x.js:10:5\nUnique constraint failed on the fields: (`email`)\n' +
        'Argument `where`: ' +
        'a'.repeat(160),
      meta: { target: ['email'], value: 'hr1@unihr.com' },
    }

    const result = redactErrorForLog(fakePrismaError)
    expect(result.name).toBe('PrismaClientKnownRequestError')
    expect(result.code).toBe('P2002')
    expect(typeof result.message).toBe('string')

    const msg = result.message as string
    expect(msg.endsWith('...<truncated>')).toBe(true)
    const prefix = msg.slice(0, msg.length - '...<truncated>'.length)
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

  it('redacts Indian phone numbers without eating dates or small numbers', () => {
    const phones = [
      'Call +91 98765 43210 now',
      'Call +91-98765-43210 now',
      'Call 98765 43210 now',
      'Call 9876543210 now',
    ]

    for (const input of phones) {
      const out = redactSensitiveText(input)
      expect(out).toContain('<redacted-phone>')
      expect(out).not.toMatch(/\d{5,}/)
      expect(/^[\x00-\x7F]*$/.test(out)).toBe(true)
    }

    expect(redactSensitiveText('250000')).toBe('<redacted-number>')
    expect(redactSensitiveText('2026-12-08')).toBe('2026-12-08')
    expect(redactSensitiveText('row 42')).toBe('row 42')
    expect(redactSensitiveText('status 200')).toBe('status 200')
  })

  it('redacts shape-based PAN numbers and leaves ordinary words intact', () => {
    const panOut = redactSensitiveText('PAN ABCDE1234F invalid')
    expect(panOut).toBe('PAN <redacted-pan> invalid')
    expect(/^[\x00-\x7F]*$/.test(panOut)).toBe(true)

    expect(redactSensitiveText('EMPLOYEE')).toBe('EMPLOYEE')
    // Shape-based rule [A-Z]{5}\d{4}[A-Z] also matches 5-letter-4-digit-1-letter tokens
    expect(redactSensitiveText('ORDER1234X')).toBe('<redacted-pan>')
  })

  it('does not append truncation suffix to short Argument messages and truncates 400-char ones with ASCII', () => {
    const shortOut = redactSensitiveText('Argument failed')
    expect(shortOut).toBe('Argument failed')
    expect(/^[\x00-\x7F]*$/.test(shortOut)).toBe(true)

    const longInput = 'Argument ' + 'x'.repeat(391)
    expect(longInput.length).toBe(400)
    const longOut = redactSensitiveText(longInput)
    expect(longOut.endsWith('...<truncated>')).toBe(true)
    expect(longOut.length).toBe(200 + '...<truncated>'.length)
    expect(/^[\x00-\x7F]*$/.test(longOut)).toBe(true)
  })

  it('redacts Authorization headers and standalone auth scheme tokens without eating prose', () => {
    const cases: Array<{ input: string; forbidden: string[] }> = [
      {
        input: 'Authorization: Bearer syn_tok_abc123.def456',
        forbidden: ['syn_tok_abc123', 'def456'],
      },
      {
        input: 'Authorization: Basic dXNlcjpzeW5fcGFzcw==',
        forbidden: ['dXNlcjpzeW5fcGFzcw'],
      },
      {
        input: 'Authorization: Zoho-oauthtoken 1000.synzoho.tok999',
        forbidden: ['1000.synzoho', 'tok999'],
      },
      {
        input: 'Upstream rejected Bearer syn_standalone_jwt.part2',
        forbidden: ['syn_standalone_jwt', 'part2'],
      },
      {
        input: 'Upstream rejected Basic dXNlcjpzeW5fcGFzcw==',
        forbidden: ['dXNlcjpzeW5fcGFzcw'],
      },
      {
        input: 'Header Zoho-oauthtoken 1000.synonly.tokval',
        forbidden: ['1000.synonly', 'tokval'],
      },
    ]

    for (const { input, forbidden } of cases) {
      const out = redactSensitiveText(input)
      for (const secret of forbidden) {
        expect(out).not.toContain(secret)
      }
      expect(out).toContain('redacted')
      expect(/^[\x00-\x7F]*$/.test(out)).toBe(true)
    }

    expect(redactSensitiveText('Basic authentication failed status 401')).toBe(
      'Basic authentication failed status 401'
    )
  })

  it('redacts JSON-quoted secrets, cookies, API keys, OTPs, and recovery codes', () => {
    const jsonInput = JSON.stringify({
      password: 'syn_password_1',
      access_token: 'syn_access_2',
      x_api_key: 'syn_xapi_3',
      private_key: 'syn_privkey_4',
      encryption_key: 'syn_enckey_5',
      signing_key: 'syn_signkey_6',
      recovery_code: 'SYN-REC-7777',
      totp: '654321',
      otp: 123456,
      mpin: '9876',
      session_id: 'syn_sess_8',
      status: 200,
    })
    const jsonOut = redactSensitiveText(jsonInput)

    for (const forbidden of [
      'syn_password_1',
      'syn_access_2',
      'syn_xapi_3',
      'syn_privkey_4',
      'syn_enckey_5',
      'syn_signkey_6',
      'SYN-REC-7777',
      '654321',
      '123456',
      '9876',
      'syn_sess_8',
    ]) {
      expect(jsonOut).not.toContain(forbidden)
    }
    expect(jsonOut).toContain('"status":200')

    const headerInput =
      'Set-Cookie: sid=syn_sid_1; csrf=syn_csrf_2; HttpOnly\n' +
      'Cookie: session=syn_sess_3; theme=dark\n' +
      'X-Api-Key: syn_header_key\n' +
      'passwd=syn_passwd passphrase=syn_phrase credential=syn_cred status 500'
    const headerOut = redactSensitiveText(headerInput)

    for (const forbidden of [
      'syn_sid_1',
      'syn_csrf_2',
      'syn_sess_3',
      'syn_header_key',
      'syn_passwd',
      'syn_phrase',
      'syn_cred',
    ]) {
      expect(headerOut).not.toContain(forbidden)
    }
    expect(headerOut).toContain('status 500')
  })

  it('redacts Prisma tx. and prisma. invocation strings and prisma+postgres URLs', () => {
    const samples: unknown[] = [
      new Error('Invalid `tx.leaveRequest.update()` invocation in /srv/app/r.ts:12:3\nArgument `data`: bad'),
      new Error('Invalid `prisma.employee.findMany()` invocation in /srv/app/p.ts:4:1'),
      new Error('Invalid `tx.unclosed'),
      new Error('Invalid `prisma.unclosed'),
    ]

    for (const sample of samples) {
      const serialized = JSON.stringify(redactErrorForLog(sample))
      expect(serialized).not.toContain('Invalid `tx.')
      expect(serialized).not.toContain('Invalid `prisma.')
      expect(serialized).toContain('<redacted-prisma>')
    }

    const urlOut = redactSensitiveText(
      'Failed connecting to prisma+postgres://accelerate.example.invalid/?api_key=syn_key_123'
    )
    expect(urlOut).toBe('Failed connecting to <redacted-url>')
    expect(urlOut).not.toContain('syn_key_123')
  })

  it('redacts spaced Aadhaar, additional phone formats, lowercase PAN, and labeled PII keys', () => {
    expect(redactSensitiveText('Aadhaar 1234 5678 9012 mismatch')).toBe(
      'Aadhaar <redacted-aadhaar> mismatch'
    )
    expect(redactSensitiveText('Aadhaar 1234-5678-9012 mismatch')).toBe(
      'Aadhaar <redacted-aadhaar> mismatch'
    )

    for (const phone of ['987-654-3210', '+91 (987) 654-3210', '+1 555 123 4567']) {
      const out = redactSensitiveText(`Contact ${phone} failed`)
      expect(out).toContain('<redacted-phone>')
      expect(out).not.toMatch(/\d{3,}/)
    }

    expect(redactSensitiveText('pan abcde1234f invalid')).toBe('pan <redacted-pan> invalid')

    const pii = redactSensitiveText(
      'dateOfBirth: 15 May 1990; dob=1990-05-15; aadhaar: 1234 5678 9012; ' +
        'passport: Z1234567; address: 42 Synthetic Lane, Bengaluru; ' +
        'guardianName: Jane Synthetic, emergencyPhone: +1 555 123 4567; row 42'
    )
    for (const forbidden of [
      '15 May 1990',
      '1990-05-15',
      '1234 5678 9012',
      'Z1234567',
      '42 Synthetic Lane',
      'Bengaluru',
      'Jane Synthetic',
      '555 123 4567',
    ]) {
      expect(pii).not.toContain(forbidden)
    }
    expect(pii).toContain('row 42')
  })

  it('redacts comma-formatted amounts, IFSC codes, card numbers, and banking/payment keys', () => {
    const moneyOut = redactSensitiveText('Paid ₹1,20,000.00 and 2,50,000 on 2026-12-08')
    expect(moneyOut).not.toContain('1,20,000')
    expect(moneyOut).not.toContain('2,50,000')
    expect(moneyOut).toContain('<redacted-amount>')
    expect(moneyOut).toContain('2026-12-08')
    expect(/^[\x00-\x7F]*$/.test(moneyOut)).toBe(true)

    expect(redactSensitiveText('baseSalary 45000')).toBe('baseSalary <redacted-number>')

    expect(redactSensitiveText('IFSC HDFC0001234 invalid')).toBe('IFSC <redacted-ifsc> invalid')
    expect(redactSensitiveText('Card 4111 2222 3333 4444 declined')).toBe(
      'Card <redacted-card> declined'
    )
    expect(redactSensitiveText('Card 4111-2222-3333-4444 declined')).toBe(
      'Card <redacted-card> declined'
    )

    const banking = redactSensitiveText(
      'ifsc=SBIN0009999&accountNumber=998877665544&bankAccount=1234 5678 9012&' +
        'cvv=731&chequeNo=CHQ123456&paymentReference=PAYREF99&status=200'
    )
    for (const forbidden of [
      'SBIN0009999',
      '998877665544',
      '1234 5678 9012',
      '731',
      'CHQ123456',
      'PAYREF99',
    ]) {
      expect(banking).not.toContain(forbidden)
    }
    expect(banking).toContain('status=200')
  })

  it('sanitizes Zoho provider errors through redactSensitiveText and caps at 200 chars', () => {
    const apiErr = new ApiError(
      502,
      'Failed Bearer syn_api_tok for user@example.com via https://mail.example.invalid/?secret=syn_s1 ' +
        'x'.repeat(220)
    )
    const apiOut = sanitizeProviderError(apiErr)
    expect(apiOut.length).toBeLessThanOrEqual(200)
    expect(apiOut).not.toContain('syn_api_tok')
    expect(apiOut).not.toContain('user@example.com')
    expect(apiOut).not.toContain('syn_s1')
    expect(apiOut).toContain('Bearer <redacted>')
    expect(apiOut).toContain('<redacted-email>')
    expect(apiOut).toContain('<redacted-url>')

    const genericErr = new Error(
      'Zoho-oauthtoken 1000.synzoho.tok client_secret=syn_cs for ops@example.com'
    )
    const genericOut = sanitizeProviderError(genericErr)
    expect(genericOut).not.toContain('1000.synzoho.tok')
    expect(genericOut).not.toContain('syn_cs')
    expect(genericOut).not.toContain('ops@example.com')

    expect(sanitizeProviderError('raw string')).toBe('Zoho Mail provider error')
  })

  it('handles unterminated escaped quoted values without exponential backtracking', () => {
    const escapedTail = '\\a'.repeat(30)
    const inputs = [
      `"password": "${escapedTail}`,
      `"cookie": "${escapedTail}`,
      `"authorization": "${escapedTail}`,
      `"address": "${escapedTail}`,
      `Bearer "${escapedTail}`,
    ]

    const start = performance.now()
    for (const input of inputs) {
      expect(typeof redactSensitiveText(input)).toBe('string')
    }
    const elapsedMs = performance.now() - start
    expect(elapsedMs).toBeLessThan(50)
  })

  it('redacts quoted auth scheme tokens and quoted 5-digit salary fields', () => {
    expect(redactSensitiveText('Bearer "syn_quoted_tok" status 401')).toBe(
      'Bearer <redacted> status 401'
    )
    expect(redactSensitiveText("Zoho-oauthtoken '1000.syn_quoted.tok'")).toBe(
      'Zoho-oauthtoken <redacted>'
    )
    expect(redactSensitiveText('Basic "dXNlcjpzeW5fcGFzcw=="')).toBe('Basic <redacted>')
    expect(redactSensitiveText('Basic "auth"')).toBe('Basic "auth"')

    const salaryOut = redactSensitiveText('{"baseSalary": "45000", "status": 200}')
    expect(salaryOut).toBe('{"baseSalary": "<redacted-number>", "status": 200}')
    expect(redactSensitiveText('baseSalary 250000')).toBe('baseSalary <redacted-number>')
    expect(redactSensitiveText('amount 250000.00')).toBe('amount <redacted-number>.00')
  })

  it('does not tag UUID middle segments as Aadhaar while still redacting Aadhaar values', () => {
    const uuidOut = redactSensitiveText('id=12345678-1234-1234-1234-abcdef123456')
    expect(uuidOut).not.toContain('<redacted-aadhaar>')
    expect(uuidOut).toContain('-1234-1234-1234-')

    expect(redactSensitiveText('Aadhaar 1234 5678 9012')).toBe('Aadhaar <redacted-aadhaar>')
    expect(redactSensitiveText('Aadhaar 1234-5678-9012')).toBe('Aadhaar <redacted-aadhaar>')
  })

  it('fully redacts quoted Authorization and Proxy-Authorization header tokens', () => {
    const cases: Array<{ input: string; forbidden: string[]; expected?: string }> = [
      {
        input: 'Authorization: Bearer "syn_hdr_tok123" status 401',
        forbidden: ['syn_hdr_tok123', '"syn_hdr_tok123"'],
        expected: 'Authorization=<redacted> status 401',
      },
      {
        input: "Authorization: Bearer 'syn_squote_tok'",
        forbidden: ['syn_squote_tok'],
        expected: 'Authorization=<redacted>',
      },
      {
        input: 'Authorization: Bearer "syn_esc\\"tok"',
        forbidden: ['syn_esc', 'tok'],
        expected: 'Authorization=<redacted>',
      },
      {
        input: 'Authorization: Zoho-oauthtoken "1000.synzoho.quoted"',
        forbidden: ['1000.synzoho', 'quoted'],
        expected: 'Authorization=<redacted>',
      },
      {
        input: 'Authorization: Basic "dXNlcjpzeW5fcGFzcw=="',
        forbidden: ['dXNlcjpzeW5fcGFzcw'],
        expected: 'Authorization=<redacted>',
      },
      {
        input: 'Proxy-Authorization: Bearer "syn_proxy_tok" row 42',
        forbidden: ['syn_proxy_tok'],
        expected: 'Proxy-Authorization=<redacted> row 42',
      },
      {
        input: 'Authorization: Bearer "syn_unterminated_tok',
        forbidden: ['syn_unterminated_tok'],
        expected: 'Authorization=<redacted>',
      },
    ]

    for (const { input, forbidden, expected } of cases) {
      const out = redactSensitiveText(input)
      for (const secret of forbidden) {
        expect(out).not.toContain(secret)
      }
      if (expected) {
        expect(out).toBe(expected)
      }
      expect(/^[\x00-\x7F]*$/.test(out)).toBe(true)
    }
  })

  it('redacts emails in strictly linear time and handles adversarial inputs fast', () => {
    expect(redactSensitiveText('Contact ops@example.com.')).toBe('Contact <redacted-email>.')
    expect(redactSensitiveText('a.b+tag@sub.example.co.in')).toBe('<redacted-email>')
    expect(redactSensitiveText('bad@example.com-suffix')).toBe('<redacted-email>-suffix')
    expect(redactSensitiveText('no-domain@localhost')).toBe('no-domain@localhost')
    expect(redactSensitiveText('first@a.com@second@b.org')).toBe('<redacted-email>@<redacted-email>')

    const adversarial = [
      'a'.repeat(4000),
      'a'.repeat(20000),
      'a.b+'.repeat(5000),
      'a'.repeat(5000) + '@' + 'b'.repeat(5000),
      'a'.repeat(5000) + '@' + 'b.'.repeat(2500),
      'Authorization: Bearer "' + '\\a'.repeat(500),
      '1'.repeat(20000),
    ]

    const start = performance.now()
    for (const input of adversarial) {
      expect(typeof redactSensitiveText(input)).toBe('string')
    }
    const elapsedMs = performance.now() - start
    expect(elapsedMs).toBeLessThan(50)
  })

  it('preserves UUIDs, ISO timestamps, and safe labeled numeric IDs without weakening redaction', () => {
    expect(redactSensitiveText('550e8400-e29b-41d4-a716-446655440000')).toBe(
      '550e8400-e29b-41d4-a716-446655440000'
    )
    expect(redactSensitiveText('12345678-1234-1234-1234-123456789012')).toBe(
      '12345678-1234-1234-1234-123456789012'
    )
    expect(redactSensitiveText('account.id=12345678-1234-1234-1234-123456789012')).toBe(
      'account.id=12345678-1234-1234-1234-123456789012'
    )

    const safeLine =
      'companyId=123456789012 employeeId=223456789012 userId=323456789012 ' +
      'studentId=423456789012 mailAccountId=523456789012 requestId=623456789012 ' +
      'entityId=723456789012 id=823456789012 row=42 count=123456 status=200 code=500001 ' +
      'at=2026-12-08T17:30:00.123456Z'
    expect(redactSensitiveText(safeLine)).toBe(safeLine)

    // Secret keys with UUID/numeric values must still redact
    expect(redactSensitiveText('session_id=550e8400-e29b-41d4-a716-446655440000')).toBe(
      'session_id=<redacted>'
    )
    expect(redactSensitiveText('recovery_code=123456')).toBe('recovery_code=<redacted>')
    expect(redactSensitiveText('aadhaar-id=123456789012')).toBe('aadhaar-id=<redacted-number>')

    // Standalone/salary numbers must still redact
    expect(redactSensitiveText('250000')).toBe('<redacted-number>')
    expect(redactSensitiveText('baseSalary 250000')).toBe('baseSalary <redacted-number>')
    expect(redactSensitiveText('amount 250000.00')).toBe('amount <redacted-number>.00')
  })

  it('uses <redacted> label for banking and payment keys instead of <redacted-phone>', () => {
    expect(redactSensitiveText('{"accountNumber": 1234567890, "status": 200}')).toBe(
      '{"accountNumber": <redacted>, "status": 200}'
    )
    expect(redactSensitiveText('accountNumber: 123456789012')).toBe('accountNumber=<redacted>')
    expect(redactSensitiveText('bankAccount=1234 5678 9012&status=200')).toBe(
      'bankAccount=<redacted>&status=200'
    )
    expect(redactSensitiveText('ifsc=HDFC0001234')).toBe('ifsc=<redacted>')
    expect(redactSensitiveText('cvv=731')).toBe('cvv=<redacted>')
    expect(redactSensitiveText('chequeNo=CHQ123456')).toBe('chequeNo=<redacted>')
    expect(redactSensitiveText('paymentReference=PAYREF99')).toBe('paymentReference=<redacted>')
    expect(redactSensitiveText('aadhaar: 1234 5678 9012; row 42')).toBe('aadhaar=<redacted>; row 42')
    expect(redactSensitiveText('emergencyPhone: +1 555 123 4567; row 42')).toBe(
      'emergencyPhone=<redacted>; row 42'
    )
  })
})
