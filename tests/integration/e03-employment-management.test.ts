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

import { POST as createDept, GET as listDepts } from '@/app/api/settings/departments/route'
import { PATCH as patchDept } from '@/app/api/settings/departments/[id]/route'
import { POST as createDesig } from '@/app/api/settings/designations/route'
import { PATCH as patchDesig } from '@/app/api/settings/designations/[id]/route'
import { POST as createLoc } from '@/app/api/settings/office-locations/route'
import { PATCH as patchLoc } from '@/app/api/settings/office-locations/[id]/route'
import {
  GET as getEmployment,
  PATCH as patchEmployment,
} from '@/app/api/employees/[id]/employment/route'
import { PATCH as patchProbation } from '@/app/api/employees/[id]/employment/probation/route'
import { POST as recommendProbation } from '@/app/api/employees/[id]/lifecycle/probation/route'
import { PATCH as decideProbation } from '@/app/api/employees/[id]/lifecycle/probation/[requestId]/route'
import { POST as transferEmployee } from '@/app/api/employees/[id]/employment/transfer/route'
import { GET as getManagers } from '@/app/api/employees/[id]/employment/managers/route'
import {
  POST as legacyAssign,
  PATCH as legacyAssignPatch,
  DELETE as legacyAssignDelete,
} from '@/app/api/assignments/route'
import { applyDueEmploymentChanges } from '@/lib/employees/employment-service'
import { resolveAttendanceCompanyId } from '@/lib/attendance/companyScope'
import { assertEmployeeAssignedToCompany } from '@/lib/company-mail/authz'
import { todayISO } from '@/lib/constants'
import { POST as createEmployeeLegacy, PATCH as patchEmployeeLegacy } from '@/app/api/employees/route'
import { GET as getEmployeeProfile } from '@/app/api/employees/[id]/profile/route'
import { GET as getEmployeeHistory } from '@/app/api/employees/[id]/history/route'
import { POST as submitProfileChangeRequest } from '@/app/api/profile-change-requests/route'
import { PATCH as decideProfileChangeRequest } from '@/app/api/profile-change-requests/[id]/route'

const dbUrl = process.env.TEST_DATABASE_URL?.trim() || ''
const hasIsolatedTestDb =
  dbUrl.includes('127.0.0.1:5433/unihr_test') || dbUrl.includes('localhost:5433/unihr_test')

