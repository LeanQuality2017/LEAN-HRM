import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest'

const testUrl = process.env.TEST_DATABASE_URL?.trim()
if (!testUrl) {
  throw new Error('TEST_DATABASE_URL environment variable is required for integration tests')
}
process.env.DATABASE_URL = testUrl

let currentAuthUser = {
  id: '',
  role: 'HR',
  employeeId: null as string | null,
  tokenVersion: 0,
}

vi.mock('next-auth', () => ({
  getServerSession: vi.fn(async () => ({ user: currentAuthUser })),
}))

import { db } from '@/lib/db'
import { GET as auditGET } from '@/app/api/audit/route'

describe('Audit Log Scope & Redaction Integration Tests (unihr_test)', () => {
  const suffix = Date.now().toString().slice(-6)
  const compAId = `aud_comp_a_${suffix}`
  const compBId = `aud_comp_b_${suffix}`
  const saUserId = `aud_sa_${suffix}`
  const hrAUserId = `aud_hr_a_${suffix}`
  const hrNoScopeUserId = `aud_hr_none_${suffix}`
  const caAUserId = `aud_ca_a_${suffix}`
  const empBUserId = `aud_emp_b_u_${suffix}`
  const empBId = `aud_emp_b_${suffix}`
  const createdAuditIds: string[] = []

  beforeAll(async () => {
    const rows = (await db.$queryRawUnsafe(
      'SELECT current_database() AS db, current_user AS usr'
    )) as Array<{ db: string; usr: string }>
    expect(rows[0].db).toBe('unihr_test')
    expect(rows[0].usr).toBe('unihr_tester')

    await db.company.createMany({
      data: [
        { id: compAId, name: `Audit Co A ${suffix}`, code: `ACA_${suffix}`, type: 'NORMAL', isActive: true },
        { id: compBId, name: `Audit Co B ${suffix}`, code: `ACB_${suffix}`, type: 'NORMAL', isActive: true },
      ],
    })

    await db.user.createMany({
      data: [
        { id: saUserId, email: `sa_${suffix}@aud.test`, name: 'Audit SA', role: 'SUPER_ADMIN', passwordHash: 'x', isActive: true },
        { id: hrAUserId, email: `hra_${suffix}@aud.test`, name: 'Audit HR A', role: 'HR', passwordHash: 'x', isActive: true },
        { id: hrNoScopeUserId, email: `hrn_${suffix}@aud.test`, name: 'Audit HR None', role: 'HR', passwordHash: 'x', isActive: true },
        { id: caAUserId, email: `caa_${suffix}@aud.test`, name: 'Audit CA A', role: 'COMPANY_ADMIN', passwordHash: 'x', isActive: true },
        { id: empBUserId, email: `empb_${suffix}@aud.test`, name: 'Audit Emp B', role: 'EMPLOYEE', passwordHash: 'x', isActive: true },
      ],
    })

    await db.userCompanyScope.createMany({
      data: [
        { userId: hrAUserId, companyId: compAId },
        { userId: caAUserId, companyId: compAId },
      ],
    })

    await db.employee.create({
      data: {
        id: empBId,
        userId: empBUserId,
        employeeCode: `AUD-EB-${suffix}`,
        designation: 'Staff',
        joinedAt: new Date('2025-01-01T00:00:00.000Z'),
        status: 'ACTIVE',
      },
    })

    await db.employeeCompanyAssignment.create({
      data: { employeeId: empBId, companyId: compBId, isPrimary: true, isActive: true },
    })

    const logs = await Promise.all([
      db.auditLog.create({
        data: { userId: saUserId, action: 'COMPANY_UPDATE', entity: 'Company', entityId: compAId, meta: JSON.stringify({ isActive: true }) },
      }),
      db.auditLog.create({
        data: { userId: hrAUserId, action: 'FEE_CREATE', entity: 'FeePayment', entityId: `fee_${suffix}`, meta: JSON.stringify({ amount: '5000.00' }) },
      }),
      db.auditLog.create({
        data: { userId: hrAUserId, action: 'EMPLOYEE_UPDATE', entity: 'Employee', entityId: `emp_${suffix}`, meta: JSON.stringify({ previousBase: '80000.00', note: 'updated' }) },
      }),
      db.auditLog.create({
        data: { userId: caAUserId, action: 'FULL_AND_FINAL_INITIATE', entity: 'Employee', entityId: `fnf_${suffix}`, meta: JSON.stringify({ netPay: '12345.00' }) },
      }),
      db.auditLog.create({
        data: { userId: empBUserId, action: 'WORK_REPORT_SUBMIT', entity: 'DailyWorkReport', entityId: `wr_${suffix}`, meta: JSON.stringify({ ok: true }) },
      }),
    ])
    createdAuditIds.push(...logs.map((l) => l.id))
  })

  afterAll(async () => {
    if (createdAuditIds.length > 0) {
      await db.auditLog.deleteMany({ where: { id: { in: createdAuditIds } } })
    }
    await db.employeeCompanyAssignment.deleteMany({ where: { employeeId: empBId } })
    await db.employee.deleteMany({ where: { id: empBId } })
    await db.userCompanyScope.deleteMany({ where: { userId: { in: [hrAUserId, caAUserId] } } })
    await db.user.deleteMany({
      where: { id: { in: [saUserId, hrAUserId, hrNoScopeUserId, caAUserId, empBUserId] } },
    })
    await db.company.deleteMany({ where: { id: { in: [compAId, compBId] } } })
  })

  it('prevents scopeless HR from overriding tenant scope via ?userId=', async () => {
    currentAuthUser = { id: hrNoScopeUserId, role: 'HR', employeeId: null, tokenVersion: 0 }
    const res = await auditGET(new Request(`http://localhost/api/audit?userId=${saUserId}`))
    expect(res.status).toBe(200)
    const json = await res.json()
    expect(json.total).toBe(0)
    expect(json.data).toHaveLength(0)
  })

  it('isolates scoped HR to Company A, blocks FULL_AND_FINAL_*, redacts salary meta, preserves FEE_* on FeePayment', async () => {
    currentAuthUser = { id: hrAUserId, role: 'HR', employeeId: null, tokenVersion: 0 }

    const listRes = await auditGET(new Request('http://localhost/api/audit?pageSize=50'))
    expect(listRes.status).toBe(200)
    const listJson = await listRes.json()
    const ids = (listJson.data as Array<{ id: string }>).map((r) => r.id)
    expect(ids).toContain(createdAuditIds[1]) // FEE_CREATE by hrA
    expect(ids).toContain(createdAuditIds[2]) // EMPLOYEE_UPDATE by hrA
    expect(ids).not.toContain(createdAuditIds[0]) // SA outside scope
    expect(ids).not.toContain(createdAuditIds[3]) // FULL_AND_FINAL_INITIATE hidden for HR
    expect(ids).not.toContain(createdAuditIds[4]) // Emp B outside scope

    const feeRow = (listJson.data as Array<{ id: string; meta: string }>).find((r) => r.id === createdAuditIds[1])
    expect(feeRow?.meta).toContain('5000.00')

    const empRow = (listJson.data as Array<{ id: string; meta: string }>).find((r) => r.id === createdAuditIds[2])
    expect(empRow?.meta).not.toContain('80000.00')
    expect(empRow?.meta).toContain('updated')

    const fnfRes = await auditGET(new Request('http://localhost/api/audit?action=FULL_AND_FINAL_INITIATE'))
    expect(fnfRes.status).toBe(200)
    expect((await fnfRes.json()).total).toBe(0)

    const crossRes = await auditGET(new Request(`http://localhost/api/audit?userId=${empBUserId}`))
    expect(crossRes.status).toBe(200)
    expect((await crossRes.json()).total).toBe(0)
  })

  it('allows COMPANY_ADMIN A to see scoped FULL_AND_FINAL_* logs while hiding Company B logs', async () => {
    currentAuthUser = { id: caAUserId, role: 'COMPANY_ADMIN', employeeId: null, tokenVersion: 0 }
    const res = await auditGET(new Request('http://localhost/api/audit?action=FULL_AND_FINAL_INITIATE'))
    expect(res.status).toBe(200)
    const json = await res.json()
    expect((json.data as Array<{ id: string }>).some((r) => r.id === createdAuditIds[3])).toBe(true)

    const crossRes = await auditGET(new Request(`http://localhost/api/audit?userId=${empBUserId}`))
    expect(crossRes.status).toBe(200)
    expect((await crossRes.json()).total).toBe(0)
  })

  it('denies EMPLOYEE access with 403', async () => {
    currentAuthUser = { id: empBUserId, role: 'EMPLOYEE', employeeId: empBId, tokenVersion: 0 }
    const res = await auditGET(new Request('http://localhost/api/audit'))
    expect(res.status).toBe(403)
  })
})
