import { contend } from './opt04j-contention'
import { randomUUID } from 'node:crypto'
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
import { POST as configureAccountPOST } from '@/app/api/students/[id]/fee-accounts/route'
import { POST as chargePOST, PATCH as chargePATCH } from '@/app/api/students/[id]/fee-accounts/[accountId]/charges/route'
import { POST as installmentsPOST } from '@/app/api/students/[id]/fee-accounts/[accountId]/installments/route'
import { PATCH as reschedulePATCH } from '@/app/api/students/[id]/fee-accounts/[accountId]/installments/[installmentId]/route'
import { POST as settlePOST } from '@/app/api/students/[id]/fee-accounts/[accountId]/settle/route'
import { GET as studentFeesGET } from '@/app/api/students/[id]/fees/route'
import { POST as remindersPOST, GET as remindersGET } from '@/app/api/students/[id]/fee-reminders/route'
import { POST as feesPOST } from '@/app/api/fees/route'
import { POST as chequePOST } from '@/app/api/fees/[id]/cheque/route'
import { POST as voidPOST } from '@/app/api/fees/[id]/void/route'
import { GET as receiptGET } from '@/app/api/fees/[id]/receipt/route'
import { GET as dashboardGET } from '@/app/api/fees/dashboard/route'
import { GET as xlsxGET } from '@/app/api/fees/export/xlsx/route'
import { hashPassword } from '@/lib/password'

function jsonReq(url: string, method: string, body: unknown) {
  return new Request(url, {
    method,
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })
}

