import { contend } from './opt04j-contention'
import { lockPayrollPeriod } from '@/lib/attendance/lock'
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
import { GET as adjustmentsGET, POST as adjustmentsPOST } from '@/app/api/payroll/adjustments/route'
import { DELETE as adjustmentDELETE } from '@/app/api/payroll/adjustments/[id]/route'
import { POST as payrollPOST, PATCH as payrollPATCH } from '@/app/api/payroll/route'
import { POST as payrollRevertPOST } from '@/app/api/payroll/[id]/revert/route'
import { POST as payrollRecalcPOST } from '@/app/api/payroll/[id]/recalculate/route'

describe('Payroll Manual Adjustments Integration Tests (#42)', () => {
  const suffix = Date.now().toString().slice(-6)
  const compAId = `adj_comp_a_${suffix}`
  const compBId = `adj_comp_b_${suffix}`

  const saUserId = `adj_sa_${suffix}`
  const adminAUserId = `adj_adma_${suffix}`
  const hrAUserId = `adj_hra_${suffix}`
  const mgrAUserId = `adj_mgra_${suffix}`
  const empAUserId = `adj_empa_${suffix}`
  const empBUserId = `adj_empb_${suffix}`
  const studentUserId = `adj_stu_${suffix}`

  const empAId = `adj_e_a_${suffix}`
  const empBId = `adj_e_b_${suffix}`

  let createdAdjId = ''
  let runAId = ''
  let runBId = ''

  beforeAll(async () => {
    const rows = (await db.$queryRawUnsafe('SELECT current_database() AS db')) as Array<{ db: string }>
    if (rows[0]?.db !== 'unihr_test') {
      throw new Error(`Refusing integration test against non-test DB: ${rows[0]?.db}`)
    }

    const pwdHash = hashPassword('TestPass@123')

    await db.company.createMany({
      data: [
        { id: compAId, name: `Adj Co A ${suffix}`, code: `AJA${suffix}`, type: 'NORMAL', timezone: 'Asia/Kolkata', weeklyOffDays: [0] },
        { id: compBId, name: `Adj Co B ${suffix}`, code: `AJB${suffix}`, type: 'NORMAL', timezone: 'Asia/Kolkata', weeklyOffDays: [0] },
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
        { id: saUserId, email: `adj_sa_${suffix}@unihr.test`, name: 'Adj SA', passwordHash: pwdHash, role: 'SUPER_ADMIN', isActive: true },
        { id: adminAUserId, email: `adj_adma_${suffix}@unihr.test`, name: 'Adj Admin A', passwordHash: pwdHash, role: 'COMPANY_ADMIN', isActive: true },
        { id: hrAUserId, email: `adj_hra_${suffix}@unihr.test`, name: 'Adj HR A', passwordHash: pwdHash, role: 'HR', isActive: true },
        { id: mgrAUserId, email: `adj_mgra_${suffix}@unihr.test`, name: 'Adj Mgr A', passwordHash: pwdHash, role: 'MANAGER', isActive: true },
        { id: empAUserId, email: `adj_empa_${suffix}@unihr.test`, name: 'Adj Emp A', passwordHash: pwdHash, role: 'EMPLOYEE', isActive: true },
        { id: empBUserId, email: `adj_empb_${suffix}@unihr.test`, name: 'Adj Emp B', passwordHash: pwdHash, role: 'EMPLOYEE', isActive: true },
        { id: studentUserId, email: `adj_stu_${suffix}@unihr.test`, name: 'Adj Student', passwordHash: pwdHash, role: 'STUDENT', isActive: true },
      ],
    })

    await db.userCompanyScope.createMany({
      data: [
        { userId: adminAUserId, companyId: compAId },
        { userId: hrAUserId, companyId: compAId },
      ],
    })

    await db.employee.createMany({
      data: [
        {
          id: empAId,
          userId: empAUserId,
          employeeCode: `AJE-A-${suffix}`,
          designation: 'Analyst',
          baseSalary: new Prisma.Decimal('30000.00'),
          joinedAt: new Date('2025-01-01T00:00:00.000Z'),
          status: 'ACTIVE',
        },
        {
          id: empBId,
          userId: empBUserId,
          employeeCode: `AJE-B-${suffix}`,
          designation: 'Analyst',
          baseSalary: new Prisma.Decimal('30000.00'),
          joinedAt: new Date('2025-01-01T00:00:00.000Z'),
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

    // Seed attendance for Sep 2026 and Dec 2026 so payroll runs can be created and processed cleanly
    const attRowsA: Array<{ employeeId: string; companyId: string; date: Date; status: string; isLop: boolean; source: string }> = []
    const attRowsB: Array<{ employeeId: string; companyId: string; date: Date; status: string; isLop: boolean; source: string }> = []
    for (let day = 1; day <= 30; day++) {
      const d = new Date(Date.UTC(2026, 8, day))
      if (d.getUTCDay() !== 0) {
        attRowsA.push({ employeeId: empAId, companyId: compAId, date: d, status: 'PRESENT', isLop: false, source: 'MANUAL' })
        attRowsB.push({ employeeId: empBId, companyId: compBId, date: d, status: 'PRESENT', isLop: false, source: 'MANUAL' })
      }
    }
    for (let day = 1; day <= 31; day++) {
      const d = new Date(Date.UTC(2026, 11, day))
      if (d.getUTCDay() !== 0) {
        attRowsA.push({ employeeId: empAId, companyId: compAId, date: d, status: 'PRESENT', isLop: false, source: 'MANUAL' })
        attRowsB.push({ employeeId: empBId, companyId: compBId, date: d, status: 'PRESENT', isLop: false, source: 'MANUAL' })
      }
    }
    await db.attendance.createMany({ data: [...attRowsA, ...attRowsB] })
  })

  afterAll(async () => {
    await db.auditLog.deleteMany({ where: { userId: { in: [saUserId, adminAUserId, hrAUserId, mgrAUserId, empAUserId] } } })
    await db.payrollAdjustment.deleteMany({ where: { companyId: { in: [compAId, compBId] } } })
    await db.payrollLine.deleteMany({ where: { run: { companyId: { in: [compAId, compBId] } } } })
    await db.payrollRun.deleteMany({ where: { companyId: { in: [compAId, compBId] } } })
    await db.attendanceSummary.deleteMany({ where: { companyId: { in: [compAId, compBId] } } })
    await db.attendance.deleteMany({ where: { companyId: { in: [compAId, compBId] } } })
    await db.employeeCompanyAssignment.deleteMany({ where: { companyId: { in: [compAId, compBId] } } })
    await db.statutoryProfile.deleteMany({ where: { employeeId: { in: [empAId, empBId] } } })
    await db.employee.deleteMany({ where: { id: { in: [empAId, empBId] } } })
    await db.userCompanyScope.deleteMany({ where: { companyId: { in: [compAId, compBId] } } })
    await db.user.deleteMany({ where: { id: { in: [saUserId, adminAUserId, hrAUserId, mgrAUserId, empAUserId, empBUserId, studentUserId] } } })
    await db.companyPayRule.deleteMany({ where: { companyId: { in: [compAId, compBId] } } })
    await db.company.deleteMany({ where: { id: { in: [compAId, compBId] } } })
    await db.$disconnect()
  })

  it('1. Rejects HR, MANAGER, EMPLOYEE, STUDENT on GET/POST/DELETE adjustments (403)', async () => {
    for (const [uid, role] of [
      [hrAUserId, 'HR'],
      [mgrAUserId, 'MANAGER'],
      [empAUserId, 'EMPLOYEE'],
      [studentUserId, 'STUDENT'],
    ] as const) {
      currentAuthUser = { id: uid, role, employeeId: role === 'EMPLOYEE' ? empAId : null }

      const getRes = await adjustmentsGET(new Request('http://localhost:3001/api/payroll/adjustments'))
      expect(getRes.status).toBe(403)

      const postRes = await adjustmentsPOST(
        new Request('http://localhost:3001/api/payroll/adjustments', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            companyId: compAId,
            employeeId: empAId,
            type: 'ADDITION',
            amount: '500.00',
            reason: 'Unauthorized attempt',
          }),
        })
      )
      expect(postRes.status).toBe(403)

      const delRes = await adjustmentDELETE(
        new Request('http://localhost:3001/api/payroll/adjustments/nonexistent', {
          method: 'DELETE',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ reason: 'Unauthorized delete' }),
        }),
        { params: Promise.resolve({ id: 'nonexistent' }) }
      )
      expect(delRes.status).toBe(403)
    }
  })

  it('2. Validates inputs: rejects missing reason, invalid type, zero/negative/invalid amount, and out-of-scope company/employee', async () => {
    currentAuthUser = { id: adminAUserId, role: 'COMPANY_ADMIN', employeeId: null }

    const cases = [
      { companyId: compAId, employeeId: empAId, type: 'ADDITION', amount: '500.00', reason: '' },
      { companyId: compAId, employeeId: empAId, type: 'BONUS', amount: '500.00', reason: 'Invalid type' },
      { companyId: compAId, employeeId: empAId, type: 'ADDITION', amount: '0', reason: 'Zero amount' },
      { companyId: compAId, employeeId: empAId, type: 'DEDUCTION', amount: '-100.00', reason: 'Negative amount' },
      { companyId: compAId, employeeId: empAId, type: 'ADDITION', amount: 'abc', reason: 'Non numeric' },
      { companyId: compAId, employeeId: empAId, type: 'ADDITION', amount: '500.00', reason: 'User target month rejected', targetMonth: 9, targetYear: 2026 },
    ]
    for (const payload of cases) {
      const res = await adjustmentsPOST(
        new Request('http://localhost:3001/api/payroll/adjustments', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload),
        })
      )
      expect(res.status).toBe(400)
    }

    // Out-of-scope companyId -> 403
    const crossCompRes = await adjustmentsPOST(
      new Request('http://localhost:3001/api/payroll/adjustments', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          companyId: compBId,
          employeeId: empBId,
          type: 'ADDITION',
          amount: '500.00',
          reason: 'Cross company test',
        }),
      })
    )
    expect(crossCompRes.status).toBe(403)

    // In-scope companyA but employeeB (not assigned to companyA) -> 403
    const crossEmpRes = await adjustmentsPOST(
      new Request('http://localhost:3001/api/payroll/adjustments', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          companyId: compAId,
          employeeId: empBId,
          type: 'ADDITION',
          amount: '500.00',
          reason: 'Cross employee test',
        }),
      })
    )
    expect(crossEmpRes.status).toBe(403)
  })

  it('3. COMPANY_ADMIN creates, lists, and cancels an unapplied adjustment with audit log; cross-company GET/DELETE fails closed (403)', async () => {
    currentAuthUser = { id: adminAUserId, role: 'COMPANY_ADMIN', employeeId: null }

    const createRes = await adjustmentsPOST(
      new Request('http://localhost:3001/api/payroll/adjustments', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          companyId: compAId,
          employeeId: empAId,
          type: 'ADDITION',
          amount: '1500.50',
          reason: 'Spot bonus for Q3',
        }),
      })
    )
    expect(createRes.status).toBe(201)
    const createJson = await createRes.json()
    expect(createJson.data.status).toBe('PENDING')
    expect(createJson.data.amount).toBe('1500.50')
    expect(createJson.data.targetMonth).toBeGreaterThanOrEqual(1)
    expect(createJson.data.targetYear).toBeGreaterThanOrEqual(2026)
    createdAdjId = createJson.data.id

    // Audit log written for creation
    const createAudit = await db.auditLog.findFirst({
      where: { action: 'ADJUSTMENT_CREATE', entityId: createdAdjId },
    })
    expect(createAudit).not.toBeNull()
    expect(createAudit?.meta).not.toContain('1500.50')
    expect(createAudit?.meta).not.toContain('"amount"')
    expect(createAudit?.meta).toContain('Spot bonus for Q3')

    // Scoped GET returns only companyA adjustments; ?companyId=compBId fails closed 403
    const listRes = await adjustmentsGET(new Request('http://localhost:3001/api/payroll/adjustments'))
    expect(listRes.status).toBe(200)
    const listJson = await listRes.json()
    expect(listJson.data.some((a: { id: string }) => a.id === createdAdjId)).toBe(true)

    const crossListRes = await adjustmentsGET(new Request(`http://localhost:3001/api/payroll/adjustments?companyId=${compBId}`))
    expect(crossListRes.status).toBe(403)

    // Cancel without reason -> 400
    const noReasonDel = await adjustmentDELETE(
      new Request(`http://localhost:3001/api/payroll/adjustments/${createdAdjId}`, {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ reason: '' }),
      }),
      { params: Promise.resolve({ id: createdAdjId }) }
    )
    expect(noReasonDel.status).toBe(400)

    // Cancel with valid reason -> 200 and DROPPED + audit log
    const delRes = await adjustmentDELETE(
      new Request(`http://localhost:3001/api/payroll/adjustments/${createdAdjId}`, {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ reason: 'Entered for wrong month' }),
      }),
      { params: Promise.resolve({ id: createdAdjId }) }
    )
    expect(delRes.status).toBe(200)
    const delJson = await delRes.json()
    expect(delJson.data.status).toBe('DROPPED')

    const dropAudit = await db.auditLog.findFirst({
      where: { action: 'ADJUSTMENT_DROP', entityId: createdAdjId },
    })
    expect(dropAudit).not.toBeNull()
    expect(dropAudit?.meta).not.toContain('1500.50')
    expect(dropAudit?.meta).not.toContain('"amount"')
    expect(dropAudit?.meta).toContain('Entered for wrong month')
  })

  it('4. PENDING adjustment applies once to next eligible run, skips earlier/historical & other-company runs, and revert does not double-count', async () => {
    currentAuthUser = { id: saUserId, role: 'SUPER_ADMIN', employeeId: null }
    vi.useFakeTimers()
    try {
      vi.setSystemTime(new Date('2026-12-03T10:00:00.000Z'))

      // Create ADDITION (2000.00) and DEDUCTION (500.00) without targetMonth/targetYear -> server assigns 12/2026
      const addRes = await adjustmentsPOST(
        new Request('http://localhost:3001/api/payroll/adjustments', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            companyId: compAId,
            employeeId: empAId,
            type: 'ADDITION',
            amount: '2000.00',
            reason: 'Festival allowance',
          }),
        })
      )
      expect(addRes.status).toBe(201)
      const addJson = await addRes.json()
      expect(addJson.data.targetMonth).toBe(12)
      expect(addJson.data.targetYear).toBe(2026)
      const addId = addJson.data.id

      const dedRes = await adjustmentsPOST(
        new Request('http://localhost:3001/api/payroll/adjustments', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            companyId: compAId,
            employeeId: empAId,
            type: 'DEDUCTION',
            amount: '500.00',
            reason: 'Advance recovery',
          }),
        })
      )
      expect(dedRes.status).toBe(201)
      const dedId = (await dedRes.json()).data.id

      // Earlier/historical Sep 2026 run for Company A must NOT consume the Dec 2026 adjustments
      const histRunRes = await payrollPOST(
        new Request('http://localhost:3001/api/payroll', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ companyId: compAId, month: 9, year: 2026 }),
        })
      )
      expect(histRunRes.status).toBe(200)
      expect((await db.payrollAdjustment.findUnique({ where: { id: addId } }))?.status).toBe('PENDING')
      expect((await db.payrollAdjustment.findUnique({ where: { id: dedId } }))?.status).toBe('PENDING')

      // Advance clock past Dec 2026 end so Dec 2026 payroll is eligible
      vi.setSystemTime(new Date('2027-01-05T10:00:00.000Z'))

      // Generate Dec 2026 payroll for Company B -> must NOT consume Company A's adjustments
      const runBRes = await payrollPOST(
        new Request('http://localhost:3001/api/payroll', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ companyId: compBId, month: 12, year: 2026 }),
        })
      )
      expect(runBRes.status).toBe(200)
      const runBJson = await runBRes.json()
      runBId = runBJson.data?.run?.id ?? runBJson.data?.runId ?? runBJson.data?.id
      if (!runBId) {
        const rB = await db.payrollRun.findUnique({ where: { companyId_month_year: { companyId: compBId, month: 12, year: 2026 } } })
        runBId = rB!.id
      }

      const stillPendingAdd = await db.payrollAdjustment.findUnique({ where: { id: addId } })
      expect(stillPendingAdd?.status).toBe('PENDING')

      // Generate Dec 2026 payroll for Company A -> consumes both adjustments once
      const runARes = await payrollPOST(
        new Request('http://localhost:3001/api/payroll', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ companyId: compAId, month: 12, year: 2026 }),
        })
      )
      expect(runARes.status).toBe(200)
      const runAJson = await runARes.json()
      runAId = runAJson.data?.run?.id ?? runAJson.data?.runId ?? runAJson.data?.id
      if (!runAId) {
        const rA = await db.payrollRun.findUnique({ where: { companyId_month_year: { companyId: compAId, month: 12, year: 2026 } } })
        runAId = rA!.id
      }

      const lineA = await db.payrollLine.findUnique({
        where: { runId_employeeId: { runId: runAId, employeeId: empAId } },
      })
      const lineB = await db.payrollLine.findUnique({
        where: { runId_employeeId: { runId: runBId, employeeId: empBId } },
      })
      expect(lineA).not.toBeNull()
      expect(lineB).not.toBeNull()

      // Base salary 30000 for both; empA has +2000 gross, +500 deductions -> +1500 net vs empB
      expect(lineA!.gross.sub(lineB!.gross).toFixed(2)).toBe('2000.00')
      expect(lineA!.deductions.sub(lineB!.deductions).toFixed(2)).toBe('500.00')
      expect(lineA!.net.sub(lineB!.net).toFixed(2)).toBe('1500.00')

      const appliedAdd = await db.payrollAdjustment.findUnique({ where: { id: addId } })
      expect(appliedAdd?.status).toBe('APPLIED')
      expect(appliedAdd?.appliedRunId).toBe(runAId)

      // Cannot cancel an APPLIED adjustment (400)
      const cancelAppliedRes = await adjustmentDELETE(
        new Request(`http://localhost:3001/api/payroll/adjustments/${addId}`, {
          method: 'DELETE',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ reason: 'Attempt cancel applied' }),
        }),
        { params: Promise.resolve({ id: addId }) }
      )
      expect(cancelAppliedRes.status).toBe(400)

      // Advance runA DRAFT -> LOCKED -> PROCESSED
      await payrollPATCH(
        new Request(`http://localhost:3001/api/payroll?runId=${runAId}`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ status: 'LOCKED' }),
        })
      )
      await payrollPATCH(
        new Request(`http://localhost:3001/api/payroll?runId=${runAId}`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ status: 'PROCESSED' }),
        })
      )

      // Revert runA -> returns adjustments to PENDING with appliedRunId=null
      const revertRes = await payrollRevertPOST(
        new Request(`http://localhost:3001/api/payroll/${runAId}/revert`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ reason: 'Reverting to verify single-application on rerun' }),
        }),
        { params: Promise.resolve({ id: runAId }) }
      )
      expect(revertRes.status).toBe(200)

      const releasedAdd = await db.payrollAdjustment.findUnique({ where: { id: addId } })
      expect(releasedAdd?.status).toBe('PENDING')
      expect(releasedAdd?.appliedRunId).toBeNull()

      // Locking directly while released adjustments are unapplied must fail closed (409)
      const staleLockRes = await payrollPATCH(
        new Request(`http://localhost:3001/api/payroll?runId=${runAId}`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ status: 'LOCKED' }),
        })
      )
      expect(staleLockRes.status).toBe(409)

      // Recalculate DRAFT, then re-lock and re-process runA -> applies once, no double-counting
      const recalcRes = await payrollRecalcPOST(
        new Request(`http://localhost:3001/api/payroll/${runAId}/recalculate`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
        }),
        { params: Promise.resolve({ id: runAId }) }
      )
      expect(recalcRes.status).toBe(200)

      const relockRes = await payrollPATCH(
        new Request(`http://localhost:3001/api/payroll?runId=${runAId}`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ status: 'LOCKED' }),
        })
      )
      expect(relockRes.status).toBe(200)
      const reprocessRes = await payrollPATCH(
        new Request(`http://localhost:3001/api/payroll?runId=${runAId}`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ status: 'PROCESSED' }),
        })
      )
      expect(reprocessRes.status).toBe(200)

      const lineAAfterRerun = await db.payrollLine.findUnique({
        where: { runId_employeeId: { runId: runAId, employeeId: empAId } },
      })
      expect(lineAAfterRerun!.gross.sub(lineB!.gross).toFixed(2)).toBe('2000.00')
      expect(lineAAfterRerun!.deductions.sub(lineB!.deductions).toFixed(2)).toBe('500.00')
      expect(lineAAfterRerun!.net.sub(lineB!.net).toFixed(2)).toBe('1500.00')

      const reappliedDed = await db.payrollAdjustment.findUnique({ where: { id: dedId } })
      expect(reappliedDed?.status).toBe('APPLIED')
    } finally {
      vi.useRealTimers()
    }
  })

  it('FIN-42 waits for payroll lock and FIN-26 enforces the Decimal(12,2) limit', async () => {
    currentAuthUser = { id: adminAUserId, role: 'COMPANY_ADMIN', employeeId: null }
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date('2028-12-05T10:00:00Z'))
    try {
      const create = (amount: string) => adjustmentsPOST(new Request('http://localhost/api/payroll/adjustments', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ companyId: compAId, employeeId: empAId, type: 'ADDITION', amount, reason: 'Limit test' }),
      }))
      const { blocked, response } = await contend(async tx => {
        await lockPayrollPeriod(tx, compAId, 2028, 12)
        await tx.payrollRun.create({ data: { companyId: compAId, month: 12, year: 2028, status: 'LOCKED' } })
      }, () => create('9999999999.99'))
      expect(response.status).toBe(201)
      expect((await response.json()).data).toMatchObject({ targetMonth: 1, targetYear: 2029, amount: '9999999999.99' })
      expect(blocked).toBe(true)
      expect((await create('10000000000.00')).status).toBe(400)
    } finally {
      vi.useRealTimers()
    }
  })
})
