import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest'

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
import { GET as quickProfileGET } from '@/app/api/employees/[id]/quick-profile/route'
import { GET as employeeGET, PATCH as employeePATCH } from '@/app/api/employees/route'

describe('E01 Scoped Employee Details & Manager Validation (unihr_test)', () => {
  const suffix = Date.now().toString().slice(-6)
  const compAId = `e01_ca_${suffix}`
  const compBId = `e01_cb_${suffix}`

  const superId = `e01_su_${suffix}`
  const caAId = `e01_caa_${suffix}`
  const empUserId = `e01_eu_${suffix}`
  const sharedUserId = `e01_shu_${suffix}`
  const mgrAUserId = `e01_mau_${suffix}`
  const mgrBUserId = `e01_mbu_${suffix}`
  const subUserId = `e01_subu_${suffix}`

  const empId = `e01_e_${suffix}`
  const sharedEmpId = `e01_sh_${suffix}`
  const mgrAEmpId = `e01_ma_${suffix}`
  const mgrBEmpId = `e01_mb_${suffix}`
  const subEmpId = `e01_sub_${suffix}`

  const callQuickProfile = (employeeId: string) =>
    quickProfileGET(new Request(`http://localhost/api/employees/${employeeId}/quick-profile`), {
      params: Promise.resolve({ id: employeeId }),
    })

  const callPatch = (employeeId: string, body: Record<string, unknown>) =>
    employeePATCH(
      new Request(`http://localhost/api/employees?id=${employeeId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          effectiveDate: '2026-12-21',
          reason: 'E01 scoped manager update verification',
          ...body,
        }),
      })
    )

  beforeAll(async () => {
    const rows = (await db.$queryRawUnsafe(
      'SELECT current_database() AS db, current_user AS usr'
    )) as Array<{ db: string; usr: string }>
    expect(rows[0].db).toBe('unihr_test')
    expect(rows[0].usr).toBe('unihr_tester')

    await db.company.createMany({
      data: [
        { id: compAId, name: `E01 Co A ${suffix}`, code: `E01A_${suffix}`, type: 'NORMAL', isActive: true },
        { id: compBId, name: `E01 Co B ${suffix}`, code: `E01B_${suffix}`, type: 'NORMAL', isActive: true },
      ],
    })

    await db.user.createMany({
      data: [
        { id: superId, email: `su_${suffix}@e01.test`, name: 'E01 Super', role: 'SUPER_ADMIN', passwordHash: 'x', isActive: true },
        { id: caAId, email: `caa_${suffix}@e01.test`, name: 'E01 CA A', role: 'COMPANY_ADMIN', passwordHash: 'x', isActive: true },
        { id: empUserId, email: `emp_${suffix}@e01.test`, name: 'E01 Emp', role: 'EMPLOYEE', passwordHash: 'x', isActive: true },
        { id: sharedUserId, email: `sh_${suffix}@e01.test`, name: 'E01 Shared', role: 'EMPLOYEE', passwordHash: 'x', isActive: true },
        { id: mgrAUserId, email: `ma_${suffix}@e01.test`, name: 'E01 Mgr A', role: 'COMPANY_ADMIN', passwordHash: 'x', isActive: true },
        { id: mgrBUserId, email: `mb_${suffix}@e01.test`, name: 'E01 Mgr B', role: 'COMPANY_ADMIN', passwordHash: 'x', isActive: true },
        { id: subUserId, email: `sub_${suffix}@e01.test`, name: 'E01 Sub', role: 'EMPLOYEE', passwordHash: 'x', isActive: true },
      ],
    })

    await db.userCompanyScope.createMany({
      data: [
        { userId: caAId, companyId: compAId },
        { userId: mgrAUserId, companyId: compAId },
        { userId: mgrBUserId, companyId: compBId },
      ],
    })

    await db.employee.createMany({
      data: [
        { id: mgrAEmpId, userId: mgrAUserId, employeeCode: `E01-MA-${suffix}`, designation: 'Admin A', status: 'ACTIVE' },
        { id: mgrBEmpId, userId: mgrBUserId, employeeCode: `E01-MB-${suffix}`, designation: 'Admin B', status: 'ACTIVE' },
        { id: empId, userId: empUserId, employeeCode: `E01-E-${suffix}`, designation: 'Staff', status: 'ACTIVE' },
        { id: sharedEmpId, userId: sharedUserId, employeeCode: `E01-SH-${suffix}`, designation: 'Shared', status: 'ACTIVE', managerId: mgrBEmpId },
        { id: subEmpId, userId: subUserId, employeeCode: `E01-SUB-${suffix}`, designation: 'Sub', status: 'ACTIVE', managerId: empId },
      ],
    })

    await db.employeeCompanyAssignment.createMany({
      data: [
        { employeeId: mgrAEmpId, companyId: compAId, isPrimary: true },
        { employeeId: mgrBEmpId, companyId: compBId, isPrimary: true },
        { employeeId: empId, companyId: compAId, isPrimary: true },
        { employeeId: sharedEmpId, companyId: compAId, isPrimary: true },
        { employeeId: sharedEmpId, companyId: compBId, isPrimary: false },
        { employeeId: subEmpId, companyId: compAId, isPrimary: true },
      ],
    })
  })

  afterAll(async () => {
    await db.employeeCompanyAssignment.deleteMany({ where: { companyId: { in: [compAId, compBId] } } })
    await db.userCompanyScope.deleteMany({ where: { companyId: { in: [compAId, compBId] } } })
    await db.employee.deleteMany({ where: { id: { in: [subEmpId, sharedEmpId, empId, mgrAEmpId, mgrBEmpId] } } })
    await db.user.deleteMany({ where: { id: { in: [superId, caAId, empUserId, sharedUserId, mgrAUserId, mgrBUserId, subUserId] } } })
    await db.company.deleteMany({ where: { id: { in: [compAId, compBId] } } })
    await db.$disconnect()
  })

  it('hides out-of-scope manager details from partial-scope admin in quick-profile while showing them to SUPER_ADMIN', async () => {
    currentSession = { user: { id: caAId } }
    const caRes = await callQuickProfile(sharedEmpId)
    expect(caRes.status).toBe(200)
    const caJson = (await caRes.json()) as { data: { manager: unknown; assignments: Array<{ companyId: string }> } }
    expect(caJson.data.manager).toBeNull()
    expect(caJson.data.assignments.map((a) => a.companyId)).toEqual([compAId])

    currentSession = { user: { id: superId } }
    const suRes = await callQuickProfile(sharedEmpId)
    expect(suRes.status).toBe(200)
    const suJson = (await suRes.json()) as { data: { manager: { employeeCode: string } | null } }
    expect(suJson.data.manager?.employeeCode).toBe(`E01-MB-${suffix}`)
  })

  it('blocks partial-scope admin from mutating global fields on shared employee even via direct PATCH', async () => {
    currentSession = { user: { id: caAId } }
    const res = await callPatch(sharedEmpId, { managerId: mgrAEmpId })
    expect(res.status).toBe(403)

    const unchanged = await db.employee.findUnique({ where: { id: sharedEmpId }, select: { managerId: true } })
    expect(unchanged?.managerId).toBe(mgrBEmpId)
  })

  it('rejects self-reporting, cycles, nonexistent manager, and out-of-scope manager', async () => {
    currentSession = { user: { id: caAId } }

    expect((await callPatch(empId, { managerId: empId })).status).toBe(400)
    expect((await callPatch(empId, { managerId: subEmpId })).status).toBe(400)
    expect((await callPatch(empId, { managerId: `missing_${suffix}` })).status).toBe(400)
    expect((await callPatch(empId, { managerId: mgrBEmpId })).status).toBe(403)

    const unchanged = await db.employee.findUnique({ where: { id: empId }, select: { managerId: true } })
    expect(unchanged?.managerId).toBeNull()
  })

  it('allows valid in-scope manager assignment and clearing, and denies EMPLOYEE role', async () => {
    currentSession = { user: { id: empUserId } }
    expect((await callPatch(empId, { managerId: mgrAEmpId })).status).toBe(403)

    currentSession = { user: { id: caAId } }
    expect((await callPatch(empId, { managerId: mgrAEmpId })).status).toBe(200)
    const updated = await db.employee.findUnique({ where: { id: empId }, select: { managerId: true } })
    expect(updated?.managerId).toBe(mgrAEmpId)

    expect((await callPatch(empId, { managerId: null })).status).toBe(200)
    const cleared = await db.employee.findUnique({ where: { id: empId }, select: { managerId: true } })
    expect(cleared?.managerId).toBeNull()
  })

  it('redacts baseSalary and out-of-scope assignments on GET /api/employees', async () => {
    await db.employee.update({ where: { id: sharedEmpId }, data: { baseSalary: 88888 } })

    currentSession = { user: { id: empUserId } }
    const empRes = await employeeGET(new Request('http://localhost/api/employees'))
    expect(empRes.status).toBe(200)
    const empJson = (await empRes.json()) as { data: Array<Record<string, unknown>> }
    expect(empJson.data).toEqual([])
    expect(JSON.stringify(empJson)).not.toContain('88888')

    currentSession = { user: { id: caAId } }
    const caRes = await employeeGET(new Request('http://localhost/api/employees'))
    expect(caRes.status).toBe(200)
    const caJson = (await caRes.json()) as {
      data: Array<{ id: string; baseSalary?: number; assignments: Array<{ companyId: string }> }>
    }
    const sharedForCa = caJson.data.find((e) => e.id === sharedEmpId)
    expect(sharedForCa).toBeDefined()
    expect(sharedForCa?.assignments.map((a) => a.companyId)).toEqual([compAId])
    expect(sharedForCa?.baseSalary).toBe(88888)

    currentSession = { user: { id: superId } }
    const suRes = await employeeGET(new Request('http://localhost/api/employees'))
    expect(suRes.status).toBe(200)
    const suJson = (await suRes.json()) as {
      data: Array<{ id: string; baseSalary?: number; assignments: Array<{ companyId: string }> }>
    }
    const sharedForSu = suJson.data.find((e) => e.id === sharedEmpId)
    expect(sharedForSu?.assignments.map((a) => a.companyId).sort()).toEqual([compAId, compBId].sort())
    expect(sharedForSu?.baseSalary).toBe(88888)
  })
})
