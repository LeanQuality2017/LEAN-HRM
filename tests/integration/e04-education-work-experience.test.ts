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

import {
  GET as getEducation,
  POST as createEducation,
} from '@/app/api/employees/[id]/education/route'
import {
  PATCH as patchEducation,
  DELETE as deleteEducation,
} from '@/app/api/employees/[id]/education/[recordId]/route'
import {
  GET as getWorkExp,
  PATCH as patchExperienceType,
  POST as createWorkExp,
} from '@/app/api/employees/[id]/work-experience/route'
import {
  PATCH as patchWorkExp,
  DELETE as deleteWorkExp,
} from '@/app/api/employees/[id]/work-experience/[recordId]/route'

const dbUrl = process.env.TEST_DATABASE_URL?.trim() || ''
const hasIsolatedTestDb =
  dbUrl.includes('127.0.0.1:5433/unihr_test') || dbUrl.includes('localhost:5433/unihr_test')

describe.skipIf(!hasIsolatedTestDb)('E04 education & work experience integration (unihr_test)', () => {
  const prisma = new PrismaClient({ datasources: { db: { url: dbUrl } } })
  const suffix = `e04_${Date.now().toString().slice(-6)}`
  const createdUserIds: string[] = []
  const createdEmployeeIds: string[] = []
  const createdCompanyIds: string[] = []

  let companyAId = ''
  let companyBId = ''
  let saUserId = ''
  let hrAUserId = ''
  let caAUserId = ''
  let hrBUserId = ''
  let empAUserId = ''
  let empAId = ''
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
        name: `E04 Test Co A ${suffix}`,
        code: `E04A_${suffix}`.slice(0, 20),
        type: 'NORMAL',
        isActive: true,
      },
    })
    const companyB = await prisma.company.create({
      data: {
        name: `E04 Test Co B ${suffix}`,
        code: `E04B_${suffix}`.slice(0, 20),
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
        name: 'SA E04',
        passwordHash: 'unused',
        role: 'SUPER_ADMIN',
        isActive: true,
      },
    })
    saUserId = sa.id
    createdUserIds.push(sa.id)

    const hrA = await prisma.user.create({
      data: {
        email: `hra_${suffix}@test.local`,
        name: 'HR A E04',
        passwordHash: 'unused',
        role: 'HR',
        isActive: true,
        companyScopes: { create: { companyId: companyAId } },
      },
    })
    hrAUserId = hrA.id
    createdUserIds.push(hrA.id)

    const caA = await prisma.user.create({
      data: {
        email: `caa_${suffix}@test.local`,
        name: 'CA A E04',
        passwordHash: 'unused',
        role: 'COMPANY_ADMIN',
        isActive: true,
        companyScopes: { create: { companyId: companyAId } },
      },
    })
    caAUserId = caA.id
    createdUserIds.push(caA.id)

    const hrB = await prisma.user.create({
      data: {
        email: `hrb_${suffix}@test.local`,
        name: 'HR B E04',
        passwordHash: 'unused',
        role: 'HR',
        isActive: true,
        companyScopes: { create: { companyId: companyBId } },
      },
    })
    hrBUserId = hrB.id
    createdUserIds.push(hrB.id)

    const empAUser = await prisma.user.create({
      data: {
        email: `empa_${suffix}@test.local`,
        name: 'Emp A E04',
        passwordHash: 'unused',
        role: 'EMPLOYEE',
        isActive: true,
      },
    })
    empAUserId = empAUser.id
    createdUserIds.push(empAUser.id)

    const empA = await prisma.employee.create({
      data: {
        userId: empAUser.id,
        employeeCode: `E04A${suffix}`.toUpperCase(),
        designation: 'Engineer',
        assignments: { create: { companyId: companyAId, isPrimary: true, isActive: true } },
      },
    })
    empAId = empA.id
    createdEmployeeIds.push(empA.id)

    const sharedUser = await prisma.user.create({
      data: {
        email: `shared_${suffix}@test.local`,
        name: 'Shared E04',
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
        employeeCode: `E04S${suffix}`.toUpperCase(),
        designation: 'Shared Staff',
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
    await prisma.auditLog.deleteMany({
      where: { userId: { in: createdUserIds } },
    })
    await prisma.employeeEducation.deleteMany({
      where: { employeeId: { in: createdEmployeeIds } },
    })
    await prisma.employeeWorkExperience.deleteMany({
      where: { employeeId: { in: createdEmployeeIds } },
    })
    await prisma.employeeCompanyAssignment.deleteMany({
      where: { employeeId: { in: createdEmployeeIds } },
    })
    await prisma.employee.deleteMany({
      where: { id: { in: createdEmployeeIds } },
    })
    await prisma.userCompanyScope.deleteMany({
      where: { OR: [{ userId: { in: createdUserIds } }, { companyId: { in: createdCompanyIds } }] },
    })
    await prisma.user.deleteMany({
      where: { id: { in: createdUserIds } },
    })
    await prisma.company.deleteMany({
      where: { id: { in: createdCompanyIds } },
    })
    await prisma.$disconnect()
  })

  it('supports multiple education records with single highest qualification enforced', async () => {
    authState.current = {
      userId: hrAUserId,
      role: 'HR',
      employeeId: null,
      email: `hra_${suffix}@test.local`,
      name: 'HR A E04',
    }

    const r1 = await createEducation(
      makeReq('http://localhost/api', 'POST', {
        qualification: 'B.Tech',
        specialization: 'Computer Science',
        institution: 'SPPU',
        yearOfPassing: 2019,
        isHighest: true,
      }),
      { params: Promise.resolve({ id: empAId }) }
    )
    expect(r1.status).toBe(201)
    const edu1 = (await r1.json()).data

    const r2 = await createEducation(
      makeReq('http://localhost/api', 'POST', {
        qualification: 'M.Tech',
        specialization: 'Data Science',
        institution: 'COEP',
        yearOfPassing: 2021,
        isHighest: true,
      }),
      { params: Promise.resolve({ id: empAId }) }
    )
    expect(r2.status).toBe(201)
    const edu2 = (await r2.json()).data

    const highestRows = await prisma.employeeEducation.findMany({
      where: { employeeId: empAId, isHighest: true },
    })
    expect(highestRows).toHaveLength(1)
    expect(highestRows[0].id).toBe(edu2.id)

    // Switch highest back to edu1 via PATCH
    const patchRes = await patchEducation(
      makeReq('http://localhost/api', 'PATCH', { isHighest: true }),
      { params: Promise.resolve({ id: empAId, recordId: edu1.id }) }
    )
    expect(patchRes.status).toBe(200)

    const highestAfterPatch = await prisma.employeeEducation.findMany({
      where: { employeeId: empAId, isHighest: true },
    })
    expect(highestAfterPatch).toHaveLength(1)
    expect(highestAfterPatch[0].id).toBe(edu1.id)

    // DB partial unique index rejects direct second highest
    await expect(
      prisma.employeeEducation.update({
        where: { id: edu2.id },
        data: { isHighest: true },
      })
    ).rejects.toThrow()

    // Delete edu2
    const delRes = await deleteEducation(makeReq('http://localhost/api', 'DELETE'), {
      params: Promise.resolve({ id: empAId, recordId: edu2.id }),
    })
    expect(delRes.status).toBe(200)
  })

  it('enforces Fresher/Experienced rules, chronological dates, and overlap-free totals', async () => {
    authState.current = {
      userId: caAUserId,
      role: 'COMPANY_ADMIN',
      employeeId: null,
      email: `caa_${suffix}@test.local`,
      name: 'CA A E04',
    }

    // Set Fresher first
    const fresherRes = await patchExperienceType(
      makeReq('http://localhost/api', 'PATCH', { experienceType: 'FRESHER' }),
      { params: Promise.resolve({ id: empAId }) }
    )
    expect(fresherRes.status).toBe(200)

    // Cannot add work experience while Fresher
    const blockedAdd = await createWorkExp(
      makeReq('http://localhost/api', 'POST', {
        companyName: 'Old Corp',
        designation: 'Analyst',
        joiningDate: '2020-01-01',
        lastWorkingDate: '2021-12-31',
      }),
      { params: Promise.resolve({ id: empAId }) }
    )
    expect(blockedAdd.status).toBe(400)

    // Switch to Experienced
    const expTypeRes = await patchExperienceType(
      makeReq('http://localhost/api', 'PATCH', { experienceType: 'EXPERIENCED' }),
      { params: Promise.resolve({ id: empAId }) }
    )
    expect(expTypeRes.status).toBe(200)

    // Chronological error rejected
    const badDates = await createWorkExp(
      makeReq('http://localhost/api', 'POST', {
        companyName: 'Bad Dates Co',
        designation: 'Dev',
        joiningDate: '2022-05-01',
        lastWorkingDate: '2022-04-01',
      }),
      { params: Promise.resolve({ id: empAId }) }
    )
    expect(badDates.status).toBe(400)

    // Add two overlapping employers: 2020-01-01..2021-12-31 & 2021-01-01..2022-12-31 => 3 years merged
    const w1 = await createWorkExp(
      makeReq('http://localhost/api', 'POST', {
        companyName: 'Alpha Tech',
        designation: 'Junior Developer',
        joiningDate: '2020-01-01',
        lastWorkingDate: '2021-12-31',
      }),
      { params: Promise.resolve({ id: empAId }) }
    )
    expect(w1.status).toBe(201)
    const w1Id = (await w1.json()).data.id

    const w2 = await createWorkExp(
      makeReq('http://localhost/api', 'POST', {
        companyName: 'Beta Systems',
        designation: 'Developer',
        joiningDate: '2021-01-01',
        lastWorkingDate: '2022-12-31',
      }),
      { params: Promise.resolve({ id: empAId }) }
    )
    expect(w2.status).toBe(201)
    const w2Id = (await w2.json()).data.id

    const getRes = await getWorkExp(makeReq('http://localhost/api', 'GET'), {
      params: Promise.resolve({ id: empAId }),
    })
    expect(getRes.status).toBe(200)
    const payload = (await getRes.json()).data
    expect(payload.summary.hasOverlaps).toBe(true)
    expect(payload.summary.years).toBe(3)
    expect(payload.summary.months).toBe(0)

    // Cannot switch back to Fresher while records exist
    const revertBlocked = await patchExperienceType(
      makeReq('http://localhost/api', 'PATCH', { experienceType: 'FRESHER' }),
      { params: Promise.resolve({ id: empAId }) }
    )
    expect(revertBlocked.status).toBe(400)

    // Update record designation
    const updRes = await patchWorkExp(
      makeReq('http://localhost/api', 'PATCH', { designation: 'Senior Developer' }),
      { params: Promise.resolve({ id: empAId, recordId: w1Id }) }
    )
    expect(updRes.status).toBe(200)

    // Cleanup second record so DB stays tidy for later checks
    const delW2 = await deleteWorkExp(makeReq('http://localhost/api', 'DELETE'), {
      params: Promise.resolve({ id: empAId, recordId: w2Id }),
    })
    expect(delW2.status).toBe(200)
  })

  it('enforces role restrictions, company isolation, and shared-employee global-field protection', async () => {
    // Employee can view own records only, cannot edit
    authState.current = {
      userId: empAUserId,
      role: 'EMPLOYEE',
      employeeId: empAId,
      email: `empa_${suffix}@test.local`,
      name: 'Emp A E04',
    }
    const selfEduGet = await getEducation(makeReq('http://localhost/api', 'GET'), {
      params: Promise.resolve({ id: empAId }),
    })
    expect(selfEduGet.status).toBe(200)
    expect((await selfEduGet.json()).data.permissions.canEdit).toBe(false)

    const selfEduPost = await createEducation(
      makeReq('http://localhost/api', 'POST', {
        qualification: 'Self Add',
        institution: 'Uni',
        yearOfPassing: 2020,
      }),
      { params: Promise.resolve({ id: empAId }) }
    )
    expect(selfEduPost.status).toBe(403)

    const otherEmpRead = await getWorkExp(makeReq('http://localhost/api', 'GET'), {
      params: Promise.resolve({ id: sharedId }),
    })
    expect(otherEmpRead.status).toBe(403)

    // Out-of-scope HR B cannot read or write company A employee
    authState.current = {
      userId: hrBUserId,
      role: 'HR',
      employeeId: null,
      email: `hrb_${suffix}@test.local`,
      name: 'HR B E04',
    }
    const hrBReadA = await getEducation(makeReq('http://localhost/api', 'GET'), {
      params: Promise.resolve({ id: empAId }),
    })
    expect(hrBReadA.status).toBe(403)

    // Partial-scope HR A can VIEW shared employee but CANNOT mutate global education/work history
    authState.current = {
      userId: hrAUserId,
      role: 'HR',
      employeeId: null,
      email: `hra_${suffix}@test.local`,
      name: 'HR A E04',
    }
    const sharedRead = await getEducation(makeReq('http://localhost/api', 'GET'), {
      params: Promise.resolve({ id: sharedId }),
    })
    expect(sharedRead.status).toBe(200)
    expect((await sharedRead.json()).data.permissions.canEdit).toBe(false)

    const sharedWriteBlocked = await createEducation(
      makeReq('http://localhost/api', 'POST', {
        qualification: 'MBA',
        institution: 'IIM',
        yearOfPassing: 2022,
      }),
      { params: Promise.resolve({ id: sharedId }) }
    )
    expect(sharedWriteBlocked.status).toBe(403)

    const sharedWorkWriteBlocked = await createWorkExp(
      makeReq('http://localhost/api', 'POST', {
        companyName: 'Gamma',
        designation: 'Lead',
        joiningDate: '2020-01-01',
        lastWorkingDate: '2021-01-01',
      }),
      { params: Promise.resolve({ id: sharedId }) }
    )
    expect(sharedWorkWriteBlocked.status).toBe(403)

    // Super Admin CAN manage shared employee
    authState.current = {
      userId: saUserId,
      role: 'SUPER_ADMIN',
      employeeId: null,
      email: `sa_${suffix}@test.local`,
      name: 'SA E04',
    }
    const saSharedWrite = await createEducation(
      makeReq('http://localhost/api', 'POST', {
        qualification: 'MBA',
        institution: 'Symbiosis',
        yearOfPassing: 2022,
        isHighest: true,
      }),
      { params: Promise.resolve({ id: sharedId }) }
    )
    expect(saSharedWrite.status).toBe(201)

    // Verify sanitized audit log entries exist
    const audits = await prisma.auditLog.findMany({
      where: {
        action: {
          in: ['EMPLOYEE_EDUCATION_CREATE', 'EMPLOYEE_WORK_EXPERIENCE_CREATE'],
        },
        userId: { in: [hrAUserId, caAUserId, saUserId] },
      },
    })
    expect(audits.length).toBeGreaterThanOrEqual(2)
  })
})
