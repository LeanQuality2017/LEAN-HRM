import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest'

const testUrl = process.env.TEST_DATABASE_URL?.trim()
if (!testUrl) {
  throw new Error('TEST_DATABASE_URL environment variable is required for integration tests')
}
process.env.DATABASE_URL = testUrl

let currentSession: { user: { id: string } } | null = null
let payrollGate = true
let instituteGate = true

vi.mock('next-auth', () => ({
  getServerSession: vi.fn(async () => currentSession),
}))

vi.mock('@/lib/feature-gates', () => ({
  isPayrollEnabled: vi.fn(() => payrollGate),
  isInstituteEnabled: vi.fn(() => instituteGate),
}))

import { db } from '@/lib/db'
import { hashPassword } from '@/lib/password'
import { ROLES } from '@/lib/constants'
import { loadOwnerDashboardData } from '@/lib/dashboard/owner-queries'
import { GET as ownerFinancialsGET } from '@/app/api/dashboard/owner-financials/route'
import { startOfZonedDay, toZonedParts } from '@/lib/shared/timezone'

describe('SA-04 Super Admin Owner Dashboard & Business Analytics (unihr_test)', () => {
  const suffix = `sa04_${Date.now().toString().slice(-6)}`
  const normCompId = `${suffix}_norm`
  const instCompId = `${suffix}_inst`

  const saUserId = `${suffix}_sa`
  const saEmpId = `${suffix}_sa_emp` // legacy linked owner must still be excluded!
  const caUserId = `${suffix}_ca`
  const hrUserId = `${suffix}_hr`
  const emp1UserId = `${suffix}_e1_u`
  const emp1Id = `${suffix}_e1` // shared across both companies!
  const emp2UserId = `${suffix}_e2_u`
  const emp2Id = `${suffix}_e2` // only in normComp
  const leaveTypeId = `${suffix}_lt`
  const courseId = `${suffix}_course`
  const studentId = `${suffix}_student`
  const feeAccountId = `${suffix}_fee_acct`
  const feePaymentId = `${suffix}_fee_pay`
  const payrollNormId = `${suffix}_pr_norm`
  const payrollInstId = `${suffix}_pr_inst`

  const now = new Date()
  const istParts = toZonedParts(now.toISOString(), 'Asia/Kolkata')
  const istToday = startOfZonedDay(now, 'Asia/Kolkata')

  const SECRET_PAYROLL_GROSS_NORM = '123456.78'
  const SECRET_PAYROLL_GROSS_INST = '76543.22'
  const SECRET_FEE_PAYMENT = '25000.00'

  beforeAll(async () => {
    const rows = (await db.$queryRawUnsafe(
      'SELECT current_database() AS db, current_user AS usr'
    )) as Array<{ db: string; usr: string }>
    expect(rows[0].db).toBe('unihr_test')
    expect(rows[0].usr).toBe('unihr_tester')

    const hashed = hashPassword('Sa04StrongPassword!')

    await db.company.createMany({
      data: [
        { id: normCompId, name: `SA04 Normal ${suffix}`, code: `N4_${suffix.slice(-4)}`, type: 'NORMAL', isActive: true, timezone: 'Asia/Kolkata' },
        { id: instCompId, name: `SA04 Institute ${suffix}`, code: `I4_${suffix.slice(-4)}`, type: 'INSTITUTE', isActive: true, timezone: 'Asia/Kolkata' },
      ],
    })

    await db.user.createMany({
      data: [
        { id: saUserId, email: `sa_${suffix}@sa04.test`, name: 'SA04 Owner', role: ROLES.SUPER_ADMIN, passwordHash: hashed, isActive: true },
        { id: caUserId, email: `ca_${suffix}@sa04.test`, name: 'SA04 CA', role: ROLES.COMPANY_ADMIN, passwordHash: hashed, isActive: true },
        { id: hrUserId, email: `hr_${suffix}@sa04.test`, name: 'SA04 HR', role: ROLES.HR, passwordHash: hashed, isActive: true },
        { id: emp1UserId, email: `e1_${suffix}@sa04.test`, name: 'SA04 Shared Staff', role: ROLES.EMPLOYEE, passwordHash: hashed, isActive: true },
        { id: emp2UserId, email: `e2_${suffix}@sa04.test`, name: 'SA04 Normal Staff', role: ROLES.EMPLOYEE, passwordHash: hashed, isActive: true },
      ],
    })

    await db.userCompanyScope.createMany({
      data: [
        { userId: caUserId, companyId: normCompId },
        { userId: hrUserId, companyId: normCompId },
      ],
    })

    await db.employee.createMany({
      data: [
        { id: saEmpId, userId: saUserId, employeeCode: `S4O-${suffix.slice(-4)}`, joinedAt: now, status: 'ACTIVE', baseSalary: '250000.00' },
        { id: emp1Id, userId: emp1UserId, employeeCode: `S4S-${suffix.slice(-4)}`, joinedAt: now, status: 'ACTIVE', baseSalary: '60000.00' },
        { id: emp2Id, userId: emp2UserId, employeeCode: `S4N-${suffix.slice(-4)}`, joinedAt: new Date('2025-01-15'), status: 'ACTIVE', baseSalary: '40000.00' },
      ],
    })

    await db.employeeCompanyAssignment.createMany({
      data: [
        { employeeId: saEmpId, companyId: normCompId, isPrimary: true, isActive: true },
        { employeeId: emp1Id, companyId: normCompId, isPrimary: true, isActive: true },
        { employeeId: emp1Id, companyId: instCompId, isPrimary: false, isActive: true }, // shared!
        { employeeId: emp2Id, companyId: normCompId, isPrimary: true, isActive: true },
      ],
    })

    await db.attendance.createMany({
      data: [
        { employeeId: saEmpId, companyId: normCompId, date: istToday, status: 'PRESENT', checkIn: now }, // owner must be excluded
        { employeeId: emp1Id, companyId: normCompId, date: istToday, status: 'PRESENT', checkIn: now },
        { employeeId: emp2Id, companyId: normCompId, date: istToday, status: 'ABSENT', checkIn: null },
      ],
    })

    await db.leaveType.create({
      data: { id: leaveTypeId, companyId: normCompId, name: 'SA04 Leave', daysPerYear: 12, isActive: true, isUnpaid: false },
    })
    await db.leaveRequest.create({
      data: {
        employeeId: emp2Id,
        leaveTypeId,
        startDate: new Date(istToday.getTime() + 5 * 86_400_000),
        endDate: new Date(istToday.getTime() + 6 * 86_400_000),
        reason: 'Pending owner review',
        status: 'PENDING',
      },
    })

    await db.payrollRun.createMany({
      data: [
        {
          id: payrollNormId,
          companyId: normCompId,
          month: istParts.month,
          year: istParts.year,
          status: 'PROCESSED',
          totalGross: SECRET_PAYROLL_GROSS_NORM,
          totalNet: '110000.00',
          totalDeductions: '13456.78',
          totalStatutory: '0.00',
        },
        {
          id: payrollInstId,
          companyId: instCompId,
          month: istParts.month,
          year: istParts.year,
          status: 'DRAFT',
          totalGross: SECRET_PAYROLL_GROSS_INST,
          totalNet: '70000.00',
          totalDeductions: '6543.22',
          totalStatutory: '0.00',
        },
      ],
    })

    await db.course.create({
      data: { id: courseId, companyId: instCompId, name: `SA04 Course ${suffix}`, code: `C4_${suffix.slice(-4)}`, fee: '40000.00', durationWeeks: 8 },
    })
    await db.student.create({
      data: {
        id: studentId,
        companyId: instCompId,
        code: `ST4-${suffix.slice(-4)}`,
        name: 'SA04 Student',
        status: 'ENROLLED',
        registrationDate: istToday,
      },
    })
    await db.studentFeeAccount.create({
      data: {
        id: feeAccountId,
        companyId: instCompId,
        studentId,
        courseId,
        baseFee: '40000.00',
        taxableAmount: '40000.00',
        netAgreedFee: '40000.00',
        status: 'ACTIVE',
      },
    })
    await db.feePayment.create({
      data: {
        id: feePaymentId,
        companyId: instCompId,
        studentId,
        courseId,
        feeAccountId,
        kind: 'PAYMENT',
        status: 'CONFIRMED',
        amount: SECRET_FEE_PAYMENT,
        method: 'UPI',
        invoiceNo: `INV-SA04-${suffix}`,
        paidAt: now,
      },
    })
  })

  afterAll(async () => {
    await db.feePayment.deleteMany({ where: { id: feePaymentId } })
    await db.studentFeeAccount.deleteMany({ where: { id: feeAccountId } })
    await db.student.deleteMany({ where: { id: studentId } })
    await db.course.deleteMany({ where: { id: courseId } })
    await db.payrollRun.deleteMany({ where: { id: { in: [payrollNormId, payrollInstId] } } })
    await db.leaveRequest.deleteMany({ where: { employeeId: { in: [emp1Id, emp2Id] } } })
    await db.leaveType.deleteMany({ where: { id: leaveTypeId } })
    await db.attendance.deleteMany({ where: { companyId: { in: [normCompId, instCompId] } } })
    await db.employeeCompanyAssignment.deleteMany({ where: { companyId: { in: [normCompId, instCompId] } } })
    await db.employee.deleteMany({ where: { id: { in: [saEmpId, emp1Id, emp2Id] } } })
    await db.userCompanyScope.deleteMany({ where: { companyId: { in: [normCompId, instCompId] } } })
    await db.user.deleteMany({ where: { id: { in: [saUserId, caUserId, hrUserId, emp1UserId, emp2UserId] } } })
    await db.company.deleteMany({ where: { id: { in: [normCompId, instCompId] } } })
  })

  it('excludes owners, deduplicates shared employees, and never leaks raw monetary amounts in initial payload', async () => {
    payrollGate = true
    instituteGate = true

    const data = await loadOwnerDashboardData(
      { userId: saUserId, employeeId: saEmpId, role: ROLES.SUPER_ADMIN, name: 'SA04 Owner' },
      null
    )

    // Assert zero raw sensitive figures exist anywhere in the initial SSR payload
    const serialized = JSON.stringify(data)
    expect(serialized).not.toContain(SECRET_PAYROLL_GROSS_NORM)
    expect(serialized).not.toContain(SECRET_PAYROLL_GROSS_INST)
    expect(serialized).not.toContain(SECRET_FEE_PAYMENT)
    expect(serialized).not.toContain('250000')

    const normRow = data.companyComparison.find((c) => c.id === normCompId)
    const instRow = data.companyComparison.find((c) => c.id === instCompId)
    expect(normRow?.activeEmployees).toBe(2) // emp1 + emp2 (owner saEmpId excluded!)
    expect(normRow?.presentToday).toBe(1) // only emp1 (owner excluded!)
    expect(normRow?.absentToday).toBe(1) // emp2
    expect(instRow?.activeEmployees).toBe(1) // emp1 shared
    expect(data.hasSharedEmployees).toBe(true)

    // Institute overview visible in consolidated All Companies view
    expect(data.hasInstituteScope).toBe(true)
    expect(data.instituteOverview?.companyId).toBe(instCompId)
    expect(data.instituteOverview?.activeStudents).toBeGreaterThanOrEqual(1)
  })

  it('scopes company filter strictly and hides institute overview on non-institute companies', async () => {
    payrollGate = true
    instituteGate = true

    const normOnly = await loadOwnerDashboardData(
      { userId: saUserId, employeeId: null, role: ROLES.SUPER_ADMIN, name: 'SA04 Owner' },
      normCompId
    )
    expect(normOnly.selectedCompany?.id).toBe(normCompId)
    expect(normOnly.kpis.activeEmployees).toBe(2)
    expect(normOnly.hasInstituteScope).toBe(false)
    expect(normOnly.instituteOverview).toBeNull()

    const instOnly = await loadOwnerDashboardData(
      { userId: saUserId, employeeId: null, role: ROLES.SUPER_ADMIN, name: 'SA04 Owner' },
      instCompId
    )
    expect(instOnly.selectedCompany?.id).toBe(instCompId)
    expect(instOnly.kpis.activeEmployees).toBe(1)
    expect(instOnly.hasInstituteScope).toBe(true)
    expect(instOnly.instituteOverview?.companyId).toBe(instCompId)
  })

  it('enforces SUPER_ADMIN-only auth and returns exact Decimal totals on reveal endpoint', async () => {
    payrollGate = true
    instituteGate = true

    currentSession = null
    const unauth = await ownerFinancialsGET(new Request('http://localhost/api/dashboard/owner-financials'))
    expect(unauth.status).toBe(401)

    for (const actorId of [caUserId, hrUserId, emp1UserId]) {
      currentSession = { user: { id: actorId } }
      const denied = await ownerFinancialsGET(new Request('http://localhost/api/dashboard/owner-financials'))
      expect(denied.status).toBe(403)
    }

    currentSession = { user: { id: saUserId } }
    const normRes = await ownerFinancialsGET(
      new Request(`http://localhost/api/dashboard/owner-financials?companyId=${normCompId}`)
    )
    expect(normRes.status).toBe(200)
    expect(normRes.headers.get('Cache-Control')).toContain('no-store')
    const normJson = await normRes.json()
    expect(normJson.ok).toBe(true)
    expect(normJson.data.payroll.monthlyGross).toBe(SECRET_PAYROLL_GROSS_NORM)
    expect(normJson.data.institute).toBeNull()

    const instRes = await ownerFinancialsGET(
      new Request(`http://localhost/api/dashboard/owner-financials?companyId=${instCompId}`)
    )
    expect(instRes.status).toBe(200)
    const instJson = await instRes.json()
    expect(instJson.data.payroll.monthlyGross).toBe(SECRET_PAYROLL_GROSS_INST)
    expect(instJson.data.institute.feeCollectionsThisMonth).toBe(SECRET_FEE_PAYMENT)
    expect(instJson.data.institute.outstandingFees).toBe('15000.00')
  })

  it('respects disabled payroll and institute feature gates', async () => {
    payrollGate = false
    instituteGate = false

    const data = await loadOwnerDashboardData(
      { userId: saUserId, employeeId: null, role: ROLES.SUPER_ADMIN, name: 'SA04 Owner' },
      null
    )
    expect(data.payrollEnabled).toBe(false)
    expect(data.instituteEnabled).toBe(false)
    expect(data.hasInstituteScope).toBe(false)
    expect(data.instituteOverview).toBeNull()
    expect(data.pendingActions.some((p) => p.category === 'salary' || p.category === 'settlement')).toBe(false)

    currentSession = { user: { id: saUserId } }
    const res = await ownerFinancialsGET(
      new Request(`http://localhost/api/dashboard/owner-financials?companyId=${instCompId}`)
    )
    const json = await res.json()
    expect(json.data.payroll).toBeNull()
    expect(json.data.institute).toBeNull()
  })
})
