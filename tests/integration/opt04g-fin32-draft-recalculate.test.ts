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
import { AUDIT_ACTIONS, FULL_AND_FINAL_STATUS, PAYROLL_STATUS, ROLES } from '@/lib/constants'
import { loadPayslipRecord, mapPayslipData } from '@/lib/payroll/payslip-doc'
import { POST as payrollPOST, PATCH as payrollPATCH } from '@/app/api/payroll/route'
import { POST as recalcPOST } from '@/app/api/payroll/[id]/recalculate/route'
import { POST as revertPOST } from '@/app/api/payroll/[id]/revert/route'

const BASE = 'http://localhost:3001'
const req = (url: string, method: string, body?: unknown) =>
  new Request(`${BASE}${url}`, {
    method,
    headers: { 'Content-Type': 'application/json' },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  })

async function seedMonthAttendance(
  employeeId: string,
  companyId: string,
  year: number,
  month: number,
  overrides: Record<number, { status: string; isLop: boolean }> = {}
) {
  const daysInMonth = new Date(Date.UTC(year, month, 0)).getUTCDate()
  const rows: Prisma.AttendanceCreateManyInput[] = []
  for (let d = 1; d <= daysInMonth; d++) {
    const dt = new Date(Date.UTC(year, month - 1, d, 0, 0, 0, 0))
    const isSun = dt.getUTCDay() === 0
    const ov = overrides[d]
    rows.push({
      employeeId,
      companyId,
      date: dt,
      status: ov ? ov.status : isSun ? 'WEEKOFF' : 'PRESENT',
      isLop: ov ? ov.isLop : false,
      source: 'MANUAL',
    })
  }
  await db.attendance.createMany({ data: rows, skipDuplicates: true })
}

