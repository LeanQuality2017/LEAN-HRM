import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'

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
import { POST as enrollPOST, PATCH as enrollPATCH, GET as enrollGET } from '@/app/api/students/[id]/enrollments/route'
import { POST as statusPOST } from '@/app/api/students/[id]/status/route'
import { GET as batchAttGET, POST as batchAttPOST } from '@/app/api/batches/[id]/attendance/route'
import { DELETE as courseDELETE } from '@/app/api/courses/route'
import { DELETE as batchDELETE } from '@/app/api/batches/route'
import { POST as legacyEnrollPOST } from '@/app/api/enroll/route'
import { GET as certificateGET } from '@/app/api/students/[id]/enrollments/[enrollmentId]/certificate/route'
import { todayISO } from '@/lib/constants'
import { hashPassword } from '@/lib/password'

describe('Batch 1A: Training Management & Shared Foundation (unihr_test)', () => {
  const suffix = `b1a_${Date.now().toString().slice(-6)}`
  const ybwId = `cmp_ybw_${suffix}`
  const lqsId = `cmp_lqs_${suffix}`
  const ybwAdminId = `u_ca_${suffix}`
  const lqsAdminId = `u_lqsca_${suffix}`
  const courseId = `crs_${suffix}`
  const batch1Id = `bat1_${suffix}`
  const batch2Id = `bat2_${suffix}`
  const studentId = `stu_${suffix}`
  const student2Id = `stu2_${suffix}`

  beforeAll(async () => {
    const rows = (await db.$queryRawUnsafe(
      'SELECT current_database() AS db, current_user AS usr'
    )) as Array<{ db: string; usr: string }>
    expect(rows[0].db).toBe('unihr_test')

    await db.company.createMany({
      data: [
        { id: ybwId, name: `YBW ${suffix}`, code: `YBW_${suffix}`, type: 'INSTITUTE', isActive: true },
        { id: lqsId, name: `LQS ${suffix}`, code: `LQS_${suffix}`, type: 'NORMAL', isActive: true },
      ],
    })

    const pwHash = hashPassword('Batch1aTest!23')
    await db.user.createMany({
      data: [
        { id: ybwAdminId, email: `ybw_${suffix}@test.local`, name: 'YBW Admin', role: 'COMPANY_ADMIN', passwordHash: pwHash, isActive: true },
        { id: lqsAdminId, email: `lqs_${suffix}@test.local`, name: 'LQS Admin', role: 'COMPANY_ADMIN', passwordHash: pwHash, isActive: true },
      ],
    })

    await db.userCompanyScope.createMany({
      data: [
        { userId: ybwAdminId, companyId: ybwId },
        { userId: lqsAdminId, companyId: lqsId },
      ],
    })

    await db.course.create({
      data: { id: courseId, companyId: ybwId, name: 'Full Stack QA', code: `QA_${suffix}`, durationWeeks: 12, fee: 25000 },
    })

    await db.batch.createMany({
      data: [
        { id: batch1Id, companyId: ybwId, courseId, name: 'Batch A', startDate: new Date('2026-12-01'), capacity: 1, status: 'ONGOING' },
        { id: batch2Id, companyId: ybwId, courseId, name: 'Batch B', startDate: new Date('2026-12-10'), capacity: 5, status: 'UPCOMING' },
      ],
    })

    await db.student.createMany({
      data: [
        { id: studentId, companyId: ybwId, code: `STU1_${suffix}`, name: 'Asha Rao', status: 'ENQUIRY' },
        { id: student2Id, companyId: ybwId, code: `STU2_${suffix}`, name: 'Vikram Nair', status: 'ENQUIRY' },
      ],
    })

    currentAuthUser = { id: ybwAdminId, role: 'COMPANY_ADMIN', employeeId: null }
  })

  afterAll(async () => {
    await db.studentBatchAttendance.deleteMany({ where: { companyId: ybwId } })
    await db.studentEnrollment.deleteMany({ where: { companyId: ybwId } })
    await db.student.deleteMany({ where: { companyId: ybwId } })
    await db.batch.deleteMany({ where: { companyId: ybwId } })
    await db.course.deleteMany({ where: { companyId: ybwId } })
    await db.userCompanyScope.deleteMany({ where: { userId: { in: [ybwAdminId, lqsAdminId] } } })
    await db.user.deleteMany({ where: { id: { in: [ybwAdminId, lqsAdminId] } } })
    await db.company.deleteMany({ where: { id: { in: [ybwId, lqsId] } } })
  })

  it('enrolls student into batch, enforces capacity, and blocks hard deletes of linked course/batch', async () => {
    const enrollRes = await enrollPOST(
      new Request(`http://localhost/api/students/${studentId}/enrollments`, {
        method: 'POST',
        body: JSON.stringify({ batchId: batch1Id, trainingMode: 'CLASSROOM' }),
      }),
      { params: Promise.resolve({ id: studentId }) }
    )
    expect(enrollRes.status).toBe(201)

    // Capacity = 1 -> second student must be rejected
    const capRes = await enrollPOST(
      new Request(`http://localhost/api/students/${student2Id}/enrollments`, {
        method: 'POST',
        body: JSON.stringify({ batchId: batch1Id }),
      }),
      { params: Promise.resolve({ id: student2Id }) }
    )
    expect(capRes.status).toBe(409)

    // Hard delete guards
    const delBatchRes = await batchDELETE(new Request(`http://localhost/api/batches?id=${batch1Id}`, { method: 'DELETE' }))
    expect(delBatchRes.status).toBe(409)

    const delCourseRes = await courseDELETE(new Request(`http://localhost/api/courses?id=${courseId}`, { method: 'DELETE' }))
    expect(delCourseRes.status).toBe(409)
  })

  it('marks batch attendance and blocks non-institute scope', async () => {
    const postRes = await batchAttPOST(
      new Request(`http://localhost/api/batches/${batch1Id}/attendance`, {
        method: 'POST',
        body: JSON.stringify({
          date: '2026-12-20',
          records: [{ studentId, status: 'PRESENT', remarks: 'On time' }],
        }),
      }),
      { params: Promise.resolve({ id: batch1Id }) }
    )
    expect(postRes.status).toBe(200)

    const getRes = await batchAttGET(
      new Request(`http://localhost/api/batches/${batch1Id}/attendance?date=2026-12-20`),
      { params: Promise.resolve({ id: batch1Id }) }
    )
    expect(getRes.status).toBe(200)
    const getJson = await getRes.json()
    expect(getJson.data.students[0].attendanceStatus).toBe('PRESENT')

    // Cross-company isolation check
    currentAuthUser = { id: lqsAdminId, role: 'COMPANY_ADMIN', employeeId: null }
    const forbiddenRes = await batchAttGET(
      new Request(`http://localhost/api/batches/${batch1Id}/attendance?date=2026-12-20`),
      { params: Promise.resolve({ id: batch1Id }) }
    )
    expect(forbiddenRes.status).toBe(403)
    currentAuthUser = { id: ybwAdminId, role: 'COMPANY_ADMIN', employeeId: null }
  })

  it('transfers enrollment, completes enrollment -> TRAINED, and handles dropout + rejoin', async () => {
    const listRes = await enrollGET(
      new Request(`http://localhost/api/students/${studentId}/enrollments`),
      { params: Promise.resolve({ id: studentId }) }
    )
    const listJson = await listRes.json()
    const enrollmentId = listJson.data[0].id as string

    // Transfer to batch2
    const transferRes = await enrollPATCH(
      new Request(`http://localhost/api/students/${studentId}/enrollments`, {
        method: 'PATCH',
        body: JSON.stringify({ enrollmentId, action: 'TRANSFER', targetBatchId: batch2Id }),
      }),
      { params: Promise.resolve({ id: studentId }) }
    )
    expect(transferRes.status).toBe(200)
    const transferJson = await transferRes.json()
    const newEnrollmentId = transferJson.data.id as string

    // Complete -> student becomes TRAINED
    const completeRes = await enrollPATCH(
      new Request(`http://localhost/api/students/${studentId}/enrollments`, {
        method: 'PATCH',
        body: JSON.stringify({ enrollmentId: newEnrollmentId, action: 'COMPLETE' }),
      }),
      { params: Promise.resolve({ id: studentId }) }
    )
    expect(completeRes.status).toBe(200)
    const afterComplete = await db.student.findUniqueOrThrow({ where: { id: studentId } })
    expect(afterComplete.status).toBe('TRAINED')
    expect(afterComplete.trainingCompletedAt).not.toBeNull()

    // Dropout -> requires reason
    const badDrop = await statusPOST(
      new Request(`http://localhost/api/students/${studentId}/status`, {
        method: 'POST',
        body: JSON.stringify({ status: 'DROPPED', reason: 'no' }),
      }),
      { params: Promise.resolve({ id: studentId }) }
    )
    expect(badDrop.status).toBe(400)

    const dropRes = await statusPOST(
      new Request(`http://localhost/api/students/${studentId}/status`, {
        method: 'POST',
        body: JSON.stringify({ status: 'DROPPED', reason: 'Medical break' }),
      }),
      { params: Promise.resolve({ id: studentId }) }
    )
    expect(dropRes.status).toBe(200)
    const droppedStudent = await db.student.findUniqueOrThrow({ where: { id: studentId } })
    expect(droppedStudent.status).toBe('DROPPED')
    expect(droppedStudent.dropoutReason).toBe('Medical break')

    // Rejoin with batch enrollment
    const rejoinRes = await statusPOST(
      new Request(`http://localhost/api/students/${studentId}/status`, {
        method: 'POST',
        body: JSON.stringify({ status: 'ENROLLED', reason: 'Returned', batchId: batch2Id }),
      }),
      { params: Promise.resolve({ id: studentId }) }
    )
    expect(rejoinRes.status).toBe(200)
    const rejoined = await db.student.findUniqueOrThrow({ where: { id: studentId } })
    expect(rejoined.status).toBe('ENROLLED')
    expect(rejoined.rejoinedAt).not.toBeNull()
    const history = await db.studentEnrollment.findMany({ where: { studentId, batchId: batch2Id } })
    expect(history).toHaveLength(2)
    expect(history.find(row => row.id === newEnrollmentId)?.status).toBe('COMPLETED')
    expect(history.some(row => row.id !== newEnrollmentId && row.status === 'ACTIVE')).toBe(true)
  })

  it('enforces legacy POST /api/enroll concurrency, transfer rollback, certificate PDF guards, and PLACED preservation', async () => {
    const capBatchId = `bat_cap_${suffix}`
    const closedBatchId = `bat_cls_${suffix}`
    const multiCourse2Id = `crs2_${suffix}`
    const multiBatch2Id = `bat_m2_${suffix}`
    const stu3Id = `stu3_${suffix}`
    const stu4Id = `stu4_${suffix}`

    try {
      await db.course.create({
        data: { id: multiCourse2Id, companyId: ybwId, name: 'Automation', code: `AUTO_${suffix}`, durationWeeks: 8, fee: 18000 },
      })
      await db.batch.createMany({
        data: [
          { id: capBatchId, companyId: ybwId, courseId, name: 'Cap-1 Batch', startDate: new Date('2026-12-01'), capacity: 1, status: 'ONGOING' },
          { id: closedBatchId, companyId: ybwId, courseId, name: 'Closed Batch', startDate: new Date('2026-10-01'), capacity: 10, status: 'COMPLETED' },
          { id: multiBatch2Id, companyId: ybwId, courseId: multiCourse2Id, name: 'Multi Batch 2', startDate: new Date('2026-12-10'), capacity: 10, status: 'ONGOING' },
        ],
      })
      await db.student.createMany({
        data: [
          { id: stu3Id, companyId: ybwId, code: `003_${suffix}`, name: 'Leading Zero Three', status: 'ENQUIRY' },
          { id: stu4Id, companyId: ybwId, code: `004_${suffix}`, name: 'Leading Zero Four', status: 'ENQUIRY' },
        ],
      })

      // 1. Legacy POST /api/enroll rejects closed batch
      const closedRes = await legacyEnrollPOST(
        new Request('http://localhost/api/enroll', {
          method: 'POST',
          body: JSON.stringify({ studentId: stu3Id, batchId: closedBatchId }),
        })
      )
      expect(closedRes.status).toBe(409)

      // 2. Concurrent legacy POST /api/enroll against capacity=1 -> exactly one 201 and one 409
      const [r1, r2] = await Promise.all([
        legacyEnrollPOST(
          new Request('http://localhost/api/enroll', {
            method: 'POST',
            body: JSON.stringify({ studentId: stu3Id, batchId: capBatchId }),
          })
        ),
        legacyEnrollPOST(
          new Request('http://localhost/api/enroll', {
            method: 'POST',
            body: JSON.stringify({ studentId: stu4Id, batchId: capBatchId }),
          })
        ),
      ])
      expect([r1.status, r2.status].sort()).toEqual([201, 409])
      const winnerId = r1.status === 201 ? stu3Id : stu4Id
      const loserId = r1.status === 201 ? stu4Id : stu3Id
      const winnerJson = await (r1.status === 201 ? r1 : r2).json()
      const winnerEnrId = winnerJson.data.id as string

      // 3. Duplicate active legacy enroll rejected (409)
      const dupRes = await legacyEnrollPOST(
        new Request('http://localhost/api/enroll', {
          method: 'POST',
          body: JSON.stringify({ studentId: winnerId, batchId: capBatchId }),
        })
      )
      expect(dupRes.status).toBe(409)

      // 4. Foreign company admin denied (403)
      currentAuthUser = { id: lqsAdminId, role: 'COMPANY_ADMIN', employeeId: null }
      const foreignRes = await legacyEnrollPOST(
        new Request('http://localhost/api/enroll', {
          method: 'POST',
          body: JSON.stringify({ studentId: loserId, batchId: multiBatch2Id }),
        })
      )
      expect(foreignRes.status).toBe(403)
      currentAuthUser = { id: ybwAdminId, role: 'COMPANY_ADMIN', employeeId: null }

      // 5. Enroll winner in second course; transfer into COMPLETED batch fails & rolls back (source stays ACTIVE)
      const secondEnrRes = await enrollPOST(
        new Request(`http://localhost/api/students/${winnerId}/enrollments`, {
          method: 'POST',
          body: JSON.stringify({ batchId: multiBatch2Id }),
        }),
        { params: Promise.resolve({ id: winnerId }) }
      )
      expect(secondEnrRes.status).toBe(201)
      const secondEnrId = (await secondEnrRes.json()).data.id as string

      const badTransfer = await enrollPATCH(
        new Request(`http://localhost/api/students/${winnerId}/enrollments`, {
          method: 'PATCH',
          body: JSON.stringify({ enrollmentId: secondEnrId, action: 'TRANSFER', targetBatchId: closedBatchId }),
        }),
        { params: Promise.resolve({ id: winnerId }) }
      )
      expect(badTransfer.status).toBe(409)
      const stillActive = await db.studentEnrollment.findUniqueOrThrow({ where: { id: secondEnrId } })
      expect(stillActive.status).toBe('ACTIVE')

      // 6. Completing one course preserves other active course & status (does NOT mark TRAINED)
      const compFirst = await enrollPATCH(
        new Request(`http://localhost/api/students/${winnerId}/enrollments`, {
          method: 'PATCH',
          body: JSON.stringify({ enrollmentId: winnerEnrId, action: 'COMPLETE' }),
        }),
        { params: Promise.resolve({ id: winnerId }) }
      )
      expect(compFirst.status).toBe(200)
      const midStudent = await db.student.findUniqueOrThrow({ where: { id: winnerId } })
      expect(midStudent.status).not.toBe('TRAINED')

      // 7. Certificate PDF: 409 for ACTIVE, 404 for wrong student, 200 PDF for COMPLETED (no fee gate)
      const activeCert = await certificateGET(
        new Request(`http://localhost/api/students/${winnerId}/enrollments/${secondEnrId}/certificate`),
        { params: Promise.resolve({ id: winnerId, enrollmentId: secondEnrId }) }
      )
      expect(activeCert.status).toBe(409)

      const wrongStuCert = await certificateGET(
        new Request(`http://localhost/api/students/${loserId}/enrollments/${winnerEnrId}/certificate`),
        { params: Promise.resolve({ id: loserId, enrollmentId: winnerEnrId }) }
      )
      expect(wrongStuCert.status).toBe(404)

      const okCert = await certificateGET(
        new Request(`http://localhost/api/students/${winnerId}/enrollments/${winnerEnrId}/certificate`),
        { params: Promise.resolve({ id: winnerId, enrollmentId: winnerEnrId }) }
      )
      expect(okCert.status).toBe(200)
      expect(okCert.headers.get('content-type')).toBe('application/pdf')
      expect(okCert.headers.get('cache-control')).toBe('private, no-store')
      expect(okCert.headers.get('x-content-type-options')).toBe('nosniff')
      const pdfBytes = new Uint8Array(await okCert.arrayBuffer())
      expect(new TextDecoder().decode(pdfBytes.slice(0, 4))).toBe('%PDF')

      // 8. Local timezone attendance check (today allowed, tomorrow rejected)
      const localToday = todayISO('Asia/Kolkata')
      const [y, m, d] = localToday.split('-').map(Number)
      const tomorrow = new Date(Date.UTC(y, m - 1, d + 1)).toISOString().slice(0, 10)
      const lateOk = await batchAttPOST(
        new Request(`http://localhost/api/batches/${multiBatch2Id}/attendance`, {
          method: 'POST',
          body: JSON.stringify({
            date: localToday,
            records: [{ studentId: winnerId, status: 'LATE' }],
          }),
        }),
        { params: Promise.resolve({ id: multiBatch2Id }) }
      )
      expect(lateOk.status).toBe(200)
      const futureAtt = await batchAttPOST(
        new Request(`http://localhost/api/batches/${multiBatch2Id}/attendance`, {
          method: 'POST',
          body: JSON.stringify({
            date: tomorrow,
            records: [{ studentId: winnerId, status: 'PRESENT' }],
          }),
        }),
        { params: Promise.resolve({ id: multiBatch2Id }) }
      )
      expect(futureAtt.status).toBe(400)

      // 9. PLACED status cannot be overwritten via /status or completing another enrollment
      await db.student.update({ where: { id: winnerId }, data: { status: 'PLACED' } })
      const overwriteRes = await statusPOST(
        new Request(`http://localhost/api/students/${winnerId}/status`, {
          method: 'POST',
          body: JSON.stringify({ status: 'TRAINED' }),
        }),
        { params: Promise.resolve({ id: winnerId }) }
      )
      expect(overwriteRes.status).toBe(409)
      const compSecond = await enrollPATCH(
        new Request(`http://localhost/api/students/${winnerId}/enrollments`, {
          method: 'PATCH',
          body: JSON.stringify({ enrollmentId: secondEnrId, action: 'COMPLETE' }),
        }),
        { params: Promise.resolve({ id: winnerId }) }
      )
      expect(compSecond.status).toBe(200)
      const placedAfter = await db.student.findUniqueOrThrow({ where: { id: winnerId } })
      expect(placedAfter.status).toBe('PLACED')
    } finally {
      await db.studentBatchAttendance.deleteMany({ where: { studentId: { in: [stu3Id, stu4Id] } } })
      await db.studentEnrollment.deleteMany({ where: { studentId: { in: [stu3Id, stu4Id] } } })
      await db.student.deleteMany({ where: { id: { in: [stu3Id, stu4Id] } } })
      await db.batch.deleteMany({ where: { id: { in: [capBatchId, closedBatchId, multiBatch2Id] } } })
      await db.course.deleteMany({ where: { id: multiCourse2Id } })
    }
  })
})
