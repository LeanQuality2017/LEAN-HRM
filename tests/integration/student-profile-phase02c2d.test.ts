import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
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
import { AUDIT_ACTIONS } from '@/lib/constants'
import { logAudit } from '@/lib/audit'
import { GET as studentFeesGET } from '@/app/api/students/[id]/fees/route'
import { GET as studentAssessmentsGET } from '@/app/api/students/[id]/assessments/route'
import { GET as studentHistoryGET } from '@/app/api/students/[id]/history/route'
import { GET as feesGET } from '@/app/api/fees/route'
import { POST as presignPOST } from '@/app/api/documents/presign/route'
import { PUT as mockUploadPUT } from '@/app/api/documents/mock-upload/route'
import { GET as documentDownloadGET } from '@/app/api/documents/[id]/download/route'

function buildValidOnePagePdf(labelText: string): Buffer {
  const escaped = labelText.replace(/[()\\]/g, '\\$&')
  const streamContent = `BT\n/F1 14 Tf\n72 720 Td\n(${escaped}) Tj\nET\n`
  const objects = [
    '1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n',
    '2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n',
    '3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>\nendobj\n',
    '4 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>\nendobj\n',
    `5 0 obj\n<< /Length ${Buffer.byteLength(streamContent, 'utf8')} >>\nstream\n${streamContent}endstream\nendobj\n`,
  ]
  const header = '%PDF-1.4\n'
  const offsets: number[] = []
  let body = header
  for (const obj of objects) {
    offsets.push(Buffer.byteLength(body, 'utf8'))
    body += obj
  }
  const xrefStart = Buffer.byteLength(body, 'utf8')
  let xref = `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`
  for (const off of offsets) {
    xref += `${String(off).padStart(10, '0')} 00000 n \n`
  }
  const trailer = `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefStart}\n%%EOF\n`
  return Buffer.from(body + xref + trailer, 'utf8')
}

