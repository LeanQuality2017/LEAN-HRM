import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest'
import { Prisma } from '@prisma/client'

const testUrl = process.env.TEST_DATABASE_URL?.trim()
if (!testUrl) {
  throw new Error('TEST_DATABASE_URL environment variable is required for integration tests')
}
process.env.DATABASE_URL = testUrl
process.env.ENABLE_DEMO_MODULES = 'true'

let currentAuthUser = { id: '', role: 'SUPER_ADMIN', employeeId: null as string | null }
vi.mock('next-auth', () => ({
  getServerSession: vi.fn(async () => ({ user: currentAuthUser })),
}))

import { db } from '@/lib/db'
import { authOptions } from '@/lib/auth'
import { hashPassword } from '@/lib/password'
import { checkPageAccess } from '@/lib/page-guard'
import { GET as studentsGET, POST as studentsPOST, PATCH as studentsPATCH, DELETE as studentsDELETE } from '@/app/api/students/route'
import { POST as archiveStudentPOST } from '@/app/api/students/[id]/archive/route'
import { POST as restoreStudentPOST } from '@/app/api/students/[id]/restore/route'
import { POST as enrollPOST } from '@/app/api/enroll/route'
import { POST as feesPOST } from '@/app/api/fees/route'
import { POST as placementsPOST } from '@/app/api/placements/route'
import { GET as exportGET } from '@/app/api/export/[type]/route'

