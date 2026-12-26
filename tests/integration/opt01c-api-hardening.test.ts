import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest'
import { Prisma } from '@prisma/client'

const testUrl = process.env.TEST_DATABASE_URL?.trim()
if (!testUrl) {
  throw new Error('TEST_DATABASE_URL environment variable is required for integration tests')
}
process.env.DATABASE_URL = testUrl

let currentSession: { user: { id: string } } | null = null

vi.mock('next-auth', () => ({
  getServerSession: vi.fn(async () => currentSession),
}))

import { db } from '@/lib/db'
import { hashPassword } from '@/lib/password'
import { ROLES } from '@/lib/constants'
import { handle, parseJsonBody } from '@/lib/api-auth'
import { redactErrorForLog } from '@/lib/log-safe'
import { POST as resolveLatePunchPOST } from '@/app/api/attendance/late-punches/[id]/resolve/route'
import { PATCH as companiesPATCH } from '@/app/api/companies/route'
import { DELETE as adjustmentDELETE } from '@/app/api/payroll/adjustments/[id]/route'
import { POST as attendancePOST } from '@/app/api/attendance/route'
import { POST as payrollPOST } from '@/app/api/payroll/route'

describe('OPT-01C API Validation, Error Handling & Logging Hygiene (unihr_test)', () => {
  const suffix = `opt1c_${Date.now().toString().slice(-6)}`
  const compId = `${suffix}_c`
  const adminId = `${suffix}_adm`
  const noAssignUserId = `${suffix}_noemp_u`
  const noAssignEmpId = `${suffix}_noemp`
  const workerUserId = `${suffix}_wrk_u`
  const workerEmpId = `${suffix}_wrk`
  const lpId = `${suffix}_lp1`
  const adjId = `${suffix}_adj1`

  beforeAll(async () => {
    const rows = (await db.$queryRawUnsafe(
      'SELECT current_database() AS db, current_user AS usr'
    )) as Array<{ db: string; usr: string }>
    expect(rows[0].db).toBe('unihr_test')
    expect(rows[0].usr).toBe('unihr_tester')

    const hashed = hashPassword('Opt1cStrongPassword!')
    await db.company.create({
      data: {
        id: compId,
        name: `OPT1C Co ${suffix}`,
        code: `O1C_${suffix}`,
        timezone: 'Asia/Kolkata',
        weeklyOffDays: [0],
      },
    })
    await db.companyPayRuleVersion.create({
      data: {
        companyId: compId,
        effectiveFrom: new Date('2026-01-01T00:00:00Z'),
        workingDaysBasis: 'FIXED_30',
        lopDeductionMode: 'BASIC',
        otMultiplier: new Prisma.Decimal('0.00'),
        payrollCutoffDay: 31,
        regularisationWindowDays: 7,
        changeReason: 'OPT-01C test fixture',
      },
    })
    await db.user.createMany({
      data: [
        {
          id: adminId,
          email: `${adminId}@test.local`,
          name: 'OPT1C Admin',
          passwordHash: hashed,
          role: ROLES.SUPER_ADMIN,
          isActive: true,
        },
        {
          id: noAssignUserId,
          email: `${noAssignUserId}@test.local`,
          name: 'No Assignment Worker',
          passwordHash: hashed,
          role: ROLES.EMPLOYEE,
          isActive: true,
        },
        {
          id: workerUserId,
          email: `${workerUserId}@test.local`,
          name: 'OPT1C Worker',
          passwordHash: hashed,
          role: ROLES.EMPLOYEE,
          isActive: true,
        },
      ],
    })
    await db.employee.create({
      data: {
        id: noAssignEmpId,
        userId: noAssignUserId,
        employeeCode: `NOASG-${suffix}`,
        firstName: 'No',
        lastName: 'Assign',
        status: 'ACTIVE',
      },
    })
    await db.employee.create({
      data: {
        id: workerEmpId,
        userId: workerUserId,
        employeeCode: `SECRET-CODE-${suffix}`,
        firstName: 'Opt1c',
        lastName: 'Worker',
        status: 'ACTIVE',
        joinedAt: new Date('2026-01-01T00:00:00Z'),
        baseSalary: new Prisma.Decimal('30000.00'),
        assignments: {
          create: { companyId: compId, isPrimary: true, isActive: true },
        },
      },
    })
    await db.latePunchQueue.create({
      data: {
        id: lpId,
        companyId: compId,
        employeeId: workerEmpId,
        punchDate: new Date('2026-06-15T00:00:00Z'),
        punchTime: new Date('2026-06-15T06:00:00Z'),
        targetMonth: 6,
        targetYear: 2026,
        status: 'PENDING',
      },
    })
    await db.payrollAdjustment.create({
      data: {
        id: adjId,
        companyId: compId,
        employeeId: workerEmpId,
        creditDays: new Prisma.Decimal('1.00'),
        amount: new Prisma.Decimal('500.00'),
        type: 'ADDITION',
        reason: 'OPT-01C test adjustment',
        status: 'PENDING',
        targetMonth: 6,
        targetYear: 2026,
      },
    })
  })

  afterAll(async () => {
    await db.auditLog.deleteMany({ where: { userId: { in: [adminId, noAssignUserId, workerUserId] } } })
    await db.payrollAdjustment.deleteMany({ where: { companyId: compId } })
    await db.latePunchQueue.deleteMany({ where: { companyId: compId } })
    await db.payrollRun.deleteMany({ where: { companyId: compId } })
    await db.employeeCompanyAssignment.deleteMany({ where: { companyId: compId } })
    await db.employee.deleteMany({ where: { id: { in: [noAssignEmpId, workerEmpId] } } })
    await db.user.deleteMany({ where: { id: { in: [adminId, noAssignUserId, workerUserId] } } })
    await db.companyPayRuleVersion.deleteMany({ where: { companyId: compId } })
    await db.company.deleteMany({ where: { id: compId } })
  })

  it('API-01: parseJsonBody maps malformed client JSON SyntaxError to 400 and handle() keeps internal SyntaxError as 500', async () => {
    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
    try {
      const badReq = new Request('http://localhost/api/test', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: '{bad-json',
      })
      const resBad = await handle(async () => {
        await parseJsonBody(badReq)
        return Response.json({ ok: true })
      })
      expect(resBad.status).toBe(400)
      expect(await resBad.json()).toEqual({ error: 'Invalid JSON body' })
      expect(errSpy).not.toHaveBeenCalled()

      // Internal SyntaxError (e.g., JSON.parse on corrupt DB string) must remain 500
      const resInternal = await handle(async () => {
        JSON.parse('{corrupt-internal-data')
        return Response.json({ ok: true })
      })
      expect(resInternal.status).toBe(500)
      expect(await resInternal.json()).toEqual({ error: 'Internal server error' })
      expect(errSpy).toHaveBeenCalledTimes(1)
    } finally {
      errSpy.mockRestore()
    }
  })

  it('API-02: late-punches/[id]/resolve rejects null, malformed, amount, and extra keys with 400 and no DB mutation, while preserving valid REJECT', async () => {
    currentSession = { user: { id: adminId } }

    const payloads = ['null', '{bad', JSON.stringify({ action: 'APPROVE', creditDays: 1, amount: 500 }), JSON.stringify({ action: 'INVALID', reason: 'Valid' })]
    for (const rawBody of payloads) {
      const res = await resolveLatePunchPOST(
        new Request(`http://localhost/api/attendance/late-punches/${lpId}/resolve`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: rawBody,
        }),
        { params: Promise.resolve({ id: lpId }) }
      )
      expect(res.status).toBe(400)
      const row = await db.latePunchQueue.findUniqueOrThrow({ where: { id: lpId } })
      expect(row.status).toBe('PENDING')
    }

    // Valid request succeeds unchanged
    const okRes = await resolveLatePunchPOST(
      new Request(`http://localhost/api/attendance/late-punches/${lpId}/resolve`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'REJECT', reason: 'Duplicate biometric tap' }),
      }),
      { params: Promise.resolve({ id: lpId }) }
    )
    expect(okRes.status).toBe(200)
    expect((await db.latePunchQueue.findUniqueOrThrow({ where: { id: lpId } })).status).toBe('REJECTED')
  })

  it('API-02: PATCH /api/companies rejects malformed, null, non-boolean, and extra fields with 400 without mutating DB, while preserving valid toggle', async () => {
    currentSession = { user: { id: adminId } }

    const invalidBodies = ['{bad', 'null', '[]', JSON.stringify({}), JSON.stringify({ isActive: 'false' }), JSON.stringify({ isActive: false, name: 'Hacked' })]
    for (const rawBody of invalidBodies) {
      const res = await companiesPATCH(
        new Request(`http://localhost/api/companies?id=${compId}`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: rawBody,
        })
      )
      expect(res.status).toBe(400)
      expect((await db.company.findUniqueOrThrow({ where: { id: compId } })).isActive).toBe(true)
    }

    const toggleOff = await companiesPATCH(
      new Request(`http://localhost/api/companies?id=${compId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ isActive: false }),
      })
    )
    expect(toggleOff.status).toBe(200)
    expect((await db.company.findUniqueOrThrow({ where: { id: compId } })).isActive).toBe(false)

    const toggleOn = await companiesPATCH(
      new Request(`http://localhost/api/companies?id=${compId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ isActive: true }),
      })
    )
    expect(toggleOn.status).toBe(200)
    expect((await db.company.findUniqueOrThrow({ where: { id: compId } })).isActive).toBe(true)
  })

  it('API-02: DELETE /api/payroll/adjustments/[id] rejects malformed JSON, null, invalid types, and extra keys with 400 without dropping, while preserving valid DELETE', async () => {
    currentSession = { user: { id: adminId } }
    const prevDemoFlag = process.env.ENABLE_DEMO_MODULES
    process.env.ENABLE_DEMO_MODULES = 'true'
    try {
      const invalidCases = [
        { url: `http://localhost/api/payroll/adjustments/${adjId}?reason=Valid+query+reason`, body: '{bad' },
        { url: `http://localhost/api/payroll/adjustments/${adjId}`, body: 'null' },
        { url: `http://localhost/api/payroll/adjustments/${adjId}`, body: JSON.stringify({ reason: 123 }) },
        { url: `http://localhost/api/payroll/adjustments/${adjId}`, body: JSON.stringify({ reason: 'Valid reason', extra: 1 }) },
        { url: `http://localhost/api/payroll/adjustments/${adjId}`, body: JSON.stringify({ reason: 'no' }) },
      ]
      for (const c of invalidCases) {
        const res = await adjustmentDELETE(
          new Request(c.url, {
            method: 'DELETE',
            headers: { 'Content-Type': 'application/json' },
            body: c.body,
          }),
          { params: Promise.resolve({ id: adjId }) }
        )
        expect(res.status).toBe(400)
        expect((await db.payrollAdjustment.findUniqueOrThrow({ where: { id: adjId } })).status).toBe('PENDING')
      }

      const okRes = await adjustmentDELETE(
        new Request(`http://localhost/api/payroll/adjustments/${adjId}`, {
          method: 'DELETE',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ reason: 'Valid drop reason' }),
        }),
        { params: Promise.resolve({ id: adjId }) }
      )
      expect(okRes.status).toBe(200)
      expect((await db.payrollAdjustment.findUniqueOrThrow({ where: { id: adjId } })).status).toBe('DROPPED')
    } finally {
      process.env.ENABLE_DEMO_MODULES = prevDemoFlag
    }
  })

  it('API-03: attendance and payroll logs use redactErrorForLog and omit employeeCode/PII/secrets', async () => {
    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const prevDemoFlag = process.env.ENABLE_DEMO_MODULES
    process.env.ENABLE_DEMO_MODULES = 'true'
    try {
      // 1. Attendance scope failure logs redacted object, not raw Error instance
      currentSession = { user: { id: noAssignUserId } }
      const attRes = await attendancePOST()
      expect(attRes.status).toBe(400)
      expect(errSpy).toHaveBeenCalled()
      const [attTag, attPayload] = errSpy.mock.calls[0]
      expect(attTag).toBe('[attendance-scope]')
      expect(attPayload).not.toBeInstanceOf(Error)
      expect(attPayload).toMatchObject({ name: 'AttendanceScopeError' })

      // 2. Payroll skip warning uses emp.id instead of emp.employeeCode and redacted error
      currentSession = { user: { id: adminId } }
      const payRes = await payrollPOST(
        new Request('http://localhost/api/payroll', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ companyId: compId, month: 5, year: 2026 }),
        })
      )
      expect(payRes.status).toBe(200)
      expect(warnSpy).toHaveBeenCalled()
      const warnText = warnSpy.mock.calls.map((c) => JSON.stringify(c)).join(' ')
      expect(warnText).toContain(workerEmpId)
      expect(warnText).not.toContain(`SECRET-CODE-${suffix}`)

      // 3. Direct redactErrorForLog sanity check
      const redacted = redactErrorForLog(
        new Error('SMTP failed for alice@secret.co password=mySecret123 postgresql://u:p@db:5432/prod')
      )
      expect(String(redacted.message)).not.toContain('alice@secret.co')
      expect(String(redacted.message)).not.toContain('mySecret123')
      expect(String(redacted.message)).not.toContain('postgresql://')
    } finally {
      process.env.ENABLE_DEMO_MODULES = prevDemoFlag
      errSpy.mockRestore()
      warnSpy.mockRestore()
    }
  })
})