describe('Phase 02C.2D: Student Fees, Assessments, History & Valid PDF Storage (unihr_test)', () => {
  const suffix = `p2c2d_${Date.now().toString().slice(-6)}`
  const ybwId = `cmp_ybw_${suffix}`
  const lqsId = `cmp_lqs_${suffix}`
  const saId = `u_sa_${suffix}`
  const cadminYbwId = `u_ca_${suffix}`
  const hrYbwId = `u_hr_${suffix}`
  const hrLqsId = `u_lqs_${suffix}`
  const mgrId = `u_mg_${suffix}`
  const empId = `u_em_${suffix}`

  const course1Id = `crs1_${suffix}`
  const course2Id = `crs2_${suffix}`
  const batch1Id = `bat1_${suffix}`
  const batch2Id = `bat2_${suffix}`
  const studentId = `stu_sodium_${suffix}`
  const archivedStudentId = `stu_potassium_${suffix}`
  const otherStudentId = `stu_fluorine_${suffix}`

  const payment1Id = `fp1_${suffix}`
  const refund1Id = `fp2_${suffix}`
  const chequePendingId = `fp3_${suffix}`
  const chequeBouncedId = `fp4_${suffix}`
  const voidRefundId = `fp5_${suffix}`

  const asm1Id = `asm1_${suffix}`
  const asm2Id = `asm2_${suffix}`
  const asmPendingId = `asm3_${suffix}`

  beforeAll(async () => {
    const rows = (await db.$queryRawUnsafe(
      'SELECT current_database() AS db, current_user AS usr'
    )) as Array<{ db: string; usr: string }>
    expect(rows[0].db).toBe('unihr_test')
    expect(rows[0].usr).toBe('unihr_tester')

    await db.company.createMany({
      data: [
        { id: ybwId, name: `YBW ${suffix}`, code: `YBW_${suffix}`, type: 'INSTITUTE', isActive: true, timezone: 'Asia/Kolkata' },
        { id: lqsId, name: `LQS ${suffix}`, code: `LQS_${suffix}`, type: 'NORMAL', isActive: true, timezone: 'Asia/Kolkata' },
      ],
    })

    await db.user.createMany({
      data: [
        { id: saId, email: `sa_${suffix}@2c2d.test`, name: 'Helium Admin', role: 'SUPER_ADMIN', passwordHash: 'x', isActive: true },
        { id: cadminYbwId, email: `ca_${suffix}@2c2d.test`, name: 'Neon Admin', role: 'COMPANY_ADMIN', passwordHash: 'x', isActive: true },
        { id: hrYbwId, email: `hr_${suffix}@2c2d.test`, name: 'Argon HR', role: 'HR', passwordHash: 'x', isActive: true },
        { id: hrLqsId, email: `oth_${suffix}@2c2d.test`, name: 'Krypton HR', role: 'HR', passwordHash: 'x', isActive: true },
        { id: mgrId, email: `mg_${suffix}@2c2d.test`, name: 'Xenon Mgr', role: 'MANAGER', passwordHash: 'x', isActive: true },
        { id: empId, email: `em_${suffix}@2c2d.test`, name: 'Radon Emp', role: 'EMPLOYEE', passwordHash: 'x', isActive: true },
      ],
    })

    await db.userCompanyScope.createMany({
      data: [
        { userId: cadminYbwId, companyId: ybwId },
        { userId: hrYbwId, companyId: ybwId },
        { userId: hrLqsId, companyId: lqsId },
      ],
    })

    await db.course.createMany({
      data: [
        { id: course1Id, companyId: ybwId, name: 'Inorganic Analysis', code: `INA_${suffix}`, fee: new Prisma.Decimal('40000.00') },
        { id: course2Id, companyId: ybwId, name: 'Titration Methods', code: `TIT_${suffix}`, fee: new Prisma.Decimal('20000.00') },
      ],
    })

    await db.batch.createMany({
      data: [
        { id: batch1Id, companyId: ybwId, courseId: course1Id, name: 'Boron Batch', startDate: new Date('2026-10-01'), status: 'ONGOING' },
        { id: batch2Id, companyId: ybwId, courseId: course1Id, name: 'Carbon Batch', startDate: new Date('2026-11-01'), status: 'ONGOING' },
      ],
    })

    await db.student.createMany({
      data: [
        { id: studentId, companyId: ybwId, code: `SOD-${suffix}`, name: 'Sodium Chloride', phone: '09840010001', status: 'IN_TRAINING' },
        { id: archivedStudentId, companyId: ybwId, code: `POT-${suffix}`, name: 'Potassium Bromide', phone: '09840010002', status: 'DROPPED', archivedAt: new Date('2026-12-01') },
        { id: otherStudentId, companyId: ybwId, code: `FLU-${suffix}`, name: 'Fluorine Gas', phone: '09840010003', status: 'ENROLLED' },
      ],
    })

    await db.studentEnrollment.createMany({
      data: [
        { companyId: ybwId, studentId, batchId: batch1Id, status: 'ACTIVE', enrolledAt: new Date('2026-10-02T09:00:00Z') },
        { companyId: ybwId, studentId, batchId: batch2Id, status: 'ACTIVE', enrolledAt: new Date('2026-11-02T09:00:00Z') },
      ],
    })

    await db.feePayment.create({
      data: {
        id: payment1Id,
        companyId: ybwId,
        studentId,
        courseId: course1Id,
        kind: 'PAYMENT',
        status: 'CONFIRMED',
        amount: new Prisma.Decimal('20000.00'),
        method: 'UPI',
        invoiceNo: `YBW/2026-27/1${suffix}`,
        referenceDisplay: 'UPI-SODIUM-1',
        paidAt: new Date('2026-11-05T10:00:00Z'),
        receivedById: hrYbwId,
      },
    })

    await db.feePayment.createMany({
      data: [
        {
          id: refund1Id,
          companyId: ybwId,
          studentId,
          courseId: course1Id,
          kind: 'REFUND',
          status: 'CONFIRMED',
          amount: new Prisma.Decimal('3000.00'),
          method: 'CASH',
          invoiceNo: `YBW/R/2026-27/1${suffix}`,
          refundOfId: payment1Id,
          reason: 'Fee concession refund',
          paidAt: new Date('2026-11-10T10:00:00Z'),
          receivedById: hrYbwId,
        },
        {
          id: voidRefundId,
          companyId: ybwId,
          studentId,
          courseId: course1Id,
          kind: 'REFUND',
          status: 'VOID',
          amount: new Prisma.Decimal('2000.00'),
          method: 'CASH',
          invoiceNo: `YBW/R/2026-27/2${suffix}`,
          refundOfId: payment1Id,
          reason: 'Mistake refund',
          voidReason: 'Voided duplicate refund',
          voidedAt: new Date('2026-11-11T10:00:00Z'),
          paidAt: new Date('2026-11-11T09:00:00Z'),
          receivedById: hrYbwId,
        },
        {
          id: chequePendingId,
          companyId: ybwId,
          studentId,
          courseId: course1Id,
          kind: 'PAYMENT',
          status: 'PENDING',
          amount: new Prisma.Decimal('5000.00'),
          method: 'CHEQUE',
          invoiceNo: `YBW/2026-27/2${suffix}`,
          chequeNo: '900123',
          chequeBank: 'SBI',
          chequeDate: new Date('2026-12-20T00:00:00Z'),
          paidAt: new Date('2026-12-10T10:00:00Z'),
          receivedById: hrYbwId,
        },
        {
          id: chequeBouncedId,
          companyId: ybwId,
          studentId,
          courseId: course1Id,
          kind: 'PAYMENT',
          status: 'BOUNCED',
          amount: new Prisma.Decimal('4000.00'),
          method: 'CHEQUE',
          invoiceNo: `YBW/2026-27/3${suffix}`,
          chequeNo: '900124',
          chequeBank: 'ICICI',
          chequeDate: new Date('2026-11-15T00:00:00Z'),
          reason: 'Cheque dishonored',
          bouncedAt: new Date('2026-11-18T10:00:00Z'),
          paidAt: new Date('2026-11-15T10:00:00Z'),
          receivedById: hrYbwId,
        },
      ],
    })

    await db.assessment.createMany({
      data: [
        { id: asm1Id, companyId: ybwId, batchId: batch1Id, title: 'Acid-Base Quiz', date: new Date('2026-11-12T00:00:00Z'), maxScore: 100 },
        { id: asm2Id, companyId: ybwId, batchId: batch1Id, title: 'Spectra Practical', date: new Date('2026-11-20T00:00:00Z'), maxScore: 50 },
        { id: asmPendingId, companyId: ybwId, batchId: batch2Id, title: 'Carbon Capstone', date: new Date('2026-12-15T00:00:00Z'), maxScore: 100 },
      ],
    })

    await db.assessmentResult.createMany({
      data: [
        { companyId: ybwId, assessmentId: asm1Id, studentId, score: 84, remarks: 'Good analytical accuracy' },
        { companyId: ybwId, assessmentId: asm2Id, studentId, score: 42, remarks: null },
      ],
    })

    await logAudit(db, hrYbwId, AUDIT_ACTIONS.STUDENT_CREATE, 'Student', studentId, {
      companyId: ybwId,
      code: `SOD-${suffix}`,
      name: 'Sodium Chloride',
    })
    await logAudit(db, cadminYbwId, AUDIT_ACTIONS.STUDENT_UPDATE, 'Student', studentId, {
      companyId: ybwId,
      code: `SOD-${suffix}`,
      status: 'IN_TRAINING',
    })
    await logAudit(db, hrYbwId, AUDIT_ACTIONS.STUDENT_CREATE, 'Student', otherStudentId, {
      companyId: ybwId,
      code: `FLU-${suffix}`,
      name: 'Fluorine Gas',
    })
    await logAudit(db, hrYbwId, AUDIT_ACTIONS.FEE_CREATE, 'FeePayment', payment1Id, {
      companyId: ybwId,
      studentId,
      amount: '20000.00',
      method: 'UPI',
      invoiceNo: `YBW/2026-27/1${suffix}`,
    })
  })

  afterAll(async () => {
    await db.document.deleteMany({ where: { ownerType: 'STUDENT', ownerId: { in: [studentId, archivedStudentId, otherStudentId] } } })
    await db.auditLog.deleteMany({ where: { userId: { in: [saId, cadminYbwId, hrYbwId, hrLqsId] } } })
    await db.assessmentResult.deleteMany({ where: { companyId: ybwId } })
    await db.assessment.deleteMany({ where: { companyId: ybwId } })
    await db.feePayment.deleteMany({ where: { companyId: ybwId, kind: 'REFUND' } })
    await db.feePayment.deleteMany({ where: { companyId: ybwId } })
    await db.studentEnrollment.deleteMany({ where: { companyId: ybwId } })
    await db.student.deleteMany({ where: { companyId: ybwId } })
    await db.batch.deleteMany({ where: { companyId: ybwId } })
    await db.course.deleteMany({ where: { companyId: ybwId } })
    await db.userCompanyScope.deleteMany({ where: { userId: { in: [cadminYbwId, hrYbwId, hrLqsId] } } })
    await db.user.deleteMany({ where: { id: { in: [saId, cadminYbwId, hrYbwId, hrLqsId, mgrId, empId] } } })
    await db.company.deleteMany({ where: { id: { in: [ybwId, lqsId] } } })
  })

  it('returns accurate read-only fee ledger, deduplicated courses, and receipt permissions for YBW HR/Admin/SA', async () => {
    currentAuthUser = { id: hrYbwId, role: 'HR', employeeId: null }
    const res = await studentFeesGET(new Request(`http://localhost/api/students/${studentId}/fees`), {
      params: Promise.resolve({ id: studentId }),
    })
    expect(res.status).toBe(200)
    const json = (await res.json()).data as {
      summary: {
        amountPaid: string
        pendingChequeAmount: string
        totalAgreedFee: null
        outstanding: null
        enrolledCourses: Array<{ courseId: string }>
      }
      payments: Array<{ id: string }>
    }
    // 20000 - 3000 = 17000.00 (excludes void refund, pending cheque, bounced cheque)
    expect(json.summary.amountPaid).toBe('17000.00')
    expect(json.summary.pendingChequeAmount).toBe('5000.00')
    expect(json.summary.totalAgreedFee).toBeNull()
    expect(json.summary.outstanding).toBeNull()
    // Course 1 enrolled twice via 2 batches -> appears once
    expect(json.summary.enrolledCourses).toHaveLength(1)
    expect(json.payments).toHaveLength(5)

    // Receipt view endpoint authorized for YBW HR
    const receiptRes = await feesGET(new Request(`http://localhost/api/fees?id=${payment1Id}`))
    expect(receiptRes.status).toBe(200)
  })

  it('returns accurate assessments with weighted overall score and non-zero pending results', async () => {
    currentAuthUser = { id: cadminYbwId, role: 'COMPANY_ADMIN', employeeId: null }
    const res = await studentAssessmentsGET(
      new Request(`http://localhost/api/students/${studentId}/assessments`),
      { params: Promise.resolve({ id: studentId }) }
    )
    expect(res.status).toBe(200)
    const json = (await res.json()).data as {
      summary: {
        completedCount: number
        pendingCount: number
        passedCount: null
        overallPercentage: number
      }
      assessments: Array<{ assessmentId: string; obtainedScore: number | null; resultStatus: string }>
    }
    expect(json.summary.completedCount).toBe(2)
    expect(json.summary.pendingCount).toBe(1)
    expect(json.summary.passedCount).toBeNull()
    // (84 + 42) / (100 + 50) = 126 / 150 = 84%
    expect(json.summary.overallPercentage).toBe(84)
    const pending = json.assessments.find((a) => a.assessmentId === asmPendingId)
    expect(pending?.obtainedScore).toBeNull()
    expect(pending?.resultStatus).toBe('PENDING')
  })

  it('isolates student history strictly to the target student without exposing raw audit JSON', async () => {
    currentAuthUser = { id: saId, role: 'SUPER_ADMIN', employeeId: null }
    const res = await studentHistoryGET(
      new Request(`http://localhost/api/students/${studentId}/history?page=1&pageSize=20`),
      { params: Promise.resolve({ id: studentId }) }
    )
    expect(res.status).toBe(200)
    const text = await res.text()
    expect(text).toContain('Student registered')
    expect(text).toContain('Fee payment recorded')
    expect(text).toContain('Training batch enrollment')
    expect(text).not.toContain('Fluorine Gas')
    expect(text).not.toContain(`FLU-${suffix}`)
  })

  it('enforces YBW company isolation, blocks MANAGER/EMPLOYEE, and allows read-only access to archived students', async () => {
    for (const denied of [
      { id: hrLqsId, role: 'HR' },
      { id: mgrId, role: 'MANAGER' },
      { id: empId, role: 'EMPLOYEE' },
    ]) {
      currentAuthUser = { id: denied.id, role: denied.role, employeeId: null }
      const fRes = await studentFeesGET(new Request(`http://localhost/api/students/${studentId}/fees`), {
        params: Promise.resolve({ id: studentId }),
      })
      const aRes = await studentAssessmentsGET(
        new Request(`http://localhost/api/students/${studentId}/assessments`),
        { params: Promise.resolve({ id: studentId }) }
      )
      const hRes = await studentHistoryGET(
        new Request(`http://localhost/api/students/${studentId}/history`),
        { params: Promise.resolve({ id: studentId }) }
      )
      expect(fRes.status).toBe(403)
      expect(aRes.status).toBe(403)
      expect(hRes.status).toBe(403)
    }

    currentAuthUser = { id: hrYbwId, role: 'HR', employeeId: null }
    const archRes = await studentFeesGET(
      new Request(`http://localhost/api/students/${archivedStudentId}/fees`),
      { params: Promise.resolve({ id: archivedStudentId }) }
    )
    expect(archRes.status).toBe(200)
  })

  it('uploads and downloads a valid 1-page synthetic PDF with chemical identity via isolated mock storage', async () => {
    currentAuthUser = { id: hrYbwId, role: 'HR', employeeId: null }
    const pdfBytes = buildValidOnePagePdf('Sodium Chloride Analytical Resume V1')
    const presignRes = await presignPOST(
      new Request('http://localhost/api/documents/presign', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ownerType: 'STUDENT',
          ownerId: studentId,
          type: 'RESUME',
          mime: 'application/pdf',
          size: pdfBytes.byteLength,
          fileName: 'sodium-resume.pdf',
        }),
      })
    )
    expect(presignRes.status).toBe(200)
    const presignJson = (await presignRes.json()).data as {
      document: { id: string }
      uploadUrl: string
    }

    const putRes = await mockUploadPUT(
      new Request(`http://localhost${presignJson.uploadUrl}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/pdf' },
        body: new Uint8Array(pdfBytes),
      })
    )
    expect(putRes.status).toBe(200)

    const dlRes = await documentDownloadGET(
      new Request(`http://localhost/api/documents/${presignJson.document.id}/download`),
      { params: Promise.resolve({ id: presignJson.document.id }) }
    )
    expect(dlRes.status).toBe(200)
    expect(dlRes.headers.get('content-type')).toContain('application/pdf')
    expect(dlRes.headers.get('content-disposition')).toContain('inline')
    const outBuf = Buffer.from(await dlRes.arrayBuffer())
    expect(outBuf.equals(pdfBytes)).toBe(true)
    expect(outBuf.toString('utf8')).toContain('/Type /Page')
    expect(outBuf.toString('utf8')).toContain('Sodium Chloride Analytical Resume V1')
  })

  it('paginates student history beyond 500 audit events without truncating older registration entries', async () => {
    currentAuthUser = { id: hrYbwId, role: 'HR', employeeId: null }

    const manyStudentId = `stu_many_${suffix}`
    await db.student.create({
      data: {
        id: manyStudentId,
        companyId: ybwId,
        code: `MANY-${suffix}`,
        name: 'Osmium Tetroxide',
        phone: '09840019999',
        status: 'ENROLLED',
      },
    })

    const bulkLogs: Array<{
      userId: string
      action: string
      entity: string
      entityId: string
      meta: string
      createdAt: Date
    }> = [
      {
        userId: hrYbwId,
        action: AUDIT_ACTIONS.STUDENT_CREATE,
        entity: 'Student',
        entityId: manyStudentId,
        meta: JSON.stringify({ companyId: ybwId, code: `MANY-${suffix}`, name: 'Osmium Tetroxide' }),
        createdAt: new Date('2026-01-01T00:00:00Z'),
      },
    ]
    for (let i = 1; i <= 505; i++) {
      bulkLogs.push({
        userId: hrYbwId,
        action: AUDIT_ACTIONS.STUDENT_UPDATE,
        entity: 'Student',
        entityId: manyStudentId,
        meta: JSON.stringify({ companyId: ybwId, code: `MANY-${suffix}`, status: 'IN_TRAINING' }),
        createdAt: new Date(Date.UTC(2026, 2, 1, 0, Math.floor(i / 60), i % 60)),
      })
    }
    await db.auditLog.createMany({ data: bulkLogs })

    const page1Res = await studentHistoryGET(
      new Request(`http://localhost/api/students/${manyStudentId}/history?page=1&pageSize=50`),
      { params: Promise.resolve({ id: manyStudentId }) }
    )
    expect(page1Res.status).toBe(200)
    const page1Json = (await page1Res.json()).data as { total: number; hasMore: boolean }
    expect(page1Json.total).toBe(506)
    expect(page1Json.hasMore).toBe(true)

    const lastPageRes = await studentHistoryGET(
      new Request(`http://localhost/api/students/${manyStudentId}/history?page=11&pageSize=50`),
      { params: Promise.resolve({ id: manyStudentId }) }
    )
    expect(lastPageRes.status).toBe(200)
    const lastPageJson = (await lastPageRes.json()).data as {
      hasMore: boolean
      items: Array<{ title: string }>
    }
    expect(lastPageJson.hasMore).toBe(false)
    expect(lastPageJson.items.some((item) => item.title === 'Student registered')).toBe(true)
  })
})