describe('Batch 3: Student Finance Management (unihr_test)', () => {
  const suffix = `b3f_${Date.now().toString().slice(-6)}`
  const ybwId = `b3f_ybw_${suffix}`
  const otherInstId = `b3f_oth_${suffix}`
  const saId = `b3f_sa_${suffix}`
  const caId = `b3f_ca_${suffix}`
  const hrId = `b3f_hr_${suffix}`
  const otherCaId = `b3f_oca_${suffix}`
  const course1Id = `b3f_c1_${suffix}`
  const course2Id = `b3f_c2_${suffix}`
  const studentId = `b3f_stu_${suffix}`

  let account1Id = ''
  let account2Id = ''
  let inst1Id = ''
  let chargeId = ''
  let payment1Id = ''

  beforeAll(async () => {
    const rows = (await db.$queryRawUnsafe('SELECT current_database() AS db')) as Array<{ db: string }>
    expect(rows[0].db).toBe('unihr_test')

    const pwHash = hashPassword('Batch3Fin!23')
    await db.company.createMany({
      data: [
        { id: ybwId, name: `YBW Fin ${suffix}`, code: `YF${suffix.slice(-4)}`, type: 'INSTITUTE', isActive: true },
        { id: otherInstId, name: `Other Inst ${suffix}`, code: `OF${suffix.slice(-4)}`, type: 'INSTITUTE', isActive: true },
      ],
    })
    await db.user.createMany({
      data: [
        { id: saId, email: `sa_${suffix}@b3f.local`, name: 'SA', role: 'SUPER_ADMIN', passwordHash: pwHash, isActive: true },
        { id: caId, email: `ca_${suffix}@b3f.local`, name: 'CA', role: 'COMPANY_ADMIN', passwordHash: pwHash, isActive: true },
        { id: hrId, email: `hr_${suffix}@b3f.local`, name: 'HR', role: 'HR', passwordHash: pwHash, isActive: true },
        { id: otherCaId, email: `oca_${suffix}@b3f.local`, name: 'Other CA', role: 'COMPANY_ADMIN', passwordHash: pwHash, isActive: true },
      ],
    })
    await db.userCompanyScope.createMany({
      data: [
        { userId: caId, companyId: ybwId },
        { userId: hrId, companyId: ybwId },
        { userId: otherCaId, companyId: otherInstId },
      ],
    })
    await db.course.createMany({
      data: [
        { id: course1Id, companyId: ybwId, name: 'QA Automation', code: `QAA_${suffix}`, fee: 20000 },
        { id: course2Id, companyId: ybwId, name: 'SQL Basics', code: `SQL_${suffix}`, fee: 10000 },
      ],
    })
    await db.student.create({
      data: { id: studentId, companyId: ybwId, code: `B3_${suffix}`, name: 'Riya Sharma', phone: '9876543210', status: 'ENROLLED' },
    })
  })

  afterAll(async () => {
    await db.auditLog.deleteMany({ where: { userId: { in: [saId, caId, hrId, otherCaId] } } })
    await db.studentFeeReminder.deleteMany({ where: { companyId: ybwId } })
    await db.feePayment.deleteMany({ where: { companyId: ybwId } })
    await db.studentFeeInstallment.deleteMany({ where: { companyId: ybwId } })
    await db.studentFeeCharge.deleteMany({ where: { companyId: ybwId } })
    await db.studentFeeAccount.deleteMany({ where: { companyId: ybwId } })
    await db.documentSequence.deleteMany({ where: { companyId: ybwId } })
    await db.student.deleteMany({ where: { companyId: ybwId } })
    await db.course.deleteMany({ where: { companyId: ybwId } })
    await db.userCompanyScope.deleteMany({ where: { userId: { in: [caId, hrId, otherCaId] } } })
    await db.user.deleteMany({ where: { id: { in: [saId, caId, hrId, otherCaId] } } })
    await db.company.deleteMany({ where: { id: { in: [ybwId, otherInstId] } } })
  })

  it('configures separate fee accounts for multiple courses, optional charges, and flexible installments with reschedule history', async () => {
    currentAuthUser = { id: hrId, role: 'HR', employeeId: null }
    expect(
      (await configureAccountPOST(
        jsonReq(`http://localhost/api/students/${studentId}/fee-accounts`, 'POST', {
          courseId: course1Id,
          baseFee: '10000',
          gstMode: 'NONE',
        }),
        { params: Promise.resolve({ id: studentId }) }
      )).status
    ).toBe(403)

    currentAuthUser = { id: caId, role: 'COMPANY_ADMIN', employeeId: null }
    const acc1Res = await configureAccountPOST(
      jsonReq(`http://localhost/api/students/${studentId}/fee-accounts`, 'POST', {
        courseId: course1Id,
        baseFee: '10000',
        discountType: 'FIXED',
        discountValue: '2000',
        discountReason: 'Referral scholarship',
        gstMode: 'EXCLUSIVE',
        gstRate: '10',
        paymentPlan: 'INSTALLMENT',
      }),
      { params: Promise.resolve({ id: studentId }) }
    )
    expect(acc1Res.status).toBe(200)
    const acc1 = (await acc1Res.json()).data
    account1Id = acc1.id
    expect(acc1.netAgreedFee).toBe('8800.00')

    const acc2Res = await configureAccountPOST(
      jsonReq(`http://localhost/api/students/${studentId}/fee-accounts`, 'POST', {
        courseId: course2Id,
        baseFee: '5000',
        gstMode: 'NONE',
        paymentPlan: 'FULL',
      }),
      { params: Promise.resolve({ id: studentId }) }
    )
    expect(acc2Res.status).toBe(200)
    account2Id = (await acc2Res.json()).data.id

    // Add optional charge (+200.00 => total payable 9000.00)
    const chRes = await chargePOST(
      jsonReq(`http://localhost/api/students/${studentId}/fee-accounts/${account1Id}/charges`, 'POST', {
        category: 'EXAMINATION',
        label: 'External Exam Fee',
        amount: '200',
        gstMode: 'NONE',
      }),
      { params: Promise.resolve({ id: studentId, accountId: account1Id }) }
    )
    expect(chRes.status).toBe(201)
    chargeId = (await chRes.json()).data.id

    // Installment schedule totaling 9000.00
    const instRes = await installmentsPOST(
      jsonReq(`http://localhost/api/students/${studentId}/fee-accounts/${account1Id}/installments`, 'POST', {
        installments: [
          { label: 'Inst 1', amount: '4000', dueDate: '2026-12-01' },
          { label: 'Inst 2', amount: '5000', dueDate: '2027-01-10' },
        ],
      }),
      { params: Promise.resolve({ id: studentId, accountId: account1Id }) }
    )
    expect(instRes.status).toBe(201)
    inst1Id = (await instRes.json()).data[0].id

    // Reschedule installment with history
    const reschedRes = await reschedulePATCH(
      jsonReq(`http://localhost/api/students/${studentId}/fee-accounts/${account1Id}/installments/${inst1Id}`, 'PATCH', {
        dueDate: '2026-12-05',
        reason: 'Student requested 4 day extension',
      }),
      { params: Promise.resolve({ id: studentId, accountId: account1Id, installmentId: inst1Id }) }
    )
    expect(reschedRes.status).toBe(200)
    expect((await reschedRes.json()).data.rescheduleHistory).toHaveLength(1)
  })

  it('prevents duplicate/concurrent overcollection, handles pending cheque + CARD, blocks HR receipt/export, and reconciles dashboard & Excel', async () => {
    currentAuthUser = { id: caId, role: 'COMPANY_ADMIN', employeeId: null }
    const idem = randomUUID()

    const pay1Res = await feesPOST(
      jsonReq('http://localhost/api/fees', 'POST', {
        studentId,
        courseId: course1Id,
        category: 'COURSE',
        amount: '3000',
        method: 'CARD',
        idempotencyKey: idem,
      })
    )
    expect(pay1Res.status).toBe(201)
    payment1Id = (await pay1Res.json()).data.id

    // Duplicate idempotency key returns same receipt (200)
    const dupRes = await feesPOST(
      jsonReq('http://localhost/api/fees', 'POST', {
        studentId,
        courseId: course1Id,
        amount: '3000',
        method: 'CARD',
        idempotencyKey: idem,
      })
    )
    expect(dupRes.status).toBe(200)
    expect((await dupRes.json()).data.id).toBe(payment1Id)

    // Concurrent attempts totaling 12000 against remaining 6000 -> exactly 1 succeeds (201), 1 blocked (409)
    const [r1, r2] = await Promise.all([
      feesPOST(jsonReq('http://localhost/api/fees', 'POST', { studentId, courseId: course1Id, amount: '4000', method: 'CASH', idempotencyKey: randomUUID() })),
      feesPOST(jsonReq('http://localhost/api/fees', 'POST', { studentId, courseId: course1Id, amount: '4000', method: 'CASH', idempotencyKey: randomUUID() })),
    ])
    const statuses = [r1.status, r2.status].sort()
    expect(statuses).toEqual([201, 409])

    // Remaining 2000 paid via cheque -> stays PENDING, NOT cleared collection
    const chqRes = await feesPOST(
      jsonReq('http://localhost/api/fees', 'POST', {
        studentId,
        courseId: course1Id,
        amount: '2000',
        method: 'CHEQUE',
        chequeNo: `900${suffix.slice(-3)}`,
        chequeBank: 'SBI',
        chequeDate: '2026-12-20',
        idempotencyKey: randomUUID(),
      })
    )
    expect(chqRes.status).toBe(201)
    const chequeId = (await chqRes.json()).data.id

    // Dashboard reconciliation: cleared=7000, pendingCheque=2000, outstanding=7000 (course1: 2000 + course2: 5000)
    const dashRes = await dashboardGET(new Request('http://localhost/api/fees/dashboard'))
    expect(dashRes.status).toBe(200)
    const dash = (await dashRes.json()).data
    expect(dash.metrics.totalCleared).toBe('7000.00')
    expect(dash.metrics.pendingChequeAmount).toBe('2000.00')
    expect(dash.metrics.totalOutstanding).toBe('7000.00')

    // Clear cheque -> cleared=9000, pendingCheque=0, outstanding=5000 (course2 only)
    expect(
      (await chequePOST(jsonReq(`http://localhost/api/fees/${chequeId}/cheque`, 'POST', { action: 'CLEAR' }), {
        params: Promise.resolve({ id: chequeId }),
      })).status
    ).toBe(200)

    const dashAfter = (await (await dashboardGET(new Request('http://localhost/api/fees/dashboard'))).json()).data
    expect(dashAfter.metrics.totalCleared).toBe('9000.00')
    expect(dashAfter.metrics.pendingChequeAmount).toBe('0.00')
    expect(dashAfter.metrics.totalOutstanding).toBe('5000.00')

    // Receipt PDF & Excel allowed for COMPANY_ADMIN, blocked for HR
    const caReceipt = await receiptGET(new Request(`http://localhost/api/fees/${payment1Id}/receipt`), {
      params: Promise.resolve({ id: payment1Id }),
    })
    expect(caReceipt.status).toBe(200)
    expect(caReceipt.headers.get('Content-Type')).toBe('application/pdf')

    const caXlsx = await xlsxGET(new Request('http://localhost/api/fees/export/xlsx'))
    expect(caXlsx.status).toBe(200)

    currentAuthUser = { id: hrId, role: 'HR', employeeId: null }
    expect(
      (await receiptGET(new Request(`http://localhost/api/fees/${payment1Id}/receipt`), {
        params: Promise.resolve({ id: payment1Id }),
      })).status
    ).toBe(403)
    expect((await xlsxGET(new Request('http://localhost/api/fees/export/xlsx'))).status).toBe(403)
    expect((await studentFeesGET(new Request(`http://localhost/api/students/${studentId}/fees`), { params: Promise.resolve({ id: studentId }) })).status).toBe(200)

    // Cross-institute isolation
    currentAuthUser = { id: otherCaId, role: 'COMPANY_ADMIN', employeeId: null }
    expect(
      (await receiptGET(new Request(`http://localhost/api/fees/${payment1Id}/receipt`), {
        params: Promise.resolve({ id: payment1Id }),
      })).status
    ).toBe(404)
  })

  it('enforces SUPER_ADMIN-exclusive void and dropout settlement, and logs manual reminders', async () => {
    // COMPANY_ADMIN cannot settle or void confirmed payment or void optional charge
    currentAuthUser = { id: caId, role: 'COMPANY_ADMIN', employeeId: null }
    expect(
      (await settlePOST(
        jsonReq(`http://localhost/api/students/${studentId}/fee-accounts/${account2Id}/settle`, 'POST', {
          reason: 'Company admin cannot settle',
        }),
        { params: Promise.resolve({ id: studentId, accountId: account2Id }) }
      )).status
    ).toBe(403)
    expect(
      (await voidPOST(
        jsonReq(`http://localhost/api/fees/${payment1Id}/void`, 'POST', { reason: 'Company admin cannot void' }),
        { params: Promise.resolve({ id: payment1Id }) }
      )).status
    ).toBe(403)
    expect(
      (await chargePATCH(
        jsonReq(`http://localhost/api/students/${studentId}/fee-accounts/${account1Id}/charges`, 'PATCH', {
          chargeId,
          reason: 'Company admin cannot void charge',
        }),
        { params: Promise.resolve({ id: studentId, accountId: account1Id }) }
      )).status
    ).toBe(403)

    // Reminder logging
    expect(
      (await remindersPOST(
        jsonReq(`http://localhost/api/students/${studentId}/fee-reminders`, 'POST', {
          feeAccountId: account2Id,
          channel: 'WHATSAPP_MANUAL',
          followUpDate: '2026-12-25',
          message: 'Please confirm payment schedule.',
        }),
        { params: Promise.resolve({ id: studentId }) }
      )).status
    ).toBe(201)
    const rems = (await (await remindersGET(new Request(`http://localhost/api/students/${studentId}/fee-reminders`), { params: Promise.resolve({ id: studentId }) })).json()).data
    expect(rems).toHaveLength(1)

    // SUPER_ADMIN settles course2 (5000 waived, preserved in audit) and voids payment1 (3000 reversed)
    currentAuthUser = { id: saId, role: 'SUPER_ADMIN', employeeId: null }
    const settleRes = await settlePOST(
      jsonReq(`http://localhost/api/students/${studentId}/fee-accounts/${account2Id}/settle`, 'POST', {
        reason: 'Student dropped out after personal relocation',
      }),
      { params: Promise.resolve({ id: studentId, accountId: account2Id }) }
    )
    expect(settleRes.status).toBe(200)
    expect((await settleRes.json()).data.settlementWaivedAmount).toBe('5000.00')

    const voidRes = await voidPOST(
      jsonReq(`http://localhost/api/fees/${payment1Id}/void`, 'POST', { reason: 'Entered against wrong student' }),
      { params: Promise.resolve({ id: payment1Id }) }
    )
    expect(voidRes.status).toBe(200)

    // Query as scoped COMPANY_ADMIN to isolate reconciliation from unrelated pre-existing unihr_test institutes
    currentAuthUser = { id: caId, role: 'COMPANY_ADMIN', employeeId: null }
    const dashFinal = (await (await dashboardGET(new Request('http://localhost/api/fees/dashboard'))).json()).data
    expect(dashFinal.metrics.totalCleared).toBe('6000.00')
    expect(dashFinal.metrics.totalOutstanding).toBe('3000.00')
  })

  it('FIN-24 waits for settlement and rejects a late receipt', async () => {
    currentAuthUser = { id: saId, role: 'SUPER_ADMIN', employeeId: null }
    const key = randomUUID()
    const { blocked, response } = await contend(async tx => {
      await tx.studentFeeAccount.update({
        where: { studentId_courseId: { studentId, courseId: course1Id } },
        data: { status: 'SETTLED' },
      })
    }, () => feesPOST(jsonReq('http://localhost/api/fees', 'POST', {
      studentId, courseId: course1Id, category: 'COURSE', amount: '100',
      method: 'CARD', idempotencyKey: key,
    })))
    expect(response.status).toBe(409)
    expect((await response.json()).error).toMatch(/already been settled/i)
    expect(blocked).toBe(true)
    expect(await db.feePayment.count({ where: { idempotencyKey: key } })).toBe(0)
  })

  it('FIN-24 blocks parent void until its active refund is voided', async () => {
    currentAuthUser = { id: saId, role: 'SUPER_ADMIN', employeeId: null }
    const data = { companyId: ybwId, studentId, courseId: course2Id, amount: '50.00' }
    const parent = await db.feePayment.create({ data: { ...data, invoiceNo: randomUUID() } })
    const refund = await db.feePayment.create({ data: {
      ...data, invoiceNo: randomUUID(), kind: 'REFUND', refundOfId: parent.id,
    } })
    const cancel = (id: string) => voidPOST(
      jsonReq('http://localhost/api/fees/' + id + '/void', 'POST', { reason: 'Correct test receipt' }),
      { params: Promise.resolve({ id }) }
    )
    expect((await cancel(parent.id)).status).toBe(409)
    expect((await db.feePayment.findUniqueOrThrow({ where: { id: parent.id } })).status).toBe('CONFIRMED')
    expect((await cancel(refund.id)).status).toBe(200)
    expect((await cancel(parent.id)).status).toBe(200)
  })
})
