import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest'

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
import { hashPassword } from '@/lib/password'
import { ROLES } from '@/lib/constants'
import { getCompanyPayrollReadiness } from '@/lib/payroll/readiness'
import { getUnresolvedAttendanceExceptions } from '@/lib/payroll/exceptions'
import { loadSalaryExportDataset } from '@/lib/payroll/salary-export'
import { GET as accrualGET } from '@/app/api/leave/accrual/route'
import { PATCH as userStatusPATCH } from '@/app/api/users/[id]/status/route'
import { POST as leavesPOST } from '@/app/api/leaves/route'

describe('SA-03.1 Owner Exclusion Closure (unihr_test)', () => {
  const suffix = `sa31_${Date.now().toString().slice(-6)}`
  const compId = `${suffix}_c`

  const indepOwnerId = `${suffix}_indep`
  const legacyOwnerId = `${suffix}_legacy`
  const legacyEmpId = `${suffix}_legacy_emp`
  const empUserId = `${suffix}_emp_u`
  const empId = `${suffix}_emp`
  const leaveTypeId = `${suffix}_lt`
  const shiftId = `${suffix}_sh`
  const password = 'Sa31StrongPassword!'

  beforeAll(async () => {
    const rows = (await db.$queryRawUnsafe(
      'SELECT current_database() AS db, current_user AS usr'
    )) as Array<{ db: string; usr: string }>
    expect(rows[0].db).toBe('unihr_test')
    expect(rows[0].usr).toBe('unihr_tester')

    const hashed = hashPassword(password)
    await db.company.create({
      data: {
        id: compId,
        name: `SA31 Co ${suffix}`,
        code: `S31_${suffix.slice(-4)}`,
        type: 'NORMAL',
        isActive: true,
        timezone: 'Asia/Kolkata',
      },
    })
    await db.shift.create({
      data: {
        id: shiftId,
        companyId: compId,
        name: 'General',
        startTime: '09:00',
        endTime: '18:00',
        isDefault: true,
      },
    })
    await db.companyPayRule.create({
      data: {
        companyId: compId,
        workingDaysBasis: 'FIXED_30',
        lopDeductionMode: 'BASIC',
        otMultiplier: '0.00',
        payrollCutoffDay: 31,
        regularisationWindowDays: 7,
        currency: 'INR',
        timezone: 'Asia/Kolkata',
      },
    })
    await db.user.createMany({
      data: [
        { id: indepOwnerId, email: `indep_${suffix}@sa31.test`, name: 'SA31 Indep', role: ROLES.SUPER_ADMIN, passwordHash: hashed, isActive: true },
        { id: legacyOwnerId, email: `legacy_${suffix}@sa31.test`, name: 'SA31 Legacy', role: ROLES.SUPER_ADMIN, passwordHash: hashed, isActive: true },
        { id: empUserId, email: `emp_${suffix}@sa31.test`, name: 'SA31 Staff', role: ROLES.EMPLOYEE, passwordHash: hashed, isActive: true },
      ],
    })
    await db.employee.createMany({
      data: [
        { id: legacyEmpId, userId: legacyOwnerId, employeeCode: `S31L-${suffix.slice(-4)}`, joinedAt: new Date('2025-01-01'), status: 'ACTIVE', baseSalary: 250000 },
        { id: empId, userId: empUserId, employeeCode: `S31E-${suffix.slice(-4)}`, joinedAt: new Date('2025-01-01'), status: 'ACTIVE', baseSalary: 50000 },
      ],
    })
    await db.employeeCompanyAssignment.createMany({
      data: [
        { employeeId: legacyEmpId, companyId: compId, isPrimary: true, isActive: true },
        { employeeId: empId, companyId: compId, isPrimary: true, isActive: true },
      ],
    })
    await db.leaveType.create({
      data: { id: leaveTypeId, companyId: compId, name: 'SA31 CL', daysPerYear: 12, isActive: true, isUnpaid: false },
    })
    await db.leaveBalance.createMany({
      data: [
        { employeeId: legacyEmpId, leaveTypeId, year: 2026, credited: 12, used: 0 },
        { employeeId: empId, leaveTypeId, year: 2026, credited: 12, used: 0 },
      ],
    })
  })

  afterAll(async () => {
    await db.auditLog.deleteMany({ where: { userId: { in: [indepOwnerId, legacyOwnerId, empUserId] } } })
    await db.auditLog.deleteMany({ where: { entityId: { in: [indepOwnerId, legacyOwnerId, empUserId] } } })
    await db.loginRateLimit.deleteMany({ where: { key: { contains: suffix } } })
    await db.leaveRequest.deleteMany({ where: { employeeId: { in: [legacyEmpId, empId] } } })
    await db.leaveBalance.deleteMany({ where: { leaveTypeId } })
    await db.leaveType.deleteMany({ where: { id: leaveTypeId } })
    await db.employeeCompanyAssignment.deleteMany({ where: { companyId: compId } })
    await db.employee.deleteMany({ where: { id: { in: [legacyEmpId, empId] } } })
    await db.companyPayRule.deleteMany({ where: { companyId: compId } })
    await db.shift.deleteMany({ where: { id: shiftId } })
    await db.user.deleteMany({ where: { id: { in: [indepOwnerId, legacyOwnerId, empUserId] } } })
    await db.company.deleteMany({ where: { id: compId } })
  })

  it('excludes legacy linked owner from payroll readiness aggregates and attendance exceptions', async () => {
    const readiness = await getCompanyPayrollReadiness(compId, { asOf: new Date('2026-12-15T00:00:00.000Z') })
    expect(readiness).not.toBeNull()
    expect(readiness?.salary.activeEmployees).toBe(1)

    const exceptions = await getUnresolvedAttendanceExceptions(compId, 12, 2026)
    expect(exceptions.some((e) => e.employeeId === legacyEmpId)).toBe(false)
    expect(exceptions.some((e) => e.employeeId === empId)).toBe(true)
  })

  it('rejects legacy linked owner in active/scheduled salary export selection', async () => {
    await expect(
      loadSalaryExportDataset(
        {
          mode: 'download',
          companyId: compId,
          version: 'ACTIVE',
          scope: 'selected',
          selectedEmployeeIds: [legacyEmpId],
          format: 'xlsx',
        },
        ROLES.SUPER_ADMIN
      )
    ).rejects.toThrow(/business owner accounts are excluded/i)
  })

  it('excludes legacy linked owner from GET /api/leave/accrual admin balance listing', async () => {
    currentSession = { user: { id: indepOwnerId } }
    const res = await accrualGET(
      new Request(`http://localhost/api/leave/accrual?companyId=${compId}&year=2026`)
    )
    expect(res.status).toBe(200)
    const json = await res.json()
    const ids = (json.data as Array<{ employeeId: string }>).map((r) => r.employeeId)
    expect(ids).toContain(empId)
    expect(ids).not.toContain(legacyEmpId)
  })

  it('allows SUPER_ADMIN emergency leave submission only with explicit eligible employee and reason', async () => {
    currentSession = { user: { id: indepOwnerId } }

    const noTarget = await leavesPOST(
      new Request('http://localhost/api/leaves', {
        method: 'POST',
        body: JSON.stringify({
          leaveTypeId,
          startDate: '2026-12-28',
          endDate: '2026-12-28',
          reason: 'Emergency missing target',
        }),
      })
    )
    expect(noTarget.status).toBe(403)

    const validOnBehalf = await leavesPOST(
      new Request('http://localhost/api/leaves', {
        method: 'POST',
        body: JSON.stringify({
          employeeId: empId,
          leaveTypeId,
          startDate: '2026-12-28',
          endDate: '2026-12-28',
          reason: 'Emergency family hospitalization',
        }),
      })
    )
    expect(validOnBehalf.status).toBe(201)
  })

  it('completes competing disables of different owners cleanly with zero deadlocks', async () => {
    const [resA, resB] = await Promise.all([
      (async () => {
        currentSession = { user: { id: indepOwnerId } }
        return userStatusPATCH(
          new Request(`http://localhost/api/users/${legacyOwnerId}/status`, {
            method: 'PATCH',
            body: JSON.stringify({ isActive: false, currentPassword: password }),
          }),
          { params: Promise.resolve({ id: legacyOwnerId }) }
        )
      })(),
      (async () => {
        currentSession = { user: { id: legacyOwnerId } }
        return userStatusPATCH(
          new Request(`http://localhost/api/users/${indepOwnerId}/status`, {
            method: 'PATCH',
            body: JSON.stringify({ isActive: false, currentPassword: password }),
          }),
          { params: Promise.resolve({ id: indepOwnerId }) }
        )
      })(),
    ])

    // Both must return clean HTTP responses (never 500 deadlock errors)
    for (const res of [resA, resB]) {
      expect([200, 401, 409]).toContain(res.status)
    }

    // Critical invariant (SA-03.1): at least one active Super Admin MUST survive
    const survivingSuperAdmins = await db.user.count({
      where: { role: ROLES.SUPER_ADMIN, isActive: true },
    })
    expect(survivingSuperAdmins).toBeGreaterThanOrEqual(1)

    // Restore both for clean teardown
    await db.user.updateMany({
      where: { id: { in: [indepOwnerId, legacyOwnerId] } },
      data: { isActive: true },
    })
  })
})
