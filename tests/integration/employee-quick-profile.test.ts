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

const FORBIDDEN_KEYS = new Set([
  'role',
  'isActive',
  'loginProvisioned',
  'passwordHash',
  'baseSalary',
  'salary',
  'statutoryProfile',
  'aadhaar',
  'aadhaarNumber',
  'aadhaarLast4',
  'bankAccount',
  'bankAccountNo',
  'bankName',
  'ifsc',
  'ifscCode',
  'pan',
  'panNumber',
  'uan',
  'esic',
  'medical',
  'documents',
])

function collectKeys(obj: unknown, out: string[] = []): string[] {
  if (!obj || typeof obj !== 'object') return out
  if (Array.isArray(obj)) {
    for (const item of obj) collectKeys(item, out)
    return out
  }
  for (const [k, v] of Object.entries(obj)) {
    out.push(k)
    collectKeys(v, out)
  }
  return out
}

describe('Employee Quick Profile Integration Tests (unihr_test)', () => {
  const suffix = Date.now().toString().slice(-6)
  const compAId = `qp_comp_a_${suffix}`
  const compBId = `qp_comp_b_${suffix}`

  const superAdminUserId = `qp_sa_${suffix}`
  const hrAUserId = `qp_hr_a_${suffix}`
  const caAUserId = `qp_ca_a_${suffix}`
  const hrEmptyUserId = `qp_hr_e_${suffix}`
  const caEmptyUserId = `qp_ca_e_${suffix}`
  const inactiveHrUserId = `qp_hr_in_${suffix}`
  const mgrUserId = `qp_mgr_u_${suffix}`
  const sharedUserId = `qp_sh_u_${suffix}`
  const bOnlyUserId = `qp_bo_u_${suffix}`
  const studentUserId = `qp_stu_u_${suffix}`

  const mgrEmpId = `qp_mgr_e_${suffix}`
  const sharedEmpId = `qp_sh_e_${suffix}`
  const bOnlyEmpId = `qp_bo_e_${suffix}`

  const callQuickProfile = (employeeId: string) =>
    quickProfileGET(new Request(`http://localhost/api/employees/${employeeId}/quick-profile`), {
      params: Promise.resolve({ id: employeeId }),
    })

  beforeAll(async () => {
    const rows = (await db.$queryRawUnsafe(
      'SELECT current_database() AS db, current_user AS usr'
    )) as Array<{ db: string; usr: string }>
    expect(rows[0].db).toBe('unihr_test')
    expect(rows[0].usr).toBe('unihr_tester')

    await db.company.createMany({
      data: [
        { id: compAId, name: `QP Co A ${suffix}`, code: `QPA_${suffix}`, type: 'NORMAL', isActive: true },
        { id: compBId, name: `QP Co B ${suffix}`, code: `QPB_${suffix}`, type: 'NORMAL', isActive: true },
      ],
    })

    await db.user.createMany({
      data: [
        { id: superAdminUserId, email: `sa_${suffix}@qp.test`, name: 'QP Super Admin', role: 'SUPER_ADMIN', passwordHash: 'secret_hash', isActive: true },
        { id: hrAUserId, email: `hra_${suffix}@qp.test`, name: 'QP HR A', role: 'HR', passwordHash: 'secret_hash', isActive: true },
        { id: caAUserId, email: `caa_${suffix}@qp.test`, name: 'QP CA A', role: 'COMPANY_ADMIN', passwordHash: 'secret_hash', isActive: true },
        { id: hrEmptyUserId, email: `hre_${suffix}@qp.test`, name: 'QP HR Empty', role: 'HR', passwordHash: 'secret_hash', isActive: true },
        { id: caEmptyUserId, email: `cae_${suffix}@qp.test`, name: 'QP CA Empty', role: 'COMPANY_ADMIN', passwordHash: 'secret_hash', isActive: true },
        { id: inactiveHrUserId, email: `hrin_${suffix}@qp.test`, name: 'QP HR Inactive', role: 'HR', passwordHash: 'secret_hash', isActive: false },
        { id: mgrUserId, email: `mgr_${suffix}@qp.test`, name: 'QP Manager', role: 'MANAGER', passwordHash: 'secret_hash', isActive: true },
        { id: sharedUserId, email: `shared_${suffix}@qp.test`, name: 'QP Shared Emp', phone: '9990001111', role: 'EMPLOYEE', passwordHash: 'secret_hash', isActive: true },
        { id: bOnlyUserId, email: `bonly_${suffix}@qp.test`, name: 'QP B Only Emp', role: 'EMPLOYEE', passwordHash: 'secret_hash', isActive: true },
        { id: studentUserId, email: `stu_${suffix}@qp.test`, name: 'QP Student', role: 'STUDENT', passwordHash: 'secret_hash', isActive: true },
      ],
    })

    await db.userCompanyScope.createMany({
      data: [
        { userId: hrAUserId, companyId: compAId },
        { userId: caAUserId, companyId: compAId },
        { userId: inactiveHrUserId, companyId: compAId },
      ],
    })

    await db.employee.create({
      data: {
        id: mgrEmpId,
        userId: mgrUserId,
        employeeCode: `QP-MGR-${suffix}`,
        designation: 'Engineering Manager',
        joinedAt: new Date('2024-01-10T00:00:00.000Z'),
        status: 'ACTIVE',
      },
    })

    await db.employee.createMany({
      data: [
        {
          id: sharedEmpId,
          userId: sharedUserId,
          employeeCode: `QP-SH-${suffix}`,
          designation: 'Senior Engineer',
          joinedAt: new Date('2024-06-01T00:00:00.000Z'),
          exitDate: new Date('2026-03-31T00:00:00.000Z'),
          status: 'ACTIVE',
          baseSalary: 95000,
          managerId: mgrEmpId,
        },
        {
          id: bOnlyEmpId,
          userId: bOnlyUserId,
          employeeCode: `QP-BO-${suffix}`,
          designation: 'Analyst',
          joinedAt: new Date('2025-02-01T00:00:00.000Z'),
          status: 'ACTIVE',
          baseSalary: 50000,
        },
      ],
    })

    await db.employeeCompanyAssignment.createMany({
      data: [
        { employeeId: mgrEmpId, companyId: compAId, isPrimary: true },
        { employeeId: sharedEmpId, companyId: compAId, isPrimary: true, designation: 'Lead Co A' },
        { employeeId: sharedEmpId, companyId: compBId, isPrimary: false, designation: 'Consultant Co B' },
        { employeeId: bOnlyEmpId, companyId: compBId, isPrimary: true },
      ],
    })

    await db.statutoryProfile.create({
      data: {
        employeeId: sharedEmpId,
        pfApplicable: true,
        esiApplicable: true,
        ptState: 'TN',
        tdsRegime: 'NEW',
        declarations: JSON.stringify({ pan: 'ABCDE1234F', bankAccountNo: '999988887777' }),
      },
    })
  })

  afterAll(async () => {
    await db.statutoryProfile.deleteMany({ where: { employeeId: { in: [sharedEmpId, bOnlyEmpId, mgrEmpId] } } })
    await db.employeeCompanyAssignment.deleteMany({ where: { companyId: { in: [compAId, compBId] } } })
    await db.userCompanyScope.deleteMany({ where: { companyId: { in: [compAId, compBId] } } })
    await db.employee.deleteMany({ where: { id: { in: [sharedEmpId, bOnlyEmpId, mgrEmpId] } } })
    await db.user.deleteMany({
      where: {
        id: {
          in: [
            superAdminUserId,
            hrAUserId,
            caAUserId,
            hrEmptyUserId,
            caEmptyUserId,
            inactiveHrUserId,
            mgrUserId,
            sharedUserId,
            bOnlyUserId,
            studentUserId,
          ],
        },
      },
    })
    await db.company.deleteMany({ where: { id: { in: [compAId, compBId] } } })
    await db.$disconnect()
  })

  it('rejects unauthenticated and deactivated callers with 401', async () => {
    currentSession = null
    const resUnauth = await callQuickProfile(sharedEmpId)
    expect(resUnauth.status).toBe(401)

    currentSession = { user: { id: inactiveHrUserId } }
    const resInactive = await callQuickProfile(sharedEmpId)
    expect(resInactive.status).toBe(401)
  })

  it('denies MANAGER, EMPLOYEE (even for self), and STUDENT with 403', async () => {
    currentSession = { user: { id: mgrUserId } }
    expect((await callQuickProfile(sharedEmpId)).status).toBe(403)
    expect((await callQuickProfile(mgrEmpId)).status).toBe(403)

    currentSession = { user: { id: sharedUserId } }
    expect((await callQuickProfile(sharedEmpId)).status).toBe(403)

    currentSession = { user: { id: studentUserId } }
    expect((await callQuickProfile(sharedEmpId)).status).toBe(403)
  })

  it('denies HR and COMPANY_ADMIN with empty UserCompanyScope with 403', async () => {
    currentSession = { user: { id: hrEmptyUserId } }
    expect((await callQuickProfile(sharedEmpId)).status).toBe(403)

    currentSession = { user: { id: caEmptyUserId } }
    expect((await callQuickProfile(sharedEmpId)).status).toBe(403)
  })

  it('enforces cross-company isolation for HR and COMPANY_ADMIN', async () => {
    currentSession = { user: { id: hrAUserId } }
    expect((await callQuickProfile(bOnlyEmpId)).status).toBe(403)

    currentSession = { user: { id: caAUserId } }
    expect((await callQuickProfile(bOnlyEmpId)).status).toBe(403)
  })

  it('allows scoped HR and COMPANY_ADMIN and filters out other-company assignments', async () => {
    for (const userId of [hrAUserId, caAUserId]) {
      currentSession = { user: { id: userId } }
      const res = await callQuickProfile(sharedEmpId)
      expect(res.status).toBe(200)
      const json = (await res.json()) as {
        ok: boolean
        data: {
          employeeCode: string
          name: string
          email: string
          phone: string | null
          designation: string
          status: string
          joinedAt: string
          exitDate: string | null
          manager: { employeeCode: string; name: string } | null
          assignments: Array<{ companyId: string; company: { code: string } }>
        }
      }

      expect(json.ok).toBe(true)
      expect(json.data.employeeCode).toBe(`QP-SH-${suffix}`)
      expect(json.data.name).toBe('QP Shared Emp')
      expect(json.data.manager).toEqual({
        employeeCode: `QP-MGR-${suffix}`,
        name: 'QP Manager',
      })
      expect(json.data.assignments).toHaveLength(1)
      expect(json.data.assignments[0].companyId).toBe(compAId)

      const keys = collectKeys(json.data)
      for (const k of keys) {
        expect(FORBIDDEN_KEYS.has(k)).toBe(false)
      }
      const serialized = JSON.stringify(json)
      expect(serialized).not.toContain('ABCDE1234F')
      expect(serialized).not.toContain('999988887777')
      expect(serialized).not.toContain('secret_hash')
    }
  })

  it('allows SUPER_ADMIN across all companies and still redacts sensitive fields', async () => {
    currentSession = { user: { id: superAdminUserId } }
    const res = await callQuickProfile(sharedEmpId)
    expect(res.status).toBe(200)
    const json = (await res.json()) as {
      ok: boolean
      data: {
        assignments: Array<{ companyId: string }>
      }
    }
    expect(json.ok).toBe(true)
    expect(json.data.assignments.map((a) => a.companyId).sort()).toEqual([compAId, compBId].sort())

    const keys = collectKeys(json.data)
    for (const k of keys) {
      expect(FORBIDDEN_KEYS.has(k)).toBe(false)
    }
  })

  it('returns 404 for unknown employee id when caller has non-empty scope', async () => {
    currentSession = { user: { id: superAdminUserId } }
    expect((await callQuickProfile(`missing_${suffix}`)).status).toBe(404)

    currentSession = { user: { id: hrAUserId } }
    expect((await callQuickProfile(`missing_${suffix}`)).status).toBe(404)
  })
})
