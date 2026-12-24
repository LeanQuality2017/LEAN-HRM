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
import { GET as studentsGET, POST as studentsPOST, PATCH as studentsPATCH, DELETE as studentsDELETE } from '@/app/api/students/route'
import { POST as archiveStudentPOST } from '@/app/api/students/[id]/archive/route'
import { POST as restoreStudentPOST } from '@/app/api/students/[id]/restore/route'
import { GET as coursesGET, POST as coursesPOST, PATCH as coursesPATCH, DELETE as coursesDELETE } from '@/app/api/courses/route'
import { GET as batchesGET, POST as batchesPOST, PATCH as batchesPATCH, DELETE as batchesDELETE } from '@/app/api/batches/route'
import { POST as enrollPOST } from '@/app/api/enroll/route'
import { GET as feesGET, POST as feesPOST, PATCH as feesPATCH, DELETE as feesDELETE } from '@/app/api/fees/route'
import { GET as placementsGET, POST as placementsPOST, PATCH as placementsPATCH, DELETE as placementsDELETE } from '@/app/api/placements/route'
import { GET as assessmentsGET, POST as assessmentsPOST, PATCH as assessmentsPATCH, DELETE as assessmentsDELETE } from '@/app/api/assessments/route'
import { GET as exportGET } from '@/app/api/export/[type]/route'
import { GET as documentsGET } from '@/app/api/documents/route'
import { GET as payrollGET, POST as payrollPOST } from '@/app/api/payroll/route'

