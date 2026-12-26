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
import {
  isOwnerRole,
  isEmployeeSubjectRole,
  EXCLUDE_OWNER_EMPLOYEE_WHERE,
} from '@/lib/employees/owner-eligibility'
import { getVisibleNavItems } from '@/lib/nav'
import { buildEmployeeDirectoryWhere } from '@/lib/employees/directory'
import { resolveSalaryZoneContext } from '@/lib/payroll/salary-zone'
import { createTrainingRecord } from '@/lib/training/service'
import { createAnnouncement } from '@/lib/announcements/service'
import { GET as lateMarksGET } from '@/app/api/attendance/late-marks/route'
import { POST as regularisationPOST } from '@/app/api/attendance/regularisation/route'
import { POST as leavesPOST } from '@/app/api/leaves/route'
import { GET as leaveBalanceGET } from '@/app/api/leaves/balance/route'
import { POST as encashmentPOST } from '@/app/api/leave/encashment/route'
import { PATCH as employeesPATCH } from '@/app/api/employees/route'
import { POST as reviewsPOST } from '@/app/api/reviews/route'
import { POST as workReportsPOST } from '@/app/api/work-reports/route'

describe('SA-03 Super Admin Owner Personal Employment Exclusions (unihr_test)', () => {
  const suffix = `sa03_${Date.now().toString().slice(-6)}`
  const compId = `${suffix}_c`

  const indepOwnerId = `${suffix}_indep_sa`
  const legacyOwnerId = `${suffix}_legacy_sa`
  const legacyOwnerEmpId = `${suffix}_legacy_emp`
  const empUserId = `${suffix}_emp_u`
  const empId = `${suffix}_emp`
  const leaveTypeId = `${suffix}_lt`
  const password = 'Sa03StrongPassword!'

  beforeAll(async () => {
    const rows = (await db.$queryRawUnsafe(
      'SELECT current_database() AS db, current_user AS usr'
    )) as Array<{ db: string; usr: string }>
    expect(rows[0].db).toBe('unihr_test')
    expect(rows[0].usr).toBe('unihr_tester')

    const hashed = hashPassword(password)
    await db.company.create({
      data: { id: compId, name: `SA03 Co ${suffix}`, code: `S3_${suffix.slice(-4)}`, type: 'NORMAL', isActive: true },
    })
    await db.user.createMany({
      data: [
        { id: indepOwnerId, email: `indep_${suffix}@sa03.test`, name: 'Indep Owner', role: ROLES.SUPER_ADMIN, passwordHash: hashed, isActive: true },
        { id: legacyOwnerId, email: `legacy_${suffix}@sa03.test`, name: 'Legacy Owner', role: ROLES.SUPER_ADMIN, passwordHash: hashed, isActive: true },
        { id: empUserId, email: `emp_${suffix}@sa03.test`, name: 'Regular Staff', role: ROLES.EMPLOYEE, passwordHash: hashed, isActive: true },
      ],
    })
    await db.employee.createMany({
      data: [
        { id: legacyOwnerEmpId, userId: legacyOwnerId, employeeCode: `S3L-${suffix.slice(-5)}`, joinedAt: new Date('2024-01-01'), status: 'ACTIVE', baseSalary: 200000 },
        { id: empId, userId: empUserId, employeeCode: `S3E-${suffix.slice(-5)}`, joinedAt: new Date('2024-01-01'), status: 'ACTIVE', baseSalary: 50000 },
      ],
    })
    await db.employeeCompanyAssignment.createMany({
      data: [
        { employeeId: legacyOwnerEmpId, companyId: compId, isPrimary: true, isActive: true },
        { employeeId: empId, companyId: compId, isPrimary: true, isActive: true },
      ],
    })
    await db.leaveType.create({
      data: { id: leaveTypeId, companyId: compId, name: 'SA03 CL', daysPerYear: 12, isActive: true, isUnpaid: false },
    })
  })

  afterAll(async () => {
    await db.notification.deleteMany({ where: { userId: { in: [indepOwnerId, legacyOwnerId, empUserId] } } })
    await db.announcement.deleteMany({ where: { companyId: compId } })
    await db.auditLog.deleteMany({ where: { userId: { in: [indepOwnerId, legacyOwnerId, empUserId] } } })
    await db.leaveType.deleteMany({ where: { id: leaveTypeId } })
    await db.employeeCompanyAssignment.deleteMany({ where: { companyId: compId } })
    await db.employee.deleteMany({ where: { id: { in: [legacyOwnerEmpId, empId] } } })
    await db.user.deleteMany({ where: { id: { in: [indepOwnerId, legacyOwnerId, empUserId] } } })
    await db.company.deleteMany({ where: { id: compId } })
  })

  it('exposes accurate centralized owner eligibility helpers', () => {
    expect(isOwnerRole(ROLES.SUPER_ADMIN)).toBe(true)
    expect(isOwnerRole(ROLES.COMPANY_ADMIN)).toBe(false)
    expect(isOwnerRole(ROLES.HR)).toBe(false)
    expect(isOwnerRole(ROLES.EMPLOYEE)).toBe(false)

    expect(isEmployeeSubjectRole(ROLES.SUPER_ADMIN)).toBe(false)
    expect(isEmployeeSubjectRole(ROLES.COMPANY_ADMIN)).toBe(true)
    expect(isEmployeeSubjectRole(ROLES.HR)).toBe(true)
    expect(isEmployeeSubjectRole(ROLES.EMPLOYEE)).toBe(true)
    expect(EXCLUDE_OWNER_EMPLOYEE_WHERE).toEqual({ user: { role: { not: ROLES.SUPER_ADMIN } } })
  })

  it('excludes legacy linked owner from personal attendance, leave, encashment, work report, review, training, and self-salary APIs', async () => {
    currentSession = { user: { id: legacyOwnerId } }

    const lateRes = await lateMarksGET(new Request('http://localhost/api/attendance/late-marks'))
    expect(lateRes.status).toBe(200)
    const lateJson = await lateRes.json()
    expect(lateJson.data.eligibleLateCount).toBe(0)

    const regRes = await regularisationPOST(
      new Request('http://localhost/api/attendance/regularisation', {
        method: 'POST',
        body: JSON.stringify({
          date: '2026-12-20',
          reason: 'Should be blocked for owner',
        }),
      })
    )
    expect(regRes.status).toBe(403)

    const leaveSelfRes = await leavesPOST(
      new Request('http://localhost/api/leaves', {
        method: 'POST',
        body: JSON.stringify({
          leaveTypeId,
          startDate: '2026-12-29',
          endDate: '2026-12-29',
          reason: 'Personal owner leave blocked',
        }),
      })
    )
    expect(leaveSelfRes.status).toBe(403)

    const leaveOwnerTargetRes = await leavesPOST(
      new Request('http://localhost/api/leaves', {
        method: 'POST',
        body: JSON.stringify({
          employeeId: legacyOwnerEmpId,
          leaveTypeId,
          startDate: '2026-12-29',
          endDate: '2026-12-29',
          reason: 'Targeting owner blocked',
        }),
      })
    )
    expect(leaveOwnerTargetRes.status).toBe(403)

    const balanceOwnerRes = await leaveBalanceGET(
      new Request(`http://localhost/api/leaves/balance?employeeId=${legacyOwnerEmpId}`)
    )
    expect(balanceOwnerRes.status).toBe(403)

    const encashRes = await encashmentPOST(
      new Request('http://localhost/api/leave/encashment', {
        method: 'POST',
        body: JSON.stringify({ leaveTypeId, days: 1, reason: 'Owner encashment blocked' }),
      })
    )
    expect(encashRes.status).toBe(403)

    const selfSalaryRes = await employeesPATCH(
      new Request(`http://localhost/api/employees?id=${legacyOwnerEmpId}`, {
        method: 'PATCH',
        body: JSON.stringify({ baseSalary: 999999 }),
      })
    )
    expect(selfSalaryRes.status).toBe(403)

    // Switch to indepOwnerId to verify owner-exclusion (403) separately from self-review block (400)
    currentSession = { user: { id: indepOwnerId } }
    const reviewRes = await reviewsPOST(
      new Request('http://localhost/api/reviews', {
        method: 'POST',
        body: JSON.stringify({ employeeId: legacyOwnerEmpId, period: '2026-Q4', goals: 'None' }),
      })
    )
    expect(reviewRes.status).toBe(403)
    currentSession = { user: { id: legacyOwnerId } }

    const reportRes = await workReportsPOST(
      new Request('http://localhost/api/work-reports', {
        method: 'POST',
        body: JSON.stringify({ date: '2026-12-24', tasks: 'Owner EOD', hoursWorked: 8 }),
      })
    )
    expect(reportRes.status).toBe(403)

    await expect(
      createTrainingRecord(
        { userId: legacyOwnerId, role: ROLES.SUPER_ADMIN, employeeId: legacyOwnerEmpId, name: 'Legacy Owner' },
        null,
        {
          companyId: compId,
          employeeId: legacyOwnerEmpId,
          courseName: 'Safety',
          category: 'COMPLIANCE',
          isMandatory: true,
          status: 'ASSIGNED',
        }
      )
    ).rejects.toThrow(/excluded/i)
  })

  it('excludes both independent and legacy owners from SalaryZone and employee directory', async () => {
    const indepSz = await resolveSalaryZoneContext({ userId: indepOwnerId, role: ROLES.SUPER_ADMIN })
    expect(indepSz.hasEmployeeProfile).toBe(false)

    const legacySz = await resolveSalaryZoneContext({ userId: legacyOwnerId, role: ROLES.SUPER_ADMIN })
    expect(legacySz.hasEmployeeProfile).toBe(false)

    const empSz = await resolveSalaryZoneContext({ userId: empUserId, role: ROLES.EMPLOYEE })
    expect(empSz.hasEmployeeProfile).toBe(true)

    const dirWhere = await buildEmployeeDirectoryWhere(null, {
      companyId: compId,
      status: 'ACTIVE',
      page: 1,
      pageSize: 50,
      sortBy: 'name',
      sortDir: 'asc',
    })
    const rows = await db.employee.findMany({ where: dirWhere, select: { id: true } })
    const ids = rows.map((r) => r.id)
    expect(ids).toContain(empId)
    expect(ids).not.toContain(legacyOwnerEmpId)
  })

  it('hides personal nav links for SUPER_ADMIN while keeping management nav and company announcement delivery', async () => {
    const saNav = getVisibleNavItems(ROLES.SUPER_ADMIN, {
      payroll: true,
      institute: true,
      companyMail: true,
    })
    const hrefs = saNav.map((n) => n.href).filter(Boolean)
    expect(hrefs).not.toContain('/leaves')
    expect(hrefs).not.toContain('/salary-zone')
    expect(hrefs).toContain('/leaves/approvals')
    expect(hrefs).toContain('/payroll')
    expect(hrefs).toContain('/accounts')
    expect(hrefs).toContain('/companies')
    expect(hrefs).toContain('/profile')

    await createAnnouncement(
      { userId: indepOwnerId, role: ROLES.SUPER_ADMIN, employeeId: null, name: 'Indep Owner' },
      null,
      { title: 'SA03 Notice', content: 'Company-wide test', companyId: compId }
    )
    const ownerNotif = await db.notification.findFirst({
      where: { userId: indepOwnerId, title: '📢 SA03 Notice' },
    })
    expect(ownerNotif).not.toBeNull()
  })
})
