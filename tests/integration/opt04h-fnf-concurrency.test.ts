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
import { hashPassword } from '@/lib/password'
import { FULL_AND_FINAL_STATUS, PAYROLL_STATUS, ROLES } from '@/lib/constants'
import { POST as settlementPOST } from '@/app/api/payroll/settlement/route'
import { PATCH as statusPATCH } from '@/app/api/payroll/settlement/[id]/status/route'
import { POST as computeSalaryPOST } from '@/app/api/payroll/settlement/[id]/compute-salary/route'
import { POST as lineItemPOST } from '@/app/api/payroll/settlement/[id]/line-items/route'
import { DELETE as lineItemDELETE } from '@/app/api/payroll/settlement/[id]/line-items/[lineItemId]/route'
import { POST as overlapReviewPOST } from '@/app/api/payroll/settlement/[id]/overlap-review/route'
import { POST as payrollPOST } from '@/app/api/payroll/route'

const BASE = 'http://localhost:3001'
const req = (url: string, method: string, body?: unknown) =>
  new Request(`${BASE}${url}`, {
    method,
    headers: { 'Content-Type': 'application/json' },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  })

async function seedMonthAttendance(employeeId: string, companyId: string, year: number, month: number) {
  const daysInMonth = new Date(Date.UTC(year, month, 0)).getUTCDate()
  const rows: Prisma.AttendanceCreateManyInput[] = []
  for (let d = 1; d <= daysInMonth; d++) {
    const dt = new Date(Date.UTC(year, month - 1, d, 0, 0, 0, 0))
    rows.push({
      employeeId,
      companyId,
      date: dt,
      status: dt.getUTCDay() === 0 ? 'WEEKOFF' : 'PRESENT',
      isLop: false,
      source: 'MANUAL',
    })
  }
  await db.attendance.createMany({ data: rows, skipDuplicates: true })
}

