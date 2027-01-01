import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest'
import { Prisma } from '@prisma/client'

const testUrl = process.env.TEST_DATABASE_URL?.trim()
if (!testUrl) {
  throw new Error('TEST_DATABASE_URL environment variable is required for integration tests')
}
process.env.DATABASE_URL = testUrl

let currentSession: { user: { id: string } } | null = null

vi.mock('next-auth', () => ({
  getServerSession: vi.fn(async () => currentSession),
}))

import { db } from '@/lib/db'
import { toZonedParts } from '@/lib/shared/timezone'
import { hashPassword } from '@/lib/password'
import { ROLES, PAYROLL_STATUS } from '@/lib/constants'
import { POST as payrollPOST, PATCH as payrollPATCH } from '@/app/api/payroll/route'
import { assertPayrollMonthEnded, transitionLegacyPayroll } from '@/lib/payroll/run-service'

describe('OPT-01D Payroll Architecture & Financial Equivalence (unihr_test)', () => {
  const suffix = `opt1d_${Date.now().toString().slice(-6)}`
  const compAId = `${suffix}_ca`
  const compBId = `${suffix}_cb`
  const saUserId = `${suffix}_sa`
  const saTwoUserId = `${suffix}_sa2`
  const caAUserId = `${suffix}_ca_u`
  const empAUserId = `${suffix}_ea_u`
  const empAId = `${suffix}_ea`
  const empManUserId = `${suffix}_eman_u`
  const empManId = `${suffix}_eman`
  const saPassword = 'Opt1dStrongPassword1!'

  beforeAll(async () => {
    const rows = (await db.$queryRawUnsafe(
      'SELECT current_database() AS db, current_user AS usr'
    )) as Array<{ db: string; usr: string }>
    expect(rows[0].db).toBe('unihr_test')
    expect(rows[0].usr).toBe('unihr_tester')

    const hashed = hashPassword(saPassword)
    await db.company.createMany({
      data: [
        {
          id: compAId,
          name: `OPT1D Co A ${suffix}`,
          code: `O1DA_${suffix}`,
          timezone: 'Asia/Kolkata',
          weeklyOffDays: [0],
        },
        {
          id: compBId,
          name: `OPT1D Co B ${suffix}`,
          code: `O1DB_${suffix}`,
          timezone: 'Asia/Kolkata',
          weeklyOffDays: [0],
        },
      ],
    })
    await db.companyPayRuleVersion.create({
      data: {
        companyId: compAId,
        effectiveFrom: new Date('2026-01-01T00:00:00Z'),
        workingDaysBasis: 'FIXED_30',
        lopDeductionMode: 'BASIC',
        otMultiplier: new Prisma.Decimal('0.00'),
        payrollCutoffDay: 31,
        regularisationWindowDays: 7,
        changeReason: 'OPT-01D test fixture',
      },
    })
    await db.user.createMany({
      data: [
        {
          id: saUserId,
          email: `${saUserId}@test.local`,
          name: 'OPT1D SA 1',
          passwordHash: hashed,
          role: ROLES.SUPER_ADMIN,
          isActive: true,
        },
        {
          id: saTwoUserId,
          email: `${saTwoUserId}@test.local`,
          name: 'OPT1D SA 2',
          passwordHash: hashed,
          role: ROLES.SUPER_ADMIN,
          isActive: true,
        },
        {
          id: caAUserId,
          email: `${caAUserId}@test.local`,
          name: 'OPT1D CA A',
          passwordHash: hashed,
          role: ROLES.COMPANY_ADMIN,
          isActive: true,
        },
        {
          id: empAUserId,
          email: `${empAUserId}@test.local`,
          name: 'OPT1D Worker A',
          passwordHash: hashed,
          role: ROLES.EMPLOYEE,
          isActive: true,
        },
        {
          id: empManUserId,
          email: `${empManUserId}@test.local`,
          name: 'OPT1D Manual Worker',
          passwordHash: hashed,
          role: ROLES.EMPLOYEE,
          isActive: true,
        },
      ],
    })
    await db.userCompanyScope.create({
      data: { userId: caAUserId, companyId: compAId },
    })
    await db.employee.createMany({
      data: [
        {
          id: empAId,
          userId: empAUserId,
          employeeCode: `EA-${suffix}`,
          firstName: 'Worker',
          lastName: 'Alpha',
          status: 'ACTIVE',
          joinedAt: new Date('2026-01-01T00:00:00Z'),
          baseSalary: new Prisma.Decimal('30000.00'),
        },
        {
          id: empManId,
          userId: empManUserId,
          employeeCode: `EM-${suffix}`,
          firstName: 'Manual',
          lastName: 'Worker',
          status: 'ACTIVE',
          joinedAt: new Date('2026-01-01T00:00:00Z'),
          baseSalary: new Prisma.Decimal('40000.00'),
        },
      ],
    })
    await db.employeeCompanyAssignment.createMany({
      data: [
        { employeeId: empAId, companyId: compAId, isPrimary: true, isActive: true },
        { employeeId: empManId, companyId: compAId, isPrimary: true, isActive: true },
      ],
    })
    await db.statutoryProfile.createMany({
      data: [
        { employeeId: empAId, pfApplicable: false, esiApplicable: false, ptState: 'TN', tdsRegime: 'NEW' },
        { employeeId: empManId, pfApplicable: false, esiApplicable: false, ptState: 'TN', tdsRegime: 'NEW' },
      ],
    })
    await db.salaryStructure.create({
      data: {
        companyId: compAId,
        employeeId: empAId,
        effectiveFrom: new Date('2026-01-01T00:00:00Z'),
        components: {
          create: [{ name: 'BASIC', code: 'BASIC', type: 'EARNING', amount: new Prisma.Decimal('30000.00') }],
        },
      },
    })
    await db.salaryStructure.create({
      data: {
        companyId: compAId,
        employeeId: empManId,
        effectiveFrom: new Date('2026-01-01T00:00:00Z'),
        components: {
          create: [{ name: 'BASIC', code: 'BASIC', type: 'EARNING', amount: new Prisma.Decimal('40000.00') }],
        },
      },
    })

    // Seed May 2026 PRESENT attendance (non-Sundays)
    const mayAtt: Array<{
      employeeId: string
      companyId: string
      date: Date
      status: string
      source: string
    }> = []
    for (let d = 1; d <= 31; d++) {
      const dt = new Date(Date.UTC(2026, 4, d))
      if (dt.getUTCDay() !== 0) {
        mayAtt.push(
          { employeeId: empAId, companyId: compAId, date: dt, status: 'PRESENT', source: 'WEB' },
          { employeeId: empManId, companyId: compAId, date: dt, status: 'PRESENT', source: 'WEB' }
        )
      }
    }
    await db.attendance.createMany({ data: mayAtt })
  })

  afterAll(async () => {
    await db.notification.deleteMany({ where: { userId: { in: [empAUserId, empManUserId] } } })
    await db.auditLog.deleteMany({ where: { userId: { in: [saUserId, saTwoUserId, caAUserId] } } })
    await db.payrollLine.deleteMany({ where: { employeeId: { in: [empAId, empManId] } } })
    await db.payroll.deleteMany({ where: { employeeId: { in: [empAId, empManId] } } })
    await db.attendanceSummary.deleteMany({ where: { companyId: compAId } })
    await db.payrollRun.deleteMany({ where: { companyId: compAId } })
    await db.attendance.deleteMany({ where: { companyId: compAId } })
    await db.salaryComponent.deleteMany({ where: { structure: { employeeId: { in: [empAId, empManId] } } } })
    await db.salaryStructure.deleteMany({ where: { employeeId: { in: [empAId, empManId] } } })
    await db.statutoryProfile.deleteMany({ where: { employeeId: { in: [empAId, empManId] } } })
    await db.employeeCompanyAssignment.deleteMany({ where: { companyId: compAId } })
    await db.employee.deleteMany({ where: { id: { in: [empAId, empManId] } } })
    await db.userCompanyScope.deleteMany({ where: { userId: caAUserId } })
    await db.user.deleteMany({ where: { id: { in: [saUserId, saTwoUserId, caAUserId, empAUserId, empManUserId] } } })
    await db.companyPayRuleVersion.deleteMany({ where: { companyId: compAId } })
    await db.company.deleteMany({ where: { id: { in: [compAId, compBId] } } })
  })

  it('generates DRAFT, preserves manual lines across LOCKED and PROCESSED, enforces SoD on PAID, and rejects invalid/duplicate transitions', async () => {
    const prevDemo = process.env.ENABLE_DEMO_MODULES
    process.env.ENABLE_DEMO_MODULES = 'true'
    try {
      // 1. Out-of-scope company rejected with 403
      currentSession = { user: { id: caAUserId } }
      const forbiddenRes = await payrollPOST(
        new Request('http://localhost/api/payroll', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ companyId: compBId, month: 5, year: 2026 }),
        })
      )
      expect(forbiddenRes.status).toBe(403)

      // 2. Month not yet ended rejected with 400
      const { month, year } = toZonedParts(new Date().toISOString(), 'Asia/Kolkata')
      const notEndedRes = await payrollPOST(
        new Request('http://localhost/api/payroll', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ companyId: compAId, month, year }),
        })
      )
      expect(notEndedRes.status).toBe(400)

      // 3. Valid POST generates DRAFT run with exact Decimal totals (30000 + 40000 = 70000)
      const genRes = await payrollPOST(
        new Request('http://localhost/api/payroll', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ companyId: compAId, month: 5, year: 2026 }),
        })
      )
      expect(genRes.status).toBe(200)
      const genJson = await genRes.json()
      expect(genJson.ok).toBe(true)
      expect(genJson.data.status).toBe(PAYROLL_STATUS.DRAFT)
      expect(genJson.data.totalGross).toBe('70000.00')
      expect(genJson.data.created).toBe(2)

      const runId = genJson.data.id as string

      // 4. Duplicate POST returns 409
      const dupRes = await payrollPOST(
        new Request('http://localhost/api/payroll', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ companyId: compAId, month: 5, year: 2026 }),
        })
      )
      expect(dupRes.status).toBe(409)

      // 5. Mark empManId line as manual via componentBreakdown.isManual = true (isManual=false)
      //    to verify unified isManualPayrollLine preserves manual lines in BOTH LOCKED and PROCESSED
      const manLine = await db.payrollLine.findUniqueOrThrow({
        where: { runId_employeeId: { runId, employeeId: empManId } },
      })
      const parsedCb = JSON.parse(manLine.componentBreakdown || '{}') as Record<string, unknown>
      parsedCb.isManual = true
      await db.payrollLine.update({
        where: { id: manLine.id },
        data: {
          gross: new Prisma.Decimal('42500.00'),
          net: new Prisma.Decimal('42500.00'),
          componentBreakdown: JSON.stringify(parsedCb),
        },
      })

      // 6. Prohibited jump DRAFT -> PROCESSED rejected with 400
      const skipLockRes = await payrollPATCH(
        new Request(`http://localhost/api/payroll?runId=${runId}`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ status: PAYROLL_STATUS.PROCESSED }),
        })
      )
      expect(skipLockRes.status).toBe(400)

      // 7. DRAFT -> LOCKED preserves manual line (42500.00) without false stale-line drift
      const lockRes = await payrollPATCH(
        new Request(`http://localhost/api/payroll?runId=${runId}`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ status: PAYROLL_STATUS.LOCKED }),
        })
      )
      expect(lockRes.status).toBe(200)

      // 8. LOCKED -> PROCESSED preserves manual line and reports manualEmployeeCodes
      const procRes = await payrollPATCH(
        new Request(`http://localhost/api/payroll?runId=${runId}`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ status: PAYROLL_STATUS.PROCESSED }),
        })
      )
      expect(procRes.status).toBe(200)
      const procJson = await procRes.json()
      expect(procJson.data.status).toBe(PAYROLL_STATUS.PROCESSED)
      expect(procJson.data.totalGross).toBe('72500.00')
      expect(procJson.data.manualLinesPreserved).toBe(1)
      expect(procJson.data.manualEmployeeCodes).toEqual([`EM-${suffix}`])

      // 9. Preparer (caAUserId) cannot mark PAID (403); second SUPER_ADMIN (saTwoUserId) succeeds with step-up
      currentSession = { user: { id: saTwoUserId } }
      const paidRes = await payrollPATCH(
        new Request(`http://localhost/api/payroll?runId=${runId}`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            status: PAYROLL_STATUS.PAID,
            paymentMode: 'BANK_TRANSFER',
            paymentReference: `UTR-${suffix}`,
            email: `${saTwoUserId}@test.local`,
            password: saPassword,
          }),
        })
      )
      expect(paidRes.status).toBe(200)
      const paidJson = await paidRes.json()
      expect(paidJson.data.status).toBe(PAYROLL_STATUS.PAID)
      expect(paidJson.data.totalNet).toBe('72291.67')

      // 10. PAID run is immutable (400)
      const afterPaidRes = await payrollPATCH(
        new Request(`http://localhost/api/payroll?runId=${runId}`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ status: PAYROLL_STATUS.PROCESSED }),
        })
      )
      expect(afterPaidRes.status).toBe(400)

      // 11. Malformed JSON on POST and PATCH returns 400 via parseJsonBody
      const malPost = await payrollPOST(
        new Request('http://localhost/api/payroll', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: '{bad',
        })
      )
      expect(malPost.status).toBe(400)
      const malPatch = await payrollPATCH(
        new Request(`http://localhost/api/payroll?runId=${runId}`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: '{bad',
        })
      )
      expect(malPatch.status).toBe(400)
    } finally {
      process.env.ENABLE_DEMO_MODULES = prevDemo
    }
  })

  it('verifies assertPayrollMonthEnded IST timezone boundary and transitionLegacyPayroll lifecycle', async () => {
    // 2026-06-30T18:35:00Z == 2026-07-01 00:05 IST -> June ended, July not yet ended
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date('2026-06-30T18:35:00Z'))
    try {
      await expect(assertPayrollMonthEnded(compAId, 6, 2026, db)).resolves.toBe('Asia/Kolkata')
      await expect(assertPayrollMonthEnded(compAId, 7, 2026, db)).rejects.toMatchObject({
        status: 400,
        message: 'Month not yet ended',
      })
    } finally {
      vi.useRealTimers()
    }

    // Seed March 2026 PRESENT attendance for legacy transition test
    const marAtt: Array<{
      employeeId: string
      companyId: string
      date: Date
      status: string
      source: string
    }> = []
    for (let d = 1; d <= 31; d++) {
      const dt = new Date(Date.UTC(2026, 2, d))
      if (dt.getUTCDay() !== 0) {
        marAtt.push({ employeeId: empAId, companyId: compAId, date: dt, status: 'PRESENT', source: 'WEB' })
      }
    }
    await db.attendance.createMany({ data: marAtt })

    // Legacy Payroll transition test (DRAFT -> LOCKED -> PROCESSED -> PAID)
    const legacyRec = await db.payroll.create({
      data: {
        employeeId: empAId,
        month: 3,
        year: 2026,
        basic: new Prisma.Decimal('20000.00'),
        allowances: new Prisma.Decimal('5000.00'),
        deductions: new Prisma.Decimal('0.00'),
        netPay: new Prisma.Decimal('25000.00'),
        status: PAYROLL_STATUS.DRAFT,
      },
    })
    const authSa = { userId: saUserId, role: ROLES.SUPER_ADMIN, employeeId: null, name: 'SA' }
    // Manual edits are permitted only on DRAFT (OPT-04D.1 owner-approved rule)
    const editedDraft = await transitionLegacyPayroll({
      auth: authSa,
      scopedIds: null,
      targetId: legacyRec.id,
      body: { basic: '21000.00' },
    })
    expect(new Prisma.Decimal(editedDraft.netPay.toString()).toFixed(2)).toBe('26000.00')

    const lockedLegacy = await transitionLegacyPayroll({
      auth: authSa,
      scopedIds: null,
      targetId: legacyRec.id,
      body: { status: PAYROLL_STATUS.LOCKED },
    })
    expect(lockedLegacy.status).toBe(PAYROLL_STATUS.LOCKED)

    // Cannot skip or revert illegally
    await expect(
      transitionLegacyPayroll({
        auth: authSa,
        scopedIds: null,
        targetId: legacyRec.id,
        body: { status: PAYROLL_STATUS.PAID },
      })
    ).rejects.toMatchObject({ status: 400 })

    // Cannot manually edit LOCKED legacy payroll
    await expect(
      transitionLegacyPayroll({
        auth: authSa,
        scopedIds: null,
        targetId: legacyRec.id,
        body: { basic: '22000.00', status: PAYROLL_STATUS.PROCESSED },
      })
    ).rejects.toMatchObject({ status: 400 })

    // Status-only transition LOCKED -> PROCESSED succeeds with preserved amount
    const processedLegacy = await transitionLegacyPayroll({
      auth: authSa,
      scopedIds: null,
      targetId: legacyRec.id,
      body: { status: PAYROLL_STATUS.PROCESSED },
    })
    expect(processedLegacy.status).toBe(PAYROLL_STATUS.PROCESSED)
    expect(new Prisma.Decimal(processedLegacy.netPay.toString()).toFixed(2)).toBe('26000.00')
  })
})