describe.skipIf(!hasIsolatedTestDb)('E03 employment management integration (unihr_test)', () => {
  const prisma = new PrismaClient({ datasources: { db: { url: dbUrl } } })
  const suffix = `e03_${Date.now().toString().slice(-6)}`
  const createdUserIds: string[] = []
  const createdEmployeeIds: string[] = []
  const createdDeptIds: string[] = []
  const createdDesigIds: string[] = []
  const createdLocIds: string[] = []
  const createdCompanyIds: string[] = []

  let companyAId = ''
  let companyBId = ''
  let saUserId = ''
  let hrAUserId = ''
  let hrBUserId = ''
  let caAUserId = ''
  let empSharedUserId = ''
  let empSharedId = ''
  let mgrAId = ''
  let mgrBId = ''
  let peerAId = ''

  const makeReq = (url: string, method: string, body?: unknown) =>
    new Request(url, {
      method,
      headers: { 'Content-Type': 'application/json' },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    })

  beforeAll(async () => {
    const companyA = await prisma.company.create({
      data: {
        name: `E03 Test Co A ${suffix}`,
        code: `E03A_${suffix}`.slice(0, 20),
        type: 'NORMAL',
        isActive: true,
      },
    })
    const companyB = await prisma.company.create({
      data: {
        name: `E03 Test Co B ${suffix}`,
        code: `E03B_${suffix}`.slice(0, 20),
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
        name: 'SA E03',
        passwordHash: 'h',
        role: 'SUPER_ADMIN',
        isActive: true,
      },
    })
    saUserId = sa.id
    createdUserIds.push(sa.id)

    const hrA = await prisma.user.create({
      data: {
        email: `hra_${suffix}@test.local`,
        name: 'HR A E03',
        passwordHash: 'h',
        role: 'HR',
        isActive: true,
        companyScopes: { create: { companyId: companyAId } },
      },
    })
    hrAUserId = hrA.id
    createdUserIds.push(hrA.id)

    const hrB = await prisma.user.create({
      data: {
        email: `hrb_${suffix}@test.local`,
        name: 'HR B E03',
        passwordHash: 'h',
        role: 'HR',
        isActive: true,
        companyScopes: { create: { companyId: companyBId } },
      },
    })
    hrBUserId = hrB.id
    createdUserIds.push(hrB.id)

    const caA = await prisma.user.create({
      data: {
        email: `caa_${suffix}@test.local`,
        name: 'CA A E03',
        passwordHash: 'h',
        role: 'COMPANY_ADMIN',
        isActive: true,
        companyScopes: { create: { companyId: companyAId } },
      },
    })
    caAUserId = caA.id
    createdUserIds.push(caA.id)

    // Manager in Company A
    const mgrAUser = await prisma.user.create({
      data: { email: `mgra_${suffix}@test.local`, name: 'Manager A', passwordHash: 'h', role: 'EMPLOYEE', isActive: true },
    })
    createdUserIds.push(mgrAUser.id)
    const mgrA = await prisma.employee.create({
      data: {
        userId: mgrAUser.id,
        employeeCode: `MGRA_${suffix}`.toUpperCase(),
        designation: 'Senior Manager',
        joinedAt: new Date('2024-01-01T00:00:00.000Z'),
        assignments: { create: { companyId: companyAId, isPrimary: true, isActive: true } },
      },
    })
    mgrAId = mgrA.id
    createdEmployeeIds.push(mgrA.id)

    // Manager in Company B
    const mgrBUser = await prisma.user.create({
      data: { email: `mgrb_${suffix}@test.local`, name: 'Manager B', passwordHash: 'h', role: 'EMPLOYEE', isActive: true },
    })
    createdUserIds.push(mgrBUser.id)
    const mgrB = await prisma.employee.create({
      data: {
        userId: mgrBUser.id,
        employeeCode: `MGRB_${suffix}`.toUpperCase(),
        designation: 'Director',
        joinedAt: new Date('2024-01-01T00:00:00.000Z'),
        assignments: { create: { companyId: companyBId, isPrimary: true, isActive: true } },
      },
    })
    mgrBId = mgrB.id
    createdEmployeeIds.push(mgrB.id)

    // Peer in Company A (for cycle test)
    const peerAUser = await prisma.user.create({
      data: { email: `peera_${suffix}@test.local`, name: 'Peer A', passwordHash: 'h', role: 'EMPLOYEE', isActive: true },
    })
    createdUserIds.push(peerAUser.id)
    const peerA = await prisma.employee.create({
      data: {
        userId: peerAUser.id,
        employeeCode: `PEERA_${suffix}`.toUpperCase(),
        designation: 'Executive',
        joinedAt: new Date('2025-01-01T00:00:00.000Z'),
        assignments: { create: { companyId: companyAId, isPrimary: true, isActive: true } },
      },
    })
    peerAId = peerA.id
    createdEmployeeIds.push(peerA.id)

    // Shared employee across Company A (primary) and Company B
    const sharedUser = await prisma.user.create({
      data: { email: `shared_${suffix}@test.local`, name: 'Shared E03', passwordHash: 'h', role: 'EMPLOYEE', isActive: true },
    })
    empSharedUserId = sharedUser.id
    createdUserIds.push(sharedUser.id)
    const sharedEmp = await prisma.employee.create({
      data: {
        userId: sharedUser.id,
        employeeCode: `SHD_${suffix}`.toUpperCase(),
        designation: 'Executive',
        joinedAt: new Date('2025-01-10T00:00:00.000Z'),
        assignments: {
          create: [
            { companyId: companyAId, isPrimary: true, isActive: true },
            { companyId: companyBId, isPrimary: false, isActive: true },
          ],
        },
      },
    })
    empSharedId = sharedEmp.id
    createdEmployeeIds.push(sharedEmp.id)
  })

  afterAll(async () => {
    await prisma.employmentChangeRecord.deleteMany({
      where: { employeeId: { in: createdEmployeeIds } },
    })
    await prisma.probationActionRequest.deleteMany({
      where: { employeeId: { in: createdEmployeeIds } },
    })
    await prisma.employeeProbationHistory.deleteMany({
      where: { employeeId: { in: createdEmployeeIds } },
    })
    await prisma.employeeProfileChangeRequest.deleteMany({
      where: { employeeId: { in: createdEmployeeIds } },
    })
    await prisma.notification.deleteMany({
      where: { userId: { in: createdUserIds } },
    })
    await prisma.auditLog.deleteMany({ where: { userId: { in: createdUserIds } } })
    await prisma.employeeCompanyAssignment.deleteMany({
      where: { companyId: { in: createdCompanyIds } },
    })
    await prisma.userCompanyScope.deleteMany({
      where: { companyId: { in: createdCompanyIds } },
    })
    await prisma.employee.deleteMany({ where: { id: { in: createdEmployeeIds } } })
    await prisma.department.deleteMany({
      where: { OR: [{ id: { in: createdDeptIds } }, { companyId: { in: createdCompanyIds } }] },
    })
    await prisma.designation.deleteMany({
      where: { OR: [{ id: { in: createdDesigIds } }, { companyId: { in: createdCompanyIds } }] },
    })
    await prisma.officeLocation.deleteMany({
      where: { OR: [{ id: { in: createdLocIds } }, { companyId: { in: createdCompanyIds } }] },
    })
    await prisma.user.deleteMany({ where: { id: { in: createdUserIds } } })
    await prisma.company.deleteMany({ where: { id: { in: createdCompanyIds } } })
    await prisma.$disconnect()
  })

  it('supports department, designation & location master CRUD with normalized duplicate and inactive protection', async () => {
    authState.current = {
      userId: hrAUserId,
      role: 'HR',
      employeeId: null,
      email: `hra_${suffix}@test.local`,
      name: 'HR A E03',
    }

    // Create Department in Company A
    const deptRes = await createDept(
      makeReq('http://localhost/api/settings/departments', 'POST', {
        companyId: companyAId,
        name: `Quality ${suffix}`,
        code: 'QA',
      })
    )
    expect(deptRes.status).toBe(201)
    const deptId = (await deptRes.json()).data.id as string
    createdDeptIds.push(deptId)

    // Normalized duplicate rejected -> 409
    const dupDept = await createDept(
      makeReq('http://localhost/api/settings/departments', 'POST', {
        companyId: companyAId,
        name: `  quality   ${suffix} `,
      })
    )
    expect(dupDept.status).toBe(409)

    // Cross-company denied -> 403
    const crossDept = await createDept(
      makeReq('http://localhost/api/settings/departments', 'POST', {
        companyId: companyBId,
        name: `Blocked ${suffix}`,
      })
    )
    expect(crossDept.status).toBe(403)

    // Create Designation in Company A
    const desigRes = await createDesig(
      makeReq('http://localhost/api/settings/designations', 'POST', {
        companyId: companyAId,
        name: `Team Leader ${suffix}`,
      })
    )
    expect(desigRes.status).toBe(201)
    const desigId = (await desigRes.json()).data.id as string
    createdDesigIds.push(desigId)

    // Duplicate Designation -> 409
    const dupDesig = await createDesig(
      makeReq('http://localhost/api/settings/designations', 'POST', {
        companyId: companyAId,
        name: `TEAM LEADER ${suffix}`,
      })
    )
    expect(dupDesig.status).toBe(409)

    // Create Office Location in Company A
    const locRes = await createLoc(
      makeReq('http://localhost/api/settings/office-locations', 'POST', {
        companyId: companyAId,
        name: `Pune HQ ${suffix}`,
        city: 'Pune',
        state: 'Maharashtra',
        country: 'India',
      })
    )
    expect(locRes.status).toBe(201)
    const locId = (await locRes.json()).data.id as string
    createdLocIds.push(locId)

    // Deactivate & verify cannot be newly assigned
    const offDept = await patchDept(
      makeReq(`http://localhost/api/settings/departments/${deptId}`, 'PATCH', { isActive: false }),
      { params: Promise.resolve({ id: deptId }) }
    )
    expect(offDept.status).toBe(200)

    const assignInactive = await patchEmployment(
      makeReq(`http://localhost/api/employees/${empSharedId}/employment`, 'PATCH', {
        companyId: companyAId,
        departmentId: deptId,
        effectiveDate: '2026-12-21',
        reason: 'Attempting inactive department assignment',
      }),
      { params: Promise.resolve({ id: empSharedId }) }
    )
    expect(assignInactive.status).toBe(400)

    // Re-activate for subsequent tests & check list endpoint excludes inactive when includeInactive=false
    await patchDept(
      makeReq(`http://localhost/api/settings/departments/${deptId}`, 'PATCH', { isActive: true }),
      { params: Promise.resolve({ id: deptId }) }
    )
    const activeList = await listDepts(
      new Request(`http://localhost/api/settings/departments?companyId=${companyAId}`)
    )
    expect(activeList.status).toBe(200)

    // Deactivate/reactivate designation & location smoke check
    const offDesig = await patchDesig(
      makeReq(`http://localhost/api/settings/designations/${desigId}`, 'PATCH', { isActive: false }),
      { params: Promise.resolve({ id: desigId }) }
    )
    expect(offDesig.status).toBe(200)
    await patchDesig(
      makeReq(`http://localhost/api/settings/designations/${desigId}`, 'PATCH', { isActive: true }),
      { params: Promise.resolve({ id: desigId }) }
    )
    const offLoc = await patchLoc(
      makeReq(`http://localhost/api/settings/office-locations/${locId}`, 'PATCH', { isActive: false }),
      { params: Promise.resolve({ id: locId }) }
    )
    expect(offLoc.status).toBe(200)
    await patchLoc(
      makeReq(`http://localhost/api/settings/office-locations/${locId}`, 'PATCH', { isActive: true }),
      { params: Promise.resolve({ id: locId }) }
    )
  })

  it('enforces company-specific single manager, self/cycle prevention, joining date check & future-dated history', async () => {
    authState.current = {
      userId: saUserId,
      role: 'SUPER_ADMIN',
      employeeId: null,
      email: `sa_${suffix}@test.local`,
      name: 'SA E03',
    }

    // Company-scoped manager dropdown excludes self and out-of-company staff
    const mgrDropdown = await getManagers(
      new Request(`http://localhost/api/employees/${empSharedId}/employment/managers?companyId=${companyAId}&q=Manager`),
      { params: Promise.resolve({ id: empSharedId }) }
    )
    expect(mgrDropdown.status).toBe(200)
    const mgrIds = ((await mgrDropdown.json()).data as Array<{ id: string }>).map((m) => m.id)
    expect(mgrIds).toContain(mgrAId)
    expect(mgrIds).not.toContain(mgrBId)
    expect(mgrIds).not.toContain(empSharedId)

    // Self-reporting rejected -> 400
    const selfMgr = await patchEmployment(
      makeReq(`http://localhost/api/employees/${empSharedId}/employment`, 'PATCH', {
        companyId: companyAId,
        managerId: empSharedId,
        effectiveDate: '2026-12-21',
        reason: 'Self report attempt',
      }),
      { params: Promise.resolve({ id: empSharedId }) }
    )
    expect(selfMgr.status).toBe(400)

    // Different managers allowed across Company A and Company B
    const setMgrA = await patchEmployment(
      makeReq(`http://localhost/api/employees/${empSharedId}/employment`, 'PATCH', {
        companyId: companyAId,
        managerId: mgrAId,
        workMode: 'HYBRID',
        employmentType: 'PERMANENT',
        companyJoinedAt: '2025-01-10',
        effectiveDate: '2026-12-21',
        reason: 'Assigning Company A reporting manager',
      }),
      { params: Promise.resolve({ id: empSharedId }) }
    )
    expect(setMgrA.status).toBe(200)

    const setMgrB = await patchEmployment(
      makeReq(`http://localhost/api/employees/${empSharedId}/employment`, 'PATCH', {
        companyId: companyBId,
        managerId: mgrBId,
        workMode: 'WORK_FROM_HOME',
        employmentType: 'CONSULTANT',
        companyJoinedAt: '2025-06-01',
        effectiveDate: '2026-12-21',
        reason: 'Assigning Company B reporting manager',
      }),
      { params: Promise.resolve({ id: empSharedId }) }
    )
    expect(setMgrB.status).toBe(200)

    // Legacy Employee.managerId synced with primary (Company A) manager
    const empRow = await prisma.employee.findUnique({ where: { id: empSharedId } })
    expect(empRow?.managerId).toBe(mgrAId)

    // Circular reporting rejected: set peerA -> empShared, then attempt empShared -> peerA
    const peerRes = await patchEmployment(
      makeReq(`http://localhost/api/employees/${peerAId}/employment`, 'PATCH', {
        companyId: companyAId,
        managerId: empSharedId,
        effectiveDate: '2026-12-21',
        reason: 'Setting peer to report to shared employee',
      }),
      { params: Promise.resolve({ id: peerAId }) }
    )
    expect(peerRes.status).toBe(200)

    const cycleRes = await patchEmployment(
      makeReq(`http://localhost/api/employees/${empSharedId}/employment`, 'PATCH', {
        companyId: companyAId,
        managerId: peerAId,
        effectiveDate: '2026-12-21',
        reason: 'Attempting circular reporting chain',
      }),
      { params: Promise.resolve({ id: empSharedId }) }
    )
    expect(cycleRes.status).toBe(400)

    // Company joining date earlier than group joining date rejected -> 400
    const badJoin = await patchEmployment(
      makeReq(`http://localhost/api/employees/${empSharedId}/employment`, 'PATCH', {
        companyId: companyBId,
        companyJoinedAt: '2020-01-01',
        effectiveDate: '2026-12-21',
        reason: 'Invalid earlier company joining date',
      }),
      { params: Promise.resolve({ id: empSharedId }) }
    )
    expect(badJoin.status).toBe(400)

    // Future-dated change recorded WITHOUT prematurely overwriting live assignment
    const futureRes = await patchEmployment(
      makeReq(`http://localhost/api/employees/${empSharedId}/employment`, 'PATCH', {
        companyId: companyAId,
        workMode: 'FIELD_WORK',
        effectiveDate: '2099-01-01',
        reason: 'Scheduled future work mode change',
      }),
      { params: Promise.resolve({ id: empSharedId }) }
    )
    expect(futureRes.status).toBe(200)
    const futureJson = await futureRes.json()
    expect(futureJson.data.scheduled).toBe(true)

    const liveA = await prisma.employeeCompanyAssignment.findUnique({
      where: { employeeId_companyId: { employeeId: empSharedId, companyId: companyAId } },
    })
    expect(liveA?.workMode).toBe('HYBRID') // NOT overwritten prematurely!

    // History row exists with appliedAt = null
    const schedHist = await prisma.employmentChangeRecord.findFirst({
      where: { employeeId: empSharedId, companyId: companyAId, appliedAt: null },
    })
    expect(schedHist).not.toBeNull()
  })

  it('enforces manual flexible probation without default duration and preserves partial-scope isolation', async () => {
    // Partial-scope HR A cannot update probation of shared employee -> 403
    authState.current = {
      userId: hrAUserId,
      role: 'HR',
      employeeId: null,
      email: `hra_${suffix}@test.local`,
      name: 'HR A E03',
    }
    const deniedProb = await patchProbation(
      makeReq(`http://localhost/api/employees/${empSharedId}/employment/probation`, 'PATCH', {
        probationStatus: 'ON_PROBATION',
        probationStartDate: '2026-01-01',
        effectiveDate: '2026-01-01',
        reason: 'Partial scope attempt',
      }),
      { params: Promise.resolve({ id: empSharedId }) }
    )
    expect(deniedProb.status).toBe(403)

    // Super Admin can set manual probation with NO end date (no default 3/6 months)
    authState.current = {
      userId: saUserId,
      role: 'SUPER_ADMIN',
      employeeId: null,
      email: `sa_${suffix}@test.local`,
      name: 'SA E03',
    }
    const okProb = await patchProbation(
      makeReq(`http://localhost/api/employees/${empSharedId}/employment/probation`, 'PATCH', {
        probationStatus: 'ON_PROBATION',
        probationStartDate: '2026-01-01',
        effectiveDate: '2026-01-01',
        reason: 'Manual probation start without fixed duration',
      }),
      { params: Promise.resolve({ id: empSharedId }) }
    )
    expect(okProb.status).toBe(200)
    const okJson = await okProb.json()
    expect(okJson.data.probationEndDate).toBeNull()
    expect(okJson.data.probationConfirmedAt).toBeNull()

    // Employee can view own employment info (read-only)
    authState.current = {
      userId: empSharedUserId,
      role: 'EMPLOYEE',
      employeeId: empSharedId,
      email: `shared_${suffix}@test.local`,
      name: 'Shared E03',
    }
    const selfView = await getEmployment(
      new Request(`http://localhost/api/employees/${empSharedId}/employment`),
      { params: Promise.resolve({ id: empSharedId }) }
    )
    expect(selfView.status).toBe(200)
    const selfJson = await selfView.json()
    expect(selfJson.data.permissions.canEditAssignments).toBe(false)
    expect(selfJson.data.permissions.canTransferCompany).toBe(false)
    expect(selfJson.data.assignments).toHaveLength(2)
  })

  it('requires SUPER_ADMIN for company transfers on both new and legacy assignment endpoints', async () => {
    // Company Admin blocked from new transfer endpoint -> 403
    authState.current = {
      userId: caAUserId,
      role: 'COMPANY_ADMIN',
      employeeId: null,
      email: `caa_${suffix}@test.local`,
      name: 'CA A E03',
    }
    const caTransfer = await transferEmployee(
      makeReq(`http://localhost/api/employees/${empSharedId}/employment/transfer`, 'POST', {
        targetCompanyId: companyBId,
        effectiveDate: '2026-12-21',
        reason: 'Unauthorized transfer attempt',
      }),
      { params: Promise.resolve({ id: empSharedId }) }
    )
    expect(caTransfer.status).toBe(403)

    // Company Admin also blocked from changing primary company via legacy POST /api/assignments -> 403
    const legacyBypass = await legacyAssign(
      makeReq('http://localhost/api/assignments', 'POST', {
        employeeId: empSharedId,
        companyId: companyBId,
        isPrimary: true,
      })
    )
    expect(legacyBypass.status).toBe(403)

    // Super Admin transfer succeeds, preserves group joining date and history
    authState.current = {
      userId: saUserId,
      role: 'SUPER_ADMIN',
      employeeId: null,
      email: `sa_${suffix}@test.local`,
      name: 'SA E03',
    }
    const saTransfer = await transferEmployee(
      makeReq(`http://localhost/api/employees/${empSharedId}/employment/transfer`, 'POST', {
        targetCompanyId: companyBId,
        sourceCompanyId: companyAId,
        deactivateSource: false,
        effectiveDate: '2026-12-21',
        reason: 'Approved group transfer to Company B',
      }),
      { params: Promise.resolve({ id: empSharedId }) }
    )
    expect(saTransfer.status).toBe(200)

    const updatedEmp = await prisma.employee.findUnique({
      where: { id: empSharedId },
      include: { assignments: true },
    })
    expect(updatedEmp?.groupJoinedAt?.toISOString().slice(0, 10)).toBe('2025-01-10')
    const primaries = updatedEmp?.assignments.filter((a) => a.isPrimary && a.isActive) ?? []
    expect(primaries).toHaveLength(1)
    expect(primaries[0].companyId).toBe(companyBId)
    // E03.1: Employee.managerId synced with Company B primary assignment manager (mgrBId)
    expect(updatedEmp?.managerId).toBe(mgrBId)
  })

  it('E03.1: defers future-dated transfer & probation, applies idempotently via due-change runner, and clears obsolete manager', async () => {
    authState.current = {
      userId: saUserId,
      role: 'SUPER_ADMIN',
      employeeId: null,
      email: `sa_${suffix}@test.local`,
      name: 'SA E03',
    }

    // Current primary is Company B, manager is mgrBId, probation is ON_PROBATION
    const beforeEmp = await prisma.employee.findUnique({
      where: { id: empSharedId },
      include: { assignments: true },
    })
    expect(beforeEmp?.probationStatus).toBe('ON_PROBATION')
    expect(beforeEmp?.managerId).toBe(mgrBId)

    // 1. Future-dated transfer back to Company A with managerId: null and deactivateSource: true
    const futTransferRes = await transferEmployee(
      makeReq(`http://localhost/api/employees/${empSharedId}/employment/transfer`, 'POST', {
        targetCompanyId: companyAId,
        sourceCompanyId: companyBId,
        deactivateSource: true,
        managerId: null,
        effectiveDate: '2099-06-01',
        reason: 'Scheduled future return to Company A',
      }),
      { params: Promise.resolve({ id: empSharedId }) }
    )
    expect(futTransferRes.status).toBe(200)
    const futTransferJson = await futTransferRes.json()
    expect(futTransferJson.data.scheduled).toBe(true)

    // Verify NOTHING mutated prematurely
    const midEmp = await prisma.employee.findUnique({
      where: { id: empSharedId },
      include: { assignments: true },
    })
    expect(midEmp?.managerId).toBe(mgrBId)
    expect(midEmp?.assignments.find((a) => a.companyId === companyBId)?.isPrimary).toBe(true)
    expect(midEmp?.assignments.find((a) => a.companyId === companyBId)?.isActive).toBe(true)

    // 2. Future-dated probation confirmation via approved E07.2 workflow (CA recommends -> SA approves)
    const caRec = await prisma.user.create({
      data: {
        email: `ca2_${suffix}@test.local`,
        name: 'CA2 E03',
        passwordHash: 'unused',
        role: 'COMPANY_ADMIN',
        isActive: true,
        companyScopes: { create: [{ companyId: companyAId }, { companyId: companyBId }] },
      },
    })
    createdUserIds.push(caRec.id)
    const prevAuth = { ...authState.current }
    authState.current = {
      userId: caRec.id,
      role: 'COMPANY_ADMIN',
      employeeId: null,
      email: caRec.email,
      name: caRec.name,
    }
    const futRec = await recommendProbation(
      makeReq(`http://localhost/api/employees/${empSharedId}/lifecycle/probation`, 'POST', {
        requestType: 'CONFIRMATION',
        proposedConfirmedAt: '2099-06-01',
        effectiveDate: '2099-06-01',
        reason: 'Scheduled future manual confirmation',
      }),
      { params: Promise.resolve({ id: empSharedId }) }
    )
    expect(futRec.status).toBe(201)
    const futReqId = (await futRec.json()).data.id as string
    // Approve via Super Admin identity
    authState.current = prevAuth
    const futProbRes = await decideProbation(
      makeReq(`http://localhost/api/employees/${empSharedId}/lifecycle/probation/${futReqId}`, 'PATCH', {
        decision: 'APPROVE',
      }),
      { params: Promise.resolve({ id: empSharedId, requestId: futReqId }) }
    )
    expect(futProbRes.status).toBe(200)
    expect((await futProbRes.json()).data.scheduled).toBe(true)
    const stillProb = await prisma.employee.findUnique({ where: { id: empSharedId } })
    expect(stillProb?.probationStatus).toBe('ON_PROBATION')

    // 3. Running due-change service BEFORE effectiveDate applies nothing for 2099-06-01
    const earlyRun = await applyDueEmploymentChanges({
      asOfDateIso: '2026-12-21',
      actorUserId: saUserId,
    })
    expect(earlyRun.applied).toBe(0)

    // 4. Running due-change service AS OF 2099-06-01 applies BOTH transfer and probation
    const dueRun = await applyDueEmploymentChanges({
      asOfDateIso: '2099-06-01',
      actorUserId: saUserId,
    })
    expect(dueRun.applied).toBeGreaterThanOrEqual(2)

    const afterEmp = await prisma.employee.findUnique({
      where: { id: empSharedId },
      include: { assignments: true },
    })
    expect(afterEmp?.probationStatus).toBe('CONFIRMED')
    // Manager cleared to null because future transfer explicitly passed managerId: null!
    expect(afterEmp?.managerId).toBeNull()
    const assignA = afterEmp?.assignments.find((a) => a.companyId === companyAId)
    const assignB = afterEmp?.assignments.find((a) => a.companyId === companyBId)
    expect(assignA?.isPrimary).toBe(true)
    expect(assignA?.isActive).toBe(true)
    // Company B history preserved as inactive
    expect(assignB?.isActive).toBe(false)
    expect(assignB?.endedAt).not.toBeNull()

    // 5. Repeat execution is IDEMPOTENT (0 re-applied)
    const repeatRun = await applyDueEmploymentChanges({
      asOfDateIso: '2099-06-01',
      actorUserId: saUserId,
    })
    expect(repeatRun.applied).toBe(0)

    // 6. Inactive Company B assignment MUST NOT grant current attendance or mail scope
    const resolvedCo = await resolveAttendanceCompanyId(empSharedId, companyBId, prisma)
    expect(resolvedCo).toBe(companyAId)
    await expect(assertEmployeeAssignedToCompany(empSharedId, companyBId)).rejects.toThrow()
  })

  it('E03.1: blocks legacy primary removal/unset & preserves historical rows on soft-deactivate', async () => {
    // Company Admin CANNOT unset isPrimary via legacy PATCH /api/assignments
    authState.current = {
      userId: caAUserId,
      role: 'COMPANY_ADMIN',
      employeeId: null,
      email: `caa_${suffix}@test.local`,
      name: 'CA A E03',
    }
    const unsetRes = await legacyAssignPatch(
      makeReq('http://localhost/api/assignments', 'PATCH', {
        employeeId: empSharedId,
        companyId: companyAId,
        isPrimary: false,
      })
    )
    expect(unsetRes.status).toBe(400)

    // Company Admin CANNOT remove primary assignment via legacy DELETE /api/assignments
    const delPrimary = await legacyAssignDelete(
      new Request(`http://localhost/api/assignments?employeeId=${empSharedId}&companyId=${companyAId}`, {
        method: 'DELETE',
      })
    )
    expect(delPrimary.status).toBe(403)

    // Verify row still active and primary in DB
    const stillActive = await prisma.employeeCompanyAssignment.findUnique({
      where: { employeeId_companyId: { employeeId: empSharedId, companyId: companyAId } },
    })
    expect(stillActive?.isActive).toBe(true)
    expect(stillActive?.isPrimary).toBe(true)

    // Super Admin re-adding inactive Company B reactivates the historical row without deleting it
    authState.current = {
      userId: saUserId,
      role: 'SUPER_ADMIN',
      employeeId: null,
      email: `sa_${suffix}@test.local`,
      name: 'SA E03',
    }
    const rejoinRes = await legacyAssign(
      makeReq('http://localhost/api/assignments', 'POST', {
        employeeId: empSharedId,
        companyId: companyBId,
        isPrimary: false,
      })
    )
    expect(rejoinRes.status).toBe(201)
    const rejoined = await prisma.employeeCompanyAssignment.findUnique({
      where: { employeeId_companyId: { employeeId: empSharedId, companyId: companyBId } },
    })
    expect(rejoined?.isActive).toBe(true)
    expect(rejoined?.endedAt).toBeNull()
  })

  it('E03.2: inactive assignments do not grant access, scope, review eligibility, or notifications', async () => {
    authState.current = {
      userId: saUserId,
      role: 'SUPER_ADMIN',
      employeeId: null,
      email: `sa_${suffix}@test.local`,
      name: 'SA E03',
    }

    const isoUser = await prisma.user.create({
      data: {
        email: `iso_${suffix}@test.local`,
        name: 'Iso Employee',
        passwordHash: 'h',
        role: 'EMPLOYEE',
        isActive: true,
      },
    })
    createdUserIds.push(isoUser.id)
    const isoEmp = await prisma.employee.create({
      data: {
        userId: isoUser.id,
        employeeCode: `ISO_${suffix}`.toUpperCase(),
        firstName: 'Old',
        lastName: 'Person',
        dateOfBirth: new Date('1990-01-01T00:00:00.000Z'),
        gender: 'MALE',
        designation: 'Executive',
        joinedAt: new Date('2025-03-01T00:00:00.000Z'),
        assignments: {
          create: [
            { companyId: companyAId, isPrimary: true, isActive: true },
            {
              companyId: companyBId,
              isPrimary: false,
              isActive: false,
              endedAt: new Date('2026-01-01T00:00:00.000Z'),
            },
          ],
        },
      },
    })
    createdEmployeeIds.push(isoEmp.id)

    const formerAUser = await prisma.user.create({
      data: {
        email: `formera_${suffix}@test.local`,
        name: 'Former A',
        passwordHash: 'h',
        role: 'EMPLOYEE',
        isActive: true,
      },
    })
    createdUserIds.push(formerAUser.id)
    const formerAEmp = await prisma.employee.create({
      data: {
        userId: formerAUser.id,
        employeeCode: `FORMERA_${suffix}`.toUpperCase(),
        designation: 'Analyst',
        joinedAt: new Date('2024-02-01T00:00:00.000Z'),
        assignments: {
          create: [
            { companyId: companyBId, isPrimary: true, isActive: true },
            {
              companyId: companyAId,
              isPrimary: false,
              isActive: false,
              endedAt: new Date('2026-01-01T00:00:00.000Z'),
            },
          ],
        },
      },
    })
    createdEmployeeIds.push(formerAEmp.id)

    await prisma.employeeProfileCorrection.create({
      data: {
        employeeId: isoEmp.id,
        actorUserId: saUserId,
        section: 'PERSONAL',
        changedFields: ['firstName'],
        reason: 'Sensitive correction reason E03.2',
      },
    })

    const pending = await prisma.employeeProfileChangeRequest.create({
      data: {
        employeeId: isoEmp.id,
        companyId: companyAId,
        requestedById: isoUser.id,
        section: 'CONTACT',
        status: 'PENDING',
        proposedData: { primaryMobile: '+919900001234' },
        baselineData: { primaryMobile: null },
        version: 1,
      },
    })

    // Former-company HR (inactive assignment) must not access or review.
    authState.current = {
      userId: hrBUserId,
      role: 'HR',
      employeeId: null,
      email: `hrb_${suffix}@test.local`,
      name: 'HR B E03',
    }
    const histB = await getEmployeeHistory(
      new Request(`http://localhost/api/employees/${isoEmp.id}/history`),
      { params: Promise.resolve({ id: isoEmp.id }) }
    )
    expect(histB.status).toBe(403)
    const rejectB = await decideProfileChangeRequest(
      makeReq(`http://localhost/api/profile-change-requests/${pending.id}`, 'PATCH', {
        action: 'REJECT',
        version: 1,
        decisionReason: 'Former company must not review',
      }),
      { params: Promise.resolve({ id: pending.id }) }
    )
    expect(rejectB.status).toBe(403)
    const empB = await getEmployment(
      new Request(`http://localhost/api/employees/${isoEmp.id}/employment`),
      { params: Promise.resolve({ id: isoEmp.id }) }
    )
    expect(empB.status).toBe(403)
    const profileB = await getEmployeeProfile(
      new Request(`http://localhost/api/employees/${isoEmp.id}/profile`),
      { params: Promise.resolve({ id: isoEmp.id }) }
    )
    expect(profileB.status).toBe(403)
    const probB = await patchProbation(
      makeReq(`http://localhost/api/employees/${isoEmp.id}/employment/probation`, 'PATCH', {
        probationStatus: 'ON_PROBATION',
        probationStartDate: '2026-01-01',
        effectiveDate: todayISO(),
        reason: 'Former company probation attempt',
      }),
      { params: Promise.resolve({ id: isoEmp.id }) }
    )
    expect(probB.status).toBe(403)
    const stillPending = await prisma.employeeProfileChangeRequest.findUnique({
      where: { id: pending.id },
    })
    expect(stillPending?.status).toBe('PENDING')

    // Current-company HR (scope A) is not blocked by the inactive Company B assignment.
    authState.current = {
      userId: hrAUserId,
      role: 'HR',
      employeeId: null,
      email: `hra_${suffix}@test.local`,
      name: 'HR A E03',
    }
    const histA = await getEmployeeHistory(
      new Request(`http://localhost/api/employees/${isoEmp.id}/history`),
      { params: Promise.resolve({ id: isoEmp.id }) }
    )
    expect(histA.status).toBe(200)
    const histAJson = await histA.json()
    expect(
      (histAJson.corrections as Array<{ reason: string }>).some(
        (c) => c.reason === 'Sensitive correction reason E03.2'
      )
    ).toBe(true)

    const rejectA = await decideProfileChangeRequest(
      makeReq(`http://localhost/api/profile-change-requests/${pending.id}`, 'PATCH', {
        action: 'REJECT',
        version: 1,
        decisionReason: 'Verified by current company HR',
      }),
      { params: Promise.resolve({ id: pending.id }) }
    )
    expect(rejectA.status).toBe(200)
    expect((await rejectA.json()).data.status).toBe('REJECTED')

    const empA = await getEmployment(
      new Request(`http://localhost/api/employees/${isoEmp.id}/employment`),
      { params: Promise.resolve({ id: isoEmp.id }) }
    )
    expect(empA.status).toBe(200)
    const empAJson = await empA.json()
    expect(
      (empAJson.data.assignments as Array<{ companyId: string; isActive: boolean }>).map(
        (a) => a.companyId
      )
    ).toEqual([companyAId])

    const submit = await submitProfileChangeRequest(
      makeReq('http://localhost/api/profile-change-requests', 'POST', {
        employeeId: isoEmp.id,
        section: 'PERSONAL',
        proposedData: {
          firstName: 'Updated',
          middleName: null,
          lastName: 'Person',
          dateOfBirth: '1990-01-01',
          gender: 'MALE',
          maritalStatus: null,
          bloodGroup: null,
        },
      })
    )
    expect(submit.status).toBe(201)

    const notifB = await prisma.notification.count({
      where: { userId: hrBUserId, link: `/employees/${isoEmp.id}?tab=requests` },
    })
    expect(notifB).toBe(0)
    const notifCaA = await prisma.notification.count({
      where: { userId: caAUserId, link: `/employees/${isoEmp.id}?tab=requests` },
    })
    expect(notifCaA).toBeGreaterThanOrEqual(1)

    // Inactive assignments do not grant attendance or mail scope.
    const resolved = await resolveAttendanceCompanyId(isoEmp.id, companyBId, prisma)
    expect(resolved).toBe(companyAId)
    await expect(assertEmployeeAssignedToCompany(isoEmp.id, companyBId)).rejects.toThrow()

    // Inactive former employee cannot be selected as an active manager in Company A.
    authState.current = {
      userId: saUserId,
      role: 'SUPER_ADMIN',
      employeeId: null,
      email: `sa_${suffix}@test.local`,
      name: 'SA E03',
    }
    const mgrList = await getManagers(
      new Request(
        `http://localhost/api/employees/${isoEmp.id}/employment/managers?companyId=${companyAId}`
      ),
      { params: Promise.resolve({ id: isoEmp.id }) }
    )
    expect(mgrList.status).toBe(200)
    const mgrIds = ((await mgrList.json()).data as Array<{ id: string }>).map((m) => m.id)
    expect(mgrIds).not.toContain(formerAEmp.id)

    const badMgr = await patchEmployment(
      makeReq(`http://localhost/api/employees/${isoEmp.id}/employment`, 'PATCH', {
        companyId: companyAId,
        managerId: formerAEmp.id,
        effectiveDate: todayISO(),
        reason: 'Inactive former company manager attempt',
      }),
      { params: Promise.resolve({ id: isoEmp.id }) }
    )
    expect(badMgr.status).toBe(400)
  })

  it('E03.2: legacy PATCH keeps manager/designation synced with primary assignment and preserves secondary assignments', async () => {
    authState.current = {
      userId: saUserId,
      role: 'SUPER_ADMIN',
      employeeId: null,
      email: `sa_${suffix}@test.local`,
      name: 'SA E03',
    }
    const today = todayISO()

    const legUser = await prisma.user.create({
      data: {
        email: `leg_${suffix}@test.local`,
        name: 'Legacy Sync Emp',
        passwordHash: 'h',
        role: 'EMPLOYEE',
        isActive: true,
      },
    })
    createdUserIds.push(legUser.id)
    const legEmp = await prisma.employee.create({
      data: {
        userId: legUser.id,
        employeeCode: `LEG_${suffix}`.toUpperCase(),
        designation: 'Executive',
        managerId: mgrAId,
        joinedAt: new Date('2025-01-15T00:00:00.000Z'),
        assignments: {
          create: [
            {
              companyId: companyAId,
              isPrimary: true,
              isActive: true,
              designation: 'Executive',
              managerId: mgrAId,
            },
            {
              companyId: companyBId,
              isPrimary: false,
              isActive: true,
              designation: 'Analyst',
              managerId: mgrBId,
            },
          ],
        },
      },
    })
    createdEmployeeIds.push(legEmp.id)

    const patchLegacy = (body: unknown) =>
      patchEmployeeLegacy(
        makeReq(`http://localhost/api/employees?id=${legEmp.id}`, 'PATCH', body)
      )

    // Unchanged-field save does not require effectiveDate/reason and does not clear manager.
    const unchanged = await patchLegacy({ designation: 'Executive' })
    expect(unchanged.status).toBe(200)
    let primaryA = await prisma.employeeCompanyAssignment.findUnique({
      where: { employeeId_companyId: { employeeId: legEmp.id, companyId: companyAId } },
    })
    let secondaryB = await prisma.employeeCompanyAssignment.findUnique({
      where: { employeeId_companyId: { employeeId: legEmp.id, companyId: companyBId } },
    })
    let empRow = await prisma.employee.findUnique({ where: { id: legEmp.id } })
    expect(primaryA?.managerId).toBe(mgrAId)
    expect(secondaryB?.managerId).toBe(mgrBId)
    expect(secondaryB?.designation).toBe('Analyst')
    expect(empRow?.managerId).toBe(mgrAId)
    expect(empRow?.designation).toBe('Executive')

    // Actual manager change requires effectiveDate + reason.
    const noMeta = await patchLegacy({ managerId: peerAId })
    expect(noMeta.status).toBe(400)

    const mgrPatch = await patchLegacy({
      managerId: peerAId,
      effectiveDate: today,
      reason: 'Legacy manager reassignment',
    })
    expect(mgrPatch.status).toBe(200)

    const desigNoReason = await patchLegacy({
      designation: 'Another Title',
      effectiveDate: today,
    })
    expect(desigNoReason.status).toBe(400)

    const desigPatch = await patchLegacy({
      designation: 'Lead Executive',
      effectiveDate: today,
      reason: 'Legacy designation change',
    })
    expect(desigPatch.status).toBe(200)

    primaryA = await prisma.employeeCompanyAssignment.findUnique({
      where: { employeeId_companyId: { employeeId: legEmp.id, companyId: companyAId } },
    })
    secondaryB = await prisma.employeeCompanyAssignment.findUnique({
      where: { employeeId_companyId: { employeeId: legEmp.id, companyId: companyBId } },
    })
    empRow = await prisma.employee.findUnique({ where: { id: legEmp.id } })
    expect(primaryA?.managerId).toBe(peerAId)
    expect(primaryA?.designation).toBe('Lead Executive')
    expect(primaryA?.designationId).toBeNull()
    expect(secondaryB?.managerId).toBe(mgrBId)
    expect(secondaryB?.designation).toBe('Analyst')
    expect(empRow?.managerId).toBe(peerAId)
    expect(empRow?.designation).toBe('Lead Executive')

    // Manager must be active in primary company (mgrB is only active in Company B).
    const wrongCompanyMgr = await patchLegacy({
      managerId: mgrBId,
      effectiveDate: today,
      reason: 'Cross-company manager attempt',
    })
    expect(wrongCompanyMgr.status).toBe(400)

    // Future-dated manager change is scheduled and does not mutate live state prematurely.
    const futureMgr = await patchLegacy({
      managerId: null,
      effectiveDate: '2099-07-01',
      reason: 'Scheduled manager clear',
    })
    expect(futureMgr.status).toBe(200)
    primaryA = await prisma.employeeCompanyAssignment.findUnique({
      where: { employeeId_companyId: { employeeId: legEmp.id, companyId: companyAId } },
    })
    empRow = await prisma.employee.findUnique({ where: { id: legEmp.id } })
    expect(primaryA?.managerId).toBe(peerAId)
    expect(empRow?.managerId).toBe(peerAId)
    const scheduledMgr = await prisma.employmentChangeRecord.findFirst({
      where: {
        employeeId: legEmp.id,
        changeType: 'MANAGER_CHANGE',
        appliedAt: null,
      },
      orderBy: { createdAt: 'desc' },
    })
    expect(scheduledMgr).not.toBeNull()
    expect((scheduledMgr?.newValue as { managerId: unknown }).managerId).toBeNull()

    const applyMgr = await applyDueEmploymentChanges({
      asOfDateIso: '2099-07-01',
      actorUserId: saUserId,
    })
    expect(applyMgr.applied).toBeGreaterThanOrEqual(1)
    primaryA = await prisma.employeeCompanyAssignment.findUnique({
      where: { employeeId_companyId: { employeeId: legEmp.id, companyId: companyAId } },
    })
    secondaryB = await prisma.employeeCompanyAssignment.findUnique({
      where: { employeeId_companyId: { employeeId: legEmp.id, companyId: companyBId } },
    })
    empRow = await prisma.employee.findUnique({ where: { id: legEmp.id } })
    expect(primaryA?.managerId).toBeNull()
    expect(empRow?.managerId).toBeNull()
    expect(secondaryB?.managerId).toBe(mgrBId)
    const appliedMgr = await prisma.employmentChangeRecord.findUnique({
      where: { id: scheduledMgr!.id },
    })
    expect(appliedMgr?.appliedAt).not.toBeNull()

    // Future-dated designation change applies later and syncs legacy designation.
    const futureDesig = await patchLegacy({
      designation: 'Principal',
      effectiveDate: '2099-07-02',
      reason: 'Scheduled designation change',
    })
    expect(futureDesig.status).toBe(200)
    empRow = await prisma.employee.findUnique({ where: { id: legEmp.id } })
    expect(empRow?.designation).toBe('Lead Executive')
    const applyDesig = await applyDueEmploymentChanges({
      asOfDateIso: '2099-07-02',
      actorUserId: saUserId,
    })
    expect(applyDesig.applied).toBeGreaterThanOrEqual(1)
    primaryA = await prisma.employeeCompanyAssignment.findUnique({
      where: { employeeId_companyId: { employeeId: legEmp.id, companyId: companyAId } },
    })
    secondaryB = await prisma.employeeCompanyAssignment.findUnique({
      where: { employeeId_companyId: { employeeId: legEmp.id, companyId: companyBId } },
    })
    empRow = await prisma.employee.findUnique({ where: { id: legEmp.id } })
    expect(primaryA?.designation).toBe('Principal')
    expect(empRow?.designation).toBe('Principal')
    expect(secondaryB?.designation).toBe('Analyst')
  })

  it('keeps the legacy creation manager and designation on the active primary company only', async () => {
    authState.current = { ...authState.current, userId: saUserId, role: 'SUPER_ADMIN', employeeId: null }
    const create = (managerId: string) => createEmployeeLegacy(makeReq('http://localhost/api/employees', 'POST', {
      employeeCode: 'NEW' + suffix.slice(-6), email: 'new' + suffix + '@test.local',
      name: 'New Employee', designation: 'Analyst', managerId,
      companyId: companyAId, companyIds: [companyBId, companyAId],
    }))
    expect((await create(mgrBId)).status).toBe(400)
    const res = await create(mgrAId)
    expect(res.status).toBe(201)
    const { data } = await res.json()
    createdEmployeeIds.push(data.employeeId)
    createdUserIds.push(data.userId)
    const rows = await prisma.employeeCompanyAssignment.findMany({ where: { employeeId: data.employeeId } })
    expect(rows).toHaveLength(2)
    expect(rows.find((row) => row.isPrimary)).toMatchObject({
      companyId: companyAId, managerId: mgrAId, designation: 'Analyst',
    })
    expect(rows.find((row) => !row.isPrimary)).toMatchObject({ companyId: companyBId, managerId: null })
  })

  it('E03.2: stale scheduled baseline conflicts, concurrent runners apply exactly once, and omitted transfer fields are preserved', async () => {
    authState.current = {
      userId: saUserId,
      role: 'SUPER_ADMIN',
      employeeId: null,
      email: `sa_${suffix}@test.local`,
      name: 'SA E03',
    }

    const createEmp = async (label: string) => {
      const user = await prisma.user.create({
        data: {
          email: `${label}_${suffix}@test.local`,
          name: `${label} E03.2`,
          passwordHash: 'h',
          role: 'EMPLOYEE',
          isActive: true,
        },
      })
      createdUserIds.push(user.id)
      const emp = await prisma.employee.create({
        data: {
          userId: user.id,
          employeeCode: `${label}_${suffix}`.toUpperCase(),
          designation: 'Executive',
          managerId: mgrAId,
          joinedAt: new Date('2025-01-20T00:00:00.000Z'),
          assignments: {
            create: [
              {
                companyId: companyAId,
                isPrimary: true,
                isActive: true,
                designation: 'Executive',
                managerId: mgrAId,
              },
              {
                companyId: companyBId,
                isPrimary: false,
                isActive: true,
                designation: 'Analyst',
                managerId: mgrBId,
              },
            ],
          },
        },
      })
      createdEmployeeIds.push(emp.id)
      return emp
    }

    // A role alone cannot authorize a due action after scope is lost.
    const scoped = await createEmp('SCOPE')
    const scopedAssignment = await prisma.employeeCompanyAssignment.findFirstOrThrow({
      where: { employeeId: scoped.id, companyId: companyAId },
    })
    const pending = await prisma.employmentChangeRecord.create({
      data: {
        employeeId: scoped.id, assignmentId: scopedAssignment.id, companyId: companyAId,
        changeType: 'WORK_MODE_CHANGE', effectiveDate: new Date('2099-07-01'),
        previousValue: { workMode: scopedAssignment.workMode }, newValue: { workMode: 'HYBRID' },
        actorUserId: hrBUserId, reason: 'Out of scope scheduling actor',
      },
    })
    const denied = await applyDueEmploymentChanges({ asOfDateIso: '2099-07-01', actorUserId: saUserId })
    expect(denied.conflicts).toContainEqual(expect.objectContaining({
      id: pending.id, reason: expect.stringContaining('scope'),
    }))
    await prisma.employmentChangeRecord.update({ where: { id: pending.id }, data: { actorUserId: hrAUserId } })
    const deniedRunner = await applyDueEmploymentChanges({ asOfDateIso: '2099-07-01', actorUserId: hrBUserId })
    expect(deniedRunner.conflicts.some((c) => c.id === pending.id)).toBe(true)
    expect(await prisma.employmentChangeRecord.findUniqueOrThrow({ where: { id: pending.id } }))
      .toMatchObject({ appliedAt: null })
    expect(await prisma.employeeCompanyAssignment.findUniqueOrThrow({ where: { id: scopedAssignment.id } }))
      .toMatchObject({ workMode: scopedAssignment.workMode })
    const allowed = await applyDueEmploymentChanges({ asOfDateIso: '2099-07-01', actorUserId: caAUserId })
    expect(allowed.applied).toBeGreaterThanOrEqual(1)
    expect(await prisma.employmentChangeRecord.findUniqueOrThrow({ where: { id: pending.id } }))
      .toMatchObject({ appliedAt: expect.any(Date) })

    // 1. Stale baseline conflict
    const staleEmp = await createEmp('STALE')
    const staleSched = await patchEmployeeLegacy(
      makeReq(`http://localhost/api/employees?id=${staleEmp.id}`, 'PATCH', {
        managerId: peerAId,
        effectiveDate: '2099-08-01',
        reason: 'Scheduled manager change before baseline mutation',
      })
    )
    expect(staleSched.status).toBe(200)
    const staleRecord = await prisma.employmentChangeRecord.findFirst({
      where: { employeeId: staleEmp.id, changeType: 'MANAGER_CHANGE', appliedAt: null },
      orderBy: { createdAt: 'desc' },
    })
    expect(staleRecord).not.toBeNull()
    await prisma.employeeCompanyAssignment.update({
      where: { employeeId_companyId: { employeeId: staleEmp.id, companyId: companyAId } },
      data: { managerId: peerAId },
    })
    const staleApply = await applyDueEmploymentChanges({
      asOfDateIso: '2099-08-01',
      actorUserId: saUserId,
    })
    expect(
      staleApply.conflicts.some(
        (c) => c.id === staleRecord!.id && /changed/i.test(c.reason)
      )
    ).toBe(true)
    let staleRow = await prisma.employmentChangeRecord.findUnique({
      where: { id: staleRecord!.id },
    })
    expect(staleRow?.appliedAt).toBeNull()
    const staleRetry = await applyDueEmploymentChanges({
      asOfDateIso: '2099-08-01',
      actorUserId: saUserId,
    })
    expect(staleRetry.conflicts.some((c) => c.id === staleRecord!.id)).toBe(true)
    staleRow = await prisma.employmentChangeRecord.findUnique({
      where: { id: staleRecord!.id },
    })
    expect(staleRow?.appliedAt).toBeNull()

    // 2. Concurrent runner: use approved E07.2 future-dated confirmation (CA recommends -> SA approves)
    const concEmp = await createEmp('CONC')
    const caConc = await prisma.user.create({
      data: {
        email: `ca3_${suffix}@test.local`,
        name: 'CA3 E03',
        passwordHash: 'unused',
        role: 'COMPANY_ADMIN',
        isActive: true,
        companyScopes: { create: [{ companyId: companyAId }, { companyId: companyBId }] },
      },
    })
    createdUserIds.push(caConc.id)
    const prevConcAuth = { ...authState.current }
    authState.current = {
      userId: caConc.id,
      role: 'COMPANY_ADMIN',
      employeeId: null,
      email: caConc.email,
      name: caConc.name,
    }
    const concRec = await recommendProbation(
      makeReq(`http://localhost/api/employees/${concEmp.id}/lifecycle/probation`, 'POST', {
        requestType: 'CONFIRMATION',
        proposedConfirmedAt: '2099-09-01',
        effectiveDate: '2099-09-01',
        reason: 'Scheduled future manual confirmation for concurrency',
      }),
      { params: Promise.resolve({ id: concEmp.id }) }
    )
    expect(concRec.status).toBe(201)
    const concReqId = (await concRec.json()).data.id as string
    authState.current = prevConcAuth
    const concApprove = await decideProbation(
      makeReq(`http://localhost/api/employees/${concEmp.id}/lifecycle/probation/${concReqId}`, 'PATCH', {
        decision: 'APPROVE',
      }),
      { params: Promise.resolve({ id: concEmp.id, requestId: concReqId }) }
    )
    expect(concApprove.status).toBe(200)
    const concRow = await prisma.employmentChangeRecord.findFirst({
      where: { employeeId: concEmp.id, changeType: 'PROBATION_CONFIRMATION', appliedAt: null },
      select: { id: true },
    })
    expect(concRow).toBeTruthy()
    const concRecordId = concRow!.id
    const auditBefore = await prisma.auditLog.count({
      where: { entity: 'Employee', entityId: concEmp.id, action: 'EMPLOYMENT_PROBATION_UPDATE' },
    })
    const [runA, runB] = await Promise.all([
      applyDueEmploymentChanges({ asOfDateIso: '2099-09-01', actorUserId: saUserId }),
      applyDueEmploymentChanges({ asOfDateIso: '2099-09-01', actorUserId: saUserId }),
    ])
    expect(runA.skipped.some((s) => s.id === concRecordId)).toBe(false)
    expect(runB.skipped.some((s) => s.id === concRecordId)).toBe(false)
    const concHistory = await prisma.employeeProbationHistory.findMany({
      where: { employeeId: concEmp.id },
    })
    expect(concHistory).toHaveLength(1)
    const concRecord = await prisma.employmentChangeRecord.findUnique({
      where: { id: concRecordId },
    })
    expect(concRecord?.appliedAt).not.toBeNull()
    const concEmpRow = await prisma.employee.findUnique({ where: { id: concEmp.id } })
    expect(concEmpRow?.probationStatus).toBe('CONFIRMED')
    const auditAfter = await prisma.auditLog.count({
      where: { entity: 'Employee', entityId: concEmp.id, action: 'EMPLOYMENT_PROBATION_UPDATE' },
    })
    expect(auditAfter - auditBefore).toBe(1)

    // 3. Omitted fields in scheduled transfer payload are not coerced to null
    const omitEmp = await createEmp('OMIT')
    const omitSched = await transferEmployee(
      makeReq(`http://localhost/api/employees/${omitEmp.id}/employment/transfer`, 'POST', {
        targetCompanyId: companyBId,
        sourceCompanyId: companyAId,
        deactivateSource: false,
        effectiveDate: '2099-10-01',
        reason: 'Future transfer with omitted optional fields',
      }),
      { params: Promise.resolve({ id: omitEmp.id }) }
    )
    expect(omitSched.status).toBe(200)
    expect((await omitSched.json()).data.scheduled).toBe(true)
    const omitRecord = await prisma.employmentChangeRecord.findFirst({
      where: { employeeId: omitEmp.id, changeType: 'COMPANY_TRANSFER', appliedAt: null },
      orderBy: { createdAt: 'desc' },
    })
    expect(omitRecord).not.toBeNull()
    const omitNv = omitRecord!.newValue as Record<string, unknown>
    expect('managerId' in omitNv).toBe(false)
    expect('departmentId' in omitNv).toBe(false)
    expect('designationId' in omitNv).toBe(false)
    expect('designationText' in omitNv).toBe(false)
    expect('companyJoinedAt' in omitNv).toBe(false)
    expect('locationId' in omitNv).toBe(false)
    expect('workMode' in omitNv).toBe(false)
    expect('employmentType' in omitNv).toBe(false)
    const omitApply = await applyDueEmploymentChanges({
      asOfDateIso: '2099-10-01',
      actorUserId: saUserId,
    })
    expect(omitApply.applied).toBeGreaterThanOrEqual(1)
    const omitPrimaryB = await prisma.employeeCompanyAssignment.findUnique({
      where: { employeeId_companyId: { employeeId: omitEmp.id, companyId: companyBId } },
    })
    const omitEmpRow = await prisma.employee.findUnique({ where: { id: omitEmp.id } })
    expect(omitPrimaryB?.isPrimary).toBe(true)
    expect(omitPrimaryB?.isActive).toBe(true)
    expect(omitPrimaryB?.managerId).toBe(mgrBId)
    expect(omitPrimaryB?.designation).toBe('Analyst')
    expect(omitEmpRow?.managerId).toBe(mgrBId)
    expect(omitEmpRow?.designation).toBe('Analyst')
    const omitLoaded = await prisma.employmentChangeRecord.findUnique({
      where: { id: omitRecord!.id },
    })
    expect(omitLoaded?.appliedAt).not.toBeNull()
  })
})