describe('OPT-04H — Full & Final Settlement Concurrency Integrity (FIN-20 + FIN-21, unihr_test)', () => {
  const suffix = `${Date.now().toString().slice(-6)}h`
  const compAId = `f20_ca_${suffix}`
  const compBId = `f20_cb_${suffix}`
  const saUserId = `f20_sa_${suffix}`
  const hrUserId = `f20_hr_${suffix}`
  const emp1UserId = `f20_u1_${suffix}`
  const emp2UserId = `f20_u2_${suffix}`
  const emp1Id = `f20_e1_${suffix}`
  const emp2Id = `f20_e2_${suffix}`
  const saEmail = `f20_sa_${suffix}@unihr.test`
  const password = 'TestPassword123!'

  beforeAll(async () => {
    const rows = (await db.$queryRawUnsafe(
      'SELECT current_database() AS db, current_user AS usr'
    )) as Array<{ db: string; usr: string }>
    expect(rows[0].db).toBe('unihr_test')
    expect(rows[0].usr).toBe('unihr_tester')

    await db.company.createMany({
      data: [
        { id: compAId, name: `F20 Co A ${suffix}`, code: `F20A${suffix}`, timezone: 'Asia/Kolkata', weeklyOffDays: [0] },
        { id: compBId, name: `F20 Co B ${suffix}`, code: `F20B${suffix}`, timezone: 'Asia/Kolkata', weeklyOffDays: [0] },
      ],
    })
    await db.companyPayRule.createMany({
      data: [
        { companyId: compAId, workingDaysBasis: 'FIXED_30', lopDeductionMode: 'BASIC', otMultiplier: new Prisma.Decimal('0.00'), timezone: 'Asia/Kolkata' },
        { companyId: compBId, workingDaysBasis: 'FIXED_30', lopDeductionMode: 'BASIC', otMultiplier: new Prisma.Decimal('0.00'), timezone: 'Asia/Kolkata' },
      ],
    })

    const passwordHash = hashPassword(password)
    await db.user.createMany({
      data: [
        { id: saUserId, email: saEmail, passwordHash, name: 'F20 SA', role: ROLES.SUPER_ADMIN, isActive: true },
        { id: hrUserId, email: `f20_hr_${suffix}@unihr.test`, passwordHash, name: 'F20 HR', role: ROLES.HR, isActive: true },
        { id: emp1UserId, email: `f20_e1_${suffix}@unihr.test`, passwordHash: 'dummy', name: 'F20 Emp 1', role: ROLES.EMPLOYEE, isActive: true },
        { id: emp2UserId, email: `f20_e2_${suffix}@unihr.test`, passwordHash: 'dummy', name: 'F20 Shared Emp 2', role: ROLES.EMPLOYEE, isActive: true },
      ],
    })
    await db.userCompanyScope.create({ data: { userId: hrUserId, companyId: compAId } })

    await db.employee.create({
      data: {
        id: emp1Id,
        userId: emp1UserId,
        employeeCode: `F20E1_${suffix}`,
        status: 'ACTIVE',
        joinedAt: new Date('2025-01-01T00:00:00.000Z'),
        baseSalary: new Prisma.Decimal('30000.00'),
        assignments: { create: { companyId: compAId, isPrimary: true } },
        statutoryProfile: { create: { tdsRegime: 'NEW', pfApplicable: false, esiApplicable: false, ptState: '' } },
        salaryStructures: {
          create: {
            companyId: compAId,
            effectiveFrom: new Date('2025-01-01T00:00:00.000Z'),
            components: {
              create: [
                { name: 'BASIC', type: 'EARNING', amount: new Prisma.Decimal('18000.00'), isTaxable: true, isStatutory: true },
                { name: 'HRA', type: 'EARNING', amount: new Prisma.Decimal('7200.00'), isTaxable: true, isStatutory: false },
                { name: 'SPECIAL_ALLOWANCE', type: 'EARNING', amount: new Prisma.Decimal('4800.00'), isTaxable: true, isStatutory: false },
              ],
            },
          },
        },
      },
    })

    // Shared employee across Co A and Co B
    await db.employee.create({
      data: {
        id: emp2Id,
        userId: emp2UserId,
        employeeCode: `F20E2_${suffix}`,
        status: 'ACTIVE',
        joinedAt: new Date('2025-01-01T00:00:00.000Z'),
        baseSalary: new Prisma.Decimal('30000.00'),
        assignments: {
          create: [
            { companyId: compAId, isPrimary: true },
            { companyId: compBId, isPrimary: false },
          ],
        },
        statutoryProfile: { create: { tdsRegime: 'NEW', pfApplicable: false, esiApplicable: false, ptState: '' } },
        salaryStructures: {
          create: [
            {
              companyId: compAId,
              effectiveFrom: new Date('2025-01-01T00:00:00.000Z'),
              components: {
                create: [
                  { name: 'BASIC', type: 'EARNING', amount: new Prisma.Decimal('18000.00'), isTaxable: true, isStatutory: true },
                  { name: 'HRA', type: 'EARNING', amount: new Prisma.Decimal('12000.00'), isTaxable: true, isStatutory: false },
                ],
              },
            },
            {
              companyId: compBId,
              effectiveFrom: new Date('2025-01-01T00:00:00.000Z'),
              components: {
                create: [
                  { name: 'BASIC', type: 'EARNING', amount: new Prisma.Decimal('18000.00'), isTaxable: true, isStatutory: true },
                  { name: 'HRA', type: 'EARNING', amount: new Prisma.Decimal('12000.00'), isTaxable: true, isStatutory: false },
                ],
              },
            },
          ],
        },
      },
    })
  })

  afterAll(async () => {
    await db.auditLog.deleteMany({ where: { userId: { in: [saUserId, hrUserId] } } })
    await db.fullAndFinalLineItem.deleteMany({ where: { case: { companyId: { in: [compAId, compBId] } } } })
    await db.fullAndFinalCase.deleteMany({ where: { companyId: { in: [compAId, compBId] } } })
    await db.attendanceSummary.deleteMany({ where: { companyId: { in: [compAId, compBId] } } })
    await db.attendance.deleteMany({ where: { companyId: { in: [compAId, compBId] } } })
    await db.payrollLine.deleteMany({ where: { run: { companyId: { in: [compAId, compBId] } } } })
    await db.payroll.deleteMany({ where: { employeeId: { in: [emp1Id, emp2Id] } } })
    await db.payrollRun.deleteMany({ where: { companyId: { in: [compAId, compBId] } } })
    await db.salaryComponent.deleteMany({ where: { structure: { employeeId: { in: [emp1Id, emp2Id] } } } })
    await db.salaryStructure.deleteMany({ where: { employeeId: { in: [emp1Id, emp2Id] } } })
    await db.statutoryProfile.deleteMany({ where: { employeeId: { in: [emp1Id, emp2Id] } } })
    await db.employeeCompanyAssignment.deleteMany({ where: { companyId: { in: [compAId, compBId] } } })
    await db.employee.deleteMany({ where: { id: { in: [emp1Id, emp2Id] } } })
    await db.userCompanyScope.deleteMany({ where: { userId: hrUserId } })
    await db.user.deleteMany({ where: { id: { in: [saUserId, hrUserId, emp1UserId, emp2UserId] } } })
    await db.companyPayRule.deleteMany({ where: { companyId: { in: [compAId, compBId] } } })
    await db.company.deleteMany({ where: { id: { in: [compAId, compBId] } } })
  })

  async function resetEmp1() {
    await db.fullAndFinalLineItem.deleteMany({ where: { case: { employeeId: emp1Id } } })
    await db.fullAndFinalCase.deleteMany({ where: { employeeId: emp1Id } })
    await db.payrollLine.deleteMany({ where: { employeeId: emp1Id } })
    await db.payroll.deleteMany({ where: { employeeId: emp1Id } })
    await db.payrollRun.deleteMany({ where: { companyId: compAId } })
    await db.attendanceSummary.deleteMany({ where: { employeeId: emp1Id } })
    await db.attendance.deleteMany({ where: { employeeId: emp1Id } })
    await db.employeeCompanyAssignment.updateMany({ where: { employeeId: emp1Id, companyId: compAId }, data: { endedAt: null, isActive: true } })
    await db.employee.update({ where: { id: emp1Id }, data: { exitDate: null, status: 'ACTIVE' } })
  }

  it('FIN-20: blocks concurrent settlement creation with different exit dates AND blocks second active case even if an existing active case has another exitDate', async () => {
    currentAuthUser = { id: saUserId, role: ROLES.SUPER_ADMIN, employeeId: null }
    try {
      // 1. Concurrent POSTs with different exit dates on fresh employee -> exactly one 201, one 409
      const [c1, c2] = await Promise.all([
        settlementPOST(req('/api/payroll/settlement', 'POST', { companyId: compAId, employeeId: emp1Id, exitDate: '2026-04-15' })),
        settlementPOST(req('/api/payroll/settlement', 'POST', { companyId: compAId, employeeId: emp1Id, exitDate: '2026-04-16' })),
      ])
      const statuses = [c1.status, c2.status].sort((a, b) => a - b)
      expect(statuses).toEqual([201, 409])
      const activeCases = await db.fullAndFinalCase.findMany({ where: { employeeId: emp1Id, companyId: compAId } })
      expect(activeCases).toHaveLength(1)

      // 2. If an active DRAFT case exists with 2026-04-10 and assignment endedAt is corrected/moved to 2026-04-20,
      // POST must still reject creating a second active case for (emp1Id, compAId) with 409!
      await db.fullAndFinalCase.update({
        where: { id: activeCases[0].id },
        data: { exitDate: new Date('2026-04-10T00:00:00.000Z') },
      })
      await db.employeeCompanyAssignment.updateMany({
        where: { employeeId: emp1Id, companyId: compAId },
        data: { endedAt: new Date('2026-04-20T00:00:00.000Z') },
      })
      await db.employee.update({
        where: { id: emp1Id },
        data: { exitDate: new Date('2026-04-20T00:00:00.000Z') },
      })

      const secondRes = await settlementPOST(
        req('/api/payroll/settlement', 'POST', { companyId: compAId, employeeId: emp1Id, exitDate: '2026-04-20' })
      )
      expect(secondRes.status).toBe(409)
      expect(await db.fullAndFinalCase.count({ where: { employeeId: emp1Id, companyId: compAId } })).toBe(1)
    } finally {
      await resetEmp1()
    }
  })

  it('FIN-21: invalid status transition on APPROVED/PAID never mutates totals, and concurrent line-item/compute-salary/overlap-review vs APPROVED/PAID serialize cleanly', async () => {
    currentAuthUser = { id: saUserId, role: ROLES.SUPER_ADMIN, employeeId: null }
    try {
      await seedMonthAttendance(emp1Id, compAId, 2026, 5)
      const createRes = await settlementPOST(
        req('/api/payroll/settlement', 'POST', { companyId: compAId, employeeId: emp1Id, exitDate: '2026-05-15' })
      )
      expect(createRes.status).toBe(201)
      const caseId = ((await createRes.json()) as { data: { id: string } }).data.id

      const compRes = await computeSalaryPOST(req(`/api/payroll/settlement/${caseId}/compute-salary`, 'POST'), {
        params: Promise.resolve({ id: caseId }),
      })
      expect(compRes.status).toBe(200)

      const addLineRes = await lineItemPOST(
        req(`/api/payroll/settlement/${caseId}/line-items`, 'POST', {
          type: 'ADDITION',
          category: 'BONUS',
          label: 'Notice Bonus',
          amount: '1500.25',
          reason: 'Approved retention bonus',
        }),
        { params: Promise.resolve({ id: caseId }) }
      )
      expect(addLineRes.status).toBe(201)
      const addLineJson = (await addLineRes.json()) as { data: { lineItems: Array<{ id: string }> } }
      const existingItemId = addLineJson.data.lineItems[0].id

      // Move DRAFT -> PREPARED
      const prepRes = await statusPATCH(
        req(`/api/payroll/settlement/${caseId}/status`, 'PATCH', { status: FULL_AND_FINAL_STATUS.PREPARED }),
        { params: Promise.resolve({ id: caseId }) }
      )
      expect(prepRes.status).toBe(200)

      // Concurrent: APPROVE vs add line item vs delete line item vs compute-salary
      const [approveRes, raceAddRes, raceDelRes, raceCompRes] = await Promise.all([
        statusPATCH(
          req(`/api/payroll/settlement/${caseId}/status`, 'PATCH', { status: FULL_AND_FINAL_STATUS.APPROVED }),
          { params: Promise.resolve({ id: caseId }) }
        ),
        lineItemPOST(
          req(`/api/payroll/settlement/${caseId}/line-items`, 'POST', {
            type: 'ADDITION',
            category: 'OTHER',
            label: 'Race Bonus',
            amount: '500.00',
            reason: 'Concurrent mutation test',
          }),
          { params: Promise.resolve({ id: caseId }) }
        ),
        lineItemDELETE(
          req(`/api/payroll/settlement/${caseId}/line-items/${existingItemId}`, 'DELETE'),
          { params: Promise.resolve({ id: caseId, lineItemId: existingItemId }) }
        ),
        computeSalaryPOST(
          req(`/api/payroll/settlement/${caseId}/compute-salary`, 'POST'),
          { params: Promise.resolve({ id: caseId }) }
        ),
      ])

      expect(approveRes.status).toBe(200)
      for (const res of [raceAddRes, raceDelRes, raceCompRes]) {
        expect([200, 201, 400, 404, 409]).toContain(res.status)
      }

      // Verify DB snapshot is 100% internally reconciled after the race!
      const approvedRow = await db.fullAndFinalCase.findUniqueOrThrow({
        where: { id: caseId },
        include: { lineItems: true },
      })
      expect(approvedRow.status).toBe(FULL_AND_FINAL_STATUS.APPROVED)
      const itemsAdd = approvedRow.lineItems
        .filter((i) => i.type === 'ADDITION')
        .reduce((acc, i) => acc.add(i.amount), new Prisma.Decimal('0.00'))
      const itemsDed = approvedRow.lineItems
        .filter((i) => i.type === 'DEDUCTION')
        .reduce((acc, i) => acc.add(i.amount), new Prisma.Decimal('0.00'))
      const expectedAdd = (approvedRow.finalSalaryIncluded && approvedRow.finalNet ? approvedRow.finalNet : new Prisma.Decimal('0.00')).add(itemsAdd)
      expect(approvedRow.totalAdditions.equals(expectedAdd)).toBe(true)
      expect(approvedRow.totalDeductions.equals(itemsDed)).toBe(true)
      expect(approvedRow.netPayable.equals(expectedAdd.sub(itemsDed))).toBe(true)

      // Verify invalid transition on APPROVED (e.g. APPROVED -> DRAFT or APPROVED -> PREPARED) returns 400 and NEVER mutates stored fields
      const beforeInvalid = await db.fullAndFinalCase.findUniqueOrThrow({ where: { id: caseId } })
      // Create an overlapping payroll run to check whether invalid transition overwrites overlapReviewRequired!
      await db.payrollRun.create({
        data: { companyId: compAId, month: 5, year: 2026, status: PAYROLL_STATUS.DRAFT },
      })
      const invalidBackRes = await statusPATCH(
        req(`/api/payroll/settlement/${caseId}/status`, 'PATCH', { status: FULL_AND_FINAL_STATUS.PREPARED }),
        { params: Promise.resolve({ id: caseId }) }
      )
      expect(invalidBackRes.status).toBe(400)
      const afterInvalid = await db.fullAndFinalCase.findUniqueOrThrow({ where: { id: caseId } })
      expect(afterInvalid.overlapReviewRequired).toBe(beforeInvalid.overlapReviewRequired)
      expect(afterInvalid.netPayable.equals(beforeInvalid.netPayable)).toBe(true)
      // Also invalid status string (e.g. REJECTED / CANCELLED) returns 400
      const invalidStatusRes = await statusPATCH(
        req(`/api/payroll/settlement/${caseId}/status`, 'PATCH', { status: 'CANCELLED' }),
        { params: Promise.resolve({ id: caseId }) }
      )
      expect(invalidStatusRes.status).toBe(400)

      // Remove overlapping draft run, review clear, then test duplicate PAID attempts
      await db.payrollRun.deleteMany({ where: { companyId: compAId } })

      // Duplicate PAID attempts (concurrent) -> exactly one 200, second 400 (PAID immutable)
      const [pay1, pay2] = await Promise.all([
        statusPATCH(
          req(`/api/payroll/settlement/${caseId}/status`, 'PATCH', {
            status: FULL_AND_FINAL_STATUS.PAID,
            email: saEmail,
            password,
            paymentNote: 'UTR-OPT04H-1',
          }),
          { params: Promise.resolve({ id: caseId }) }
        ),
        statusPATCH(
          req(`/api/payroll/settlement/${caseId}/status`, 'PATCH', {
            status: FULL_AND_FINAL_STATUS.PAID,
            email: saEmail,
            password,
            paymentNote: 'UTR-OPT04H-2',
          }),
          { params: Promise.resolve({ id: caseId }) }
        ),
      ])
      expect([pay1.status, pay2.status].sort((a, b) => a - b)).toEqual([200, 400])

      // Verify PAID immutability against overlap-review, line-items, compute-salary, and status
      const paidBefore = await db.fullAndFinalCase.findUniqueOrThrow({ where: { id: caseId } })
      expect(paidBefore.status).toBe(FULL_AND_FINAL_STATUS.PAID)
      expect((await overlapReviewPOST(req(`/api/payroll/settlement/${caseId}/overlap-review`, 'POST', { note: 'Late overlap review attempt' }), { params: Promise.resolve({ id: caseId }) })).status).toBe(400)
      expect((await computeSalaryPOST(req(`/api/payroll/settlement/${caseId}/compute-salary`, 'POST'), { params: Promise.resolve({ id: caseId }) })).status).toBe(400)
      expect((await lineItemPOST(req(`/api/payroll/settlement/${caseId}/line-items`, 'POST', { type: 'ADDITION', category: 'OTHER', label: 'Late', amount: '1.00', reason: 'Should fail on PAID' }), { params: Promise.resolve({ id: caseId }) })).status).toBe(400)
      const paidAfter = await db.fullAndFinalCase.findUniqueOrThrow({ where: { id: caseId } })
      expect(paidAfter.paymentNote).toBe(paidBefore.paymentNote)
      expect(paidAfter.netPayable.equals(paidBefore.netPayable)).toBe(true)

      // Unauthorized HR access denied on financial actions (403)
      currentAuthUser = { id: hrUserId, role: ROLES.HR, employeeId: null }
      expect((await computeSalaryPOST(req(`/api/payroll/settlement/${caseId}/compute-salary`, 'POST'), { params: Promise.resolve({ id: caseId }) })).status).toBe(403)
      expect((await statusPATCH(req(`/api/payroll/settlement/${caseId}/status`, 'PATCH', { status: FULL_AND_FINAL_STATUS.APPROVED }), { params: Promise.resolve({ id: caseId }) })).status).toBe(403)

      // Audit logs populated with companyId
      const audits = await db.auditLog.findMany({ where: { entity: 'FullAndFinalCase', entityId: caseId } })
      expect(audits.length).toBeGreaterThanOrEqual(3)
      expect(audits.every((a) => a.companyId === compAId)).toBe(true)
    } finally {
      await resetEmp1()
    }
  })

  it('Rollback: invalid line item or blocked salary compute never leaves partial mutations on settlement case', async () => {
    currentAuthUser = { id: saUserId, role: ROLES.SUPER_ADMIN, employeeId: null }
    try {
      await seedMonthAttendance(emp1Id, compAId, 2026, 7)
      const createRes = await settlementPOST(
        req('/api/payroll/settlement', 'POST', { companyId: compAId, employeeId: emp1Id, exitDate: '2026-07-15' })
      )
      expect(createRes.status).toBe(201)
      const caseId = ((await createRes.json()) as { data: { id: string } }).data.id

      // Invalid line-item direction rejected cleanly with zero rows created
      const badDir = await lineItemPOST(
        req(`/api/payroll/settlement/${caseId}/line-items`, 'POST', {
          type: 'DEDUCTION',
          category: 'LEAVE_ENCASHMENT',
          label: 'Invalid direction',
          amount: '100.00',
          reason: 'Should roll back / reject',
        }),
        { params: Promise.resolve({ id: caseId }) }
      )
      expect(badDir.status).toBe(400)
      expect(await db.fullAndFinalLineItem.count({ where: { caseId } })).toBe(0)

      // FIN-26: a nonempty unsupported regime must follow the blocked-salary path too.
      await db.statutoryProfile.update({ where: { employeeId: emp1Id }, data: { tdsRegime: 'INVALID' } })
      const invalid = await computeSalaryPOST(
        req(`/api/payroll/settlement/${caseId}/compute-salary`, 'POST'),
        { params: Promise.resolve({ id: caseId }) }
      )
      expect(invalid.status).toBe(422)
      const blocked = await db.fullAndFinalCase.findUniqueOrThrow({ where: { id: caseId } })
      expect(blocked.blockReason).toBe('TDS regime is not configured for this employee')
      expect(blocked.finalNet).toBeNull()

      // Clear TDS regime -> compute-salary returns 422 (SettlementBlockedError) and clears snapshot atomically without partial figures
      await db.statutoryProfile.update({ where: { employeeId: emp1Id }, data: { tdsRegime: '' } })
      const blockedRes = await computeSalaryPOST(
        req(`/api/payroll/settlement/${caseId}/compute-salary`, 'POST'),
        { params: Promise.resolve({ id: caseId }) }
      )
      expect(blockedRes.status).toBe(422)
      const afterBlock = await db.fullAndFinalCase.findUniqueOrThrow({ where: { id: caseId } })
      expect(afterBlock.blockReason).not.toBeNull()
      expect(afterBlock.finalGross).toBeNull()
      expect(afterBlock.finalNet).toBeNull()
      expect(afterBlock.salaryComputedAt).toBeNull()
      await db.statutoryProfile.update({ where: { employeeId: emp1Id }, data: { tdsRegime: 'NEW' } })
    } finally {
      await db.statutoryProfile.update({ where: { employeeId: emp1Id }, data: { tdsRegime: 'NEW' } }).catch(() => {})
      await resetEmp1()
    }
  })

  it('Shared employee isolation + settlement vs payroll processing: Co A settlement never corrupts Co B active employment or payroll', async () => {
    currentAuthUser = { id: saUserId, role: ROLES.SUPER_ADMIN, employeeId: null }
    try {
      await seedMonthAttendance(emp2Id, compAId, 2026, 6)
      const createA = await settlementPOST(
        req('/api/payroll/settlement', 'POST', { companyId: compAId, employeeId: emp2Id, exitDate: '2026-06-15' })
      )
      expect(createA.status).toBe(201)
      const caseAId = ((await createA.json()) as { data: { id: string } }).data.id

      // Company B assignment remains completely untouched (active, endedAt = null)
      const assignB = await db.employeeCompanyAssignment.findFirstOrThrow({
        where: { employeeId: emp2Id, companyId: compBId },
      })
      expect(assignB.isActive).toBe(true)
      expect(assignB.endedAt).toBeNull()

      // Global Employee.exitDate remains null because Company B is still active!
      const emp2Row = await db.employee.findUniqueOrThrow({ where: { id: emp2Id } })
      expect(emp2Row.exitDate).toBeNull()

      // Concurrent compute-salary + Company A payroll generation serialize cleanly
      const [compA, genA] = await Promise.all([
        computeSalaryPOST(req(`/api/payroll/settlement/${caseAId}/compute-salary`, 'POST'), {
          params: Promise.resolve({ id: caseAId }),
        }),
        payrollPOST(req('/api/payroll', 'POST', { companyId: compAId, month: 6, year: 2026 })),
      ])
      expect(compA.status).toBe(200)
      expect(genA.status).toBe(200)

      // Approving/paying overlap must be guarded by overlap review (finalSalaryIncluded = false when run exists)
      const prepA = await statusPATCH(
        req(`/api/payroll/settlement/${caseAId}/status`, 'PATCH', { status: FULL_AND_FINAL_STATUS.PREPARED }),
        { params: Promise.resolve({ id: caseAId }) }
      )
      expect(prepA.status).toBe(200)
      const approveBlocked = await statusPATCH(
        req(`/api/payroll/settlement/${caseAId}/status`, 'PATCH', { status: FULL_AND_FINAL_STATUS.APPROVED }),
        { params: Promise.resolve({ id: caseAId }) }
      )
      expect(approveBlocked.status).toBe(400)
    } finally {
      await db.fullAndFinalLineItem.deleteMany({ where: { case: { employeeId: emp2Id } } })
      await db.fullAndFinalCase.deleteMany({ where: { employeeId: emp2Id } })
      await db.payrollLine.deleteMany({ where: { employeeId: emp2Id } })
      await db.payroll.deleteMany({ where: { employeeId: emp2Id } })
      await db.payrollRun.deleteMany({ where: { companyId: { in: [compAId, compBId] } } })
      await db.attendanceSummary.deleteMany({ where: { employeeId: emp2Id } })
      await db.attendance.deleteMany({ where: { employeeId: emp2Id } })
      await db.employeeCompanyAssignment.updateMany({ where: { employeeId: emp2Id, companyId: compAId }, data: { endedAt: null, isActive: true } })
      await db.employee.update({ where: { id: emp2Id }, data: { exitDate: null, status: 'ACTIVE' } })
    }
  })
})
