import { beforeAll, afterAll, describe, expect, it, vi } from 'vitest'
import { PrismaClient } from '@prisma/client'

const authState = vi.hoisted(() => ({
  current: {
    userId: '',
    role: 'SUPER_ADMIN',
    employeeId: null as string | null,
    email: 'admin@unihr.test',
    name: 'Test Admin',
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

import { PATCH as patchProbationLegacy } from '@/app/api/employees/[id]/employment/probation/route'
import { POST as recommendProbation } from '@/app/api/employees/[id]/lifecycle/probation/route'
import { PATCH as decideProbation } from '@/app/api/employees/[id]/lifecycle/probation/[requestId]/route'
import { POST as submitResignation } from '@/app/api/employees/[id]/lifecycle/resignations/route'
import { PATCH as actResignation } from '@/app/api/employees/[id]/lifecycle/resignations/[requestId]/route'
import { POST as createExit } from '@/app/api/employees/[id]/lifecycle/exits/route'
import { PATCH as actExit } from '@/app/api/employees/[id]/lifecycle/exits/[exitId]/route'
import { POST as disableLogin } from '@/app/api/employees/[id]/lifecycle/disable-login/route'
import { POST as rejoinEmployee } from '@/app/api/employees/[id]/lifecycle/rejoin/route'
import { GET as getLifecycle } from '@/app/api/employees/[id]/lifecycle/route'
import { GET as getQueue } from '@/app/api/lifecycle/queue/route'
import { isLoginProvisioned } from '@/lib/account'
import { todayISO } from '@/lib/constants'

const dbUrl = process.env.TEST_DATABASE_URL?.trim() || ''
const hasIsolatedTestDb =
  dbUrl.includes('127.0.0.1:5433/unihr_test') || dbUrl.includes('localhost:5433/unihr_test')

describe.skipIf(!hasIsolatedTestDb)('E07.1 employee lifecycle management integration (unihr_test)', () => {
  const prisma = new PrismaClient({ datasources: { db: { url: dbUrl } } })
  const suffix = `e071_${Date.now().toString().slice(-6)}`
  const createdUserIds: string[] = []
  const createdEmployeeIds: string[] = []
  const createdCompanyIds: string[] = []

  let companyAId = ''
  let companyBId = ''
  let saUserId = ''
  let caUserId = ''
  let hrUserId = ''
  let empUserId = ''
  let empId = ''
  let sharedUserId = ''
  let sharedId = ''

  const makeReq = (url: string, method: string, body?: unknown) =>
    new Request(url, {
      method,
      headers: { 'Content-Type': 'application/json' },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    })

  beforeAll(async () => {
    const companyA = await prisma.company.create({
      data: {
        name: `E07 Test Co A ${suffix}`,
        code: `E07A_${suffix}`.slice(0, 20),
        type: 'NORMAL',
        isActive: true,
      },
    })
    const companyB = await prisma.company.create({
      data: {
        name: `E07 Test Co B ${suffix}`,
        code: `E07B_${suffix}`.slice(0, 20),
        type: 'NORMAL',
        isActive: true,
      },
    })
    companyAId = companyA.id
    companyBId = companyB.id
    createdCompanyIds.push(companyA.id, companyB.id)

    const sa = await prisma.user.create({
      data: {
        email: `sa_${suffix}@test.local`,
        name: 'SA E071',
        passwordHash: 'unused',
        role: 'SUPER_ADMIN',
        isActive: true,
      },
    })
    saUserId = sa.id
    createdUserIds.push(sa.id)

    const ca = await prisma.user.create({
      data: {
        email: `ca_${suffix}@test.local`,
        name: 'CA E071',
        passwordHash: 'unused',
        role: 'COMPANY_ADMIN',
        isActive: true,
        companyScopes: { create: [{ companyId: companyAId }, { companyId: companyBId }] },
      },
    })
    caUserId = ca.id
    createdUserIds.push(ca.id)

    const hr = await prisma.user.create({
      data: {
        email: `hr_${suffix}@test.local`,
        name: 'HR E071',
        passwordHash: 'unused',
        role: 'HR',
        isActive: true,
        companyScopes: { create: [{ companyId: companyAId }, { companyId: companyBId }] },
      },
    })
    hrUserId = hr.id
    createdUserIds.push(hr.id)

    const empUser = await prisma.user.create({
      data: {
        email: `emp_${suffix}@test.local`,
        name: 'Emp E071',
        passwordHash: 'unused',
        role: 'EMPLOYEE',
        isActive: true,
      },
    })
    empUserId = empUser.id
    createdUserIds.push(empUser.id)

    const emp = await prisma.employee.create({
      data: {
        userId: empUser.id,
        employeeCode: `E71A${suffix}`.toUpperCase(),
        designation: 'Analyst',
        probationStatus: 'ON_PROBATION',
        probationStartDate: new Date('2026-09-01T00:00:00.000Z'),
        probationEndDate: new Date('2026-12-31T00:00:00.000Z'),
        assignments: { create: { companyId: companyAId, isPrimary: true, isActive: true } },
      },
    })
    empId = emp.id
    createdEmployeeIds.push(emp.id)

    const sharedUser = await prisma.user.create({
      data: {
        email: `shared_${suffix}@test.local`,
        name: 'Shared E071',
        passwordHash: 'unused',
        role: 'EMPLOYEE',
        isActive: true,
      },
    })
    sharedUserId = sharedUser.id
    createdUserIds.push(sharedUser.id)

    const shared = await prisma.employee.create({
      data: {
        userId: sharedUser.id,
        employeeCode: `E71S${suffix}`.toUpperCase(),
        designation: 'Consultant',
        assignments: {
          create: [
            { companyId: companyAId, isPrimary: true, isActive: true },
            { companyId: companyBId, isPrimary: false, isActive: true },
          ],
        },
      },
    })
    sharedId = shared.id
    createdEmployeeIds.push(shared.id)
  })

  afterAll(async () => {
    await prisma.notification.deleteMany({ where: { userId: { in: createdUserIds } } })
    await prisma.auditLog.deleteMany({ where: { userId: { in: createdUserIds } } })
    await prisma.employeeActivationInvitation.deleteMany({ where: { employeeId: { in: createdEmployeeIds } } })
    await prisma.employeeExitRecord.deleteMany({ where: { employeeId: { in: createdEmployeeIds } } })
    await prisma.employeeResignationRequest.deleteMany({ where: { employeeId: { in: createdEmployeeIds } } })
    await prisma.probationActionRequest.deleteMany({ where: { employeeId: { in: createdEmployeeIds } } })
    await prisma.employeeProbationHistory.deleteMany({ where: { employeeId: { in: createdEmployeeIds } } })
    await prisma.employmentChangeRecord.deleteMany({ where: { employeeId: { in: createdEmployeeIds } } })
    await prisma.employeeCompanyAssignment.deleteMany({ where: { employeeId: { in: createdEmployeeIds } } })
    await prisma.employee.deleteMany({ where: { id: { in: createdEmployeeIds } } })
    await prisma.userCompanyScope.deleteMany({
      where: { OR: [{ userId: { in: createdUserIds } }, { companyId: { in: createdCompanyIds } }] },
    })
    await prisma.user.deleteMany({ where: { id: { in: createdUserIds } } })
    await prisma.company.deleteMany({ where: { id: { in: createdCompanyIds } } })
    await prisma.$disconnect()
  })

  it('blocks direct probation confirmation for ALL roles including SUPER_ADMIN', async () => {
    const today = todayISO()
    for (const actor of [
      { userId: caUserId, role: 'COMPANY_ADMIN', email: `ca_${suffix}@test.local`, name: 'CA' },
      { userId: saUserId, role: 'SUPER_ADMIN', email: `sa_${suffix}@test.local`, name: 'SA' },
    ]) {
      authState.current = { ...actor, employeeId: null }
      const bypass = await patchProbationLegacy(
        makeReq('http://localhost/api', 'PATCH', {
          probationStatus: 'CONFIRMED',
          probationStartDate: '2026-09-01',
          probationConfirmedAt: today,
          effectiveDate: today,
          reason: 'Direct confirmation must be denied',
        }),
        { params: Promise.resolve({ id: empId }) }
      )
      expect(bypass.status).toBe(403)
    }

    // SA cannot recommend probation (strict CA -> SA separation)
    authState.current = { userId: saUserId, role: 'SUPER_ADMIN', employeeId: null, email: `sa_${suffix}@test.local`, name: 'SA' }
    const saRecBlocked = await recommendProbation(
      makeReq('http://localhost/api', 'POST', {
        requestType: 'CONFIRMATION',
        proposedConfirmedAt: today,
        effectiveDate: today,
        reason: 'SA attempting to recommend directly',
      }),
      { params: Promise.resolve({ id: empId }) }
    )
    expect(saRecBlocked.status).toBe(403)

    // CA recommends -> SA approves
    authState.current = { userId: caUserId, role: 'COMPANY_ADMIN', employeeId: null, email: `ca_${suffix}@test.local`, name: 'CA' }
    const recRes = await recommendProbation(
      makeReq('http://localhost/api', 'POST', {
        requestType: 'CONFIRMATION',
        proposedConfirmedAt: today,
        effectiveDate: today,
        reason: 'Strong performance during probation',
      }),
      { params: Promise.resolve({ id: empId }) }
    )
    expect(recRes.status).toBe(201)
    const reqId = (await recRes.json()).data.id

    authState.current = { userId: saUserId, role: 'SUPER_ADMIN', employeeId: null, email: `sa_${suffix}@test.local`, name: 'SA' }
    const approve1 = await decideProbation(
      makeReq('http://localhost/api', 'PATCH', { decision: 'APPROVE' }),
      { params: Promise.resolve({ id: empId, requestId: reqId }) }
    )
    expect(approve1.status).toBe(200)
    const approve2 = await decideProbation(
      makeReq('http://localhost/api', 'PATCH', { decision: 'APPROVE' }),
      { params: Promise.resolve({ id: empId, requestId: reqId }) }
    )
    expect(approve2.status).toBe(409)
  })

  it('enforces strict resignation stage order, withdrawal restoration, and exit-pending guard', async () => {
    const today = todayISO()
    authState.current = { userId: sharedUserId, role: 'EMPLOYEE', employeeId: sharedId, email: `shared_${suffix}@test.local`, name: 'Shared' }
    const subRes = await submitResignation(
      makeReq('http://localhost/api', 'POST', {
        companyIds: [companyAId],
        resignationDate: today,
        proposedLastWorkingDate: today,
        noticePeriodDays: 14,
        reason: 'Transitioning to another opportunity',
      }),
      { params: Promise.resolve({ id: sharedId }) }
    )
    expect(subRes.status).toBe(201)
    const resignId = (await subRes.json()).data.id

    // SA CANNOT approve directly from PENDING_HR
    authState.current = { userId: saUserId, role: 'SUPER_ADMIN', employeeId: null, email: `sa_${suffix}@test.local`, name: 'SA' }
    const saSkip = await actResignation(
      makeReq('http://localhost/api', 'PATCH', {
        action: 'SA_APPROVE',
        approvedLastWorkingDate: today,
      }),
      { params: Promise.resolve({ id: sharedId, requestId: resignId }) }
    )
    expect(saSkip.status).toBe(409)

    // Withdrawal requested from PENDING_HR -> SA rejects -> restores PENDING_HR (does NOT skip HR!)
    authState.current = { userId: sharedUserId, role: 'EMPLOYEE', employeeId: sharedId, email: `shared_${suffix}@test.local`, name: 'Shared' }
    const wdReq = await actResignation(
      makeReq('http://localhost/api', 'PATCH', {
        action: 'REQUEST_WITHDRAWAL',
        withdrawalReason: 'Testing withdrawal restore',
      }),
      { params: Promise.resolve({ id: sharedId, requestId: resignId }) }
    )
    expect(wdReq.status).toBe(200)

    authState.current = { userId: saUserId, role: 'SUPER_ADMIN', employeeId: null, email: `sa_${suffix}@test.local`, name: 'SA' }
    const wdReject = await actResignation(
      makeReq('http://localhost/api', 'PATCH', {
        action: 'DECIDE_WITHDRAWAL',
        decision: 'REJECT',
        decisionReason: 'Keep in HR review queue',
      }),
      { params: Promise.resolve({ id: sharedId, requestId: resignId }) }
    )
    expect(wdReject.status).toBe(200)
    expect((await wdReject.json()).data.status).toBe('PENDING_HR')

    // Company Admin CANNOT perform HR_REVIEW
    authState.current = { userId: caUserId, role: 'COMPANY_ADMIN', employeeId: null, email: `ca_${suffix}@test.local`, name: 'CA' }
    const caHrReview = await actResignation(
      makeReq('http://localhost/api', 'PATCH', {
        action: 'HR_REVIEW',
        recommendation: 'RECOMMEND_APPROVE',
        comments: 'Unauthorized CA review',
      }),
      { params: Promise.resolve({ id: sharedId, requestId: resignId }) }
    )
    expect(caHrReview.status).toBe(403)

    // Authorized HR reviews -> SA approves
    authState.current = { userId: hrUserId, role: 'HR', employeeId: null, email: `hr_${suffix}@test.local`, name: 'HR' }
    const hrRes = await actResignation(
      makeReq('http://localhost/api', 'PATCH', {
        action: 'HR_REVIEW',
        recommendation: 'RECOMMEND_APPROVE',
        comments: 'Handover plan reviewed',
      }),
      { params: Promise.resolve({ id: sharedId, requestId: resignId }) }
    )
    expect(hrRes.status).toBe(200)

    authState.current = { userId: saUserId, role: 'SUPER_ADMIN', employeeId: null, email: `sa_${suffix}@test.local`, name: 'SA' }
    const saRes = await actResignation(
      makeReq('http://localhost/api', 'PATCH', {
        action: 'SA_APPROVE',
        approvedLastWorkingDate: today,
        decisionReason: 'Approved after HR review',
      }),
      { params: Promise.resolve({ id: sharedId, requestId: resignId }) }
    )
    expect(saRes.status).toBe(200)
    const exitId = (await saRes.json()).data.exitRecordId

    // Request withdrawal while exit exists -> COMPLETE_EXIT must be blocked!
    authState.current = { userId: sharedUserId, role: 'EMPLOYEE', employeeId: sharedId, email: `shared_${suffix}@test.local`, name: 'Shared' }
    const wd2 = await actResignation(
      makeReq('http://localhost/api', 'PATCH', {
        action: 'REQUEST_WITHDRAWAL',
        withdrawalReason: 'Requesting to stay',
      }),
      { params: Promise.resolve({ id: sharedId, requestId: resignId }) }
    )
    expect(wd2.status).toBe(200)

    authState.current = { userId: saUserId, role: 'SUPER_ADMIN', employeeId: null, email: `sa_${suffix}@test.local`, name: 'SA' }
    const blockedComplete = await actExit(
      makeReq('http://localhost/api', 'PATCH', { action: 'COMPLETE_EXIT' }),
      { params: Promise.resolve({ id: sharedId, exitId }) }
    )
    expect(blockedComplete.status).toBe(409)

    // Reject withdrawal -> restores APPROVED -> SA can override relieving letter and complete exit
    const wd2Reject = await actResignation(
      makeReq('http://localhost/api', 'PATCH', {
        action: 'DECIDE_WITHDRAWAL',
        decision: 'REJECT',
        decisionReason: 'Replacement already onboarded',
      }),
      { params: Promise.resolve({ id: sharedId, requestId: resignId }) }
    )
    expect(wd2Reject.status).toBe(200)
    expect((await wd2Reject.json()).data.status).toBe('APPROVED')

    const completeRes = await actExit(
      makeReq('http://localhost/api', 'PATCH', { action: 'COMPLETE_EXIT' }),
      { params: Promise.resolve({ id: sharedId, exitId }) }
    )
    expect(completeRes.status).toBe(200)
    const sharedUserAfter = await prisma.user.findUnique({ where: { id: sharedUserId }, select: { isActive: true } })
    expect(sharedUserAfter?.isActive).toBe(true)

    const queueRes = await getQueue()
    expect(queueRes.status).toBe(200)
  })

  it('enforces Option A rejoining (full exit required, no placeholder password, E02B compatible, duplicate blocked)', async () => {
    const today = todayISO()
    authState.current = { userId: saUserId, role: 'SUPER_ADMIN', employeeId: null, email: `sa_${suffix}@test.local`, name: 'SA' }

    // Cannot rejoin an ACTIVE employee
    const activeRejoin = await rejoinEmployee(
      makeReq('http://localhost/api', 'POST', {
        newEmployeeCode: `E71R${suffix}`.toUpperCase(),
        companyId: companyAId,
        designation: 'Senior Analyst',
        joinedAt: today,
        name: 'Emp Rejoin',
        email: `rejoin_${suffix}@test.local`,
        reason: 'Rejoining while still active',
      }),
      { params: Promise.resolve({ id: empId }) }
    )
    expect(activeRejoin.status).toBe(400)

    // Inactive employee WITHOUT completed exit record or legacy exitDate is rejected
    const unverifiedUser = await prisma.user.create({
      data: {
        email: `unver_${suffix}@test.local`,
        name: 'Unverified Inactive',
        passwordHash: '',
        role: 'EMPLOYEE',
        isActive: false,
      },
    })
    createdUserIds.push(unverifiedUser.id)
    const unverifiedEmp = await prisma.employee.create({
      data: {
        userId: unverifiedUser.id,
        employeeCode: `E72U${suffix}`.toUpperCase(),
        designation: 'Analyst',
        status: 'INACTIVE',
        exitDate: null,
      },
    })
    createdEmployeeIds.push(unverifiedEmp.id)
    const unverRejoin = await rejoinEmployee(
      makeReq('http://localhost/api', 'POST', {
        newEmployeeCode: `E72R${suffix}`.toUpperCase(),
        companyId: companyAId,
        designation: 'Analyst',
        joinedAt: today,
        name: 'Unverified Rejoin',
        email: `unver_rejoin_${suffix}@test.local`,
        reason: 'Attempting rejoin without exit evidence',
      }),
      { params: Promise.resolve({ id: unverifiedEmp.id }) }
    )
    expect(unverRejoin.status).toBe(400)

    // Terminate & complete full exit for empId
    const termRes = await createExit(
      makeReq('http://localhost/api', 'POST', {
        exitType: 'TERMINATION',
        companyIds: [companyAId],
        effectiveDate: today,
        reason: 'Completed exit before rejoin test',
      }),
      { params: Promise.resolve({ id: empId }) }
    )
    expect(termRes.status).toBe(201)
    const termExitId = (await termRes.json()).data.id

    const compRes = await actExit(
      makeReq('http://localhost/api', 'PATCH', { action: 'COMPLETE_EXIT' }),
      { params: Promise.resolve({ id: empId, exitId: termExitId }) }
    )
    expect(compRes.status).toBe(200)

    // Manual login disable increments tokenVersion
    const beforeDisable = await prisma.user.findUnique({ where: { id: empUserId }, select: { tokenVersion: true } })
    const disableRes = await disableLogin(
      makeReq('http://localhost/api', 'POST', { reason: 'Access revoked after exit' }),
      { params: Promise.resolve({ id: empId }) }
    )
    expect(disableRes.status).toBe(200)
    const afterDisable = await prisma.user.findUnique({ where: { id: empUserId }, select: { isActive: true, tokenVersion: true } })
    expect(afterDisable?.isActive).toBe(false)
    expect(afterDisable?.tokenVersion).toBe((beforeDisable?.tokenVersion ?? 1) + 1)

    // Rejoining with joining date earlier than exit date rejected
    const earlyRejoin = await rejoinEmployee(
      makeReq('http://localhost/api', 'POST', {
        newEmployeeCode: `E71R${suffix}`.toUpperCase(),
        companyId: companyAId,
        designation: 'Senior Analyst',
        joinedAt: '2020-01-01',
        name: 'Emp Rejoin',
        email: `rejoin_${suffix}@test.local`,
        reason: 'Date earlier than exit',
      }),
      { params: Promise.resolve({ id: empId }) }
    )
    expect(earlyRejoin.status).toBe(400)

    // Rejoining with valid new ID + unique email creates unprovisioned E02B-compatible EMPLOYEE
    const rejoinRes = await rejoinEmployee(
      makeReq('http://localhost/api', 'POST', {
        newEmployeeCode: `E71R${suffix}`.toUpperCase(),
        companyId: companyAId,
        designation: 'Senior Analyst',
        joinedAt: today,
        name: 'Emp E071 Rejoined',
        email: `rejoin_${suffix}@test.local`,
        reason: 'Rehired after full exit',
      }),
      { params: Promise.resolve({ id: empId }) }
    )
    expect(rejoinRes.status).toBe(201)
    const newEmp = (await rejoinRes.json()).data
    createdEmployeeIds.push(newEmp.id)
    createdUserIds.push(newEmp.userId)

    const newUser = await prisma.user.findUnique({
      where: { id: newEmp.userId },
      select: { passwordHash: true, isActive: true, mustChangePassword: true, role: true },
    })
    expect(newUser?.passwordHash).toBe('')
    expect(newUser?.isActive).toBe(false)
    expect(newUser?.mustChangePassword).toBe(false)
    expect(newUser?.role).toBe('EMPLOYEE')
    expect(isLoginProvisioned(newUser?.passwordHash)).toBe(false)

    // Duplicate concurrent/second rejoin blocked
    const dupRejoin = await rejoinEmployee(
      makeReq('http://localhost/api', 'POST', {
        newEmployeeCode: `E71R2${suffix}`.toUpperCase(),
        companyId: companyAId,
        designation: 'Senior Analyst',
        joinedAt: today,
        name: 'Emp E071 Dup',
        email: `rejoin2_${suffix}@test.local`,
        reason: 'Duplicate rejoin attempt',
      }),
      { params: Promise.resolve({ id: empId }) }
    )
    expect(dupRejoin.status).toBe(409)

    // Self read allowed; non-self employee read denied
    authState.current = { userId: sharedUserId, role: 'EMPLOYEE', employeeId: sharedId, email: `shared_${suffix}@test.local`, name: 'Shared' }
    expect((await getLifecycle(makeReq('http://localhost/api', 'GET'), { params: Promise.resolve({ id: empId }) })).status).toBe(403)
  })
})