describe('OPT-04G Task 2 — FIN-32 DRAFT Payroll Recalculation & Full Matrix (unihr_test)', () => {
  const suffix = `${Date.now().toString().slice(-6)}d`
  const compAId = `f32_ca_${suffix}`
  const compBId = `f32_cb_${suffix}`
  const saUserId = `f32_sa_${suffix}`
  const sa2UserId = `f32_sa2_${suffix}`
  const caAUserId = `f32_caa_${suffix}`
  const caBUserId = `f32_cab_${suffix}`
  const hrUserId = `f32_hr_${suffix}`
  const emp1UserId = `f32_u1_${suffix}`
  const emp2UserId = `f32_u2_${suffix}`
  const ownerUserId = `f32_uo_${suffix}`
  const emp1Id = `f32_e1_${suffix}`
  const emp2Id = `f32_e2_${suffix}`
  const ownerEmpId = `f32_eo_${suffix}`
  const saEmail = `f32_sa_${suffix}@unihr.test`
  const sa2Email = `f32_sa2_${suffix}@unihr.test`
  const password = 'TestPassword123!'

  beforeAll(async () => {
    const rows = (await db.$queryRawUnsafe(
      'SELECT current_database() AS db, current_user AS usr'
    )) as Array<{ db: string; usr: string }>
    expect(rows[0].db).toBe('unihr_test')
    expect(rows[0].usr).toBe('unihr_tester')

    await db.company.createMany({
      data: [
        { id: compAId, name: `FIN32 Co A ${suffix}`, code: `F32A${suffix}`, timezone: 'Asia/Kolkata', weeklyOffDays: [0] },
        { id: compBId, name: `FIN32 Co B ${suffix}`, code: `F32B${suffix}`, timezone: 'Asia/Kolkata', weeklyOffDays: [0] },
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
        { id: saUserId, email: saEmail, passwordHash, name: 'F32 SA1', role: ROLES.SUPER_ADMIN, isActive: true },
        { id: sa2UserId, email: sa2Email, passwordHash, name: 'F32 SA2', role: ROLES.SUPER_ADMIN, isActive: true },
        { id: caAUserId, email: `f32_caa_${suffix}@unihr.test`, passwordHash, name: 'F32 CA A', role: ROLES.COMPANY_ADMIN, isActive: true },
        { id: caBUserId, email: `f32_cab_${suffix}@unihr.test`, passwordHash, name: 'F32 CA B', role: ROLES.COMPANY_ADMIN, isActive: true },
        { id: hrUserId, email: `f32_hr_${suffix}@unihr.test`, passwordHash, name: 'F32 HR', role: ROLES.HR, isActive: true },
        { id: emp1UserId, email: `f32_e1_${suffix}@unihr.test`, passwordHash: 'dummy', name: 'F32 Emp 1', role: ROLES.EMPLOYEE, isActive: true },
        { id: emp2UserId, email: `f32_e2_${suffix}@unihr.test`, passwordHash: 'dummy', name: 'F32 Shared Emp 2', role: ROLES.EMPLOYEE, isActive: true },
        { id: ownerUserId, email: `f32_eo_${suffix}@unihr.test`, passwordHash: 'dummy', name: 'F32 Owner', role: ROLES.SUPER_ADMIN, isActive: true },
      ],
    })

    await db.userCompanyScope.createMany({
      data: [
        { userId: caAUserId, companyId: compAId },
        { userId: caBUserId, companyId: compBId },
      ],
    })

    // emp1: Company A only
    await db.employee.create({
      data: {
        id: emp1Id,
        userId: emp1UserId,
        employeeCode: `F32E1_${suffix}`,
        status: 'ACTIVE',
        joinedAt: new Date('2025-01-01T00:00:00.000Z'),
        baseSalary: new Prisma.Decimal('30000.00'),
        assignments: { create: { companyId: compAId, isPrimary: true } },
        statutoryProfile: {
          create: { tdsRegime: 'NEW', pfApplicable: false, esiApplicable: false, ptState: '' },
        },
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

    // emp2: SHARED across Company A and Company B (company-scoped salary structures)
    await db.employee.create({
      data: {
        id: emp2Id,
        userId: emp2UserId,
        employeeCode: `F32E2_${suffix}`,
        status: 'ACTIVE',
        joinedAt: new Date('2025-01-01T00:00:00.000Z'),
        baseSalary: new Prisma.Decimal('30000.00'),
        assignments: {
          create: [
            { companyId: compAId, isPrimary: true },
            { companyId: compBId, isPrimary: false },
          ],
        },
        statutoryProfile: {
          create: { tdsRegime: 'NEW', pfApplicable: false, esiApplicable: false, ptState: '' },
        },
        salaryStructures: {
          create: [
            {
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
            {
              companyId: compBId,
              effectiveFrom: new Date('2025-01-01T00:00:00.000Z'),
              components: {
                create: [
                  { name: 'BASIC', type: 'EARNING', amount: new Prisma.Decimal('18000.00'), isTaxable: true, isStatutory: true },
                  { name: 'HRA', type: 'EARNING', amount: new Prisma.Decimal('7200.00'), isTaxable: true, isStatutory: false },
                  { name: 'SPECIAL_ALLOWANCE', type: 'EARNING', amount: new Prisma.Decimal('4800.00'), isTaxable: true, isStatutory: false },
                ],
              },
            },
          ],
        },
      },
    })

    // Owner employee (must always be excluded by recalculation)
    await db.employee.create({
      data: {
        id: ownerEmpId,
        userId: ownerUserId,
        employeeCode: `F32EO_${suffix}`,
        status: 'ACTIVE',
        joinedAt: new Date('2025-01-01T00:00:00.000Z'),
        baseSalary: new Prisma.Decimal('50000.00'),
        assignments: { create: { companyId: compAId, isPrimary: true } },
        statutoryProfile: {
          create: { tdsRegime: 'NEW', pfApplicable: false, esiApplicable: false, ptState: '' },
        },
      },
    })

    currentAuthUser = { id: saUserId, role: ROLES.SUPER_ADMIN, employeeId: null }
  })

  afterAll(async () => {
    await db.notification.deleteMany({ where: { userId: { in: [saUserId, sa2UserId, caAUserId, caBUserId, hrUserId, emp1UserId, emp2UserId, ownerUserId] } } })
    await db.auditLog.deleteMany({ where: { userId: { in: [saUserId, sa2UserId, caAUserId, caBUserId, hrUserId] } } })
    await db.fullAndFinalLineItem.deleteMany({ where: { case: { companyId: { in: [compAId, compBId] } } } })
    await db.fullAndFinalCase.deleteMany({ where: { companyId: { in: [compAId, compBId] } } })
    await db.payrollAdjustment.deleteMany({ where: { companyId: { in: [compAId, compBId] } } })
    await db.latePunchQueue.deleteMany({ where: { companyId: { in: [compAId, compBId] } } })
    await db.attendanceSummary.deleteMany({ where: { companyId: { in: [compAId, compBId] } } })
    await db.attendance.deleteMany({ where: { companyId: { in: [compAId, compBId] } } })
    await db.payrollLine.deleteMany({ where: { run: { companyId: { in: [compAId, compBId] } } } })
    await db.payroll.deleteMany({ where: { employeeId: { in: [emp1Id, emp2Id, ownerEmpId] } } })
    await db.payrollRun.deleteMany({ where: { companyId: { in: [compAId, compBId] } } })
    await db.salaryComponent.deleteMany({ where: { structure: { employeeId: { in: [emp1Id, emp2Id, ownerEmpId] } } } })
    await db.salaryStructure.deleteMany({ where: { employeeId: { in: [emp1Id, emp2Id, ownerEmpId] } } })
    await db.statutoryProfile.deleteMany({ where: { employeeId: { in: [emp1Id, emp2Id, ownerEmpId] } } })
    await db.employeeCompanyAssignment.deleteMany({ where: { companyId: { in: [compAId, compBId] } } })
    await db.employee.deleteMany({ where: { id: { in: [emp1Id, emp2Id, ownerEmpId] } } })
    await db.userCompanyScope.deleteMany({ where: { userId: { in: [caAUserId, caBUserId] } } })
    await db.user.deleteMany({ where: { id: { in: [saUserId, sa2UserId, caAUserId, caBUserId, hrUserId, emp1UserId, emp2UserId, ownerUserId] } } })
    await db.companyPayRule.deleteMany({ where: { companyId: { in: [compAId, compBId] } } })
    await db.company.deleteMany({ where: { id: { in: [compAId, compBId] } } })
  })

  async function cleanupPeriod(month: number, year: number, runIds: string[] = []) {
    await db.fullAndFinalLineItem.deleteMany({ where: { case: { companyId: { in: [compAId, compBId] }, salaryMonth: month, salaryYear: year } } })
    await db.fullAndFinalCase.deleteMany({ where: { companyId: { in: [compAId, compBId] }, salaryMonth: month, salaryYear: year } })
    await db.payrollAdjustment.deleteMany({ where: { companyId: { in: [compAId, compBId] } } })
    await db.latePunchQueue.deleteMany({ where: { companyId: { in: [compAId, compBId] } } })
    if (runIds.length > 0) {
      await db.payrollLine.deleteMany({ where: { runId: { in: runIds } } })
      await db.payrollRun.deleteMany({ where: { id: { in: runIds } } })
    } else {
      await db.payrollLine.deleteMany({ where: { run: { companyId: { in: [compAId, compBId] }, month, year } } })
      await db.payrollRun.deleteMany({ where: { companyId: { in: [compAId, compBId] }, month, year } })
    }
    await db.payroll.deleteMany({ where: { employeeId: { in: [emp1Id, emp2Id, ownerEmpId] }, month, year } })
    await db.attendanceSummary.deleteMany({ where: { companyId: { in: [compAId, compBId] }, month, year } })
    await db.attendance.deleteMany({ where: { companyId: { in: [compAId, compBId] } } })
  }

  it('covers scenarios 1–5, 13–14: generate -> LOCKED -> PROCESSED -> revert -> stale 409 -> recalc (with adj, attendance fix, excluded cancelled/rejected) -> idempotent recalc -> LOCKED & payslip reconciliation', async () => {
    currentAuthUser = { id: saUserId, role: ROLES.SUPER_ADMIN, employeeId: null }
    await seedMonthAttendance(emp1Id, compAId, 2026, 1)
    await seedMonthAttendance(emp2Id, compAId, 2026, 1)
    let runId = ''
    try {
      const add = await db.payrollAdjustment.create({
        data: { companyId: compAId, employeeId: emp1Id, type: 'ADDITION', amount: new Prisma.Decimal('2000.25'), reason: 'Performance bonus', status: 'PENDING', targetMonth: 1, targetYear: 2026 },
      })
      const ded = await db.payrollAdjustment.create({
        data: { companyId: compAId, employeeId: emp1Id, type: 'DEDUCTION', amount: new Prisma.Decimal('500.10'), reason: 'Asset recovery', status: 'PENDING', targetMonth: 1, targetYear: 2026 },
      })
      await db.payrollAdjustment.createMany({
        data: [
          { companyId: compAId, employeeId: emp1Id, type: 'ADDITION', amount: new Prisma.Decimal('999.00'), reason: 'Dropped bonus', status: 'DROPPED', targetMonth: 1, targetYear: 2026 },
          { companyId: compAId, employeeId: emp1Id, type: 'ADDITION', amount: new Prisma.Decimal('888.00'), reason: 'Rejected bonus', status: 'REJECTED', targetMonth: 1, targetYear: 2026 },
        ],
      })

      const genRes = await payrollPOST(req('/api/payroll', 'POST', { companyId: compAId, month: 1, year: 2026 }))
      expect(genRes.status).toBe(200)
      runId = ((await genRes.json()) as { data: { id: string } }).data.id

      // Owner must never be included
      expect(await db.payrollLine.findUnique({ where: { runId_employeeId: { runId, employeeId: ownerEmpId } } })).toBeNull()

      // DRAFT -> LOCKED -> PROCESSED
      expect((await payrollPATCH(req(`/api/payroll?runId=${runId}`, 'PATCH', { status: PAYROLL_STATUS.LOCKED }))).status).toBe(200)
      expect((await payrollPATCH(req(`/api/payroll?runId=${runId}`, 'PATCH', { status: PAYROLL_STATUS.PROCESSED }))).status).toBe(200)

      // Recalculate rejected while PROCESSED (409)
      expect((await recalcPOST(req(`/api/payroll/${runId}/recalculate`, 'POST'), { params: Promise.resolve({ id: runId }) })).status).toBe(409)

      // Revert PROCESSED -> DRAFT
      expect((await revertPOST(req(`/api/payroll/${runId}/revert`, 'POST', { reason: 'Attendance correction for Jan' }), { params: Promise.resolve({ id: runId }) })).status).toBe(200)

      // Fix attendance (mark Jan 7 as ABSENT / LOP for emp1 => BASIC 18000 / 30 = 600.00 reduction)
      await db.attendance.update({
        where: { employeeId_companyId_date: { employeeId: emp1Id, companyId: compAId, date: new Date('2026-01-07T00:00:00.000Z') } },
        data: { status: 'ABSENT', isLop: true },
      })

      // Scenario 14: Stale DRAFT cannot bypass approval controls (LOCKED returns 409)
      expect((await payrollPATCH(req(`/api/payroll?runId=${runId}`, 'PATCH', { status: PAYROLL_STATUS.LOCKED }))).status).toBe(409)

      // Recalculate DRAFT
      const r1 = await recalcPOST(req(`/api/payroll/${runId}/recalculate`, 'POST'), { params: Promise.resolve({ id: runId }) })
      expect(r1.status).toBe(200)
      const r1Json = (await r1.json()) as {
        data: { totalGross: string; totalDeductions: string; totalStatutory: string; totalNet: string; claimedAdjustmentsCount: number }
      }
      // emp1: 30000 - 600 + 2000.25 = 31400.25 gross, 500.10 ded, 30900.15 net
      // emp2: 30000.00 gross, 0.00 ded, 30000.00 net
      expect(r1Json.data.totalGross).toBe('61400.25')
      expect(r1Json.data.totalDeductions).toBe('500.10')
      expect(r1Json.data.totalStatutory).toBe('0.00')
      expect(r1Json.data.totalNet).toBe('60900.15')
      expect(r1Json.data.claimedAdjustmentsCount).toBe(2)

      // Scenario 9 (idempotency): repeated recalculation produces bit-for-bit identical totals and 0 new claims
      const r2 = await recalcPOST(req(`/api/payroll/${runId}/recalculate`, 'POST'), { params: Promise.resolve({ id: runId }) })
      expect(r2.status).toBe(200)
      const r2Json = (await r2.json()) as {
        data: { totalGross: string; totalDeductions: string; totalStatutory: string; totalNet: string; claimedAdjustmentsCount: number }
      }
      expect(r2Json.data.totalGross).toBe('61400.25')
      expect(r2Json.data.totalDeductions).toBe('500.10')
      expect(r2Json.data.totalNet).toBe('60900.15')
      expect(r2Json.data.claimedAdjustmentsCount).toBe(0)

      // Adjustments applied exactly once
      const [aRow, dRow] = await Promise.all([
        db.payrollAdjustment.findUniqueOrThrow({ where: { id: add.id } }),
        db.payrollAdjustment.findUniqueOrThrow({ where: { id: ded.id } }),
      ])
      expect(aRow.status).toBe('APPLIED')
      expect(aRow.appliedRunId).toBe(runId)
      expect(dRow.status).toBe('APPLIED')
      expect(dRow.appliedRunId).toBe(runId)

      // Scenario 13: Payslip reconciliation via loadPayslipRecord + mapPayslipData
      const line1Row = await db.payrollLine.findUniqueOrThrow({
        where: { runId_employeeId: { runId, employeeId: emp1Id } },
        select: { id: true },
      })
      const loadedRecord = await loadPayslipRecord(line1Row.id)
      expect(loadedRecord).not.toBeNull()
      const slip = mapPayslipData(loadedRecord)
      expect(slip.gross).toBe(31400.25)
      expect(slip.totalDeductions).toBe(500.1)
      expect(slip.netPay).toBe(30900.15)
      expect(slip.items.some((e) => e.category === 'ADJUSTMENT' && e.type === 'EARNING' && e.amount === 2000.25)).toBe(true)
      expect(slip.items.some((d) => d.category === 'ADJUSTMENT' && d.type === 'DEDUCTION' && d.amount === 500.1)).toBe(true)

      // Audit log recorded with companyId
      const recalcAudit = await db.auditLog.findFirst({
        where: { entity: 'PayrollRun', entityId: runId, action: AUDIT_ACTIONS.PAYROLL_RECALCULATE },
      })
      expect(recalcAudit?.companyId).toBe(compAId)

      // Now DRAFT -> LOCKED succeeds (200)
      expect((await payrollPATCH(req(`/api/payroll?runId=${runId}`, 'PATCH', { status: PAYROLL_STATUS.LOCKED }))).status).toBe(200)
      // Recalculate rejected while LOCKED (409)
      expect((await recalcPOST(req(`/api/payroll/${runId}/recalculate`, 'POST'), { params: Promise.resolve({ id: runId }) })).status).toBe(409)
    } finally {
      await cleanupPeriod(1, 2026, runId ? [runId] : [])
    }
  })

  it('covers scenarios 6–8, 12 & F&F exclusion: preserves manual override, isolates shared employee & cross-company, denies unauthorized roles, enforces PAID immutability', async () => {
    currentAuthUser = { id: saUserId, role: ROLES.SUPER_ADMIN, employeeId: null }
    await seedMonthAttendance(emp1Id, compAId, 2026, 2)
    await seedMonthAttendance(emp2Id, compAId, 2026, 2)
    await seedMonthAttendance(emp2Id, compBId, 2026, 2)
    let runAId = ''
    let runBId = ''
    try {
      const genA = await payrollPOST(req('/api/payroll', 'POST', { companyId: compAId, month: 2, year: 2026 }))
      const genB = await payrollPOST(req('/api/payroll', 'POST', { companyId: compBId, month: 2, year: 2026 }))
      expect(genA.status).toBe(200)
      expect(genB.status).toBe(200)
      runAId = ((await genA.json()) as { data: { id: string } }).data.id
      runBId = ((await genB.json()) as { data: { id: string } }).data.id

      // Mark Company B run PAID via full lifecycle (using separate compB-only period check on Mar/Feb:
      // simulate shared emp2's legacy row already PAID by Co B, and also verify PAID runB blocks recalculate with 409)
      await db.payroll.update({
        where: { employeeId_month_year: { employeeId: emp2Id, month: 2, year: 2026 } },
        data: { status: PAYROLL_STATUS.PAID },
      })
      await db.payrollRun.update({
        where: { id: runBId },
        data: { status: PAYROLL_STATUS.PAID, paidAt: new Date(), paidByUserId: sa2UserId },
      })
      currentAuthUser = { id: sa2UserId, role: ROLES.SUPER_ADMIN, employeeId: null }

      // Scenario 12: PAID run cannot be recalculated (409)
      expect((await recalcPOST(req(`/api/payroll/${runBId}/recalculate`, 'POST'), { params: Promise.resolve({ id: runBId }) })).status).toBe(409)

      // Scenario 6: Manual override on emp1 in Company A
      currentAuthUser = { id: saUserId, role: ROLES.SUPER_ADMIN, employeeId: null }
      await db.payrollLine.update({
        where: { runId_employeeId: { runId: runAId, employeeId: emp1Id } },
        data: {
          isManual: true,
          gross: new Prisma.Decimal('40000.00'),
          deductions: new Prisma.Decimal('2500.00'),
          net: new Prisma.Decimal('37500.00'),
          componentBreakdown: JSON.stringify({
            isManual: true,
            manualBasic: '25000.00',
            manualAllowances: '15000.00',
            manualDeductions: '2500.00',
            manualNet: '37500.00',
          }),
        },
      })
      const manualPendingAdj = await db.payrollAdjustment.create({
        data: { companyId: compAId, employeeId: emp1Id, type: 'ADDITION', amount: new Prisma.Decimal('500.00'), reason: 'Should not claim into manual line', status: 'PENDING', targetMonth: 2, targetYear: 2026 },
      })

      // Scenario 8: Unauthorized roles denied (403) with zero mutations
      currentAuthUser = { id: hrUserId, role: ROLES.HR, employeeId: null }
      expect((await recalcPOST(req(`/api/payroll/${runAId}/recalculate`, 'POST'), { params: Promise.resolve({ id: runAId }) })).status).toBe(403)
      currentAuthUser = { id: emp1UserId, role: ROLES.EMPLOYEE, employeeId: emp1Id }
      expect((await recalcPOST(req(`/api/payroll/${runAId}/recalculate`, 'POST'), { params: Promise.resolve({ id: runAId }) })).status).toBe(403)
      currentAuthUser = { id: caBUserId, role: ROLES.COMPANY_ADMIN, employeeId: null }
      expect((await recalcPOST(req(`/api/payroll/${runAId}/recalculate`, 'POST'), { params: Promise.resolve({ id: runAId }) })).status).toBe(403)

      // In-scope COMPANY_ADMIN recalculates Company A
      currentAuthUser = { id: caAUserId, role: ROLES.COMPANY_ADMIN, employeeId: null }
      const recalcRes = await recalcPOST(req(`/api/payroll/${runAId}/recalculate`, 'POST'), { params: Promise.resolve({ id: runAId }) })
      expect(recalcRes.status).toBe(200)
      const recalcJson = (await recalcRes.json()) as { data: { totalNet: string; manualLinesPreserved: number } }
      expect(recalcJson.data.manualLinesPreserved).toBe(1)
      expect(recalcJson.data.totalNet).toBe('67500.00') // 37500 manual + 30000 emp2

      // Manual pending adj untouched (remains PENDING)
      expect((await db.payrollAdjustment.findUniqueOrThrow({ where: { id: manualPendingAdj.id } })).status).toBe('PENDING')

      // Shared employee's Company B PAID run and PAID legacy Payroll row untouched
      const runB = await db.payrollRun.findUniqueOrThrow({ where: { id: runBId } })
      expect(runB.status).toBe(PAYROLL_STATUS.PAID)
      expect(runB.totalNet.toFixed(2)).toBe('30000.00')
      const emp2Legacy = await db.payroll.findUniqueOrThrow({
        where: { employeeId_month_year: { employeeId: emp2Id, month: 2, year: 2026 } },
      })
      expect(emp2Legacy.status).toBe(PAYROLL_STATUS.PAID)

      // F&F exclusion: create APPROVED F&F for emp2 in Company A covering Feb 2026 + an APPLIED adj -> recalc removes line & releases adj!
      const emp2Adj = await db.payrollAdjustment.create({
        data: { companyId: compAId, employeeId: emp2Id, type: 'ADDITION', amount: new Prisma.Decimal('750.00'), reason: 'To release on F&F removal', status: 'APPLIED', appliedRunId: runAId, targetMonth: 2, targetYear: 2026 },
      })
      await db.fullAndFinalCase.create({
        data: {
          companyId: compAId,
          employeeId: emp2Id,
          exitDate: new Date('2026-02-20T00:00:00.000Z'),
          status: FULL_AND_FINAL_STATUS.APPROVED,
          salaryMonth: 2,
          salaryYear: 2026,
          finalSalaryIncluded: true,
          finalGross: new Prisma.Decimal('20000.00'),
          finalNet: new Prisma.Decimal('20000.00'),
          createdById: saUserId,
          preparedById: saUserId,
          approvedById: sa2UserId,
        },
      })

      const recalcAfterFnf = await recalcPOST(req(`/api/payroll/${runAId}/recalculate`, 'POST'), { params: Promise.resolve({ id: runAId }) })
      expect(recalcAfterFnf.status).toBe(200)
      const fnfJson = (await recalcAfterFnf.json()) as { data: { removedCount: number; releasedAdjustmentsCount: number; totalNet: string } }
      expect(fnfJson.data.removedCount).toBe(1)
      expect(fnfJson.data.releasedAdjustmentsCount).toBe(1)
      expect(fnfJson.data.totalNet).toBe('37500.00')
      expect((await db.payrollAdjustment.findUniqueOrThrow({ where: { id: emp2Adj.id } })).status).toBe('PENDING')
    } finally {
      await cleanupPeriod(2, 2026, [runAId, runBId].filter(Boolean))
    }
  })

  it('covers scenarios 9–11: concurrent recalc, recalc vs lock/revert serialization, and complete transaction rollback on failure', async () => {
    currentAuthUser = { id: saUserId, role: ROLES.SUPER_ADMIN, employeeId: null }
    await seedMonthAttendance(emp1Id, compAId, 2026, 3)
    await seedMonthAttendance(emp2Id, compAId, 2026, 3)
    let runId = ''
    try {
      const genRes = await payrollPOST(req('/api/payroll', 'POST', { companyId: compAId, month: 3, year: 2026 }))
      expect(genRes.status).toBe(200)
      runId = ((await genRes.json()) as { data: { id: string } }).data.id

      const pendingAdj = await db.payrollAdjustment.create({
        data: { companyId: compAId, employeeId: emp1Id, type: 'ADDITION', amount: new Prisma.Decimal('1200.00'), reason: 'Concurrent bonus', status: 'PENDING', targetMonth: 3, targetYear: 2026 },
      })

      // Scenario 9: concurrent recalculations
      const [c1, c2] = await Promise.all([
        recalcPOST(req(`/api/payroll/${runId}/recalculate`, 'POST'), { params: Promise.resolve({ id: runId }) }),
        recalcPOST(req(`/api/payroll/${runId}/recalculate`, 'POST'), { params: Promise.resolve({ id: runId }) }),
      ])
      expect(c1.status).toBe(200)
      expect(c2.status).toBe(200)
      const linesAfterConc = await db.payrollLine.findMany({ where: { runId } })
      expect(linesAfterConc).toHaveLength(2)
      const runAfterConc = await db.payrollRun.findUniqueOrThrow({ where: { id: runId } })
      expect(runAfterConc.totalNet.toFixed(2)).toBe('61200.00')
      expect((await db.payrollAdjustment.findUniqueOrThrow({ where: { id: pendingAdj.id } })).status).toBe('APPLIED')

      // Scenario 10: simultaneous recalculate vs LOCKED
      const [rl1, rl2] = await Promise.all([
        recalcPOST(req(`/api/payroll/${runId}/recalculate`, 'POST'), { params: Promise.resolve({ id: runId }) }),
        payrollPATCH(req(`/api/payroll?runId=${runId}`, 'PATCH', { status: PAYROLL_STATUS.LOCKED })),
      ])
      expect([200, 409]).toContain(rl1.status)
      expect([200, 409]).toContain(rl2.status)
      expect(rl2.status).toBe(200)

      // Scenario 10b: simultaneous recalculate vs revert (starting from LOCKED)
      const [rr1, rr2] = await Promise.all([
        recalcPOST(req(`/api/payroll/${runId}/recalculate`, 'POST'), { params: Promise.resolve({ id: runId }) }),
        revertPOST(req(`/api/payroll/${runId}/revert`, 'POST', { reason: 'Concurrent revert race test' }), { params: Promise.resolve({ id: runId }) }),
      ])
      expect([200, 409]).toContain(rr1.status)
      expect(rr2.status).toBe(200)
      const runAfterRace = await db.payrollRun.findUniqueOrThrow({ where: { id: runId } })
      expect(runAfterRace.status).toBe(PAYROLL_STATUS.DRAFT)
      const lineSum = await db.payrollLine.aggregate({ where: { runId }, _sum: { net: true } })
      expect(runAfterRace.totalNet.equals(lineSum._sum.net ?? new Prisma.Decimal('0.00'))).toBe(true)

      // Scenario 11: transaction failure (negative net adjustment) rolls back completely
      const beforeRun = await db.payrollRun.findUniqueOrThrow({ where: { id: runId } })
      await db.payrollAdjustment.create({
        data: { companyId: compAId, employeeId: emp1Id, type: 'DEDUCTION', amount: new Prisma.Decimal('999999.00'), reason: 'Excessive deduction triggers rollback', status: 'PENDING', targetMonth: 3, targetYear: 2026 },
      })
      const failRes = await recalcPOST(req(`/api/payroll/${runId}/recalculate`, 'POST'), { params: Promise.resolve({ id: runId }) })
      expect(failRes.status).toBe(400)
      const afterFailRun = await db.payrollRun.findUniqueOrThrow({ where: { id: runId } })
      expect(afterFailRun.totalGross.equals(beforeRun.totalGross)).toBe(true)
      expect(afterFailRun.totalDeductions.equals(beforeRun.totalDeductions)).toBe(true)
      expect(afterFailRun.totalNet.equals(beforeRun.totalNet)).toBe(true)
    } finally {
      await cleanupPeriod(3, 2026, runId ? [runId] : [])
    }
  })
})
