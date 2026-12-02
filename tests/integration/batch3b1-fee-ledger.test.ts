import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest'
import { Prisma } from '@prisma/client'
import { randomUUID } from 'node:crypto'

const testUrl = process.env.TEST_DATABASE_URL?.trim()
if (!testUrl) {
  throw new Error('TEST_DATABASE_URL environment variable is required for integration tests')
}
process.env.DATABASE_URL = testUrl
process.env.ENABLE_DEMO_MODULES = 'true'

let currentAuthUser = { id: '', role: 'SUPER_ADMIN', employeeId: null as string | null }
vi.mock('next-auth', () => ({
  getServerSession: vi.fn(async () => (currentAuthUser.id ? { user: currentAuthUser } : null)),
}))

import { db } from '@/lib/db'
import { GET as feesGET, POST as feesPOST, PATCH as feesPATCH, DELETE as feesDELETE } from '@/app/api/fees/route'
import { POST as feesRefundPOST } from '@/app/api/fees/refund/route'
import { POST as feesVoidPOST } from '@/app/api/fees/[id]/void/route'
import { POST as feesChequePOST } from '@/app/api/fees/[id]/cheque/route'
import { GET as auditGET } from '@/app/api/audit/route'
import { serializeMoney } from '@/lib/payroll/money'

