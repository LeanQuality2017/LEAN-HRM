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
vi.mock('next/headers', () => ({
  headers: vi.fn(async () => new Headers({ 'x-real-ip': '203.0.113.10' })),
}))

import { db } from '@/lib/db'
import { hashPassword } from '@/lib/password'
import { authOptions } from '@/lib/auth'
import {
  FULL_AND_FINAL_LINE_TYPE,
  FULL_AND_FINAL_STATUS,
  ROLES,
} from '@/lib/constants'
import { GET as listGET, POST as casePOST } from '@/app/api/payroll/settlement/route'
import { POST as payrollPOST, PATCH as payrollPATCH } from '@/app/api/payroll/route'
import { POST as payrollRevertPOST } from '@/app/api/payroll/[id]/revert/route'
import { GET as caseGET } from '@/app/api/payroll/settlement/[id]/route'
import { POST as computePOST } from '@/app/api/payroll/settlement/[id]/compute-salary/route'
import { POST as linePOST } from '@/app/api/payroll/settlement/[id]/line-items/route'
import { DELETE as lineDELETE } from '@/app/api/payroll/settlement/[id]/line-items/[lineItemId]/route'
import { POST as overlapPOST } from '@/app/api/payroll/settlement/[id]/overlap-review/route'
import { PATCH as statusPATCH } from '@/app/api/payroll/settlement/[id]/status/route'
import { GET as statementGET } from '@/app/api/payroll/settlement/[id]/statement/route'

const BASE = 'http://localhost:3001'

type JsonBody = {
  ok?: boolean
  data?: unknown
  error?: string
  page?: number
  pageSize?: number
  total?: number
}

async function body(res: Response): Promise<JsonBody> {
  return (await res.json()) as JsonBody
}

function parseMeta(meta: string | null | undefined): Record<string, unknown> {
  if (!meta) return {}
  return JSON.parse(meta) as Record<string, unknown>
}

function caseData(res: JsonBody): Record<string, unknown> {
  return res.data as Record<string, unknown>
}

function caseParams(id: string): { params: Promise<{ id: string }> } {
  return { params: Promise.resolve({ id }) }
}

function lineParams(id: string, lineItemId: string): {
  params: Promise<{ id: string; lineItemId: string }>
} {
  return { params: Promise.resolve({ id, lineItemId }) }
}

function jsonRequest(url: string, method: string, payload?: unknown): Request {
  return new Request(`${BASE}${url}`, {
    method,
    headers: { 'Content-Type': 'application/json' },
    ...(payload === undefined ? {} : { body: JSON.stringify(payload) }),
  })
}

function plainRequest(url: string): Request {
  return new Request(`${BASE}${url}`)
}

