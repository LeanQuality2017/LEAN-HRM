import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { Prisma, PrismaClient } from '@prisma/client'

const authState = vi.hoisted(() => ({
  current: {
    userId: '',
    role: 'SUPER_ADMIN',
    employeeId: null as string | null,
    email: 'opt1e-admin@unihr.test',
    name: 'OPT1E Admin',
  },
}))

vi.mock('@/lib/api-auth', async () => {
  const actual = await vi.importActual<typeof import('@/lib/api-auth')>('@/lib/api-auth')
  return {
    ...actual,
    requireAuth: async (allowedRoles?: string[]) => {
      if (allowedRoles && !allowedRoles.includes(authState.current.role)) {
        throw new actual.ApiError(403, 'Forbidden')
      }
      return authState.current
    },
  }
})

import {
  POST as createEmployeeLegacy,
  PATCH as patchEmployeeLegacy,
} from '@/app/api/employees/route'
import { PATCH as patchEmployment } from '@/app/api/employees/[id]/employment/route'

const dbUrl = process.env.TEST_DATABASE_URL?.trim() || ''
const hasIsolatedTestDb =
  dbUrl.includes('127.0.0.1:5433/unihr_test') || dbUrl.includes('localhost:5433/unihr_test')

function futureIso(daysAhead: number): string {
  const d = new Date(Date.now() + daysAhead * 24 * 60 * 60 * 1000)
  return d.toISOString().slice(0, 10)
}