describe('Phase 01: Student Management Foundation (unihr_test)', () => {
  const suffix = `p01_${Date.now().toString().slice(-6)}`
  const ybwId = `cmp_ybw_${suffix}`
  const lqsId = `cmp_lqs_${suffix}`

  const saUserId = `u_sa_${suffix}`
  const ybwAdminId = `u_ca_${suffix}`
  const ybwHrId = `u_ybwhr_${suffix}`
  const lqsHrId = `u_lqshr_${suffix}`
  const mgrUserId = `u_mgr_${suffix}`
  const empUserId = `u_emp_${suffix}`

  const mgrEmpId = `e_mgr_${suffix}`
  const empEmpId = `e_emp_${suffix}`

  const staffPassword = 'Phase01Staff!23'
  const createdStudentIds: string[] = []
  let courseId = ''
  let batchId = ''

  beforeAll(async () => {
    const rows = (await db.$queryRawUnsafe(
      'SELECT current_database() AS db, current_user AS usr'
    )) as Array<{ db: string; usr: string }>
    expect(rows[0].db).toBe('unihr_test')
    expect(rows[0].usr).toBe('unihr_tester')

    await db.company.createMany({
      data: [
        { id: ybwId, name: `YBW Institute ${suffix}`, code: `YBW_${suffix}`, type: 'INSTITUTE', isActive: true },
        { id: lqsId, name: `LQS Corp ${suffix}`, code: `LQS_${suffix}`, type: 'NORMAL', isActive: true },
      ],
    })

    const pwdHash = hashPassword(staffPassword)
    await db.user.createMany({
      data: [
        { id: saUserId, email: `sa_${suffix}@p01.test`, name: 'Super Admin', role: 'SUPER_ADMIN', passwordHash: pwdHash, isActive: true },
        { id: ybwAdminId, email: `ca_${suffix}@p01.test`, name: 'YBW Admin', role: 'COMPANY_ADMIN', passwordHash: pwdHash, isActive: true },
        { id: ybwHrId, email: `ybwhr_${suffix}@p01.test`, name: 'YBW HR', role: 'HR', passwordHash: pwdHash, isActive: true },
        { id: lqsHrId, email: `lqshr_${suffix}@p01.test`, name: 'LQS HR', role: 'HR', passwordHash: pwdHash, isActive: true },
        { id: mgrUserId, email: `mgr_${suffix}@p01.test`, name: 'Manager', role: 'MANAGER', passwordHash: pwdHash, isActive: true },
        { id: empUserId, email: `emp_${suffix}@p01.test`, name: 'Employee', role: 'EMPLOYEE', passwordHash: pwdHash, isActive: true },
      ],
    })

    await db.userCompanyScope.createMany({
      data: [
        { userId: ybwAdminId, companyId: ybwId },
        { userId: ybwHrId, companyId: ybwId },
        { userId: lqsHrId, companyId: lqsId },
      ],
    })

    await db.employee.createMany({
      data: [
        { id: mgrEmpId, userId: mgrUserId, employeeCode: `M_${suffix}`, status: 'ACTIVE' },
        { id: empEmpId, userId: empUserId, employeeCode: `E_${suffix}`, status: 'ACTIVE' },
      ],
    })

    await db.employeeCompanyAssignment.createMany({
      data: [
        { employeeId: mgrEmpId, companyId: ybwId, isPrimary: true },
        { employeeId: empEmpId, companyId: ybwId, isPrimary: true },
      ],
    })

    const course = await db.course.create({
      data: {
        companyId: ybwId,
        name: `Python Stack ${suffix}`,
        code: `PY_${suffix}`,
        durationWeeks: 12,
        fee: new Prisma.Decimal('45000.00'),
      },
    })
    courseId = course.id

    const batch = await db.batch.create({
      data: {
        companyId: ybwId,
        courseId,
        name: `PY-Morning-${suffix}`,
        startDate: new Date('2026-05-01T00:00:00.000Z'),
        capacity: 25,
      },
    })
    batchId = batch.id
  })

  afterAll(async () => {
    await db.auditLog.deleteMany({
      where: {
        userId: { in: [saUserId, ybwAdminId, ybwHrId, lqsHrId, mgrUserId, empUserId] },
      },
    })
    await db.feePayment.deleteMany({ where: { companyId: ybwId } })
    await db.placement.deleteMany({ where: { companyId: ybwId } })
    await db.studentEnrollment.deleteMany({ where: { companyId: ybwId } })
    await db.student.deleteMany({ where: { companyId: ybwId } })
    await db.batch.deleteMany({ where: { companyId: ybwId } })
    await db.course.deleteMany({ where: { companyId: ybwId } })
    await db.employeeCompanyAssignment.deleteMany({ where: { employeeId: { in: [mgrEmpId, empEmpId] } } })
    await db.employee.deleteMany({ where: { id: { in: [mgrEmpId, empEmpId] } } })
    await db.userCompanyScope.deleteMany({ where: { companyId: { in: [ybwId, lqsId] } } })
    await db.company.deleteMany({ where: { id: { in: [ybwId, lqsId] } } })
    await db.user.deleteMany({
      where: {
        id: { in: [saUserId, ybwAdminId, ybwHrId, lqsHrId, mgrUserId, empUserId] },
      },
    })
    await db.$disconnect()
  })

  it('A. Student registration creates no User/login and staff login remains functional', async () => {
    currentAuthUser = { id: ybwHrId, role: 'HR', employeeId: null }
    const studentEmail = `noauth_${suffix}@p01.test`
    const studentUserFilter = {
      OR: [
        { email: { equals: studentEmail, mode: 'insensitive' as const } },
        { name: `Authless Student ${suffix}` },
      ],
    }
    expect(await db.user.count({ where: studentUserFilter })).toBe(0)

    const res = await studentsPOST(
      new Request('http://localhost:3001/api/students', {
        method: 'POST',
        body: JSON.stringify({
          companyId: ybwId,
          code: `  ${suffix}-001  `,
          name: `Authless Student ${suffix}`,
          email: studentEmail,
        }),
      })
    )
    expect(res.status).toBe(200)
    const json = await res.json()
    createdStudentIds.push(json.data.id)
    expect(json.data.code).toBe(`${suffix}-001`)
    expect(json.data).not.toHaveProperty('userId')

    expect(await db.user.count({ where: studentUserFilter })).toBe(0)

    // Staff sign-in still succeeds; non-staff / legacy student login blocked
    const provider = authOptions.providers[0]
    if (provider.type !== 'credentials') throw new Error('Expected credentials provider')
    const authorize = provider.options?.authorize ?? provider.authorize
    const staffResult = await authorize(
      { email: `ybwhr_${suffix}@p01.test`, password: staffPassword },
      { headers: {} }
    )
    expect(staffResult).toMatchObject({ id: ybwHrId, role: 'HR' })
    expect(checkPageAccess('STUDENT', '/institute/students')).toBe('/login')
  })

  it('B. Permission matrix enforces SUPER_ADMIN, YBW COMPANY_ADMIN, YBW HR YES; MANAGER/EMPLOYEE/non-YBW NO', async () => {
    const allowedUsers = [
      { id: saUserId, role: 'SUPER_ADMIN', code: `${suffix}-SA` },
      { id: ybwAdminId, role: 'COMPANY_ADMIN', code: `${suffix}-CA` },
      { id: ybwHrId, role: 'HR', code: `${suffix}-HR` },
    ]

    for (const actor of allowedUsers) {
      currentAuthUser = { id: actor.id, role: actor.role, employeeId: null }

      // Create
      const createRes = await studentsPOST(
        new Request('http://localhost:3001/api/students', {
          method: 'POST',
          body: JSON.stringify({ companyId: ybwId, code: actor.code, name: `Student ${actor.role}` }),
        })
      )
      expect(createRes.status).toBe(200)
      const stuId = (await createRes.json()).data.id as string
      createdStudentIds.push(stuId)

      // View
      const viewRes = await studentsGET(new Request(`http://localhost:3001/api/students?id=${stuId}`))
      expect(viewRes.status).toBe(200)

      // Edit
      const patchRes = await studentsPATCH(
        new Request(`http://localhost:3001/api/students?id=${stuId}`, {
          method: 'PATCH',
          body: JSON.stringify({ qualification: 'B.Tech' }),
        })
      )
      expect(patchRes.status).toBe(200)

      // Archive
      const archiveRes = await archiveStudentPOST(
        new Request(`http://localhost:3001/api/students/${stuId}/archive`, { method: 'POST' }),
        { params: Promise.resolve({ id: stuId }) }
      )
      expect(archiveRes.status).toBe(200)

      // Restore
      const restoreRes = await restoreStudentPOST(
        new Request(`http://localhost:3001/api/students/${stuId}/restore`, { method: 'POST' }),
        { params: Promise.resolve({ id: stuId }) }
      )
      expect(restoreRes.status).toBe(200)
    }

    const targetId = createdStudentIds[0]
    for (const denied of [
      { id: lqsHrId, role: 'HR', employeeId: null },
      { id: mgrUserId, role: 'MANAGER', employeeId: mgrEmpId },
      { id: empUserId, role: 'EMPLOYEE', employeeId: empEmpId },
    ]) {
      currentAuthUser = denied
      expect((await studentsGET(new Request('http://localhost:3001/api/students'))).status).toBe(403)
      expect(
        (await studentsPOST(
          new Request('http://localhost:3001/api/students', {
            method: 'POST',
            body: JSON.stringify({ companyId: ybwId, code: `${suffix}-DENY`, name: 'Denied' }),
          })
        )).status
      ).toBe(403)
      expect(
        (await studentsPATCH(
          new Request(`http://localhost:3001/api/students?id=${targetId}`, {
            method: 'PATCH',
            body: JSON.stringify({ name: 'Hacked' }),
          })
        )).status
      ).toBe(403)
      expect(
        (await archiveStudentPOST(
          new Request(`http://localhost:3001/api/students/${targetId}/archive`, { method: 'POST' }),
          { params: Promise.resolve({ id: targetId }) }
        )).status
      ).toBe(403)
      expect(
        (await restoreStudentPOST(
          new Request(`http://localhost:3001/api/students/${targetId}/restore`, { method: 'POST' }),
          { params: Promise.resolve({ id: targetId }) }
        )).status
      ).toBe(403)
    }
  })

  it('C. Manual Student ID preserves leading zeros and rejects blank or duplicate IDs', async () => {
    currentAuthUser = { id: ybwHrId, role: 'HR', employeeId: null }

    const paddedId = `00125-${suffix}`
    const okRes = await studentsPOST(
      new Request('http://localhost:3001/api/students', {
        method: 'POST',
        body: JSON.stringify({ companyId: ybwId, code: `  ${paddedId}  `, name: 'Zero Preserved' }),
      })
    )
    expect(okRes.status).toBe(200)
    const created = (await okRes.json()).data
    expect(created.code).toBe(paddedId)

    // CSV export keeps leading zeros
    const csvRes = await exportGET(
      new Request('http://localhost:3001/api/export/students'),
      { params: Promise.resolve({ type: 'students' }) }
    )
    expect(csvRes.status).toBe(200)
    expect(await csvRes.text()).toContain(paddedId)

    // Blank Student ID rejected
    const blankRes = await studentsPOST(
      new Request('http://localhost:3001/api/students', {
        method: 'POST',
        body: JSON.stringify({ companyId: ybwId, code: '   ', name: 'Blank ID' }),
      })
    )
    expect(blankRes.status).toBe(400)

    // Active duplicate rejected with 409 + field: code
    const dupRes = await studentsPOST(
      new Request('http://localhost:3001/api/students', {
        method: 'POST',
        body: JSON.stringify({ companyId: ybwId, code: paddedId, name: 'Duplicate ID' }),
      })
    )
    expect(dupRes.status).toBe(409)
    expect((await dupRes.json()).field).toBe('code')

    // Archive and verify archived ID still cannot be reused
    const archRes = await archiveStudentPOST(
      new Request(`http://localhost:3001/api/students/${created.id}/archive`, { method: 'POST' }),
      { params: Promise.resolve({ id: created.id }) }
    )
    expect(archRes.status).toBe(200)

    const reuseRes = await studentsPOST(
      new Request('http://localhost:3001/api/students', {
        method: 'POST',
        body: JSON.stringify({ companyId: ybwId, code: paddedId, name: 'Reuse Attempt' }),
      })
    )
    expect(reuseRes.status).toBe(409)
    expect((await reuseRes.json()).error).toContain('archived student')
  })

  it('D. Archive & Restore preserve history, exclude archived from active list, and block permanent delete', async () => {
    currentAuthUser = { id: ybwAdminId, role: 'COMPANY_ADMIN', employeeId: null }

    const createRes = await studentsPOST(
      new Request('http://localhost:3001/api/students', {
        method: 'POST',
        body: JSON.stringify({
          companyId: ybwId,
          code: `2026-001-${suffix}`,
          name: 'Archive Lifecycle Student',
          batchId,
        }),
      })
    )
    expect(createRes.status).toBe(200)
    const stuId = (await createRes.json()).data.id as string

    // Record fee payment & check permanent delete returns 405
    const feeRes = await feesPOST(
      new Request('http://localhost:3001/api/fees', {
        method: 'POST',
        body: JSON.stringify({
          studentId: stuId,
          courseId,
          amount: 15000,
          method: 'UPI',
          reference: `REF-${suffix}`,
        }),
      })
    )
    expect(feeRes.status).toBe(201)

    const delRes = await studentsDELETE(
      new Request(`http://localhost:3001/api/students?id=${stuId}`, { method: 'DELETE' })
    )
    expect(delRes.status).toBe(405)

    // Archive succeeds & writes AuditLog
    const archRes = await archiveStudentPOST(
      new Request(`http://localhost:3001/api/students/${stuId}/archive`, { method: 'POST' }),
      { params: Promise.resolve({ id: stuId }) }
    )
    expect(archRes.status).toBe(200)

    const activeList = await (await studentsGET(new Request('http://localhost:3001/api/students'))).json()
    expect(activeList.data.some((s: { id: string }) => s.id === stuId)).toBe(false)

    const archivedList = await (
      await studentsGET(new Request('http://localhost:3001/api/students?view=archived'))
    ).json()
    expect(archivedList.data.some((s: { id: string }) => s.id === stuId)).toBe(true)

    // Archived student cannot be edited, enrolled, paid, or placed until restored
    expect(
      (await studentsPATCH(
        new Request(`http://localhost:3001/api/students?id=${stuId}`, {
          method: 'PATCH',
          body: JSON.stringify({ name: 'Blocked Edit' }),
        })
      )).status
    ).toBe(409)
    expect(
      (await enrollPOST(
        new Request('http://localhost:3001/api/enroll', {
          method: 'POST',
          body: JSON.stringify({ studentId: stuId, batchId }),
        })
      )).status
    ).toBe(409)
    expect(
      (await feesPOST(
        new Request('http://localhost:3001/api/fees', {
          method: 'POST',
          body: JSON.stringify({ studentId: stuId, courseId, amount: 5000, method: 'CASH' }),
        })
      )).status
    ).toBe(409)
    expect(
      (await placementsPOST(
        new Request('http://localhost:3001/api/placements', {
          method: 'POST',
          body: JSON.stringify({ studentId: stuId, companyName: 'Acme', role: 'Dev' }),
        })
      )).status
    ).toBe(409)

    // Fee history and enrollment intact
    const detailAfterArch = await (
      await studentsGET(new Request(`http://localhost:3001/api/students?id=${stuId}`))
    ).json()
    expect(detailAfterArch.data.payments.length).toBe(1)
    expect(detailAfterArch.data.enrollments.length).toBe(1)

    // Restore returns student to active list & allows edits again
    const restRes = await restoreStudentPOST(
      new Request(`http://localhost:3001/api/students/${stuId}/restore`, { method: 'POST' }),
      { params: Promise.resolve({ id: stuId }) }
    )
    expect(restRes.status).toBe(200)

    const activeAfterRestore = await (
      await studentsGET(new Request('http://localhost:3001/api/students'))
    ).json()
    expect(activeAfterRestore.data.some((s: { id: string }) => s.id === stuId)).toBe(true)

    expect(
      (await studentsPATCH(
        new Request(`http://localhost:3001/api/students?id=${stuId}`, {
          method: 'PATCH',
          body: JSON.stringify({ status: 'IN_TRAINING' }),
        })
      )).status
    ).toBe(200)

    const audits = await db.auditLog.findMany({
      where: { entity: 'Student', entityId: stuId },
      select: { action: true },
    })
    expect(audits.map((a) => a.action)).toEqual(
      expect.arrayContaining(['STUDENT_CREATE', 'STUDENT_ARCHIVE', 'STUDENT_RESTORE', 'STUDENT_UPDATE'])
    )
  })
})