describe('Full and final settlement integration (secured workflow)', () => {
  const suffix = Date.now().toString().slice(-6)
  const compAId = `ff_comp_a_${suffix}`
  const compBId = `ff_comp_b_${suffix}`

  const saEmail = `ff_sa_${suffix}@unihr.test`
  const hrAEmail = `ff_hra_${suffix}@unihr.test`
  const hrBEmail = `ff_hrb_${suffix}@unihr.test`
  const adminAEmail = `ff_adma_${suffix}@unihr.test`
  const managerAEmail = `ff_mgra_${suffix}@unihr.test`
  const employeeAEmail = `ff_empa_${suffix}@unihr.test`
  const studentEmail = `ff_stu_${suffix}@unihr.test`
  const disabledEmail = `ff_disabled_${suffix}@unihr.test`

  const saUserId = `ff_sa_u_${suffix}`
  const hrAUserId = `ff_hra_u_${suffix}`
  const hrBUserId = `ff_hrb_u_${suffix}`
  const adminAUserId = `ff_adma_u_${suffix}`
  const managerAUserId = `ff_mgra_u_${suffix}`
  const employeeAUserId = `ff_empa_u_${suffix}`
  const studentUserId = `ff_stu_u_${suffix}`
  const disabledUserId = `ff_disabled_u_${suffix}`

  const empAId = `ff_e_a_${suffix}`
  const empA2Id = `ff_e_a2_${suffix}`
  const empBId = `ff_e_b_${suffix}`
  const empDisabledId = `ff_e_disabled_${suffix}`
  const empA2UserId = `ff_empa2_u_${suffix}`
  const empA2Email = `ff_empa2_${suffix}@unihr.test`

  const password = 'TestPass@123'
  let caseAId = ''
  let caseBId = ''
  let runBId = ''
  const lineItemIds: string[] = []

  beforeAll(async () => {
    const rows = (await db.$queryRawUnsafe('SELECT current_database() AS db')) as Array<{ db: string }>
    if (rows[0]?.db !== 'unihr_test') {
      throw new Error(`Refusing integration test against non-test DB: ${rows[0]?.db}`)
    }

    const pwdHash = hashPassword(password)

    await db.company.createMany({
      data: [
        {
          id: compAId,
          name: `FF Co A ${suffix}`,
          code: `FFA${suffix}`,
          type: 'NORMAL',
          timezone: 'Asia/Kolkata',
          weeklyOffDays: [0],
        },
        {
          id: compBId,
          name: `FF Co B ${suffix}`,
          code: `FFB${suffix}`,
          type: 'NORMAL',
          timezone: 'Asia/Kolkata',
          weeklyOffDays: [0],
        },
      ],
    })

    await db.companyPayRule.createMany({
      data: [
        { companyId: compAId, workingDaysBasis: 'CALENDAR', payrollCutoffDay: 25, timezone: 'Asia/Kolkata' },
        { companyId: compBId, workingDaysBasis: 'CALENDAR', payrollCutoffDay: 25, timezone: 'Asia/Kolkata' },
      ],
    })

    await db.user.createMany({
      data: [
        { id: saUserId, email: saEmail, name: 'FF SA', passwordHash: pwdHash, role: ROLES.SUPER_ADMIN, isActive: true },
        { id: hrAUserId, email: hrAEmail, name: 'FF HR A', passwordHash: pwdHash, role: ROLES.HR, isActive: true },
        { id: hrBUserId, email: hrBEmail, name: 'FF HR B', passwordHash: pwdHash, role: ROLES.HR, isActive: true },
        { id: adminAUserId, email: adminAEmail, name: 'FF Admin A', passwordHash: pwdHash, role: ROLES.COMPANY_ADMIN, isActive: true },
        { id: managerAUserId, email: managerAEmail, name: 'FF Manager A', passwordHash: pwdHash, role: ROLES.EMPLOYEE, isActive: true },
        { id: employeeAUserId, email: employeeAEmail, name: 'FF Employee A', passwordHash: pwdHash, role: ROLES.EMPLOYEE, isActive: true },
        { id: studentUserId, email: studentEmail, name: 'FF Student', passwordHash: pwdHash, role: 'STUDENT', isActive: true },
        { id: disabledUserId, email: disabledEmail, name: 'FF Disabled Exit', passwordHash: pwdHash, role: ROLES.EMPLOYEE, isActive: true },
      ],
    })

    await db.userCompanyScope.createMany({
      data: [
        { userId: hrAUserId, companyId: compAId },
        { userId: hrBUserId, companyId: compBId },
        { userId: adminAUserId, companyId: compAId },
      ],
    })

    await db.employee.createMany({
      data: [
        {
          id: empAId,
          userId: employeeAUserId,
          employeeCode: `FF-A-${suffix}`,
          designation: 'Analyst',
          baseSalary: new Prisma.Decimal('60000.00'),
          joinedAt: new Date('2025-01-01T00:00:00.000Z'),
          status: 'ACTIVE',
        },
        {
          id: empBId,
          userId: managerAUserId,
          employeeCode: `FF-B-${suffix}`,
          designation: 'Analyst',
          baseSalary: new Prisma.Decimal('60000.00'),
          joinedAt: new Date('2025-01-01T00:00:00.000Z'),
          status: 'ACTIVE',
        },
        {
          id: empDisabledId,
          userId: disabledUserId,
          employeeCode: `FF-D-${suffix}`,
          designation: 'Analyst',
          baseSalary: new Prisma.Decimal('60000.00'),
          joinedAt: new Date('2025-01-01T00:00:00.000Z'),
          exitDate: new Date('2026-12-15T00:00:00.000Z'),
          status: 'ACTIVE',
        },
      ],
    })

    await db.statutoryProfile.createMany({
      data: [
        { employeeId: empAId, tdsRegime: 'NEW' },
        { employeeId: empBId, tdsRegime: 'NEW' },
      ],
    })

    await db.employeeCompanyAssignment.createMany({
      data: [
        { employeeId: empAId, companyId: compAId, isPrimary: true },
        { employeeId: empBId, companyId: compBId, isPrimary: true },
      ],
    })

    // Overlap fixture: payroll already owns the exit month in company B.
    const run = await db.payrollRun.create({
      data: { companyId: compBId, month: 12, year: 2026, status: 'DRAFT' },
    })
    runBId = run.id
  }, 60_000)

  afterAll(async () => {
    const caseIds = [caseAId, caseBId].filter(Boolean)
    await db.auditLog.deleteMany({
      where: {
        OR: [
          { userId: { in: [saUserId, hrAUserId, hrBUserId, adminAUserId, managerAUserId, employeeAUserId, empA2UserId, studentUserId, disabledUserId] } },
          { entityId: { in: [...caseIds, ...lineItemIds, empAId, empA2Id, empBId, empDisabledId] } },
        ],
      },
    })
    await db.fullAndFinalLineItem.deleteMany({ where: { caseId: { in: caseIds } } })
    await db.fullAndFinalCase.deleteMany({ where: { id: { in: caseIds } } })
    await db.payrollLine.deleteMany({ where: { run: { companyId: { in: [compAId, compBId] } } } })
    await db.attendanceSummary.deleteMany({ where: { companyId: { in: [compAId, compBId] } } })
    await db.payroll.deleteMany({ where: { employeeId: { in: [empAId, empA2Id, empBId] } } })
    await db.payrollRun.deleteMany({ where: { companyId: { in: [compAId, compBId] } } })
    await db.employeeCompanyAssignment.deleteMany({ where: { companyId: { in: [compAId, compBId] } } })
    await db.statutoryProfile.deleteMany({ where: { employeeId: { in: [empAId, empA2Id, empBId] } } })
    await db.employee.deleteMany({ where: { id: { in: [empAId, empA2Id, empBId, empDisabledId] } } })
    await db.userCompanyScope.deleteMany({ where: { companyId: { in: [compAId, compBId] } } })
    await db.user.deleteMany({
      where: { id: { in: [saUserId, hrAUserId, hrBUserId, adminAUserId, managerAUserId, employeeAUserId, empA2UserId, studentUserId, disabledUserId] } },
    })
    await db.companyPayRule.deleteMany({ where: { companyId: { in: [compAId, compBId] } } })
    await db.company.deleteMany({ where: { id: { in: [compAId, compBId] } } })
    await db.$disconnect()
  })

  function as(userId: string, role: string, employeeId: string | null = null) {
    currentAuthUser = { id: userId, role, employeeId }
  }

  it('1. creates a case for an in-scope employee and denies out-of-scope HR', async () => {
    as(hrAUserId, ROLES.HR)

    const created = await body(
      await casePOST(
        jsonRequest('/api/payroll/settlement', 'POST', {
          companyId: compAId,
          employeeId: empAId,
          exitDate: '2026-12-15',
        })
      )
    )

    expect(created.ok).toBe(true)
    const createdCase = caseData(created)
    caseAId = String(createdCase.id)
    expect(createdCase.status).toBe(FULL_AND_FINAL_STATUS.DRAFT)
    expect(createdCase).not.toHaveProperty('finalNet')
    expect(createdCase).not.toHaveProperty('netPayable')
    expect(createdCase).not.toHaveProperty('lineItems')

    const recorded = await db.employee.findUnique({ where: { id: empAId }, select: { exitDate: true } })
    expect(recorded?.exitDate?.toISOString().slice(0, 10)).toBe('2026-12-15')

    const crossCompany = await casePOST(
      jsonRequest('/api/payroll/settlement', 'POST', {
        companyId: compBId,
        employeeId: empBId,
        exitDate: '2026-12-15',
      })
    )
    expect(crossCompany.status).toBe(403)
  })

  it('2. keeps HR amount-free on list/detail and blocks every financial action', async () => {
    as(hrAUserId, ROLES.HR)

    const list = await body(await listGET(plainRequest('/api/payroll/settlement')))
    expect(list.ok).toBe(true)
    const rows = list.data as Array<Record<string, unknown>>
    expect(rows.some((row) => row.id === caseAId)).toBe(true)
    for (const row of rows) {
      expect(row).not.toHaveProperty('finalNet')
      expect(row).not.toHaveProperty('netPayable')
      expect(row).not.toHaveProperty('totalAdditions')
      expect(row).not.toHaveProperty('lineItems')
      expect(row).not.toHaveProperty('overlapReviewNote')
      expect(JSON.stringify(row)).not.toContain('60000')
    }

    const detail = await body(
      await caseGET(plainRequest(`/api/payroll/settlement/${caseAId}`), caseParams(caseAId))
    )
    expect(detail.ok).toBe(true)
    expect(detail.data).not.toHaveProperty('finalNet')
    expect(detail.data).not.toHaveProperty('netPayable')
    expect(detail.data).not.toHaveProperty('lineItems')

    expect(
      (
        await computePOST(
          plainRequest(`/api/payroll/settlement/${caseAId}/compute-salary`),
          caseParams(caseAId)
        )
      ).status
    ).toBe(403)

    expect(
      (
        await linePOST(
          jsonRequest(`/api/payroll/settlement/${caseAId}/line-items`, 'POST', {
            type: FULL_AND_FINAL_LINE_TYPE.ADDITION,
            category: 'OTHER',
            label: 'Blocked entry',
            amount: '100.00',
            reason: 'HR cannot add settlement amounts',
          }),
          caseParams(caseAId)
        )
      ).status
    ).toBe(403)

    expect(
      (
        await statusPATCH(
          jsonRequest(`/api/payroll/settlement/${caseAId}/status`, 'PATCH', {
            status: FULL_AND_FINAL_STATUS.APPROVED,
          }),
          caseParams(caseAId)
        )
      ).status
    ).toBe(403)

    // Preparing before a salary snapshot exists must fail.
    expect(
      (
        await statusPATCH(
          jsonRequest(`/api/payroll/settlement/${caseAId}/status`, 'PATCH', {
            status: FULL_AND_FINAL_STATUS.PREPARED,
          }),
          caseParams(caseAId)
        )
      ).status
    ).toBe(400)

    // Another company's HR cannot read the case.
    as(hrBUserId, ROLES.HR)
    expect(
      (await caseGET(plainRequest(`/api/payroll/settlement/${caseAId}`), caseParams(caseAId))).status
    ).toBe(404)
  })

  it('3. SUPER_ADMIN computes the final salary and HR can then prepare in scope', async () => {
    as(saUserId, ROLES.SUPER_ADMIN)

    const compute = await body(
      await computePOST(
        plainRequest(`/api/payroll/settlement/${caseAId}/compute-salary`),
        caseParams(caseAId)
      )
    )
    expect(compute.ok).toBe(true)
    const computed = caseData(compute)
    expect(computed.salaryComputed).toBe(true)
    expect(computed.finalSalaryIncluded).toBe(true)
    expect(computed.overlapReviewRequired).toBe(false)
    expect(new Prisma.Decimal(String(computed.finalNet)).greaterThan(0)).toBe(true)
    expect(computed.netPayable).toBe(computed.finalNet)

    as(hrAUserId, ROLES.HR)
    const prepared = await body(
      await statusPATCH(
        jsonRequest(`/api/payroll/settlement/${caseAId}/status`, 'PATCH', {
          status: FULL_AND_FINAL_STATUS.PREPARED,
        }),
        caseParams(caseAId)
      )
    )
    expect(prepared.ok).toBe(true)
    expect(caseData(prepared).status).toBe(FULL_AND_FINAL_STATUS.PREPARED)

    const audit = await db.auditLog.findFirst({
      where: { action: 'FULL_AND_FINAL_PREPARE', entityId: caseAId },
    })
    expect(audit).not.toBeNull()
    expect(audit?.userId).toBe(hrAUserId)
  }, 30_000)

  it('4. validates manual component amount, direction, label and reason, and audits create/delete', async () => {
    as(saUserId, ROLES.SUPER_ADMIN)

    async function createLine(payload: Record<string, unknown>): Promise<Response> {
      return linePOST(
        jsonRequest(`/api/payroll/settlement/${caseAId}/line-items`, 'POST', payload),
        caseParams(caseAId)
      )
    }

    const invalid = [
      { type: FULL_AND_FINAL_LINE_TYPE.DEDUCTION, category: 'LEAVE_ENCASHMENT', label: 'Wrong direction', amount: '100.00', reason: 'Leave encashment is always an addition' },
      { type: FULL_AND_FINAL_LINE_TYPE.ADDITION, category: 'OTHER', label: 'Zero amount', amount: '0', reason: 'Zero must be rejected by validation' },
      { type: FULL_AND_FINAL_LINE_TYPE.ADDITION, category: 'OTHER', label: 'Negative amount', amount: '-10.00', reason: 'Negative must be rejected by validation' },
      { type: FULL_AND_FINAL_LINE_TYPE.ADDITION, category: 'OTHER', label: 'Bad amount', amount: '12.345', reason: 'Three decimals must be rejected by validation' },
      { type: FULL_AND_FINAL_LINE_TYPE.ADDITION, category: 'OTHER', label: 'Short reason', amount: '100.00', reason: 'too short' },
      { type: FULL_AND_FINAL_LINE_TYPE.ADDITION, category: 'OTHER', label: 'ab', amount: '100.00', reason: 'Label must be at least three characters' },
      { type: FULL_AND_FINAL_LINE_TYPE.ADDITION, category: 'NOT_A_CATEGORY', label: 'Unknown category', amount: '100.00', reason: 'Unknown categories must be rejected' },
    ]

    for (const payload of invalid) {
      expect((await createLine(payload)).status).toBe(400)
    }

    const addition = await body(
      await createLine({
        type: FULL_AND_FINAL_LINE_TYPE.ADDITION,
        category: 'OTHER',
        label: 'E2E settlement bonus',
        amount: '1500.50',
        reason: 'Approved one-time settlement bonus',
      })
    )
    expect(addition.ok).toBe(true)
    const additionItems = caseData(addition).lineItems as Array<Record<string, unknown>>
    expect(additionItems).toHaveLength(1)
    expect(additionItems[0].amount).toBe('1500.50')
    expect(additionItems[0].type).toBe(FULL_AND_FINAL_LINE_TYPE.ADDITION)
    lineItemIds.push(String(additionItems[0].id))

    const additionAudit = await db.auditLog.findFirst({
      where: { action: 'FULL_AND_FINAL_LINE_CREATE', entityId: String(additionItems[0].id) },
    })
    expect(additionAudit).not.toBeNull()
    const additionMeta = parseMeta(additionAudit?.meta)
    expect(additionMeta).not.toHaveProperty('amount')
    expect(additionMeta.reason).toBe('Approved one-time settlement bonus')

    const deduction = await body(
      await createLine({
        type: FULL_AND_FINAL_LINE_TYPE.DEDUCTION,
        category: 'OTHER',
        label: 'E2E recovery',
        amount: '500.00',
        reason: 'Approved one-time settlement recovery',
      })
    )
    expect(deduction.ok).toBe(true)
    const deductionItems = caseData(deduction).lineItems as Array<Record<string, unknown>>
    expect(deductionItems).toHaveLength(2)
    lineItemIds.push(String(deductionItems[1].id))

    const deleted = await lineDELETE(
      plainRequest(`/api/payroll/settlement/${caseAId}/line-items/${additionItems[0].id}`),
      lineParams(caseAId, String(additionItems[0].id))
    )
    expect(deleted.status).toBe(200)

    const deleteAudit = await db.auditLog.findFirst({
      where: { action: 'FULL_AND_FINAL_LINE_DELETE', entityId: String(additionItems[0].id) },
    })
    expect(deleteAudit).not.toBeNull()
    const deleteMeta = parseMeta(deleteAudit?.meta)
    expect(deleteMeta).not.toHaveProperty('amount')

    const remaining = await body(
      await caseGET(plainRequest(`/api/payroll/settlement/${caseAId}`), caseParams(caseAId))
    )
    expect((caseData(remaining).lineItems as unknown[]).length).toBe(1)
  })

  it('5. hides settlement audit events and amounts from HR', async () => {
    as(hrAUserId, ROLES.HR)

    const res = await listGET(plainRequest('/api/payroll/settlement')) // scope smoke
    expect(res.status).toBe(200)

    const { GET: auditGET } = await import('@/app/api/audit/route')
    const auditRes = await auditGET(plainRequest('/api/audit?pageSize=100'))
    expect(auditRes.status).toBe(200)
    const auditBody = await body(auditRes)
    const entries = auditBody.data as Array<Record<string, unknown>>
    expect(
      entries.some(
        (entry) =>
          String(entry.entity).startsWith('FullAndFinal') ||
          String(entry.action).startsWith('FULL_AND_FINAL_')
      )
    ).toBe(false)
    expect(JSON.stringify(entries)).not.toContain('1500.50')
  })

  it('6. denies every non-administrative role and the statement before payment', async () => {
    as(saUserId, ROLES.SUPER_ADMIN)
    expect(
      (await statementGET(plainRequest(`/api/payroll/settlement/${caseAId}/statement`), caseParams(caseAId))).status
    ).toBe(400)

    for (const [userId, role] of [
      [adminAUserId, ROLES.COMPANY_ADMIN],
      [managerAUserId, ROLES.EMPLOYEE],
      [employeeAUserId, ROLES.EMPLOYEE],
      [studentUserId, 'STUDENT'],
    ] as const) {
      as(userId, role)
      expect((await listGET(plainRequest('/api/payroll/settlement'))).status).toBe(403)
      expect(
        (await caseGET(plainRequest(`/api/payroll/settlement/${caseAId}`), caseParams(caseAId))).status
      ).toBe(403)
      expect(
        (await statementGET(plainRequest(`/api/payroll/settlement/${caseAId}/statement`), caseParams(caseAId))).status
      ).toBe(403)
    }
  })

  it('7. approves, requires step-up, marks PAID, and serves the statement for manual delivery', async () => {
    as(saUserId, ROLES.SUPER_ADMIN)

    const approved = await body(
      await statusPATCH(
        jsonRequest(`/api/payroll/settlement/${caseAId}/status`, 'PATCH', {
          status: FULL_AND_FINAL_STATUS.APPROVED,
        }),
        caseParams(caseAId)
      )
    )
    expect(approved.ok).toBe(true)
    expect(caseData(approved).status).toBe(FULL_AND_FINAL_STATUS.APPROVED)

    expect(
      (
        await statusPATCH(
          jsonRequest(`/api/payroll/settlement/${caseAId}/status`, 'PATCH', {
            status: FULL_AND_FINAL_STATUS.PAID,
          }),
          caseParams(caseAId)
        )
      ).status
    ).toBe(403)

    expect(
      (
        await statusPATCH(
          jsonRequest(`/api/payroll/settlement/${caseAId}/status`, 'PATCH', {
            status: FULL_AND_FINAL_STATUS.PAID,
            email: saEmail,
            password: 'wrong-password',
          }),
          caseParams(caseAId)
        )
      ).status
    ).toBe(403)

    const missingProof = await db.auditLog.findFirst({
      where: { userId: saUserId, entityId: caseAId, action: 'STEP_UP_FAILURE' },
    })
    expect(missingProof?.companyId).toBe(compAId)

    const paid = await body(
      await statusPATCH(
        jsonRequest(`/api/payroll/settlement/${caseAId}/status`, 'PATCH', {
          status: FULL_AND_FINAL_STATUS.PAID,
          email: saEmail,
          password,
          paymentNote: 'NEFT reference FF-E2E',
        }),
        caseParams(caseAId)
      )
    )
    expect(paid.ok).toBe(true)
    expect(caseData(paid).status).toBe(FULL_AND_FINAL_STATUS.PAID)
    expect(caseData(paid).paymentNote).toBe('NEFT reference FF-E2E')

    const statement = await statementGET(
      plainRequest(`/api/payroll/settlement/${caseAId}/statement`),
      caseParams(caseAId)
    )
    expect(statement.status).toBe(200)
    expect(statement.headers.get('content-disposition')).toContain('inline')
    const statementBody = await body(statement)
    const statementData = statementBody.data as Record<string, unknown>
    const salary = statementData.salary as Record<string, unknown>
    const totals = statementData.totals as Record<string, unknown>
    expect(salary.includedInTotals).toBe(true)
    expect(new Prisma.Decimal(String(totals.netPayable)).greaterThan(0)).toBe(true)

    const download = await statementGET(
      plainRequest(`/api/payroll/settlement/${caseAId}/statement?download=1`),
      caseParams(caseAId)
    )
    expect(download.status).toBe(200)
    expect(download.headers.get('content-disposition')).toContain('attachment')

    // PAID is immutable: no further financial edits.
    expect(
      (
        await linePOST(
          jsonRequest(`/api/payroll/settlement/${caseAId}/line-items`, 'POST', {
            type: FULL_AND_FINAL_LINE_TYPE.ADDITION,
            category: 'OTHER',
            label: 'Late component',
            amount: '10.00',
            reason: 'Paid cases must reject new components',
          }),
          caseParams(caseAId)
        )
      ).status
    ).toBe(400)
  }, 30_000)

  it('8. exit-month payroll overlap excludes salary, blocks approval until reviewed, and voids stale reviews', async () => {
    as(hrBUserId, ROLES.HR)
    const created = await body(
      await casePOST(
        jsonRequest('/api/payroll/settlement', 'POST', {
          companyId: compBId,
          employeeId: empBId,
          exitDate: '2026-12-15',
        })
      )
    )
    expect(created.ok).toBe(true)
    caseBId = String(caseData(created).id)

    as(saUserId, ROLES.SUPER_ADMIN)
    const computed = await body(
      await computePOST(
        plainRequest(`/api/payroll/settlement/${caseBId}/compute-salary`),
        caseParams(caseBId)
      )
    )
    expect(computed.ok).toBe(true)
    const overlapCase = caseData(computed)
    expect(new Prisma.Decimal(String(overlapCase.finalNet)).greaterThan(0)).toBe(true)
    expect(overlapCase.finalSalaryIncluded).toBe(false)
    expect(overlapCase.overlapReviewRequired).toBe(true)
    expect(overlapCase.overlapPayrollRunId).toBe(runBId)
    expect(overlapCase.netPayable).toBe('0.00')

    const manual = await body(
      await linePOST(
        jsonRequest(`/api/payroll/settlement/${caseBId}/line-items`, 'POST', {
          type: FULL_AND_FINAL_LINE_TYPE.ADDITION,
          category: 'GRATUITY',
          label: 'Ex gratia gratuity',
          amount: '2000.00',
          reason: 'Approved ex gratia settlement component',
        }),
        caseParams(caseBId)
      )
    )
    expect(manual.ok).toBe(true)
    lineItemIds.push(String((caseData(manual).lineItems as Array<Record<string, unknown>>)[0].id))
    expect(caseData(manual).netPayable).toBe('2000.00')
    expect(caseData(manual).finalSalaryIncluded).toBe(false)

    as(hrBUserId, ROLES.HR)
    expect(
      (
        await statusPATCH(
          jsonRequest(`/api/payroll/settlement/${caseBId}/status`, 'PATCH', {
            status: FULL_AND_FINAL_STATUS.PREPARED,
          }),
          caseParams(caseBId)
        )
      ).status
    ).toBe(200)

    as(saUserId, ROLES.SUPER_ADMIN)
    expect(
      (
        await statusPATCH(
          jsonRequest(`/api/payroll/settlement/${caseBId}/status`, 'PATCH', {
            status: FULL_AND_FINAL_STATUS.APPROVED,
          }),
          caseParams(caseBId)
        )
      ).status
    ).toBe(400)

    expect(
      (
        await overlapPOST(
          jsonRequest(`/api/payroll/settlement/${caseBId}/overlap-review`, 'POST', { note: 'short' }),
          caseParams(caseBId)
        )
      ).status
    ).toBe(400)

    const reviewed = await body(
      await overlapPOST(
        jsonRequest(`/api/payroll/settlement/${caseBId}/overlap-review`, 'POST', {
          note: 'Payroll already covers the exit month, so only manual components are settled.',
        }),
        caseParams(caseBId)
      )
    )
    expect(reviewed.ok).toBe(true)
    expect(caseData(reviewed).overlapReviewRequired).toBe(true)
    expect(caseData(reviewed).overlapReviewedAt).not.toBeNull()
    expect(caseData(reviewed).netPayable).toBe('2000.00')
    expect(caseData(reviewed).finalSalaryIncluded).toBe(false)

    // A new/deleted run must void the earlier review for the exact run.
    const oldRun = await db.payrollRun.findUnique({ where: { id: runBId } })
    expect(oldRun).not.toBeNull()
    await db.payrollRun.delete({ where: { id: runBId } })
    const replacement = await db.payrollRun.create({
      data: { companyId: compBId, month: 12, year: 2026, status: 'DRAFT' },
    })
    runBId = replacement.id

    expect(
      (
        await statusPATCH(
          jsonRequest(`/api/payroll/settlement/${caseBId}/status`, 'PATCH', {
            status: FULL_AND_FINAL_STATUS.APPROVED,
          }),
          caseParams(caseBId)
        )
      ).status
    ).toBe(400)

    await overlapPOST(
      jsonRequest(`/api/payroll/settlement/${caseBId}/overlap-review`, 'POST', {
        note: 'Replacement payroll run reviewed. Salary remains with payroll for the exit month.',
      }),
      caseParams(caseBId)
    )

    const approved = await statusPATCH(
      jsonRequest(`/api/payroll/settlement/${caseBId}/status`, 'PATCH', {
        status: FULL_AND_FINAL_STATUS.APPROVED,
      }),
      caseParams(caseBId)
    )
    expect(approved.status).toBe(200)

    const approvedRow = await db.fullAndFinalCase.findUniqueOrThrow({ where: { id: caseBId } })
    expect(approvedRow.finalSalaryIncluded).toBe(false)
    expect(approvedRow.netPayable.equals('2000.00')).toBe(true)
    expect(approvedRow.overlapReviewedAt).not.toBeNull()

    const audit = await db.auditLog.findFirst({
      where: { action: 'FULL_AND_FINAL_OVERLAP_REVIEW', entityId: caseBId },
      orderBy: { createdAt: 'desc' },
    })
    expect(audit).not.toBeNull()
    expect(audit?.meta).toContain(replacement.id)
  }, 30_000)

  it('9. rejects login for a disabled exiting employee with no auth exception', async () => {
    const provider = authOptions.providers[0] as unknown as {
      options?: {
        authorize?: (
          credentials: Record<'email' | 'password', string>,
          req: unknown
        ) => Promise<{ id: string } | null>
      }
    }
    const authorize = provider.options?.authorize
    if (!authorize) {
      throw new Error('Credentials provider authorize() is required')
    }

    const before = await authorize({ email: disabledEmail, password }, {})
    expect(before?.id).toBe(disabledUserId)

    await db.user.update({ where: { id: disabledUserId }, data: { isActive: false } })

    const after = await authorize({ email: disabledEmail, password }, {})
    expect(after).toBeNull()

    const linked = await db.employee.findUniqueOrThrow({ where: { id: empDisabledId } })
    expect(linked.exitDate).not.toBeNull()
    const disabled = await db.user.findUniqueOrThrow({ where: { id: disabledUserId } })
    expect(disabled.isActive).toBe(false)
  })

  it('10. Order A: PayrollRun created or recalculated after F&F PAID never double-pays the settled employee', async () => {
    as(saUserId, ROLES.SUPER_ADMIN)

    // Create a second employee in compAId exiting in Nov 2026 (a completed month)
    // and settle + pay their Nov 2026 F&F first.
    const pwdHash = hashPassword(password)
    await db.user.create({
      data: { id: empA2UserId, email: empA2Email, name: 'FF Employee A2', passwordHash: pwdHash, role: ROLES.EMPLOYEE, isActive: true },
    })
    await db.employee.create({
      data: {
        id: empA2Id,
        userId: empA2UserId,
        employeeCode: `FF-A2-${suffix}`,
        designation: 'Analyst',
        baseSalary: new Prisma.Decimal('50000.00'),
        joinedAt: new Date('2025-01-01T00:00:00.000Z'),
        status: 'ACTIVE',
      },
    })
    await db.statutoryProfile.create({ data: { employeeId: empA2Id, tdsRegime: 'NEW' } })
    await db.employeeCompanyAssignment.create({ data: { employeeId: empA2Id, companyId: compAId, isPrimary: true } })

    as(hrAUserId, ROLES.HR)
    const createdA2 = await body(
      await casePOST(
        jsonRequest('/api/payroll/settlement', 'POST', {
          companyId: compAId,
          employeeId: empA2Id,
          exitDate: '2026-11-15',
        })
      )
    )
    expect(createdA2.ok).toBe(true)
    const caseA2Id = String(caseData(createdA2).id)

    try {
      as(saUserId, ROLES.SUPER_ADMIN)
      const compA2 = await body(
        await computePOST(
          plainRequest(`/api/payroll/settlement/${caseA2Id}/compute-salary`),
          caseParams(caseA2Id)
        )
      )
      expect(compA2.ok).toBe(true)
      expect(caseData(compA2).finalSalaryIncluded).toBe(true)

      as(hrAUserId, ROLES.HR)
      expect(
        (
          await statusPATCH(
            jsonRequest(`/api/payroll/settlement/${caseA2Id}/status`, 'PATCH', {
              status: FULL_AND_FINAL_STATUS.PREPARED,
            }),
            caseParams(caseA2Id)
          )
        ).status
      ).toBe(200)

      as(saUserId, ROLES.SUPER_ADMIN)
      expect(
        (
          await statusPATCH(
            jsonRequest(`/api/payroll/settlement/${caseA2Id}/status`, 'PATCH', {
              status: FULL_AND_FINAL_STATUS.APPROVED,
            }),
            caseParams(caseA2Id)
          )
        ).status
      ).toBe(200)
      expect(
        (
          await statusPATCH(
            jsonRequest(`/api/payroll/settlement/${caseA2Id}/status`, 'PATCH', {
              status: FULL_AND_FINAL_STATUS.PAID,
              email: saEmail,
              password,
              paymentNote: 'NEFT Nov 2026 F&F',
            }),
            caseParams(caseA2Id)
          )
        ).status
      ).toBe(200)

      // Now create a Nov 2026 PayrollRun in compAId: empAId is paid by payroll,
      // while empA2Id (already settled via F&F) must be skipped and never double-paid.
      const rawRunRes = await payrollPOST(
        jsonRequest('/api/payroll', 'POST', { companyId: compAId, month: 11, year: 2026 })
      )
      const runRes = await body(rawRunRes)
      expect(runRes).toMatchObject({ ok: true })
      const runData = caseData(runRes)
      const createdRunId = String(runData.id)
      const skipped = runData.skipped as Array<{ employeeId: string; reason: string }>
      expect(skipped.some((s) => s.employeeId === empA2Id && s.reason.includes('Full & Final'))).toBe(true)

      const linesAfterCreate = await db.payrollLine.findMany({ where: { runId: createdRunId } })
      expect(linesAfterCreate.some((l) => l.employeeId === empA2Id)).toBe(false)
      expect(linesAfterCreate.some((l) => l.employeeId === empAId)).toBe(true)

      // Recalculating the PayrollRun must also keep empA2Id excluded.
      const recalcRes = await payrollPATCH(
        jsonRequest(`/api/payroll?runId=${createdRunId}&action=recalculate`, 'PATCH', {})
      )
      expect(recalcRes.status).toBe(200)
      const linesAfterRecalc = await db.payrollLine.findMany({ where: { runId: createdRunId } })
      expect(linesAfterRecalc.some((l) => l.employeeId === empA2Id)).toBe(false)
      expect(linesAfterRecalc.some((l) => l.employeeId === empAId)).toBe(true)
    } finally {
      await db.auditLog.deleteMany({ where: { entityId: caseA2Id } })
      await db.fullAndFinalLineItem.deleteMany({ where: { caseId: caseA2Id } })
      await db.fullAndFinalCase.deleteMany({ where: { id: caseA2Id } })
    }
  }, 30_000)

  it('11. Order B rerun/revert/post-approval deletion never double-pays or alters approved netPayable', async () => {
    as(saUserId, ROLES.SUPER_ADMIN)

    // Revert LOCKED runBId -> DRAFT and verify F&F remains excluded.
    await db.payrollRun.update({
      where: { id: runBId },
      data: { status: 'LOCKED', lockedAt: new Date() },
    })
    const revertRes = await payrollRevertPOST(
      jsonRequest(`/api/payroll/${runBId}/revert`, 'POST', {
        reason: 'Testing revert with F&F overlap active',
      }),
      caseParams(runBId)
    )
    expect(revertRes.status).toBe(200)

    // Replacing the run after APPROVED must block PAID until re-reviewed.
    await db.payrollRun.delete({ where: { id: runBId } })
    const replacement2 = await db.payrollRun.create({
      data: { companyId: compBId, month: 12, year: 2026, status: 'DRAFT' },
    })
    runBId = replacement2.id

    const blockedPaid = await statusPATCH(
      jsonRequest(`/api/payroll/settlement/${caseBId}/status`, 'PATCH', {
        status: FULL_AND_FINAL_STATUS.PAID,
        email: saEmail,
        password,
      }),
      caseParams(caseBId)
    )
    expect(blockedPaid.status).toBe(400)

    // Even if the overlapping run is deleted after APPROVED without replacement,
    // marking PAID must preserve finalSalaryIncluded=false and netPayable=2000.00.
    await db.payrollRun.delete({ where: { id: runBId } })
    const paidRes = await body(
      await statusPATCH(
        jsonRequest(`/api/payroll/settlement/${caseBId}/status`, 'PATCH', {
          status: FULL_AND_FINAL_STATUS.PAID,
          email: saEmail,
          password,
          paymentNote: 'NEFT overlap settled',
        }),
        caseParams(caseBId)
      )
    )
    expect(paidRes.ok).toBe(true)
    const paidCase = caseData(paidRes)
    expect(paidCase.finalSalaryIncluded).toBe(false)
    expect(paidCase.netPayable).toBe('2000.00')
  }, 30_000)

  it('10. denies all F&F API endpoints in production when ENABLE_PAYROLL is unset without revealing case existence', async () => {
    currentAuthUser = { id: saUserId, role: ROLES.SUPER_ADMIN, employeeId: null }
    const prevNodeEnv = process.env.NODE_ENV
    const prevEnablePayroll = process.env.ENABLE_PAYROLL
    const prevDemo = process.env.ENABLE_DEMO_MODULES

    vi.stubEnv('NODE_ENV', 'production')
    vi.stubEnv('OFFICE_ALLOWED_CIDRS', '203.0.113.10/32')
    vi.stubEnv('TRUSTED_PROXY_MODE', 'X_REAL_IP')
    delete process.env.ENABLE_PAYROLL
    vi.stubEnv('ENABLE_DEMO_MODULES', 'true')

    try {
      const listRes = await listGET(plainRequest('/api/payroll/settlement'))
      expect(listRes.status).toBe(403)
      expect(await body(listRes)).toEqual({
        error: 'Payroll module is not enabled in this environment',
      })

      const createRes = await casePOST(
        jsonRequest('/api/payroll/settlement', 'POST', {
          employeeId: empAId,
          exitDate: '2026-12-20',
        })
      )
      expect(createRes.status).toBe(403)
      expect(await body(createRes)).toEqual({
        error: 'Payroll module is not enabled in this environment',
      })

      for (const targetCaseId of [caseBId, 'nonexistent-ff-case']) {
        const resList = await Promise.all([
          caseGET(plainRequest(`/api/payroll/settlement/${targetCaseId}`), caseParams(targetCaseId)),
          computePOST(
            plainRequest(`/api/payroll/settlement/${targetCaseId}/compute-salary`),
            caseParams(targetCaseId)
          ),
          linePOST(
            jsonRequest(`/api/payroll/settlement/${targetCaseId}/line-items`, 'POST', {
              type: FULL_AND_FINAL_LINE_TYPE.ADDITION,
              category: 'EX_GRATIA',
              label: 'Disabled test',
              amount: '100.00',
              reason: 'Should be blocked by payroll gate',
            }),
            caseParams(targetCaseId)
          ),
          lineDELETE(
            plainRequest(`/api/payroll/settlement/${targetCaseId}/line-items/nonexistent-line`),
            lineParams(targetCaseId, 'nonexistent-line')
          ),
          overlapPOST(
            jsonRequest(`/api/payroll/settlement/${targetCaseId}/overlap-review`, 'POST', {
              note: 'Should be blocked by payroll gate',
            }),
            caseParams(targetCaseId)
          ),
          statementGET(
            plainRequest(`/api/payroll/settlement/${targetCaseId}/statement`),
            caseParams(targetCaseId)
          ),
          statusPATCH(
            jsonRequest(`/api/payroll/settlement/${targetCaseId}/status`, 'PATCH', {
              status: FULL_AND_FINAL_STATUS.PREPARED,
            }),
            caseParams(targetCaseId)
          ),
        ])

        for (const res of resList) {
          expect(res.status).toBe(403)
          expect(await body(res)).toEqual({
            error: 'Payroll module is not enabled in this environment',
          })
        }
      }
    } finally {
      vi.unstubAllEnvs()
      if (prevNodeEnv !== undefined) {
        vi.stubEnv('NODE_ENV', prevNodeEnv)
      }
      if (prevEnablePayroll !== undefined) {
        process.env.ENABLE_PAYROLL = prevEnablePayroll
      } else {
        delete process.env.ENABLE_PAYROLL
      }
      if (prevDemo !== undefined) {
        process.env.ENABLE_DEMO_MODULES = prevDemo
      } else {
        delete process.env.ENABLE_DEMO_MODULES
      }
    }
  }, 30_000)
})
