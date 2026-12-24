import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest'

const testUrl = process.env.TEST_DATABASE_URL?.trim()
if (!testUrl) {
  throw new Error('TEST_DATABASE_URL environment variable is required for integration tests')
}
process.env.DATABASE_URL = testUrl

let currentAuthUser = { id: '', role: 'SUPER_ADMIN', employeeId: null as string | null }
vi.mock('next-auth', () => ({
  getServerSession: vi.fn(async () => ({ user: currentAuthUser })),
}))

import { db } from '@/lib/db'
import { PATCH as patchCompany } from '@/app/api/companies/route'
import { PATCH as patchWeekOff } from '@/app/api/calendar/week-off/route'
import { AUDIT_ACTIONS } from '@/lib/constants'

describe('Real-DB Companies isActive Toggle & Week-Off Policy Integration Tests (unihr_test)', () => {
  const suffix = Date.now().toString().slice(-6)
  const compAId = `co_tog_a_${suffix}`
  const compBId = `co_tog_b_${suffix}`
  const compACode = `CTA_${suffix}`
  const compBCode = `CTB_${suffix}`
  const compAName = `Toggle Co A ${suffix}`
  const compBName = `Toggle Co B ${suffix}`

  const superAdminId = `co_sa_${suffix}`
  const companyAdminId = `co_ca_${suffix}`
  const hrId = `co_hr_${suffix}`
  const managerId = `co_mgr_${suffix}`
  const employeeUserId = `co_emp_u_${suffix}`
  const employeeId = `co_emp_${suffix}`

  beforeAll(async () => {
    const rows = (await db.$queryRawUnsafe(
      'SELECT current_database() AS db, current_user AS usr'
    )) as Array<{ db: string; usr: string }>
    expect(rows[0].db).toBe('unihr_test')
    expect(rows[0].usr).toBe('unihr_tester')

    await db.company.createMany({
      data: [
        { id: compAId, name: compAName, code: compACode, type: 'NORMAL', isActive: true, weeklyOffDays: [0] },
        { id: compBId, name: compBName, code: compBCode, type: 'NORMAL', isActive: true, weeklyOffDays: [0] },
      ],
    })

    await db.user.createMany({
      data: [
        { id: superAdminId, email: `sa_${suffix}@tog.test`, name: 'SA', role: 'SUPER_ADMIN', passwordHash: 'x', isActive: true },
        { id: companyAdminId, email: `ca_${suffix}@tog.test`, name: 'CA', role: 'COMPANY_ADMIN', passwordHash: 'x', isActive: true },
        { id: hrId, email: `hr_${suffix}@tog.test`, name: 'HR', role: 'HR', passwordHash: 'x', isActive: true },
        { id: managerId, email: `mgr_${suffix}@tog.test`, name: 'MGR', role: 'MANAGER', passwordHash: 'x', isActive: true },
        { id: employeeUserId, email: `emp_${suffix}@tog.test`, name: 'EMP', role: 'EMPLOYEE', passwordHash: 'x', isActive: true },
      ],
    })

    await db.userCompanyScope.createMany({
      data: [
        { userId: companyAdminId, companyId: compAId },
        { userId: hrId, companyId: compAId },
      ],
    })

    await db.employee.create({
      data: {
        id: employeeId,
        userId: employeeUserId,
        employeeCode: `TOG-E-${suffix}`,
        designation: 'Staff',
        joinedAt: new Date('2025-01-01T00:00:00.000Z'),
        status: 'ACTIVE',
      },
    })

    await db.employeeCompanyAssignment.create({
      data: { employeeId, companyId: compAId, isPrimary: true },
    })
  })

  afterAll(async () => {
    await db.auditLog.deleteMany({
      where: {
        entity: 'Company',
        entityId: { in: [compAId, compBId] },
      },
    })
    await db.employeeCompanyAssignment.deleteMany({ where: { employeeId } })
    await db.employee.deleteMany({ where: { id: employeeId } })
    await db.userCompanyScope.deleteMany({ where: { userId: { in: [companyAdminId, hrId] } } })
    await db.user.deleteMany({
      where: { id: { in: [superAdminId, companyAdminId, hrId, managerId, employeeUserId] } },
    })
    await db.company.deleteMany({ where: { id: { in: [compAId, compBId] } } })
  })

  it('SUPER_ADMIN toggles company isActive false -> true and real PostgreSQL row flips', async () => {
    currentAuthUser = { id: superAdminId, role: 'SUPER_ADMIN', employeeId: null }

    const disableRes = await patchCompany(
      new Request(`http://localhost/api/companies?id=${compAId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ isActive: false }),
      })
    )
    expect(disableRes.status).toBe(200)
    const disableJson = (await disableRes.json()) as { ok: boolean; data: { isActive: boolean } }
    expect(disableJson.data.isActive).toBe(false)

    const rowAfterDisable = await db.company.findUnique({ where: { id: compAId } })
    expect(rowAfterDisable?.isActive).toBe(false)

    const enableRes = await patchCompany(
      new Request(`http://localhost/api/companies?id=${compAId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ isActive: true }),
      })
    )
    expect(enableRes.status).toBe(200)
    const enableJson = (await enableRes.json()) as { ok: boolean; data: { isActive: boolean } }
    expect(enableJson.data.isActive).toBe(true)

    const rowAfterEnable = await db.company.findUnique({ where: { id: compAId } })
    expect(rowAfterEnable?.isActive).toBe(true)

    const toggleAudits = await db.auditLog.findMany({
      where: {
        action: AUDIT_ACTIONS.COMPANY_UPDATE,
        entity: 'Company',
        entityId: compAId,
        userId: superAdminId,
      },
    })
    expect(toggleAudits).toHaveLength(2)

    const missingRes = await patchCompany(
      new Request(`http://localhost/api/companies?id=nonexistent_${suffix}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ isActive: false }),
      })
    )
    expect(missingRes.status).toBe(404)
  })

  it('rejects PATCH /api/companies with 403 for COMPANY_ADMIN, HR, MANAGER, and EMPLOYEE without mutating DB', async () => {
    const forbiddenRoles: Array<{ id: string; role: string; employeeId: string | null }> = [
      { id: companyAdminId, role: 'COMPANY_ADMIN', employeeId: null },
      { id: hrId, role: 'HR', employeeId: null },
      { id: managerId, role: 'MANAGER', employeeId: null },
      { id: employeeUserId, role: 'EMPLOYEE', employeeId },
    ]

    for (const actor of forbiddenRoles) {
      currentAuthUser = actor
      const res = await patchCompany(
        new Request(`http://localhost/api/companies?id=${compAId}`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ isActive: false }),
        })
      )
      expect(res.status).toBe(403)
      const row = await db.company.findUnique({ where: { id: compAId } })
      expect(row?.isActive).toBe(true)
    }
  })

  it('rejects non-isActive fields on PATCH /api/companies with 400 and leaves PostgreSQL unchanged', async () => {
    currentAuthUser = { id: superAdminId, role: 'SUPER_ADMIN', employeeId: null }

    const payloads = [{ name: 'Mutated' }, { isActive: false, code: 'MUT' }]
    for (const payload of payloads) {
      const res = await patchCompany(
        new Request(`http://localhost/api/companies?id=${compAId}`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload),
        })
      )
      expect(res.status).toBe(400)
      const json = (await res.json()) as { error: string }
      expect(json.error).toBe('Only isActive can be changed')

      const row = await db.company.findUnique({ where: { id: compAId } })
      expect(row?.name).toBe(compAName)
      expect(row?.code).toBe(compACode)
      expect(row?.isActive).toBe(true)
    }
  })

  it('persists PATCH /api/calendar/week-off with AuditLog for scoped COMPANY_ADMIN and blocks out-of-scope / HR with 403', async () => {
    currentAuthUser = { id: companyAdminId, role: 'COMPANY_ADMIN', employeeId: null }

    const okRes = await patchWeekOff(
      new Request('http://localhost/api/calendar/week-off', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ companyId: compAId, weeklyOffDays: [0, 6] }),
      })
    )
    expect(okRes.status).toBe(200)

    const updatedCompA = await db.company.findUnique({ where: { id: compAId } })
    expect(updatedCompA?.weeklyOffDays).toEqual([0, 6])

    const audit = await db.auditLog.findFirst({
      where: {
        action: AUDIT_ACTIONS.COMPANY_WEEK_OFF_UPDATE,
        entity: 'Company',
        entityId: compAId,
        userId: companyAdminId,
      },
      orderBy: { createdAt: 'desc' },
    })
    expect(audit).not.toBeNull()

    // Out-of-scope COMPANY_ADMIN on compBId -> 403
    const outOfScopeRes = await patchWeekOff(
      new Request('http://localhost/api/calendar/week-off', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ companyId: compBId, weeklyOffDays: [0, 6] }),
      })
    )
    expect(outOfScopeRes.status).toBe(403)
    const untouchedCompB = await db.company.findUnique({ where: { id: compBId } })
    expect(untouchedCompB?.weeklyOffDays).toEqual([0])

    // HR on compAId -> 403
    currentAuthUser = { id: hrId, role: 'HR', employeeId: null }
    const hrRes = await patchWeekOff(
      new Request('http://localhost/api/calendar/week-off', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ companyId: compAId, weeklyOffDays: [0] }),
      })
    )
    expect(hrRes.status).toBe(403)
    const stillCompA = await db.company.findUnique({ where: { id: compAId } })
    expect(stillCompA?.weeklyOffDays).toEqual([0, 6])
  })
})