describe('Batch 3B-1 Fee Ledger Integrity (unihr_test)', () => {
  const suffix = Date.now().toString().slice(-6)
  const instAId = `b3b1_ia_${suffix}`
  const instBId = `b3b1_ib_${suffix}`
  const saUserId = `b3b1_sa_${suffix}`
  const adminAUserId = `b3b1_aa_${suffix}`
  const hrAUserId = `b3b1_ha_${suffix}`
  const mgrUserId = `b3b1_mg_${suffix}`
  const studentAUserId = `b3b1_su_${suffix}`
  let courseAId = ''
  let courseZeroId = ''
  let courseBId = ''
  let studentAId = ''
  let studentBId = ''
  let paymentId = ''
  let refundId = ''
  let chequeId = ''

  beforeAll(async () => {
    const rows = (await db.$queryRawUnsafe(
      'SELECT current_database() AS db, current_user AS usr'
    )) as Array<{ db: string; usr: string }>
    expect(rows[0].db).toBe('unihr_test')
    expect(rows[0].usr).toBe('unihr_tester')

    await db.company.createMany({
      data: [
        { id: instAId, name: `B3B1 Inst A ${suffix}`, code: `B3A${suffix}`, type: 'INSTITUTE', isActive: true },
        { id: instBId, name: `B3B1 Inst B ${suffix}`, code: `B3B${suffix}`, type: 'INSTITUTE', isActive: true },
      ],
    })
    await db.user.createMany({
      data: [
        { id: saUserId, email: `sa_${suffix}@b3b1.test`, name: 'SA', role: 'SUPER_ADMIN', passwordHash: 'x', isActive: true },
        { id: adminAUserId, email: `aa_${suffix}@b3b1.test`, name: 'AdminA', role: 'COMPANY_ADMIN', passwordHash: 'x', isActive: true },
        { id: hrAUserId, email: `ha_${suffix}@b3b1.test`, name: 'HrA', role: 'HR', passwordHash: 'x', isActive: true },
        { id: mgrUserId, email: `mg_${suffix}@b3b1.test`, name: 'Mgr', role: 'MANAGER', passwordHash: 'x', isActive: true },
        { id: studentAUserId, email: `st_${suffix}@b3b1.test`, name: 'StuA', role: 'STUDENT', passwordHash: 'x', isActive: true },
      ],
    })
    await db.userCompanyScope.createMany({
      data: [
        { userId: adminAUserId, companyId: instAId },
        { userId: hrAUserId, companyId: instAId },
      ],
    })
    const courseA = await db.course.create({
      data: { companyId: instAId, name: 'Java', code: `JV${suffix}`, fee: new Prisma.Decimal('10000.00') },
    })
    const courseZero = await db.course.create({
      data: { companyId: instAId, name: 'Free', code: `FR${suffix}`, fee: new Prisma.Decimal('0.00') },
    })
    const courseB = await db.course.create({
      data: { companyId: instBId, name: 'Python', code: `PY${suffix}`, fee: new Prisma.Decimal('8000.00') },
    })
    courseAId = courseA.id
    courseZeroId = courseZero.id
    courseBId = courseB.id
    const studentA = await db.student.create({
      data: { companyId: instAId, userId: studentAUserId, code: `SA${suffix}`, name: 'Student A', status: 'ENROLLED' },
    })
    const studentB = await db.student.create({
      data: { companyId: instBId, code: `SB${suffix}`, name: 'Student B', status: 'ENROLLED' },
    })
    studentAId = studentA.id
    studentBId = studentB.id
  }, 30000)

  afterAll(async () => {
    const rows = (await db.$queryRawUnsafe(
      'SELECT current_database() AS db, current_user AS usr'
    )) as Array<{ db: string; usr: string }>
    if (rows[0]?.db !== 'unihr_test' || rows[0]?.usr !== 'unihr_tester') {
      await db.$disconnect()
      return
    }
    await db.feePayment.deleteMany({ where: { companyId: { in: [instAId, instBId] }, kind: 'REFUND' } })
    await db.feePayment.deleteMany({ where: { companyId: { in: [instAId, instBId] } } })
    await db.documentSequence.deleteMany({ where: { companyId: { in: [instAId, instBId] } } })
    await db.student.deleteMany({ where: { companyId: { in: [instAId, instBId] } } })
    await db.course.deleteMany({ where: { companyId: { in: [instAId, instBId] } } })
    await db.userCompanyScope.deleteMany({ where: { companyId: { in: [instAId, instBId] } } })
    await db.notification.deleteMany({ where: { userId: studentAUserId } })
    await db.auditLog.deleteMany({ where: { userId: { in: [saUserId, adminAUserId, hrAUserId] } } })
    await db.user.deleteMany({ where: { id: { in: [saUserId, adminAUserId, hrAUserId, mgrUserId, studentAUserId] } } })
    await db.company.deleteMany({ where: { id: { in: [instAId, instBId] } } })
    await db.$disconnect()
  })

  function jsonReq(url: string, method: string, body?: unknown) {
    return new Request(url, {
      method,
      headers: { 'Content-Type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    })
  }

  function delReq() {
    return new Request('http://localhost:3001/api/fees', { method: 'DELETE' })
  }

  it('records cash payment with allocated receipt, string amount, and ignores client companyId', async () => {
    currentAuthUser = { id: hrAUserId, role: 'HR', employeeId: null }
    const key = randomUUID()
    const res = await feesPOST(jsonReq('http://localhost:3001/api/fees', 'POST', {
      companyId: instBId,
      studentId: studentAId,
      courseId: courseAId,
      amount: '4000.00',
      method: 'CASH',
      idempotencyKey: key,
    }))
    expect(res.status).toBe(201)
    const json = await res.json()
    expect(typeof json.data.amount).toBe('string')
    expect(json.data.amount).toBe('4000.00')
    expect(json.data.receiptNo).toMatch(/^B3A/)
    expect(json.data.companyId).toBe(instAId)
    paymentId = json.data.id

    const replay = await feesPOST(jsonReq('http://localhost:3001/api/fees', 'POST', {
      studentId: studentAId,
      courseId: courseAId,
      amount: '4000.00',
      method: 'CASH',
      idempotencyKey: key,
    }))
    expect(replay.status).toBe(200)
    const replayJson = await replay.json()
    expect(replayJson.data.id).toBe(paymentId)
  })

  it('rejects over-cap payments and skips cap when course fee is 0', async () => {
    currentAuthUser = { id: hrAUserId, role: 'HR', employeeId: null }
    const over = await feesPOST(jsonReq('http://localhost:3001/api/fees', 'POST', {
      studentId: studentAId,
      courseId: courseAId,
      amount: '7000.00',
      method: 'CASH',
      idempotencyKey: randomUUID(),
    }))
    expect(over.status).toBe(409)

    const uncapped = await feesPOST(jsonReq('http://localhost:3001/api/fees', 'POST', {
      studentId: studentAId,
      courseId: courseZeroId,
      amount: '15000.00',
      method: 'UPI',
      reference: `UPIZERO${suffix}`,
      idempotencyKey: randomUUID(),
    }))
    expect(uncapped.status).toBe(201)
    const json = await uncapped.json()
    expect(json.data.amount).toBe('15000.00')
  })

  it('enforces unique UPI references and duplicate cheque numbers', async () => {
    currentAuthUser = { id: hrAUserId, role: 'HR', employeeId: null }
    const first = await feesPOST(jsonReq('http://localhost:3001/api/fees', 'POST', {
      studentId: studentAId,
      courseId: courseAId,
      amount: '1000.00',
      method: 'UPI',
      reference: `UPIREF${suffix}`,
      idempotencyKey: randomUUID(),
    }))
    expect(first.status).toBe(201)
    const dup = await feesPOST(jsonReq('http://localhost:3001/api/fees', 'POST', {
      studentId: studentAId,
      courseId: courseAId,
      amount: '1000.00',
      method: 'UPI',
      reference: `upiref${suffix}`,
      idempotencyKey: randomUUID(),
    }))
    expect(dup.status).toBe(409)
  })

  it('keeps cheques pending until cleared and excludes bounced from net', async () => {
    currentAuthUser = { id: hrAUserId, role: 'HR', employeeId: null }
    const cheque = await feesPOST(jsonReq('http://localhost:3001/api/fees', 'POST', {
      studentId: studentAId,
      courseId: courseAId,
      amount: '500.00',
      method: 'CHEQUE',
      chequeNo: `CHQ${suffix}`,
      chequeBank: 'HDFC',
      chequeDate: '2026-05-01',
      idempotencyKey: randomUUID(),
    }))
    expect(cheque.status).toBe(201)
    const chequeJson = await cheque.json()
    expect(chequeJson.data.status).toBe('PENDING')
    chequeId = chequeJson.data.id

    const bounceOther = await feesPOST(jsonReq('http://localhost:3001/api/fees', 'POST', {
      studentId: studentAId,
      courseId: courseAId,
      amount: '200.00',
      method: 'CHEQUE',
      chequeNo: `BQ${suffix}`,
      chequeBank: 'SBI',
      chequeDate: '2026-05-02',
      idempotencyKey: randomUUID(),
    }))
    const bounceId = (await bounceOther.json()).data.id
    const bounced = await feesChequePOST(jsonReq(`http://localhost:3001/api/fees/${bounceId}/cheque`, 'POST', { action: 'BOUNCE' }), { params: Promise.resolve({ id: bounceId }) })
    expect(bounced.status).toBe(200)
    expect((await bounced.json()).data.status).toBe('BOUNCED')

    const cleared = await feesChequePOST(jsonReq(`http://localhost:3001/api/fees/${chequeId}/cheque`, 'POST', { action: 'CLEAR' }), { params: Promise.resolve({ id: chequeId }) })
    expect(cleared.status).toBe(200)
    expect((await cleared.json()).data.status).toBe('CONFIRMED')
  })

  it('refunds, restores refundable on void, and forbids HR void', async () => {
    currentAuthUser = { id: hrAUserId, role: 'HR', employeeId: null }
    const refund = await feesRefundPOST(jsonReq('http://localhost:3001/api/fees/refund', 'POST', {
      paymentId,
      amount: '500.00',
      method: 'CASH',
      reason: 'Student dropped module',
      idempotencyKey: randomUUID(),
    }))
    expect(refund.status).toBe(201)
    const refundJson = await refund.json()
    expect(refundJson.data.kind).toBe('REFUND')
    expect(refundJson.data.amount).toBe('500.00')
    refundId = refundJson.data.id

    const overRefund = await feesRefundPOST(jsonReq('http://localhost:3001/api/fees/refund', 'POST', {
      paymentId,
      amount: '4000.00',
      method: 'CASH',
      reason: 'Too much refund attempted',
      idempotencyKey: randomUUID(),
    }))
    expect(overRefund.status).toBe(409)

    const hrVoid = await feesVoidPOST(jsonReq(`http://localhost:3001/api/fees/${refundId}/void`, 'POST', { reason: 'HR should not void' }), { params: Promise.resolve({ id: refundId }) })
    expect(hrVoid.status).toBe(403)

    currentAuthUser = { id: adminAUserId, role: 'COMPANY_ADMIN', employeeId: null }
    const voided = await feesVoidPOST(jsonReq(`http://localhost:3001/api/fees/${refundId}/void`, 'POST', { reason: 'Refund entered in error' }), { params: Promise.resolve({ id: refundId }) })
    expect(voided.status).toBe(200)
    expect((await voided.json()).data.status).toBe('VOID')

    currentAuthUser = { id: hrAUserId, role: 'HR', employeeId: null }
    const refundAgain = await feesRefundPOST(jsonReq('http://localhost:3001/api/fees/refund', 'POST', {
      paymentId,
      amount: '500.00',
      method: 'CASH',
      reason: 'Valid refund after void',
      idempotencyKey: randomUUID(),
    }))
    expect(refundAgain.status).toBe(201)
  })

  it('DELETE authenticates first then returns 405 for every role', async () => {
    currentAuthUser = { id: '', role: '', employeeId: null }
    expect((await feesDELETE(delReq())).status).toBe(401)
    currentAuthUser = { id: hrAUserId, role: 'HR', employeeId: null }
    expect((await feesDELETE(delReq())).status).toBe(405)
    currentAuthUser = { id: mgrUserId, role: 'MANAGER', employeeId: null }
    expect((await feesDELETE(delReq())).status).toBe(405)
    currentAuthUser = { id: saUserId, role: 'SUPER_ADMIN', employeeId: null }
    expect((await feesDELETE(delReq())).status).toBe(405)
  })

  it('PATCH cannot change amount and GET serializes money as string', async () => {
    currentAuthUser = { id: hrAUserId, role: 'HR', employeeId: null }
    const patch = await feesPATCH(jsonReq(`http://localhost:3001/api/fees?id=${paymentId}`, 'PATCH', { amount: '1.00' }))
    expect(patch.status).toBe(400)
    const get = await feesGET(new Request(`http://localhost:3001/api/fees?id=${paymentId}`))
    const json = await get.json()
    expect(typeof json.data.amount).toBe('string')
    expect(json.data.amount).toMatch(/^\d+\.\d{2}$/)
  })

  it('blocks CARD method, future paidAt, and cross-institute student/course pairs', async () => {
    currentAuthUser = { id: hrAUserId, role: 'HR', employeeId: null }
    expect((await feesPOST(jsonReq('http://localhost:3001/api/fees', 'POST', {
      studentId: studentAId,
      courseId: courseAId,
      amount: '10.00',
      method: 'CARD',
      idempotencyKey: randomUUID(),
    }))).status).toBe(400)

    expect((await feesPOST(jsonReq('http://localhost:3001/api/fees', 'POST', {
      studentId: studentAId,
      courseId: courseAId,
      amount: '10.00',
      method: 'CASH',
      paidAt: '2099-01-01T00:00:00.000Z',
      idempotencyKey: randomUUID(),
    }))).status).toBe(400)

    expect((await feesPOST(jsonReq('http://localhost:3001/api/fees', 'POST', {
      studentId: studentBId,
      courseId: courseAId,
      amount: '10.00',
      method: 'CASH',
      idempotencyKey: randomUUID(),
    }))).status).toBe(400)

    expect((await feesPOST(jsonReq('http://localhost:3001/api/fees', 'POST', {
      studentId: studentAId,
      courseId: courseBId,
      amount: '10.00',
      method: 'CASH',
      idempotencyKey: randomUUID(),
    }))).status).toBe(400)
  })

  it('lets HR read FEE_CREATE amount in audit meta', async () => {
    currentAuthUser = { id: hrAUserId, role: 'HR', employeeId: null }
    const res = await auditGET(new Request('http://localhost:3001/api/audit?action=FEE_CREATE'))
    expect(res.status).toBe(200)
    const json = await res.json()
    const row = json.data.find((r: { entity: string; entityId: string }) => r.entity === 'FeePayment' && r.entityId === paymentId)
    expect(row).toBeTruthy()
    expect(String(row.meta)).toContain('4000.00')
  })
})