describe.skipIf(!hasIsolatedTestDb)('OPT-01E Employee PATCH architecture characterization (unihr_test)', () => {
  const prisma = new PrismaClient({ datasources: { db: { url: dbUrl } } })
  const suffix = `opt1e_${Date.now().toString().slice(-6)}`

  const createdUserIds: string[] = []
  const createdEmployeeIds: string[] = []
  const createdCompanyIds: string[] = []
  const createdShiftIds: string[] = []

  let companyAId = ''
  let companyBId = ''
  let companyCId = ''
  let saUserId = ''
  let saEmpId = ''
  let caAUserId = ''
  let hrAUserId = ''
  let sharedEmpUserId = ''
  let sharedEmpId = ''
  let mgrAId = ''
  let shiftA1Id = ''
  let shiftA2Id = ''

  const makeReq = (url: string, method: string, body?: unknown) =>
    new Request(url, {
      method,
      headers: { 'Content-Type': 'application/json' },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    })

  const makeRawReq = (url: string, method: string, rawBody: string) =>
    new Request(url, {
      method,
      headers: { 'Content-Type': 'application/json' },
      body: rawBody,
    })

  const cleanupTestData = async () => {
    await prisma.notification.deleteMany({ where: { userId: { in: createdUserIds } } })
    await prisma.auditLog.deleteMany({ where: { userId: { in: createdUserIds } } })
    await prisma.employmentChangeRecord.deleteMany({
      where: {
        OR: [
          { employeeId: { in: createdEmployeeIds } },
          { actorUserId: { in: createdUserIds } },
        ],
      },
    })
    await prisma.employeeShiftAssignment.deleteMany({ where: { employeeId: { in: createdEmployeeIds } } })
    await prisma.employeeCompanyAssignment.deleteMany({
      where: {
        OR: [
          { employeeId: { in: createdEmployeeIds } },
          { companyId: { in: createdCompanyIds } },
        ],
      },
    })
    await prisma.employee.updateMany({
      where: {
        OR: [
          { id: { in: createdEmployeeIds } },
          { managerId: { in: createdEmployeeIds } },
        ],
      },
      data: { managerId: null },
    })
    await prisma.employee.deleteMany({ where: { id: { in: createdEmployeeIds } } })
    await prisma.userCompanyScope.deleteMany({
      where: {
        OR: [
          { userId: { in: createdUserIds } },
          { companyId: { in: createdCompanyIds } },
        ],
      },
    })
    await prisma.user.deleteMany({ where: { id: { in: createdUserIds } } })
    await prisma.shift.deleteMany({
      where: {
        OR: [
          { id: { in: createdShiftIds } },
          { companyId: { in: createdCompanyIds } },
        ],
      },
    })
    await prisma.company.deleteMany({ where: { id: { in: createdCompanyIds } } })
  }

  beforeAll(async () => {
    try {
    const [coA, coB, coC] = await Promise.all([
      prisma.company.create({
        data: { name: `OPT1E Co A ${suffix}`, code: `O1EA_${suffix}`.slice(0, 20), type: 'NORMAL', isActive: true },
      }),
      prisma.company.create({
        data: { name: `OPT1E Co B ${suffix}`, code: `O1EB_${suffix}`.slice(0, 20), type: 'NORMAL', isActive: true },
      }),
      prisma.company.create({
        data: { name: `OPT1E Co C ${suffix}`, code: `O1EC_${suffix}`.slice(0, 20), type: 'NORMAL', isActive: true },
      }),
    ])
    companyAId = coA.id
    companyBId = coB.id
    companyCId = coC.id
    createdCompanyIds.push(coA.id, coB.id, coC.id)

    const [saUser, caAUser, hrAUser, sharedUser, mgrUser] = await Promise.all([
      prisma.user.create({
        data: {
          email: `sa_${suffix}@test.local`,
          name: 'SA OPT1E',
          passwordHash: 'hashed-pw',
          role: 'SUPER_ADMIN',
          isActive: true,
        },
      }),
      prisma.user.create({
        data: {
          email: `ca_a_${suffix}@test.local`,
          name: 'CA A OPT1E',
          passwordHash: 'hashed-pw',
          role: 'COMPANY_ADMIN',
          isActive: true,
        },
      }),
      prisma.user.create({
        data: {
          email: `hr_a_${suffix}@test.local`,
          name: 'HR A OPT1E',
          passwordHash: 'hashed-pw',
          role: 'HR',
          isActive: true,
        },
      }),
      prisma.user.create({
        data: {
          email: `shared_${suffix}@test.local`,
          name: 'Shared Emp OPT1E',
          passwordHash: '',
          role: 'EMPLOYEE',
          isActive: false,
        },
      }),
      prisma.user.create({
        data: {
          email: `mgr_a_${suffix}@test.local`,
          name: 'Mgr A OPT1E',
          passwordHash: 'hashed-pw',
          role: 'EMPLOYEE',
          isActive: true,
        },
      }),
    ])
    saUserId = saUser.id
    caAUserId = caAUser.id
    hrAUserId = hrAUser.id
    sharedEmpUserId = sharedUser.id
    createdUserIds.push(saUser.id, caAUser.id, hrAUser.id, sharedUser.id, mgrUser.id)

    await prisma.userCompanyScope.createMany({
      data: [
        { userId: caAUser.id, companyId: companyAId },
        { userId: caAUser.id, companyId: companyCId },
        { userId: hrAUser.id, companyId: companyAId },
      ],
    })

    const [saEmp, sharedEmp, mgrEmp] = await Promise.all([
      prisma.employee.create({
        data: {
          userId: saUser.id,
          employeeCode: `O1ESA_${suffix}`.slice(0, 20),
          designation: 'Owner',
          baseSalary: new Prisma.Decimal('100000.00'),
          joinedAt: new Date('2025-01-01T00:00:00Z'),
        },
      }),
      prisma.employee.create({
        data: {
          userId: sharedUser.id,
          employeeCode: `O1ESH_${suffix}`.slice(0, 20),
          designation: 'Engineer',
          baseSalary: new Prisma.Decimal('40000.00'),
          joinedAt: new Date('2025-02-01T00:00:00Z'),
          groupJoinedAt: new Date('2025-02-01T00:00:00Z'),
        },
      }),
      prisma.employee.create({
        data: {
          userId: mgrUser.id,
          employeeCode: `O1EMG_${suffix}`.slice(0, 20),
          designation: 'Lead',
          baseSalary: new Prisma.Decimal('60000.00'),
          joinedAt: new Date('2025-01-01T00:00:00Z'),
        },
      }),
    ])
    saEmpId = saEmp.id
    sharedEmpId = sharedEmp.id
    mgrAId = mgrEmp.id
    createdEmployeeIds.push(saEmp.id, sharedEmp.id, mgrEmp.id)

    await prisma.employeeCompanyAssignment.createMany({
      data: [
        { employeeId: saEmp.id, companyId: companyAId, isPrimary: true, isActive: true, designation: 'Owner' },
        {
          employeeId: sharedEmp.id,
          companyId: companyAId,
          isPrimary: true,
          isActive: true,
          designation: 'Engineer',
          joinedAt: new Date('2025-02-01T00:00:00Z'),
        },
        {
          employeeId: sharedEmp.id,
          companyId: companyBId,
          isPrimary: false,
          isActive: true,
          designation: 'Consultant',
          joinedAt: new Date('2025-03-01T00:00:00Z'),
        },
        { employeeId: mgrEmp.id, companyId: companyAId, isPrimary: true, isActive: true, designation: 'Lead' },
      ],
    })

    const [s1, s2] = await Promise.all([
      prisma.shift.create({
        data: { companyId: companyAId, name: `Day ${suffix}`, startTime: '09:00', endTime: '18:00' },
      }),
      prisma.shift.create({
        data: { companyId: companyAId, name: `Late ${suffix}`, startTime: '11:00', endTime: '20:00' },
      }),
    ])
    shiftA1Id = s1.id
    shiftA2Id = s2.id
    createdShiftIds.push(s1.id, s2.id)

    await prisma.employeeShiftAssignment.create({
      data: {
        employeeId: sharedEmpId,
        shiftId: shiftA1Id,
        effectiveFrom: new Date('2025-02-01T00:00:00Z'),
        effectiveTo: null,
      },
    })
    } catch (err) {
      await cleanupTestData()
      throw err
    }
  })

  afterAll(async () => {
    try {
      await cleanupTestData()
    } finally {
      await prisma.$disconnect()
    }
  }, 30_000)

  it('legacy PATCH /api/employees enforces identity, salary, partial-scope, and role/scope invariants', async () => {
    // 1. name/phone blocked even for SUPER_ADMIN
    authState.current = { userId: saUserId, role: 'SUPER_ADMIN', employeeId: saEmpId, email: 'sa@test.local', name: 'SA' }
    const nameRes = await patchEmployeeLegacy(
      makeReq(`http://localhost/api/employees?id=${sharedEmpId}`, 'PATCH', { name: 'Changed Name' })
    )
    expect(nameRes.status).toBe(403)

    // 2. SUPER_ADMIN self-baseSalary blocked
    const selfSalaryRes = await patchEmployeeLegacy(
      makeReq(`http://localhost/api/employees?id=${saEmpId}`, 'PATCH', { baseSalary: 120000 })
    )
    expect(selfSalaryRes.status).toBe(403)

    // 3. HR cannot modify baseSalary
    authState.current = { userId: hrAUserId, role: 'HR', employeeId: null, email: 'hr@test.local', name: 'HR' }
    const hrSalaryRes = await patchEmployeeLegacy(
      makeReq(`http://localhost/api/employees?id=${sharedEmpId}`, 'PATCH', { baseSalary: 50000 })
    )
    expect(hrSalaryRes.status).toBe(403)

    // 4. Partial-scope COMPANY_ADMIN (scopes: A, C; employee in A, B) blocked on global fields
    authState.current = { userId: caAUserId, role: 'COMPANY_ADMIN', employeeId: null, email: 'ca@test.local', name: 'CA' }
    const partialGlobalRes = await patchEmployeeLegacy(
      makeReq(`http://localhost/api/employees?id=${sharedEmpId}`, 'PATCH', { baseSalary: 55000 })
    )
    expect(partialGlobalRes.status).toBe(403)

    // 5. Partial-scope COMPANY_ADMIN CAN add in-scope companyC while preserving out-of-scope companyB
    const partialScopeAssignRes = await patchEmployeeLegacy(
      makeReq(`http://localhost/api/employees?id=${sharedEmpId}`, 'PATCH', { companyIds: [companyAId, companyCId] })
    )
    expect(partialScopeAssignRes.status).toBe(200)
    const activeAssignments = await prisma.employeeCompanyAssignment.findMany({
      where: { employeeId: sharedEmpId, isActive: true },
      select: { companyId: true },
    })
    expect(activeAssignments.map((a) => a.companyId).sort()).toEqual([companyAId, companyBId, companyCId].sort())

    // Remove companyC again
    const partialRemoveRes = await patchEmployeeLegacy(
      makeReq(`http://localhost/api/employees?id=${sharedEmpId}`, 'PATCH', { companyIds: [companyAId] })
    )
    expect(partialRemoveRes.status).toBe(200)
    const afterRemove = await prisma.employeeCompanyAssignment.findMany({
      where: { employeeId: sharedEmpId, isActive: true },
      select: { companyId: true },
    })
    expect(afterRemove.map((a) => a.companyId).sort()).toEqual([companyAId, companyBId].sort())

    // 6. SUPER_ADMIN: isActive: true rejected with 409 when unprovisioned
    authState.current = { userId: saUserId, role: 'SUPER_ADMIN', employeeId: saEmpId, email: 'sa@test.local', name: 'SA' }
    const activateUnprovisioned = await patchEmployeeLegacy(
      makeReq(`http://localhost/api/employees?id=${sharedEmpId}`, 'PATCH', { isActive: true })
    )
    expect(activateUnprovisioned.status).toBe(409)

    // 7. SUPER_ADMIN: ordinary employee cannot be converted to SUPER_ADMIN
    const promoteSaRes = await patchEmployeeLegacy(
      makeReq(`http://localhost/api/employees?id=${sharedEmpId}`, 'PATCH', { role: 'SUPER_ADMIN' })
    )
    expect(promoteSaRes.status).toBe(403)

    // 8. SUPER_ADMIN: role promotion syncs UserCompanyScope; demotion revokes all scopes
    const promoteHrRes = await patchEmployeeLegacy(
      makeReq(`http://localhost/api/employees?id=${sharedEmpId}`, 'PATCH', {
        role: 'HR',
        administeredCompanyIds: [companyAId],
      })
    )
    expect(promoteHrRes.status).toBe(200)
    const scopesAfterPromote = await prisma.userCompanyScope.findMany({ where: { userId: sharedEmpUserId } })
    expect(scopesAfterPromote.map((s) => s.companyId)).toEqual([companyAId])

    const demoteRes = await patchEmployeeLegacy(
      makeReq(`http://localhost/api/employees?id=${sharedEmpId}`, 'PATCH', { role: 'EMPLOYEE' })
    )
    expect(demoteRes.status).toBe(200)
    const scopesAfterDemote = await prisma.userCompanyScope.findMany({ where: { userId: sharedEmpUserId } })
    expect(scopesAfterDemote).toHaveLength(0)

    // 9. SUPER_ADMIN: baseSalary update writes Decimal + audit
    const salaryRes = await patchEmployeeLegacy(
      makeReq(`http://localhost/api/employees?id=${sharedEmpId}`, 'PATCH', { baseSalary: 45000 })
    )
    expect(salaryRes.status).toBe(200)
    const updatedEmp = await prisma.employee.findUnique({ where: { id: sharedEmpId }, select: { baseSalary: true } })
    expect(updatedEmp?.baseSalary.toString()).toBe('45000')
  })

  it('legacy PATCH /api/employees defers future-dated manager/designation changes without mutating live state', async () => {
    authState.current = { userId: saUserId, role: 'SUPER_ADMIN', employeeId: saEmpId, email: 'sa@test.local', name: 'SA' }
    const eff = futureIso(10)
    const res = await patchEmployeeLegacy(
      makeReq(`http://localhost/api/employees?id=${sharedEmpId}`, 'PATCH', {
        managerId: mgrAId,
        designation: 'Senior Engineer',
        effectiveDate: eff,
        reason: 'Scheduled promotion and manager change',
      })
    )
    expect(res.status).toBe(200)

    const empAfter = await prisma.employee.findUnique({
      where: { id: sharedEmpId },
      select: { managerId: true, designation: true },
    })
    expect(empAfter?.managerId).toBeNull()
    expect(empAfter?.designation).toBe('Engineer')

    const scheduledRecs = await prisma.employmentChangeRecord.findMany({
      where: { employeeId: sharedEmpId, appliedAt: null },
      select: { changeType: true },
    })
    expect(scheduledRecs.map((r) => r.changeType).sort()).toEqual(['DESIGNATION_CHANGE', 'MANAGER_CHANGE'])
  })

  it('PATCH /api/employees/[id]/employment enforces self-edit, partial-scope groupJoinedAt, no-op 400, and shift scheduling', async () => {
    // 1. Self-edit blocked even for SUPER_ADMIN
    authState.current = { userId: saUserId, role: 'SUPER_ADMIN', employeeId: saEmpId, email: 'sa@test.local', name: 'SA' }
    const selfRes = await patchEmployment(
      makeReq(`http://localhost/api/employees/${saEmpId}/employment`, 'PATCH', {
        companyId: companyAId,
        workMode: 'WORK_FROM_HOME',
        effectiveDate: '2025-05-01',
        reason: 'Self edit attempt test',
      }),
      { params: Promise.resolve({ id: saEmpId }) }
    )
    expect(selfRes.status).toBe(403)

    // 2. Partial-scope COMPANY_ADMIN blocked from editing groupJoinedAt on shared employee
    authState.current = { userId: caAUserId, role: 'COMPANY_ADMIN', employeeId: null, email: 'ca@test.local', name: 'CA' }
    const partialGroupJoinRes = await patchEmployment(
      makeReq(`http://localhost/api/employees/${sharedEmpId}/employment`, 'PATCH', {
        companyId: companyAId,
        groupJoinedAt: '2025-01-15',
        effectiveDate: '2025-05-01',
        reason: 'Partial scope group join edit',
      }),
      { params: Promise.resolve({ id: sharedEmpId }) }
    )
    expect(partialGroupJoinRes.status).toBe(403)

    // 3. No-op returns 400
    authState.current = { userId: saUserId, role: 'SUPER_ADMIN', employeeId: saEmpId, email: 'sa@test.local', name: 'SA' }
    const noopRes = await patchEmployment(
      makeReq(`http://localhost/api/employees/${sharedEmpId}/employment`, 'PATCH', {
        companyId: companyAId,
        effectiveDate: '2025-05-01',
        reason: 'No changes provided here',
      }),
      { params: Promise.resolve({ id: sharedEmpId }) }
    )
    expect(noopRes.status).toBe(400)

    // 4. Future-dated SHIFT_CHANGE defers EmployeeShiftAssignment mutation
    const futureEff = futureIso(7)
    const futureShiftRes = await patchEmployment(
      makeReq(`http://localhost/api/employees/${sharedEmpId}/employment`, 'PATCH', {
        companyId: companyAId,
        shiftId: shiftA2Id,
        effectiveDate: futureEff,
        reason: 'Scheduled shift rotation',
      }),
      { params: Promise.resolve({ id: sharedEmpId }) }
    )
    expect(futureShiftRes.status).toBe(200)
    const futureShiftJson = await futureShiftRes.json()
    expect(futureShiftJson.data.scheduled).toBe(true)

    const openShiftsAfterFuture = await prisma.employeeShiftAssignment.findMany({
      where: { employeeId: sharedEmpId, effectiveTo: null },
      select: { shiftId: true },
    })
    expect(openShiftsAfterFuture.map((s) => s.shiftId)).toEqual([shiftA1Id])

    // 5. Immediate SHIFT_CHANGE closes prior open shift and opens new shift
    const immShiftRes = await patchEmployment(
      makeReq(`http://localhost/api/employees/${sharedEmpId}/employment`, 'PATCH', {
        companyId: companyAId,
        shiftId: shiftA2Id,
        effectiveDate: '2025-05-01',
        reason: 'Immediate shift rotation',
      }),
      { params: Promise.resolve({ id: sharedEmpId }) }
    )
    expect(immShiftRes.status).toBe(200)
    const immShiftJson = await immShiftRes.json()
    expect(immShiftJson.data.scheduled).toBe(false)

    const openShiftsAfterImm = await prisma.employeeShiftAssignment.findMany({
      where: { employeeId: sharedEmpId, effectiveTo: null },
      select: { shiftId: true },
    })
    expect(openShiftsAfterImm.map((s) => s.shiftId)).toEqual([shiftA2Id])
  })

  it('returns 400 Invalid JSON body on malformed JSON payloads', async () => {
    authState.current = { userId: saUserId, role: 'SUPER_ADMIN', employeeId: saEmpId, email: 'sa@test.local', name: 'SA' }

    const postRes = await createEmployeeLegacy(
      makeRawReq('http://localhost/api/employees', 'POST', '{bad-json')
    )
    expect(postRes.status).toBe(400)
    expect(await postRes.json()).toEqual({ error: 'Invalid JSON body' })

    const patchLegacyRes = await patchEmployeeLegacy(
      makeRawReq(`http://localhost/api/employees?id=${sharedEmpId}`, 'PATCH', '{bad-json')
    )
    expect(patchLegacyRes.status).toBe(400)
    expect(await patchLegacyRes.json()).toEqual({ error: 'Invalid JSON body' })

    const patchEmpRes = await patchEmployment(
      makeRawReq(`http://localhost/api/employees/${sharedEmpId}/employment`, 'PATCH', '{bad-json'),
      { params: Promise.resolve({ id: sharedEmpId }) }
    )
    expect(patchEmpRes.status).toBe(400)
    expect(await patchEmpRes.json()).toEqual({ error: 'Invalid JSON body' })
  })
})
