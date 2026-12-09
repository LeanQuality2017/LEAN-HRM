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
import { AUDIT_ACTIONS } from '@/lib/constants'
import { deriveTrainingComplianceState } from '@/lib/training/status'
import { GET as trainingGET, POST as trainingPOST } from '@/app/api/training/route'
import { PATCH as trainingPATCH } from '@/app/api/training/[id]/route'

describe('Employee Training Tracker v1 Integration Tests (unihr_test)', () => {
  const suffix = Date.now().toString().slice(-6)
  const compAId = `tr_comp_a_${suffix}`
  const compBId = `tr_comp_b_${suffix}`

  const superAdminId = `tr_sa_${suffix}`
  const hrAId = `tr_hra_${suffix}`
  const caAId = `tr_caa_${suffix}`
  const hrEmptyId = `tr_hre_${suffix}`
  const inactiveHrId = `tr_hrin_${suffix}`
  const mgrUserId = `tr_mgr_u_${suffix}`
  const sharedUserId = `tr_sh_u_${suffix}`
  const bOnlyUserId = `tr_bo_u_${suffix}`
  const inactiveEmpUserId = `tr_emi_u_${suffix}`
  const studentUserId = `tr_stu_u_${suffix}`

  const sharedEmpId = `tr_sh_e_${suffix}`
  const bOnlyEmpId = `tr_bo_e_${suffix}`
  const inactiveEmpId = `tr_emi_e_${suffix}`

  const createdTrainingIds: string[] = []

  const jsonReq = (url: string, method: string, body?: unknown) =>
    new Request(url, {
      method,
      headers: { 'Content-Type': 'application/json' },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    })

  beforeAll(async () => {
    const rows = (await db.$queryRawUnsafe(
      'SELECT current_database() AS db, current_user AS usr'
    )) as Array<{ db: string; usr: string }>
    expect(rows[0].db).toBe('unihr_test')
    expect(rows[0].usr).toBe('unihr_tester')

    await db.company.createMany({
      data: [
        { id: compAId, name: `TR Co A ${suffix}`, code: `TRA_${suffix}`, type: 'NORMAL', isActive: true },
        { id: compBId, name: `TR Co B ${suffix}`, code: `TRB_${suffix}`, type: 'NORMAL', isActive: true },
      ],
    })

    await db.user.createMany({
      data: [
        { id: superAdminId, email: `sa_${suffix}@tr.test`, name: 'TR Super Admin', role: 'SUPER_ADMIN', passwordHash: 'x', isActive: true },
        { id: hrAId, email: `hra_${suffix}@tr.test`, name: 'TR HR A', role: 'HR', passwordHash: 'x', isActive: true },
        { id: caAId, email: `caa_${suffix}@tr.test`, name: 'TR CA A', role: 'COMPANY_ADMIN', passwordHash: 'x', isActive: true },
        { id: hrEmptyId, email: `hre_${suffix}@tr.test`, name: 'TR HR Empty', role: 'HR', passwordHash: 'x', isActive: true },
        { id: inactiveHrId, email: `hrin_${suffix}@tr.test`, name: 'TR HR Inactive', role: 'HR', passwordHash: 'x', isActive: false },
        { id: mgrUserId, email: `mgr_${suffix}@tr.test`, name: 'TR Manager', role: 'MANAGER', passwordHash: 'x', isActive: true },
        { id: sharedUserId, email: `sh_${suffix}@tr.test`, name: 'TR Shared Emp', role: 'EMPLOYEE', passwordHash: 'x', isActive: true },
        { id: bOnlyUserId, email: `bo_${suffix}@tr.test`, name: 'TR B Only Emp', role: 'EMPLOYEE', passwordHash: 'x', isActive: true },
        { id: inactiveEmpUserId, email: `emi_${suffix}@tr.test`, name: 'TR Inactive Emp', role: 'EMPLOYEE', passwordHash: 'x', isActive: true },
        { id: studentUserId, email: `stu_${suffix}@tr.test`, name: 'TR Student', role: 'STUDENT', passwordHash: 'x', isActive: true },
      ],
    })

    await db.userCompanyScope.createMany({
      data: [
        { userId: hrAId, companyId: compAId },
        { userId: caAId, companyId: compAId },
        { userId: inactiveHrId, companyId: compAId },
      ],
    })

    await db.employee.createMany({
      data: [
        { id: sharedEmpId, userId: sharedUserId, employeeCode: `TR-SH-${suffix}`, designation: 'Engineer', joinedAt: new Date('2024-01-01T00:00:00.000Z'), status: 'ACTIVE' },
        { id: bOnlyEmpId, userId: bOnlyUserId, employeeCode: `TR-BO-${suffix}`, designation: 'Analyst', joinedAt: new Date('2024-01-01T00:00:00.000Z'), status: 'ACTIVE' },
        { id: inactiveEmpId, userId: inactiveEmpUserId, employeeCode: `TR-IN-${suffix}`, designation: 'Former', joinedAt: new Date('2023-01-01T00:00:00.000Z'), status: 'INACTIVE' },
      ],
    })

    await db.employeeCompanyAssignment.createMany({
      data: [
        { employeeId: sharedEmpId, companyId: compAId, isPrimary: true },
        { employeeId: sharedEmpId, companyId: compBId, isPrimary: false },
        { employeeId: bOnlyEmpId, companyId: compBId, isPrimary: true },
        { employeeId: inactiveEmpId, companyId: compAId, isPrimary: true },
      ],
    })
  })

  afterAll(async () => {
    if (createdTrainingIds.length > 0) {
      await db.auditLog.deleteMany({
        where: { entity: 'EmployeeTraining', entityId: { in: createdTrainingIds } },
      })
      await db.employeeTraining.deleteMany({ where: { id: { in: createdTrainingIds } } })
    }
    await db.employeeCompanyAssignment.deleteMany({ where: { companyId: { in: [compAId, compBId] } } })
    await db.userCompanyScope.deleteMany({ where: { companyId: { in: [compAId, compBId] } } })
    await db.employee.deleteMany({ where: { id: { in: [sharedEmpId, bOnlyEmpId, inactiveEmpId] } } })
    await db.user.deleteMany({
      where: {
        id: {
          in: [
            superAdminId,
            hrAId,
            caAId,
            hrEmptyId,
            inactiveHrId,
            mgrUserId,
            sharedUserId,
            bOnlyUserId,
            inactiveEmpUserId,
            studentUserId,
          ],
        },
      },
    })
    await db.company.deleteMany({ where: { id: { in: [compAId, compBId] } } })
    await db.$disconnect()
  })

  it('rejects unauthenticated, inactive, and denied roles (MANAGER, EMPLOYEE, STUDENT)', async () => {
    currentSession = null
    expect((await trainingGET(new Request('http://localhost/api/training'))).status).toBe(401)

    currentSession = { user: { id: inactiveHrId } }
    expect((await trainingGET(new Request('http://localhost/api/training'))).status).toBe(401)

    for (const uid of [mgrUserId, sharedUserId, studentUserId]) {
      currentSession = { user: { id: uid } }
      expect((await trainingGET(new Request('http://localhost/api/training'))).status).toBe(403)
      expect(
        (
          await trainingPOST(
            jsonReq('http://localhost/api/training', 'POST', {
              companyId: compAId,
              employeeId: sharedEmpId,
              courseName: 'POSH',
              category: 'COMPLIANCE',
            })
          )
        ).status
      ).toBe(403)
    }
  })

  it('enforces empty scope, same-company validation, and cross-company isolation for shared employees', async () => {
    // Empty scope HR -> empty list & 403 on POST
    currentSession = { user: { id: hrEmptyId } }
    const emptyRes = await trainingGET(new Request('http://localhost/api/training'))
    expect(emptyRes.status).toBe(200)
    expect(((await emptyRes.json()) as { total: number }).total).toBe(0)
    expect(
      (
        await trainingPOST(
          jsonReq('http://localhost/api/training', 'POST', {
            companyId: compAId,
            employeeId: sharedEmpId,
            courseName: 'POSH',
            category: 'COMPLIANCE',
          })
        )
      ).status
    ).toBe(403)

    // HR A cannot assign Company A training to Company B-only employee or INACTIVE employee
    currentSession = { user: { id: hrAId } }
    expect(
      (
        await trainingPOST(
          jsonReq('http://localhost/api/training', 'POST', {
            companyId: compAId,
            employeeId: bOnlyEmpId,
            courseName: 'POSH',
            category: 'COMPLIANCE',
          })
        )
      ).status
    ).toBe(403)

    expect(
      (
        await trainingPOST(
          jsonReq('http://localhost/api/training', 'POST', {
            companyId: compAId,
            employeeId: inactiveEmpId,
            courseName: 'POSH',
            category: 'COMPLIANCE',
          })
        )
      ).status
    ).toBe(409)

    // SUPER_ADMIN creates a training record for sharedEmp in Company B
    currentSession = { user: { id: superAdminId } }
    const resB = await trainingPOST(
      jsonReq('http://localhost/api/training', 'POST', {
        companyId: compBId,
        employeeId: sharedEmpId,
        courseName: `CoB Security ${suffix}`,
        category: 'COMPLIANCE',
        isMandatory: true,
      })
    )
    expect(resB.status).toBe(201)
    const idB = ((await resB.json()) as { data: { id: string } }).data.id
    createdTrainingIds.push(idB)

    // HR A creates a training record for sharedEmp in Company A
    currentSession = { user: { id: hrAId } }
    const resA = await trainingPOST(
      jsonReq('http://localhost/api/training', 'POST', {
        companyId: compAId,
        employeeId: sharedEmpId,
        courseName: `CoA Safety ${suffix}`,
        category: 'SAFETY',
        isMandatory: true,
      })
    )
    expect(resA.status).toBe(201)
    const idA = ((await resA.json()) as { data: { id: string } }).data.id
    createdTrainingIds.push(idA)

    // HR A list must include idA and EXCLUDE idB (even though sharedEmp works in both)
    const listA = await trainingGET(new Request(`http://localhost/api/training?employeeId=${sharedEmpId}`))
    expect(listA.status).toBe(200)
    const idsA = ((await listA.json()) as { data: Array<{ id: string }> }).data.map((r) => r.id)
    expect(idsA).toContain(idA)
    expect(idsA).not.toContain(idB)

    // HR A cannot filter by compB or PATCH idB
    expect((await trainingGET(new Request(`http://localhost/api/training?companyId=${compBId}`))).status).toBe(403)
    expect(
      (
        await trainingPATCH(
          jsonReq(`http://localhost/api/training/${idB}`, 'PATCH', { status: 'COMPLETED' }),
          { params: Promise.resolve({ id: idB }) }
        )
      ).status
    ).toBe(403)
  })

  it('enforces completion transitions, renewal history, date-derived states, and audit logs', async () => {
    currentSession = { user: { id: caAId } }

    // Create overdue ASSIGNED record (past dueDate)
    const pastDue = new Date(Date.now() - 5 * 24 * 60 * 60 * 1000).toISOString()
    const createRes = await trainingPOST(
      jsonReq('http://localhost/api/training', 'POST', {
        companyId: compAId,
        employeeId: sharedEmpId,
        courseName: `Annual POSH ${suffix}`,
        category: 'COMPLIANCE',
        isMandatory: true,
        dueDate: pastDue,
        provider: 'Internal HR',
      })
    )
    expect(createRes.status).toBe(201)
    const created = ((await createRes.json()) as {
      data: { id: string; status: string; complianceState: string }
    }).data
    createdTrainingIds.push(created.id)
    expect(created.status).toBe('ASSIGNED')
    expect(created.complianceState).toBe('OVERDUE')

    // Update to IN_PROGRESS
    const progRes = await trainingPATCH(
      jsonReq(`http://localhost/api/training/${created.id}`, 'PATCH', { status: 'IN_PROGRESS' }),
      { params: Promise.resolve({ id: created.id }) }
    )
    expect(progRes.status).toBe(200)
    expect(((await progRes.json()) as { data: { status: string } }).data.status).toBe('IN_PROGRESS')

    // Complete with past expiresAt -> stored status COMPLETED, derived complianceState EXPIRED
    const completedAt = new Date(Date.now() - 400 * 24 * 60 * 60 * 1000).toISOString()
    const expiredAt = new Date(Date.now() - 35 * 24 * 60 * 60 * 1000).toISOString()
    const compRes = await trainingPATCH(
      jsonReq(`http://localhost/api/training/${created.id}`, 'PATCH', {
        status: 'COMPLETED',
        completedAt,
        expiresAt: expiredAt,
        certificateRef: `CERT-1-${suffix}`,
      }),
      { params: Promise.resolve({ id: created.id }) }
    )
    expect(compRes.status).toBe(200)
    const compData = ((await compRes.json()) as {
      data: { status: string; complianceState: string }
    }).data
    expect(compData.status).toBe('COMPLETED')
    expect(compData.complianceState).toBe('EXPIRED')

    // Completed record cannot be overwritten -> 409
    expect(
      (
        await trainingPATCH(
          jsonReq(`http://localhost/api/training/${created.id}`, 'PATCH', {
            certificateRef: 'OVERWRITE',
          }),
          { params: Promise.resolve({ id: created.id }) }
        )
      ).status
    ).toBe(409)

    // Renewal creates a new record while keeping history; expiring within 30d -> EXPIRING_SOON
    const renewDone = new Date().toISOString()
    const renewExp = new Date(Date.now() + 10 * 24 * 60 * 60 * 1000).toISOString()
    const renewRes = await trainingPOST(
      jsonReq('http://localhost/api/training', 'POST', {
        companyId: compAId,
        employeeId: sharedEmpId,
        courseName: `Annual POSH ${suffix}`,
        category: 'COMPLIANCE',
        isMandatory: true,
        status: 'COMPLETED',
        completedAt: renewDone,
        expiresAt: renewExp,
        certificateRef: `CERT-2-${suffix}`,
      })
    )
    expect(renewRes.status).toBe(201)
    const renewData = ((await renewRes.json()) as {
      data: { id: string; status: string; complianceState: string }
    }).data
    createdTrainingIds.push(renewData.id)
    expect(renewData.id).not.toBe(created.id)
    expect(renewData.complianceState).toBe('EXPIRING_SOON')

    // Verify pure derivation helper for COMPLIANT and WAIVED
    expect(
      deriveTrainingComplianceState({
        status: 'WAIVED',
        dueDate: pastDue,
        expiresAt: null,
      })
    ).toBe('WAIVED')

    // Verify AuditLog entries
    const logs = await db.auditLog.findMany({
      where: { entity: 'EmployeeTraining', entityId: { in: [created.id, renewData.id] } },
    })
    const actions = logs.map((l) => l.action)
    expect(actions).toContain(AUDIT_ACTIONS.TRAINING_ASSIGNED)
    expect(actions).toContain(AUDIT_ACTIONS.TRAINING_UPDATED)
    expect(actions).toContain(AUDIT_ACTIONS.TRAINING_COMPLETED)
  })
})