describe('Batch 3A: Institute Tenant Isolation & RBAC Integration Tests (unihr-test-db)', () => {
  const suffix = Date.now().toString().slice(-6)
  const instAId = `inst_a_${suffix}`
  const instBId = `inst_b_${suffix}`
  const normCoId = `norm_co_${suffix}`

  const saUserId = `u_sa_${suffix}`
  const adminAUserId = `u_adma_${suffix}`
  const hrAUserId = `u_hra_${suffix}`
  const hrBUserId = `u_hrb_${suffix}`
  const mgrUserId = `u_mgr_${suffix}`
  const empUserId = `u_emp_${suffix}`
  const normAdminUserId = `u_nadm_${suffix}`
  const normHrUserId = `u_nhr_${suffix}`

  const mgrEmpId = `e_mgr_${suffix}`
  const empEmpId = `e_emp_${suffix}`

  let courseAId = ''
  let courseBId = ''
  let batchAId = ''
  let batchBId = ''
  let studentAId = ''
  let studentBId = ''
  let feeAId = ''
  let feeBId = ''
  let placementAId = ''
  let placementBId = ''
  let assessmentAId = ''
  let assessmentBId = ''
  let docAId = ''
  let docBId = ''

  beforeAll(async () => {
    const rows = (await db.$queryRawUnsafe(
      'SELECT current_database() AS db, current_user AS usr'
    )) as Array<{ db: string; usr: string }>
    expect(rows[0].db).toBe('unihr_test')
    expect(rows[0].usr).toBe('unihr_tester')

    await db.company.createMany({
      data: [
        { id: instAId, name: `Institute A ${suffix}`, code: `IA_${suffix}`, type: 'INSTITUTE', isActive: true },
        { id: instBId, name: `Institute B ${suffix}`, code: `IB_${suffix}`, type: 'INSTITUTE', isActive: true },
        { id: normCoId, name: `Normal Company ${suffix}`, code: `NC_${suffix}`, type: 'NORMAL', isActive: true },
      ],
    })

    await db.user.createMany({
      data: [
        { id: saUserId, email: `sa_${suffix}@b3a.test`, name: 'SA', role: 'SUPER_ADMIN', passwordHash: 'x', isActive: true },
        { id: adminAUserId, email: `adma_${suffix}@b3a.test`, name: 'Admin A', role: 'COMPANY_ADMIN', passwordHash: 'x', isActive: true },
        { id: hrAUserId, email: `hra_${suffix}@b3a.test`, name: 'HR A', role: 'HR', passwordHash: 'x', isActive: true },
        { id: hrBUserId, email: `hrb_${suffix}@b3a.test`, name: 'HR B', role: 'HR', passwordHash: 'x', isActive: true },
        { id: mgrUserId, email: `mgr_${suffix}@b3a.test`, name: 'Mgr A', role: 'MANAGER', passwordHash: 'x', isActive: true },
        { id: empUserId, email: `emp_${suffix}@b3a.test`, name: 'Emp A', role: 'EMPLOYEE', passwordHash: 'x', isActive: true },
        { id: normAdminUserId, email: `nadm_${suffix}@b3a.test`, name: 'Norm Admin', role: 'COMPANY_ADMIN', passwordHash: 'x', isActive: true },
        { id: normHrUserId, email: `nhr_${suffix}@b3a.test`, name: 'Norm HR', role: 'HR', passwordHash: 'x', isActive: true },
      ],
    })

    await db.userCompanyScope.createMany({
      data: [
        { userId: adminAUserId, companyId: instAId },
        { userId: hrAUserId, companyId: instAId },
        { userId: hrBUserId, companyId: instBId },
        { userId: normAdminUserId, companyId: normCoId },
        { userId: normHrUserId, companyId: normCoId },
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
        { employeeId: mgrEmpId, companyId: instAId, isPrimary: true },
        { employeeId: empEmpId, companyId: instAId, isPrimary: true },
      ],
    })

    // Seed data in Institute A and Institute B
    const cA = await db.course.create({
      data: { companyId: instAId, name: 'Course A', code: `CA_${suffix}`, durationWeeks: 8, fee: new Prisma.Decimal('10000') },
    })
    const cB = await db.course.create({
      data: { companyId: instBId, name: 'Course B', code: `CB_${suffix}`, durationWeeks: 8, fee: new Prisma.Decimal('20000') },
    })
    courseAId = cA.id
    courseBId = cB.id

    const bA = await db.batch.create({
      data: { companyId: instAId, courseId: courseAId, name: 'Batch A', startDate: new Date('2026-01-10T00:00:00Z'), capacity: 20 },
    })
    const bB = await db.batch.create({
      data: { companyId: instBId, courseId: courseBId, name: 'Batch B', startDate: new Date('2026-01-10T00:00:00Z'), capacity: 20 },
    })
    batchAId = bA.id
    batchBId = bB.id

    const sA = await db.student.create({
      data: { companyId: instAId, code: `SA_${suffix}`, name: 'Student Alpha', email: `sa_stu_${suffix}@b3a.test`, status: 'ENROLLED' },
    })
    const sB = await db.student.create({
      data: { companyId: instBId, code: `SB_${suffix}`, name: 'Student Beta', email: `sb_stu_${suffix}@b3a.test`, status: 'ENROLLED' },
    })
    studentAId = sA.id
    studentBId = sB.id

    const fA = await db.feePayment.create({
      data: { companyId: instAId, studentId: studentAId, amount: new Prisma.Decimal('5000'), invoiceNo: `INV-A-${suffix}`, method: 'UPI', paidAt: new Date('2026-05-10T00:00:00Z') },
    })
    const fB = await db.feePayment.create({
      data: { companyId: instBId, studentId: studentBId, amount: new Prisma.Decimal('8000'), invoiceNo: `INV-B-${suffix}`, method: 'CASH', paidAt: new Date('2026-05-10T00:00:00Z') },
    })
    feeAId = fA.id
    feeBId = fB.id

    const pA = await db.placement.create({
      data: { companyId: instAId, studentId: studentAId, companyName: 'Acme A', role: 'Dev', placedAt: new Date('2026-05-15T00:00:00Z') },
    })
    const pB = await db.placement.create({
      data: { companyId: instBId, studentId: studentBId, companyName: 'Beta Corp B', role: 'QA', placedAt: new Date('2026-05-15T00:00:00Z') },
    })
    placementAId = pA.id
    placementBId = pB.id

    const aA = await db.assessment.create({
      data: { companyId: instAId, batchId: batchAId, title: 'Test A', date: new Date('2026-05-20T00:00:00Z'), maxScore: 100 },
    })
    const aB = await db.assessment.create({
      data: { companyId: instBId, batchId: batchBId, title: 'Test B', date: new Date('2026-05-20T00:00:00Z'), maxScore: 100 },
    })
    assessmentAId = aA.id
    assessmentBId = aB.id

    const dA = await db.document.create({
      data: {
        ownerType: 'STUDENT',
        ownerId: studentAId,
        type: 'ID_PROOF',
        fileName: 'ID Student A',
        fileKey: `docs/stua_${suffix}.pdf`,
        size: 1024,
        mime: 'application/pdf',
      },
    })
    const dB = await db.document.create({
      data: {
        ownerType: 'STUDENT',
        ownerId: studentBId,
        type: 'ID_PROOF',
        fileName: 'ID Student B',
        fileKey: `docs/stub_${suffix}.pdf`,
        size: 1024,
        mime: 'application/pdf',
      },
    })
    docAId = dA.id
    docBId = dB.id
  })

  afterAll(async () => {
    await db.document.deleteMany({ where: { id: { in: [docAId, docBId] } } })
    await db.auditLog.deleteMany({
      where: {
        userId: { in: [saUserId, adminAUserId, hrAUserId, hrBUserId, normAdminUserId, normHrUserId] },
      },
    })
    await db.employeeCompanyAssignment.deleteMany({ where: { employeeId: { in: [mgrEmpId, empEmpId] } } })
    await db.employee.deleteMany({ where: { id: { in: [mgrEmpId, empEmpId] } } })
    await db.company.deleteMany({ where: { id: { in: [instAId, instBId, normCoId] } } })
    await db.user.deleteMany({
      where: {
        id: { in: [saUserId, adminAUserId, hrAUserId, hrBUserId, mgrUserId, empUserId, normAdminUserId, normHrUserId] },
      },
    })
    await db.$disconnect()
  })

  it('A1: HR-A cannot GET/PATCH/DELETE B resources (404), lists only A rows, and cross-company child create returns 400', async () => {
    currentAuthUser = { id: hrAUserId, role: 'HR', employeeId: null }

    // Cross-company by-id GET -> 404
    expect((await studentsGET(new Request(`http://localhost:3001/api/students?id=${studentBId}`))).status).toBe(404)
    expect((await coursesGET(new Request(`http://localhost:3001/api/courses?id=${courseBId}`))).status).toBe(404)
    expect((await batchesGET(new Request(`http://localhost:3001/api/batches?id=${batchBId}`))).status).toBe(404)
    expect((await feesGET(new Request(`http://localhost:3001/api/fees?id=${feeBId}`))).status).toBe(404)
    expect((await placementsGET(new Request(`http://localhost:3001/api/placements?id=${placementBId}`))).status).toBe(404)
    expect((await assessmentsGET(new Request(`http://localhost:3001/api/assessments?id=${assessmentBId}`))).status).toBe(404)

    // Cross-company PATCH -> 404
    expect(
      (await studentsPATCH(new Request(`http://localhost:3001/api/students?id=${studentBId}`, { method: 'PATCH', body: JSON.stringify({ name: 'Hacked' }) }))).status
    ).toBe(404)
    expect(
      (await coursesPATCH(new Request(`http://localhost:3001/api/courses?id=${courseBId}`, { method: 'PATCH', body: JSON.stringify({ name: 'Hacked' }) }))).status
    ).toBe(404)
    expect(
      (await batchesPATCH(new Request(`http://localhost:3001/api/batches?id=${batchBId}`, { method: 'PATCH', body: JSON.stringify({ name: 'Hacked' }) }))).status
    ).toBe(404)
    // Batch 3: HR is strictly read-only on fees (denied before resource lookup)
    expect(
      (await feesPATCH(new Request(`http://localhost:3001/api/fees?id=${feeBId}`, { method: 'PATCH', body: JSON.stringify({ note: 'Hacked' }) }))).status
    ).toBe(403)
    // Scoped COMPANY_ADMIN of A cannot PATCH fee belonging to B (404, no existence leak)
    const savedActor = currentAuthUser
    currentAuthUser = { id: adminAUserId, role: 'COMPANY_ADMIN', employeeId: null }
    expect(
      (await feesPATCH(new Request(`http://localhost:3001/api/fees?id=${feeBId}`, { method: 'PATCH', body: JSON.stringify({ note: 'Hacked' }) }))).status
    ).toBe(404)
    currentAuthUser = savedActor
    expect(
      (await placementsPATCH(new Request(`http://localhost:3001/api/placements?id=${placementBId}`, { method: 'PATCH', body: JSON.stringify({ status: 'JOINED' }) }))).status
    ).toBe(404)
    expect(
      (await assessmentsPATCH(new Request(`http://localhost:3001/api/assessments?id=${assessmentBId}`, { method: 'PATCH', body: JSON.stringify({ results: [{ studentId: studentBId, score: 50 }] }) }))).status
    ).toBe(404)

    // Permanent delete on students disabled -> 405; cross-company archive/restore -> 404
    expect((await studentsDELETE(new Request(`http://localhost:3001/api/students?id=${studentBId}`, { method: 'DELETE' }))).status).toBe(405)
    expect((await archiveStudentPOST(new Request(`http://localhost:3001/api/students/${studentBId}/archive`, { method: 'POST' }), { params: Promise.resolve({ id: studentBId }) })).status).toBe(404)
    expect((await restoreStudentPOST(new Request(`http://localhost:3001/api/students/${studentBId}/restore`, { method: 'POST' }), { params: Promise.resolve({ id: studentBId }) })).status).toBe(404)
    expect((await coursesDELETE(new Request(`http://localhost:3001/api/courses?id=${courseBId}`, { method: 'DELETE' }))).status).toBe(404)
    expect((await batchesDELETE(new Request(`http://localhost:3001/api/batches?id=${batchBId}`, { method: 'DELETE' }))).status).toBe(404)
    expect((await feesDELETE(new Request(`http://localhost:3001/api/fees?id=${feeBId}`, { method: 'DELETE' }))).status).toBe(405)
    expect((await placementsDELETE(new Request(`http://localhost:3001/api/placements?id=${placementBId}`, { method: 'DELETE' }))).status).toBe(404)
    expect((await assessmentsDELETE(new Request(`http://localhost:3001/api/assessments?id=${assessmentBId}`, { method: 'DELETE' }))).status).toBe(404)

    // List endpoints contain only A rows
    const stuList = await (await studentsGET(new Request('http://localhost:3001/api/students'))).json()
    expect(stuList.data.some((x: { id: string }) => x.id === studentAId)).toBe(true)
    expect(stuList.data.some((x: { id: string }) => x.id === studentBId)).toBe(false)

    const courseList = await (await coursesGET(new Request('http://localhost:3001/api/courses'))).json()
    expect(courseList.data.some((x: { id: string }) => x.id === courseAId)).toBe(true)
    expect(courseList.data.some((x: { id: string }) => x.id === courseBId)).toBe(false)

    const batchList = await (await batchesGET(new Request('http://localhost:3001/api/batches'))).json()
    expect(batchList.data.some((x: { id: string }) => x.id === batchAId)).toBe(true)
    expect(batchList.data.some((x: { id: string }) => x.id === batchBId)).toBe(false)

    const feeList = await (await feesGET(new Request('http://localhost:3001/api/fees'))).json()
    expect(feeList.data.some((x: { id: string }) => x.id === feeAId)).toBe(true)
    expect(feeList.data.some((x: { id: string }) => x.id === feeBId)).toBe(false)

    const plcList = await (await placementsGET(new Request('http://localhost:3001/api/placements'))).json()
    expect(plcList.data.some((x: { id: string }) => x.id === placementAId)).toBe(true)
    expect(plcList.data.some((x: { id: string }) => x.id === placementBId)).toBe(false)

    const assList = await (await assessmentsGET(new Request('http://localhost:3001/api/assessments'))).json()
    expect(assList.data.some((x: { id: string }) => x.id === assessmentAId)).toBe(true)
    expect(assList.data.some((x: { id: string }) => x.id === assessmentBId)).toBe(false)

    // Cross-company child create -> 400
    const badBatch = await batchesPOST(
      new Request('http://localhost:3001/api/batches', {
        method: 'POST',
        body: JSON.stringify({ courseId: courseBId, name: 'Cross Batch', startDate: '2026-06-01' }),
      })
    )
    expect(badBatch.status).toBe(400)

    const badEnroll = await enrollPOST(
      new Request('http://localhost:3001/api/enroll', {
        method: 'POST',
        body: JSON.stringify({ studentId: studentAId, batchId: batchBId }),
      })
    )
    expect(badEnroll.status).toBe(400)

    const originalActor = currentAuthUser
    const deniedFee = await feesPOST(new Request('http://localhost:3001/api/fees', {
      method: 'POST', body: JSON.stringify({ studentId: studentBId, amount: 1000 }),
    }))
    expect(deniedFee.status).toBe(403)
    currentAuthUser = { id: adminAUserId, role: 'COMPANY_ADMIN', employeeId: null }
    const badFee = await feesPOST(
      new Request('http://localhost:3001/api/fees', {
        method: 'POST',
        body: JSON.stringify({ studentId: studentBId, amount: 1000 }),
      })
    )
    currentAuthUser = originalActor
    expect(badFee.status).toBe(400)

    const badPlc = await placementsPOST(
      new Request('http://localhost:3001/api/placements', {
        method: 'POST',
        body: JSON.stringify({ studentId: studentBId, companyName: 'X', role: 'Y' }),
      })
    )
    expect(badPlc.status).toBe(400)

    const badAss = await assessmentsPOST(
      new Request('http://localhost:3001/api/assessments', {
        method: 'POST',
        body: JSON.stringify({ batchId: batchBId, title: 'Cross Ass', date: '2026-06-01' }),
      })
    )
    expect(badAss.status).toBe(400)

    // Verify B records were untouched
    expect((await db.student.findUnique({ where: { id: studentBId } }))?.name).toBe('Student Beta')
  })

  it('A2: SUPER_ADMIN sees both, COMPANY_ADMIN of A only sees A, MANAGER/EMPLOYEE get 403', async () => {
    // SUPER_ADMIN sees both
    currentAuthUser = { id: saUserId, role: 'SUPER_ADMIN', employeeId: null }
    const saStudents = await (await studentsGET(new Request('http://localhost:3001/api/students'))).json()
    expect(saStudents.data.some((x: { id: string }) => x.id === studentAId)).toBe(true)
    expect(saStudents.data.some((x: { id: string }) => x.id === studentBId)).toBe(true)

    // COMPANY_ADMIN of A sees only A, gets 404 on B
    currentAuthUser = { id: adminAUserId, role: 'COMPANY_ADMIN', employeeId: null }
    const admStudents = await (await studentsGET(new Request('http://localhost:3001/api/students'))).json()
    expect(admStudents.data.some((x: { id: string }) => x.id === studentAId)).toBe(true)
    expect(admStudents.data.some((x: { id: string }) => x.id === studentBId)).toBe(false)
    expect((await studentsGET(new Request(`http://localhost:3001/api/students?id=${studentBId}`))).status).toBe(404)

    // MANAGER and EMPLOYEE get 403 across all institute endpoints
    for (const u of [
      { id: mgrUserId, role: 'MANAGER', employeeId: mgrEmpId },
      { id: empUserId, role: 'EMPLOYEE', employeeId: empEmpId },
    ]) {
      currentAuthUser = u
      expect((await studentsGET(new Request('http://localhost:3001/api/students'))).status).toBe(403)
      expect((await studentsPOST(new Request('http://localhost:3001/api/students', { method: 'POST', body: JSON.stringify({ name: 'X' }) }))).status).toBe(403)
      expect((await coursesGET(new Request('http://localhost:3001/api/courses'))).status).toBe(403)
      expect((await coursesPOST(new Request('http://localhost:3001/api/courses', { method: 'POST', body: JSON.stringify({ name: 'X', code: 'X' }) }))).status).toBe(403)
      expect((await batchesGET(new Request('http://localhost:3001/api/batches'))).status).toBe(403)
      expect((await enrollPOST(new Request('http://localhost:3001/api/enroll', { method: 'POST', body: JSON.stringify({ studentId: studentAId, batchId: batchAId }) }))).status).toBe(403)
      expect((await feesGET(new Request('http://localhost:3001/api/fees'))).status).toBe(403)
      expect((await placementsGET(new Request('http://localhost:3001/api/placements'))).status).toBe(403)
      expect((await assessmentsGET(new Request('http://localhost:3001/api/assessments'))).status).toBe(403)
    }
  })

  it('A3: Exports/reports do not leak students or fee payments across institute companies', async () => {
    currentAuthUser = { id: hrAUserId, role: 'HR', employeeId: null }

    const stuExportRes = await exportGET(
      new Request('http://localhost:3001/api/export/students'),
      { params: Promise.resolve({ type: 'students' }) }
    )
    expect(stuExportRes.status).toBe(200)
    const stuCsv = await stuExportRes.text()
    expect(stuCsv).toContain(`SA_${suffix}`)
    expect(stuCsv).not.toContain(`SB_${suffix}`)

    const hrExport = await exportGET(
      new Request('http://localhost:3001/api/export/fees?from=2026-05-01&to=2026-05-31'),
      { params: Promise.resolve({ type: 'fees' }) }
    )
    expect(hrExport.status).toBe(403)
    currentAuthUser = { id: adminAUserId, role: 'COMPANY_ADMIN', employeeId: null }
    const feeExportRes = await exportGET(
      new Request('http://localhost:3001/api/export/fees?from=2026-05-01&to=2026-05-31'),
      { params: Promise.resolve({ type: 'fees' }) }
    )
    expect(feeExportRes.status).toBe(200)
    const feeCsv = await feeExportRes.text()
    expect(feeCsv).toContain(`INV-A-${suffix}`)
    expect(feeCsv).not.toContain(`INV-B-${suffix}`)

    // SUPER_ADMIN sees both
    currentAuthUser = { id: saUserId, role: 'SUPER_ADMIN', employeeId: null }
    const saStuCsv = await (
      await exportGET(new Request('http://localhost:3001/api/export/students'), { params: Promise.resolve({ type: 'students' }) })
    ).text()
    expect(saStuCsv).toContain(`SA_${suffix}`)
    expect(saStuCsv).toContain(`SB_${suffix}`)
  })

  it('A4/Step 4.e: Admin/HR reading foreign student documents returns 404', async () => {
    currentAuthUser = { id: hrAUserId, role: 'HR', employeeId: null }

    // HR-A accessing own student's documents -> 200
    const ownDocsRes = await documentsGET(
      new Request(`http://localhost:3001/api/documents?ownerType=STUDENT&ownerId=${studentAId}`)
    )
    expect(ownDocsRes.status).toBe(200)
    const ownDocsData = await ownDocsRes.json()
    expect(ownDocsData.data.some((d: { id: string }) => d.id === docAId)).toBe(true)

    // HR-A accessing foreign student's documents -> 404
    const foreignDocsRes = await documentsGET(
      new Request(`http://localhost:3001/api/documents?ownerType=STUDENT&ownerId=${studentBId}`)
    )
    expect(foreignDocsRes.status).toBe(404)
  })

  it('Step 5.a: HR and COMPANY_ADMIN of a NORMAL company get 403 on institute APIs, empty CSV on export', async () => {
    for (const u of [
      { id: normAdminUserId, role: 'COMPANY_ADMIN', employeeId: null },
      { id: normHrUserId, role: 'HR', employeeId: null },
    ]) {
      currentAuthUser = u

      expect((await studentsGET(new Request('http://localhost:3001/api/students'))).status).toBe(403)
      expect((await studentsPOST(new Request('http://localhost:3001/api/students', { method: 'POST', body: JSON.stringify({ name: 'Norm Stu' }) }))).status).toBe(403)
      expect((await coursesGET(new Request('http://localhost:3001/api/courses'))).status).toBe(403)
      expect((await coursesPOST(new Request('http://localhost:3001/api/courses', { method: 'POST', body: JSON.stringify({ name: 'Norm Course', code: 'NC' }) }))).status).toBe(403)
      expect((await batchesGET(new Request('http://localhost:3001/api/batches'))).status).toBe(403)
      expect((await batchesPOST(new Request('http://localhost:3001/api/batches', { method: 'POST', body: JSON.stringify({ courseId: courseAId, name: 'Norm Batch', startDate: '2026-06-01' }) }))).status).toBe(403)
      expect((await enrollPOST(new Request('http://localhost:3001/api/enroll', { method: 'POST', body: JSON.stringify({ studentId: studentAId, batchId: batchAId }) }))).status).toBe(403)
      expect((await feesGET(new Request('http://localhost:3001/api/fees'))).status).toBe(403)
      expect((await feesPOST(new Request('http://localhost:3001/api/fees', { method: 'POST', body: JSON.stringify({ studentId: studentAId, amount: 1000 }) }))).status).toBe(403)
      expect((await placementsGET(new Request('http://localhost:3001/api/placements'))).status).toBe(403)
      expect((await placementsPOST(new Request('http://localhost:3001/api/placements', { method: 'POST', body: JSON.stringify({ studentId: studentAId, companyName: 'X', role: 'Dev' }) }))).status).toBe(403)
      expect((await assessmentsGET(new Request('http://localhost:3001/api/assessments'))).status).toBe(403)
      expect((await assessmentsPOST(new Request('http://localhost:3001/api/assessments', { method: 'POST', body: JSON.stringify({ batchId: batchAId, title: 'Norm Test', date: '2026-06-01' }) }))).status).toBe(403)

      // Exports return 200 with empty data (header only, 0 data rows)
      const stuExp = await exportGET(new Request('http://localhost:3001/api/export/students'), { params: Promise.resolve({ type: 'students' }) })
      expect(stuExp.status).toBe(200)
      const stuLines = (await stuExp.text()).trim().split('\n')
      expect(stuLines.length).toBe(1) // Header only

      const feeExp = await exportGET(new Request('http://localhost:3001/api/export/fees?from=2026-05-01&to=2026-05-31'), { params: Promise.resolve({ type: 'fees' }) })
      if (u.role === 'HR') {
        expect(feeExp.status).toBe(403)
        continue
      }
      expect(feeExp.status).toBe(200)
      const feeLines = (await feeExp.text()).trim().split('\n')
      expect(feeLines.length).toBe(1) // Header only
    }
  })

  it('Step 5.b: Institute HR gets 403 on payroll export/generate; Institute COMPANY_ADMIN gets 400 (no pay rule) / empty', async () => {
    // HR of Institute A -> 403 Forbidden
    currentAuthUser = { id: hrAUserId, role: 'HR', employeeId: null }
    expect((await payrollPOST(new Request('http://localhost:3001/api/payroll', { method: 'POST', body: JSON.stringify({ month: 1, year: 2026, companyId: instAId }) }))).status).toBe(403)
    expect((await exportGET(new Request('http://localhost:3001/api/export/payroll'), { params: Promise.resolve({ type: 'payroll' }) })).status).toBe(403)

    // COMPANY_ADMIN of Institute A
    currentAuthUser = { id: adminAUserId, role: 'COMPANY_ADMIN', employeeId: null }
    // Generate payroll -> 400 because institute company has no active payroll structure / pay rule configured
    const genRes = await payrollPOST(new Request('http://localhost:3001/api/payroll', { method: 'POST', body: JSON.stringify({ month: 1, year: 2026, companyId: instAId }) }))
    expect(genRes.status).toBe(400)
    const genJson = await genRes.json()
    expect(genJson.error).toMatch(/No active employees in scope for this company|Company pay rule is not configured/)

    // List payroll -> empty data
    const listRes = await payrollGET(new Request(`http://localhost:3001/api/payroll?companyId=${instAId}`))
    expect(listRes.status).toBe(200)
    const listJson = await listRes.json()
    expect(listJson.data).toEqual([])

    // Export payroll -> 200 with header only
    const expRes = await exportGET(new Request('http://localhost:3001/api/export/payroll'), { params: Promise.resolve({ type: 'payroll' }) })
    expect(expRes.status).toBe(200)
    const expLines = (await expRes.text()).trim().split('\n')
    expect(expLines.length).toBe(1) // Header only
  })

  it('Step 5.c: Legacy STUDENT role token without DB user receives 401 on students and student documents', async () => {
    currentAuthUser = { id: `legacy_stu_${suffix}`, role: 'STUDENT', employeeId: null }

    expect((await studentsGET(new Request(`http://localhost:3001/api/students?id=${studentAId}`))).status).toBe(401)
    expect((await studentsGET(new Request('http://localhost:3001/api/students'))).status).toBe(401)
    expect((await documentsGET(new Request(`http://localhost:3001/api/documents?ownerType=STUDENT&ownerId=${studentAId}`))).status).toBe(401)
  })

  it('Step 5.d: Create with client-supplied companyId outside caller scope is rejected (403), never written', async () => {
    currentAuthUser = { id: hrAUserId, role: 'HR', employeeId: null }

    // HR-A supplying companyId: instBId on student create -> 403 Forbidden
    const badStuRes = await studentsPOST(
      new Request('http://localhost:3001/api/students', {
        method: 'POST',
        body: JSON.stringify({
          code: `INTRUDER-${suffix}`,
          name: 'Intruder Student',
          companyId: instBId,
        }),
      })
    )
    expect(badStuRes.status).toBe(403)
    const badStuJson = await badStuRes.json()
    expect(badStuJson.error).toContain('Forbidden: company out of scope')

    // Verify record was never written
    const intruder = await db.student.findFirst({ where: { name: 'Intruder Student' } })
    expect(intruder).toBeNull()

    // HR-A supplying companyId: instBId on course create -> 403 Forbidden
    const badCourseRes = await coursesPOST(
      new Request('http://localhost:3001/api/courses', {
        method: 'POST',
        body: JSON.stringify({
          name: 'Intruder Course',
          code: `IC_${suffix}`,
          durationWeeks: 4,
          fee: 5000,
          companyId: instBId,
        }),
      })
    )
    expect(badCourseRes.status).toBe(403)

    const intruderCourse = await db.course.findFirst({ where: { code: `IC_${suffix}` } })
    expect(intruderCourse).toBeNull()
  })
})
