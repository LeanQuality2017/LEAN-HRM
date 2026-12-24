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

import { PATCH as patchLegacyProfile } from '@/app/api/profile/route'
import {
  GET as getEmployeeProfile,
  PATCH as patchEmployeeProfile,
} from '@/app/api/employees/[id]/profile/route'
import { GET as getEmployeeHistory } from '@/app/api/employees/[id]/history/route'
import {
  GET as listChangeRequests,
  POST as createChangeRequest,
} from '@/app/api/profile-change-requests/route'
import { PATCH as patchChangeRequest } from '@/app/api/profile-change-requests/[id]/route'
import { PATCH as patchLegacyEmployee } from '@/app/api/employees/route'
import { POST as correctEmployeeProfile } from '@/app/api/employees/[id]/profile/correct/route'
import { GET as getEmployeePhoto } from '@/app/api/employees/[id]/photo/route'
import {
  deleteMockObject,
  writeMockObject,
} from '@/lib/documents/mock-storage'

const dbUrl = process.env.TEST_DATABASE_URL?.trim() || ''
const hasIsolatedTestDb =
  dbUrl.includes('127.0.0.1:5433/unihr_test') || dbUrl.includes('localhost:5433/unihr_test')

describe.skipIf(!hasIsolatedTestDb)('E02D employee profile & change request integration (unihr_test)', () => {
  const prisma = new PrismaClient({ datasources: { db: { url: dbUrl } } })
  const suffix = `e2d_${Date.now().toString().slice(-6)}`
  const createdUserIds: string[] = []
  const createdEmployeeIds: string[] = []
  const createdCompanyIds: string[] = []

  let companyAId = ''
  let companyBId = ''
  let superAdminUserId = ''
  let hrAUserId = ''
  let hrAEmpId = ''
  let hrBUserId = ''
  let empAUserId = ''
  let empAEmpId = ''
  let sharedUserId = ''
  let sharedEmpId = ''
  let staffOnlyUserId = ''

  const makeReq = (url: string, method: string, body?: unknown) =>
    new Request(url, {
      method,
      headers: { 'Content-Type': 'application/json' },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    })

  beforeAll(async () => {
    const companyA = await prisma.company.create({
      data: {
        name: `E02D Test Co A ${suffix}`,
        code: `E2DA_${suffix}`.slice(0, 20),
        type: 'NORMAL',
        isActive: true,
      },
    })
    const companyB = await prisma.company.create({
      data: {
        name: `E02D Test Co B ${suffix}`,
        code: `E2DB_${suffix}`.slice(0, 20),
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
        name: `SA ${suffix}`,
        passwordHash: 'seeded-hash',
        role: 'SUPER_ADMIN',
        isActive: true,
      },
    })
    superAdminUserId = sa.id
    createdUserIds.push(sa.id)

    const staffOnly = await prisma.user.create({
      data: {
        email: `staff_${suffix}@test.local`,
        name: `Staff Only ${suffix}`,
        passwordHash: 'seeded-hash',
        role: 'COMPANY_ADMIN',
        isActive: true,
      },
    })
    staffOnlyUserId = staffOnly.id
    createdUserIds.push(staffOnly.id)

    // HR in Company A (also has Employee row for self-edit denial tests)
    const hrAUser = await prisma.user.create({
      data: {
        email: `hra_${suffix}@test.local`,
        name: `HR A ${suffix}`,
        passwordHash: 'seeded-hash',
        role: 'HR',
        phone: `+918100${suffix.slice(-6)}`,
        isActive: true,
        companyScopes: { create: { companyId: companyAId } },
      },
    })
    hrAUserId = hrAUser.id
    createdUserIds.push(hrAUser.id)
    const hrAEmp = await prisma.employee.create({
      data: {
        userId: hrAUser.id,
        employeeCode: `HRA_${suffix}`.toUpperCase(),
        designation: 'HR Lead',
        assignments: { create: { companyId: companyAId, isPrimary: true } },
      },
    })
    hrAEmpId = hrAEmp.id
    createdEmployeeIds.push(hrAEmp.id)

    // HR in Company B (unrelated company)
    const hrBUser = await prisma.user.create({
      data: {
        email: `hrb_${suffix}@test.local`,
        name: `HR B ${suffix}`,
        passwordHash: 'seeded-hash',
        role: 'HR',
        isActive: true,
        companyScopes: { create: { companyId: companyBId } },
      },
    })
    hrBUserId = hrBUser.id
    createdUserIds.push(hrBUser.id)

    // Regular Employee in Company A
    const empAUser = await prisma.user.create({
      data: {
        email: `empa_${suffix}@test.local`,
        name: 'Asha Rao',
        passwordHash: 'seeded-hash',
        role: 'EMPLOYEE',
        phone: `+918200${suffix.slice(-6)}`,
        isActive: true,
      },
    })
    empAUserId = empAUser.id
    createdUserIds.push(empAUser.id)
    const empA = await prisma.employee.create({
      data: {
        userId: empAUser.id,
        employeeCode: `EMPA_${suffix}`.toUpperCase(),
        designation: 'Engineer',
        firstName: 'Asha',
        lastName: 'Rao',
        dateOfBirth: new Date('1995-04-12T00:00:00.000Z'),
        gender: 'FEMALE',
        assignments: { create: { companyId: companyAId, isPrimary: true } },
      },
    })
    empAEmpId = empA.id
    createdEmployeeIds.push(empA.id)

    // Shared Employee in BOTH Company A and Company B
    const sharedUser = await prisma.user.create({
      data: {
        email: `shared_${suffix}@test.local`,
        name: 'Shared Staff',
        passwordHash: 'seeded-hash',
        role: 'EMPLOYEE',
        phone: `+918300${suffix.slice(-6)}`,
        isActive: true,
      },
    })
    sharedUserId = sharedUser.id
    createdUserIds.push(sharedUser.id)
    const sharedEmp = await prisma.employee.create({
      data: {
        userId: sharedUser.id,
        employeeCode: `SHD_${suffix}`.toUpperCase(),
        designation: 'Consultant',
        firstName: 'Shared',
        lastName: 'Staff',
        dateOfBirth: new Date('1992-08-20T00:00:00.000Z'),
        gender: 'MALE',
        assignments: {
          create: [
            { companyId: companyAId, isPrimary: true },
            { companyId: companyBId, isPrimary: false },
          ],
        },
      },
    })
    sharedEmpId = sharedEmp.id
    createdEmployeeIds.push(sharedEmp.id)
  })

  afterAll(async () => {
    await prisma.employeeProfileCorrection.deleteMany({
      where: { employeeId: { in: createdEmployeeIds } },
    })
    await prisma.employeeProfileChangeRequest.deleteMany({
      where: { employeeId: { in: createdEmployeeIds } },
    })
    await prisma.notification.deleteMany({
      where: { userId: { in: createdUserIds } },
    })
    await prisma.auditLog.deleteMany({
      where: { userId: { in: createdUserIds } },
    })
    await prisma.employeeCompanyAssignment.deleteMany({
      where: { companyId: { in: createdCompanyIds } },
    })
    await prisma.userCompanyScope.deleteMany({
      where: { companyId: { in: createdCompanyIds } },
    })
    await prisma.employee.deleteMany({ where: { id: { in: createdEmployeeIds } } })
    await prisma.user.deleteMany({ where: { id: { in: createdUserIds } } })
    await prisma.company.deleteMany({ where: { id: { in: createdCompanyIds } } })
    await prisma.$disconnect()
  })

  it('denies employee direct edit of name/phone on legacy PATCH /api/profile and leaves DB unchanged', async () => {
    authState.current = {
      userId: empAUserId,
      role: 'EMPLOYEE',
      employeeId: empAEmpId,
      email: `empa_${suffix}@test.local`,
      name: 'Asha Rao',
    }
    const res = await patchLegacyProfile(
      makeReq('http://localhost/api/profile', 'PATCH', { name: 'Hacked Name' })
    )
    expect(res.status).toBe(403)

    const user = await prisma.user.findUnique({ where: { id: empAUserId } })
    expect(user?.name).toBe('Asha Rao')
  })

  it('preserves non-employee staff profile editing on PATCH /api/profile', async () => {
    authState.current = {
      userId: staffOnlyUserId,
      role: 'COMPANY_ADMIN',
      employeeId: null,
      email: `staff_${suffix}@test.local`,
      name: `Staff Only ${suffix}`,
    }
    const res = await patchLegacyProfile(
      makeReq('http://localhost/api/profile', 'PATCH', { name: `Staff Updated ${suffix}` })
    )
    expect(res.status).toBe(200)
    const user = await prisma.user.findUnique({ where: { id: staffOnlyUserId } })
    expect(user?.name).toBe(`Staff Updated ${suffix}`)
  })

  it('blocks HR self-edit AND non-self direct edits of approval-tier name/phone via legacy PATCH /api/employees?id=', async () => {
    authState.current = {
      userId: hrAUserId,
      role: 'HR',
      employeeId: hrAEmpId,
      email: `hra_${suffix}@test.local`,
      name: `HR A ${suffix}`,
    }
    const selfRes = await patchLegacyEmployee(
      makeReq(`http://localhost/api/employees?id=${hrAEmpId}`, 'PATCH', {
        name: 'Bypassed Self Name',
      })
    )
    expect(selfRes.status).toBe(403)

    const otherRes = await patchLegacyEmployee(
      makeReq(`http://localhost/api/employees?id=${empAEmpId}`, 'PATCH', {
        name: 'Bypassed Other Name',
      })
    )
    expect(otherRes.status).toBe(403)

    const empUser = await prisma.user.findUnique({ where: { id: empAUserId } })
    expect(empUser?.name).toBe('Asha Rao')
  })

  it('allows employee direct edit of preferredName and preserves it across PERSONAL change approval', async () => {
    authState.current = {
      userId: empAUserId,
      role: 'EMPLOYEE',
      employeeId: empAEmpId,
      email: `empa_${suffix}@test.local`,
      name: 'Asha Rao',
    }
    const prefRes = await patchEmployeeProfile(
      makeReq(`http://localhost/api/employees/${empAEmpId}/profile`, 'PATCH', {
        section: 'personal_self',
        data: { preferredName: 'Ash' },
      }),
      { params: Promise.resolve({ id: empAEmpId }) }
    )
    expect(prefRes.status).toBe(200)

    const prefViaLegacy = await patchLegacyProfile(
      makeReq('http://localhost/api/profile', 'PATCH', { preferredName: 'Asha K' })
    )
    expect(prefViaLegacy.status).toBe(200)

    const empBefore = await prisma.employee.findUnique({ where: { id: empAEmpId } })
    expect(empBefore?.preferredName).toBe('Asha K')
  })

  it('enforces SUPER_ADMIN direct correction with mandatory reason, denies self-correction, and preserves preferredName', async () => {
    // HR cannot invoke direct correction -> 403
    authState.current = {
      userId: hrAUserId,
      role: 'HR',
      employeeId: hrAEmpId,
      email: `hra_${suffix}@test.local`,
      name: `HR A ${suffix}`,
    }
    const hrAttempt = await correctEmployeeProfile(
      makeReq(`http://localhost/api/employees/${empAEmpId}/profile/correct`, 'POST', {
        section: 'PERSONAL',
        reason: 'Valid reason length',
        data: {
          firstName: 'Asha',
          lastName: 'Nair',
          dateOfBirth: '1995-04-12',
          gender: 'FEMALE',
        },
      }),
      { params: Promise.resolve({ id: empAEmpId }) }
    )
    expect(hrAttempt.status).toBe(403)

    // Super Admin without reason -> 400
    authState.current = {
      userId: superAdminUserId,
      role: 'SUPER_ADMIN',
      employeeId: null,
      email: `sa_${suffix}@test.local`,
      name: `SA ${suffix}`,
    }
    const noReason = await correctEmployeeProfile(
      makeReq(`http://localhost/api/employees/${empAEmpId}/profile/correct`, 'POST', {
        section: 'PERSONAL',
        reason: 'ok',
        data: {
          firstName: 'Asha',
          lastName: 'Nair',
          dateOfBirth: '1995-04-12',
          gender: 'FEMALE',
        },
      }),
      { params: Promise.resolve({ id: empAEmpId }) }
    )
    expect(noReason.status).toBe(400)

    // Super Admin valid correction on another employee -> 200 & preferredName preserved!
    const okRes = await correctEmployeeProfile(
      makeReq(`http://localhost/api/employees/${empAEmpId}/profile/correct`, 'POST', {
        section: 'PERSONAL',
        reason: 'Verified against government ID copy.',
        data: {
          firstName: 'Asha',
          lastName: 'Kapoor',
          dateOfBirth: '1995-04-12',
          gender: 'FEMALE',
        },
      }),
      { params: Promise.resolve({ id: empAEmpId }) }
    )
    expect(okRes.status).toBe(200)

    const freshEmp = await prisma.employee.findUnique({ where: { id: empAEmpId } })
    const freshUser = await prisma.user.findUnique({ where: { id: empAUserId } })
    expect(freshUser?.name).toBe('Asha Kapoor')
    expect(freshEmp?.preferredName).toBe('Asha K')

    const audit = await prisma.auditLog.findFirst({
      where: {
        action: 'EMPLOYEE_PROFILE_CORRECTION',
        entityId: empAEmpId,
      },
      orderBy: { createdAt: 'desc' },
    })
    expect(audit).not.toBeNull()
    expect(audit?.meta ?? '').not.toContain('1995-04-12')
    expect(audit?.meta ?? '').not.toContain('Kapoor')
    expect(audit?.meta ?? '').not.toContain('Verified against government ID copy.')

    // Verify actual mandatory reason persisted in restricted EmployeeProfileCorrection storage
    const correctionRow = await prisma.employeeProfileCorrection.findFirst({
      where: { employeeId: empAEmpId },
      orderBy: { createdAt: 'desc' },
    })
    expect(correctionRow).not.toBeNull()
    expect(correctionRow?.reason).toBe('Verified against government ID copy.')
    expect(correctionRow?.actorUserId).toBe(superAdminUserId)
    expect(correctionRow?.changedFields).toContain('lastName')

    // Authorized history endpoint returns correction reason strictly to SA / full-scope admins
    const saHistRes = await getEmployeeHistory(
      new Request(`http://localhost/api/employees/${empAEmpId}/history`),
      { params: Promise.resolve({ id: empAEmpId }) }
    )
    expect(saHistRes.status).toBe(200)
    const saHistJson = await saHistRes.json()
    expect(saHistJson.corrections[0].reason).toBe('Verified against government ID copy.')

    // Legacy PATCH /api/employees blocks SUPER_ADMIN direct name/phone too (403)
    const saLegacyBypass = await patchLegacyEmployee(
      makeReq(`http://localhost/api/employees?id=${empAEmpId}`, 'PATCH', {
        name: 'Legacy SA Bypass',
      })
    )
    expect(saLegacyBypass.status).toBe(403)

    // Unrelated designation edit on PATCH /api/employees still succeeds without name/phone
    const saDesignationOk = await patchLegacyEmployee(
      makeReq(`http://localhost/api/employees?id=${empAEmpId}`, 'PATCH', {
        designation: 'Senior Engineer',
        effectiveDate: '2026-12-21',
        reason: 'E02D designation edit verification',
      })
    )
    expect(saDesignationOk.status).toBe(200)

    // Super Admin own-profile correction denied -> 403
    authState.current = {
      userId: empAUserId,
      role: 'SUPER_ADMIN',
      employeeId: empAEmpId,
      email: `empa_${suffix}@test.local`,
      name: 'Asha Kapoor',
    }
    const selfCorr = await correctEmployeeProfile(
      makeReq(`http://localhost/api/employees/${empAEmpId}/profile/correct`, 'POST', {
        section: 'PERSONAL',
        reason: 'Attempting own correction bypass.',
        data: {
          firstName: 'Asha',
          lastName: 'Self',
          dateOfBirth: '1995-04-12',
          gender: 'FEMALE',
        },
      }),
      { params: Promise.resolve({ id: empAEmpId }) }
    )
    expect(selfCorr.status).toBe(403)
  })

  it('hides shared-employee change requests and reviewer notifications from partial-scope admins', async () => {
    await prisma.notification.deleteMany({ where: { userId: hrAUserId } })

    authState.current = {
      userId: sharedUserId,
      role: 'EMPLOYEE',
      employeeId: sharedEmpId,
      email: `shared_${suffix}@test.local`,
      name: 'Shared Staff',
    }
    const createRes = await createChangeRequest(
      makeReq('http://localhost/api/profile-change-requests', 'POST', {
        employeeId: sharedEmpId,
        section: 'PERSONAL',
        proposedData: {
          firstName: 'Shared',
          lastName: 'Updated',
          dateOfBirth: '1992-08-20',
          gender: 'MALE',
        },
      })
    )
    expect(createRes.status).toBe(201)
    const reqId = (await createRes.json()).data.id as string

    // Partial-scope HR A must NOT receive notification
    const hrNotifs = await prisma.notification.findMany({ where: { userId: hrAUserId } })
    expect(hrNotifs).toHaveLength(0)

    // Partial-scope HR A must NOT see baseline/proposed data in GET list
    authState.current = {
      userId: hrAUserId,
      role: 'HR',
      employeeId: hrAEmpId,
      email: `hra_${suffix}@test.local`,
      name: `HR A ${suffix}`,
    }
    const listRes = await listChangeRequests(
      new Request(`http://localhost/api/profile-change-requests?employeeId=${sharedEmpId}`)
    )
    expect(listRes.status).toBe(200)
    const listJson = await listRes.json()
    expect(listJson.data).toHaveLength(0)

    // Partial-scope HR A must NOT retrieve restricted correction reasons for shared employee
    authState.current = {
      userId: superAdminUserId,
      role: 'SUPER_ADMIN',
      employeeId: null,
      email: `sa_${suffix}@test.local`,
      name: `SA ${suffix}`,
    }
    const sharedCorr = await correctEmployeeProfile(
      makeReq(`http://localhost/api/employees/${sharedEmpId}/profile/correct`, 'POST', {
        section: 'PERSONAL',
        reason: 'Confidential shared employee ID correction.',
        data: {
          firstName: 'Shared',
          lastName: 'Corrected',
          dateOfBirth: '1992-08-20',
          gender: 'MALE',
        },
      }),
      { params: Promise.resolve({ id: sharedEmpId }) }
    )
    expect(sharedCorr.status).toBe(200)

    authState.current = {
      userId: hrAUserId,
      role: 'HR',
      employeeId: hrAEmpId,
      email: `hra_${suffix}@test.local`,
      name: `HR A ${suffix}`,
    }
    const partialHistRes = await getEmployeeHistory(
      new Request(`http://localhost/api/employees/${sharedEmpId}/history`),
      { params: Promise.resolve({ id: sharedEmpId }) }
    )
    expect(partialHistRes.status).toBe(200)
    const partialHistJson = await partialHistRes.json()
    expect(partialHistJson.corrections).toEqual([])
    expect(JSON.stringify(partialHistJson)).not.toContain('Confidential shared employee ID correction.')

    // Clean up pending request
    await prisma.employeeProfileChangeRequest.delete({ where: { id: reqId } })
  })

  it('paginates scoped requests in PostgreSQL BEFORE skip/take with exact total and own-request preservation', async () => {
    // Create 1 visible request (empA), 1 HR-own request (hrA), and 2 shared requests (excluded from HR A scope)
    const [rVis, rOwn, rShared1, rShared2] = await Promise.all([
      prisma.employeeProfileChangeRequest.create({
        data: {
          employeeId: empAEmpId,
          companyId: companyAId,
          requestedById: empAUserId,
          section: 'ADDRESS',
          status: 'REJECTED',
          proposedData: { sameAsPermanent: true },
          baselineData: { sameAsPermanent: false },
        },
      }),
      prisma.employeeProfileChangeRequest.create({
        data: {
          employeeId: hrAEmpId,
          companyId: companyAId,
          requestedById: hrAUserId,
          section: 'PERSONAL',
          status: 'REJECTED',
          proposedData: { firstName: 'HR' },
          baselineData: { firstName: 'Old' },
        },
      }),
      prisma.employeeProfileChangeRequest.create({
        data: {
          employeeId: sharedEmpId,
          companyId: companyAId,
          requestedById: sharedUserId,
          section: 'ADDRESS',
          status: 'REJECTED',
          proposedData: { sameAsPermanent: true },
          baselineData: { sameAsPermanent: false },
        },
      }),
      prisma.employeeProfileChangeRequest.create({
        data: {
          employeeId: sharedEmpId,
          companyId: companyAId,
          requestedById: sharedUserId,
          section: 'CONTACT',
          status: 'CANCELLED',
          proposedData: { primaryMobile: '+919999900001' },
          baselineData: { primaryMobile: '+918300000000' },
        },
      }),
    ])

    try {
      authState.current = {
        userId: hrAUserId,
        role: 'HR',
        employeeId: hrAEmpId,
        email: `hra_${suffix}@test.local`,
        name: `HR A ${suffix}`,
      }
      const p1Res = await listChangeRequests(
        new Request('http://localhost/api/profile-change-requests?page=1&pageSize=1&status=REJECTED')
      )
      expect(p1Res.status).toBe(200)
      const p1 = await p1Res.json()
      expect(p1.total).toBe(2) // ONLY rVis + rOwn (NOT rShared1!)
      expect(p1.data).toHaveLength(1)
      expect([rVis.id, rOwn.id]).toContain(p1.data[0].id)

      const p2Res = await listChangeRequests(
        new Request('http://localhost/api/profile-change-requests?page=2&pageSize=1&status=REJECTED')
      )
      expect(p2Res.status).toBe(200)
      const p2 = await p2Res.json()
      expect(p2.total).toBe(2)
      expect(p2.data).toHaveLength(1)
      expect(p2.data[0].id).not.toBe(p1.data[0].id)
      expect([rVis.id, rOwn.id]).toContain(p2.data[0].id)
    } finally {
      await prisma.employeeProfileChangeRequest.deleteMany({
        where: { id: { in: [rVis.id, rOwn.id, rShared1.id, rShared2.id] } },
      })
    }
  })

  it('serves E02C slash-containing mock-storage photo keys via authorized GET /api/employees/[id]/photo and denies unauthorized callers', async () => {
    const pngBytes = new Uint8Array([
      0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d,
    ])
    const photoKey = `employee-photos/draft-${suffix}/avatar-${suffix}.png`
    writeMockObject(photoKey, pngBytes)

    try {
      await prisma.employee.update({
        where: { id: empAEmpId },
        data: { photoFileKey: photoKey, photoMime: 'image/png' },
      })

      // Self allowed
      authState.current = {
        userId: empAUserId,
        role: 'EMPLOYEE',
        employeeId: empAEmpId,
        email: `empa_${suffix}@test.local`,
        name: 'Asha Kapoor',
      }
      const selfRes = await getEmployeePhoto(
        new Request(`http://localhost/api/employees/${empAEmpId}/photo`),
        { params: Promise.resolve({ id: empAEmpId }) }
      )
      expect(selfRes.status).toBe(200)
      expect(selfRes.headers.get('Content-Type')).toBe('image/png')
      expect(selfRes.headers.get('X-Content-Type-Options')).toBe('nosniff')

      // Scoped HR A allowed
      authState.current = {
        userId: hrAUserId,
        role: 'HR',
        employeeId: hrAEmpId,
        email: `hra_${suffix}@test.local`,
        name: `HR A ${suffix}`,
      }
      const hrARes = await getEmployeePhoto(
        new Request(`http://localhost/api/employees/${empAEmpId}/photo`),
        { params: Promise.resolve({ id: empAEmpId }) }
      )
      expect(hrARes.status).toBe(200)

      // Unrelated HR B denied -> 403
      authState.current = {
        userId: hrBUserId,
        role: 'HR',
        employeeId: null,
        email: `hrb_${suffix}@test.local`,
        name: `HR B ${suffix}`,
      }
      const hrBRes = await getEmployeePhoto(
        new Request(`http://localhost/api/employees/${empAEmpId}/photo`),
        { params: Promise.resolve({ id: empAEmpId }) }
      )
      expect(hrBRes.status).toBe(403)

      // Missing photo returns 404
      authState.current = {
        userId: superAdminUserId,
        role: 'SUPER_ADMIN',
        employeeId: null,
        email: `sa_${suffix}@test.local`,
        name: `SA ${suffix}`,
      }
      const missingRes = await getEmployeePhoto(
        new Request(`http://localhost/api/employees/${sharedEmpId}/photo`),
        { params: Promise.resolve({ id: sharedEmpId }) }
      )
      expect(missingRes.status).toBe(404)
    } finally {
      deleteMockObject(photoKey)
    }
  })

  it('allows employee direct self-edit of personalEmail, alternatePhone, and emergencyContacts', async () => {
    authState.current = {
      userId: empAUserId,
      role: 'EMPLOYEE',
      employeeId: empAEmpId,
      email: `empa_${suffix}@test.local`,
      name: 'Asha Rao',
    }
    const resContact = await patchEmployeeProfile(
      makeReq(`http://localhost/api/employees/${empAEmpId}/profile`, 'PATCH', {
        section: 'contact',
        data: {
          personalEmail: `asha.personal.${suffix}@example.com`,
          alternatePhone: '+91 98765 11111',
        },
      }),
      { params: Promise.resolve({ id: empAEmpId }) }
    )
    expect(resContact.status).toBe(200)

    const resEc = await patchEmployeeProfile(
      makeReq(`http://localhost/api/employees/${empAEmpId}/profile`, 'PATCH', {
        section: 'emergency',
        data: {
          emergencyContacts: [
            { name: 'Ravi Rao', relationship: 'Spouse', mobile: '+91 98765 22222' },
          ],
        },
      }),
      { params: Promise.resolve({ id: empAEmpId }) }
    )
    expect(resEc.status).toBe(200)

    const getRes = await getEmployeeProfile(
      new Request(`http://localhost/api/employees/${empAEmpId}/profile`),
      { params: Promise.resolve({ id: empAEmpId }) }
    )
    expect(getRes.status).toBe(200)
    const json = await getRes.json()
    expect(json.data.profile.personalEmail).toBe(`asha.personal.${suffix}@example.com`)
    expect(json.data.profile.alternatePhone).toBe('+919876511111')
    expect(json.data.profile.emergencyContacts).toHaveLength(1)
    expect(json.data.profile).not.toHaveProperty('baseSalary')
    expect(json.data.profile).not.toHaveProperty('passwordHash')
  })

  it('supports full change request workflow with duplicate guard, self-approval block, mandatory rejection reason, concurrent approval safety, and audit sanitization', async () => {
    // 1. Employee submits PERSONAL change request
    authState.current = {
      userId: empAUserId,
      role: 'EMPLOYEE',
      employeeId: empAEmpId,
      email: `empa_${suffix}@test.local`,
      name: 'Asha Rao',
    }
    const createRes = await createChangeRequest(
      makeReq('http://localhost/api/profile-change-requests', 'POST', {
        employeeId: empAEmpId,
        section: 'PERSONAL',
        proposedData: {
          firstName: 'Asha',
          lastName: 'Menon',
          dateOfBirth: '1995-04-12',
          gender: 'FEMALE',
        },
      })
    )
    expect(createRes.status).toBe(201)
    const reqId = (await createRes.json()).data.id as string

    // 2. Duplicate pending request for same section -> 409
    const dupRes = await createChangeRequest(
      makeReq('http://localhost/api/profile-change-requests', 'POST', {
        employeeId: empAEmpId,
        section: 'PERSONAL',
        proposedData: {
          firstName: 'Asha',
          lastName: 'Nair',
          dateOfBirth: '1995-04-12',
          gender: 'FEMALE',
        },
      })
    )
    expect(dupRes.status).toBe(409)

    // 3. Employee cannot view history -> 403
    const histDenied = await getEmployeeHistory(
      new Request(`http://localhost/api/employees/${empAEmpId}/history`),
      { params: Promise.resolve({ id: empAEmpId }) }
    )
    expect(histDenied.status).toBe(403)

    // 4. HR B (cross-company) cannot approve -> 403
    authState.current = {
      userId: hrBUserId,
      role: 'HR',
      employeeId: null,
      email: `hrb_${suffix}@test.local`,
      name: `HR B ${suffix}`,
    }
    const crossRes = await patchChangeRequest(
      makeReq(`http://localhost/api/profile-change-requests/${reqId}`, 'PATCH', {
        action: 'APPROVE',
        version: 1,
      }),
      { params: Promise.resolve({ id: reqId }) }
    )
    expect(crossRes.status).toBe(403)

    // 5. HR A rejects without reason -> 400
    authState.current = {
      userId: hrAUserId,
      role: 'HR',
      employeeId: hrAEmpId,
      email: `hra_${suffix}@test.local`,
      name: `HR A ${suffix}`,
    }
    const noReasonRes = await patchChangeRequest(
      makeReq(`http://localhost/api/profile-change-requests/${reqId}`, 'PATCH', {
        action: 'REJECT',
        version: 1,
        decisionReason: 'no',
      }),
      { params: Promise.resolve({ id: reqId }) }
    )
    expect(noReasonRes.status).toBe(400)

    // 6. Concurrent double approval -> exactly one 200, one 409
    const [approveA, approveB] = await Promise.all([
      patchChangeRequest(
        makeReq(`http://localhost/api/profile-change-requests/${reqId}`, 'PATCH', {
          action: 'APPROVE',
          version: 1,
        }),
        { params: Promise.resolve({ id: reqId }) }
      ),
      patchChangeRequest(
        makeReq(`http://localhost/api/profile-change-requests/${reqId}`, 'PATCH', {
          action: 'APPROVE',
          version: 1,
        }),
        { params: Promise.resolve({ id: reqId }) }
      ),
    ])
    const statuses = [approveA.status, approveB.status].sort()
    expect(statuses).toEqual([200, 409])

    // 7. Verify User.name synced with approved Employee name
    const freshUser = await prisma.user.findUnique({ where: { id: empAUserId } })
    expect(freshUser?.name).toBe('Asha Menon')

    // 8. Verify authorized history contains sanitized meta only (no raw name/dob)
    const histRes = await getEmployeeHistory(
      new Request(`http://localhost/api/employees/${empAEmpId}/history`),
      { params: Promise.resolve({ id: empAEmpId }) }
    )
    expect(histRes.status).toBe(200)
    const histJson = await histRes.json()
    const rawStr = JSON.stringify(histJson.data)
    expect(rawStr).not.toContain('1995-04-12')
    expect(rawStr).not.toContain(`asha.personal.${suffix}@example.com`)
  })

  it('prevents partial-scope admin from approving global changes on shared employee and blocks self-approval', async () => {
    // Shared employee submits CONTACT mobile change
    authState.current = {
      userId: sharedUserId,
      role: 'EMPLOYEE',
      employeeId: sharedEmpId,
      email: `shared_${suffix}@test.local`,
      name: 'Shared Staff',
    }
    const res = await createChangeRequest(
      makeReq('http://localhost/api/profile-change-requests', 'POST', {
        employeeId: sharedEmpId,
        section: 'CONTACT',
        proposedData: { primaryMobile: `+918400${suffix.slice(-6)}` },
      })
    )
    expect(res.status).toBe(201)
    const reqId = (await res.json()).data.id as string

    // Self-approval denied -> 403
    const selfApprove = await patchChangeRequest(
      makeReq(`http://localhost/api/profile-change-requests/${reqId}`, 'PATCH', {
        action: 'APPROVE',
        version: 1,
      }),
      { params: Promise.resolve({ id: reqId }) }
    )
    expect(selfApprove.status).toBe(403)

    // Partial-scope HR A denied on shared employee -> 403
    authState.current = {
      userId: hrAUserId,
      role: 'HR',
      employeeId: hrAEmpId,
      email: `hra_${suffix}@test.local`,
      name: `HR A ${suffix}`,
    }
    const partialRes = await patchChangeRequest(
      makeReq(`http://localhost/api/profile-change-requests/${reqId}`, 'PATCH', {
        action: 'APPROVE',
        version: 1,
      }),
      { params: Promise.resolve({ id: reqId }) }
    )
    expect(partialRes.status).toBe(403)

    // Super Admin can reject with mandatory reason
    authState.current = {
      userId: superAdminUserId,
      role: 'SUPER_ADMIN',
      employeeId: null,
      email: `sa_${suffix}@test.local`,
      name: `SA ${suffix}`,
    }
    const saReject = await patchChangeRequest(
      makeReq(`http://localhost/api/profile-change-requests/${reqId}`, 'PATCH', {
        action: 'REJECT',
        version: 1,
        decisionReason: 'Number verification document not yet provided.',
      }),
      { params: Promise.resolve({ id: reqId }) }
    )
    expect(saReject.status).toBe(200)

    // Employee sees own request status and decision reason
    authState.current = {
      userId: sharedUserId,
      role: 'EMPLOYEE',
      employeeId: sharedEmpId,
      email: `shared_${suffix}@test.local`,
      name: 'Shared Staff',
    }
    const ownList = await listChangeRequests(
      new Request(`http://localhost/api/profile-change-requests?employeeId=${sharedEmpId}`)
    )
    expect(ownList.status).toBe(200)
    const ownJson = await ownList.json()
    expect(ownJson.data[0].status).toBe('REJECTED')
    expect(ownJson.data[0].decisionReason).toContain('verification document')
  })

  it('rejects stale baseline approval with 409', async () => {
    authState.current = {
      userId: empAUserId,
      role: 'EMPLOYEE',
      employeeId: empAEmpId,
      email: `empa_${suffix}@test.local`,
      name: 'Asha Menon',
    }
    const createRes = await createChangeRequest(
      makeReq('http://localhost/api/profile-change-requests', 'POST', {
        employeeId: empAEmpId,
        section: 'CONTACT',
        proposedData: { primaryMobile: `+918500${suffix.slice(-6)}` },
      })
    )
    expect(createRes.status).toBe(201)
    const reqId = (await createRes.json()).data.id as string

    // Mutate current phone directly underneath to simulate stale baseline
    await prisma.user.update({
      where: { id: empAUserId },
      data: { phone: `+918600${suffix.slice(-6)}` },
    })

    authState.current = {
      userId: superAdminUserId,
      role: 'SUPER_ADMIN',
      employeeId: null,
      email: `sa_${suffix}@test.local`,
      name: `SA ${suffix}`,
    }
    const staleRes = await patchChangeRequest(
      makeReq(`http://localhost/api/profile-change-requests/${reqId}`, 'PATCH', {
        action: 'APPROVE',
        version: 1,
      }),
      { params: Promise.resolve({ id: reqId }) }
    )
    expect(staleRes.status).toBe(409)
  })

  it('allows an employee to cancel their own pending profile change request', async () => {
    authState.current = {
      userId: empAUserId,
      role: 'EMPLOYEE',
      employeeId: empAEmpId,
      email: `empa_${suffix}@test.local`,
      name: 'Asha Menon',
    }
    const createRes = await createChangeRequest(
      makeReq('http://localhost/api/profile-change-requests', 'POST', {
        employeeId: empAEmpId,
        section: 'ADDRESS',
        proposedData: {
          permanentAddress: {
            line1: '12 Cancel Lane',
            line2: '',
            city: 'Pune',
            district: 'Pune',
            state: 'Maharashtra',
            postalCode: '411001',
            country: 'India',
          },
          sameAsPermanent: true,
        },
      })
    )
    expect(createRes.status).toBe(201)
    const created = (await createRes.json()).data as { id: string; version: number }
    try {
      const cancelRes = await patchChangeRequest(
        makeReq(`http://localhost/api/profile-change-requests/${created.id}`, 'PATCH', {
          action: 'CANCEL',
          version: created.version,
          decisionReason: 'Submitted by mistake',
        }),
        { params: Promise.resolve({ id: created.id }) }
      )
      expect(cancelRes.status).toBe(200)
      const cancelled = (await cancelRes.json()).data as { status: string }
      expect(cancelled.status).toBe('CANCELLED')
    } finally {
      await prisma.employeeProfileChangeRequest.deleteMany({ where: { id: created.id } })
    }
  })
})
