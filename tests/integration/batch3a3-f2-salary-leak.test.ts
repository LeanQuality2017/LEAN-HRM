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
import { GET as employeesGET, PATCH as employeesPATCH } from '@/app/api/employees/route'
import { GET as attendanceGET } from '@/app/api/attendance/route'
import { GET as payrollGET } from '@/app/api/payroll/route'
import { GET as auditGET } from '@/app/api/audit/route'
import { GET as leavesGET } from '@/app/api/leaves/route'
import { GET as kpisGET } from '@/app/api/kpis/route'
import { GET as reviewsGET } from '@/app/api/reviews/route'
import { GET as notificationsGET } from '@/app/api/notifications/route'
import { isValidElement } from 'react'
import EmployeesPage from '@/app/(app)/employees/page'
import { AddEmployeeButton } from '@/app/(app)/employees/actions'
import { EmployeeDirectoryClient } from '@/app/(app)/employees/employees-directory'
import AuditPage from '@/app/(app)/audit/page'
import ProfilePage from '@/app/(app)/profile/page'
import CompanyDrillDownPage from '@/app/(app)/companies/[id]/page'

describe('Batch 3A.3 F2: Salary Read Leak Prevention Integration Tests (unihr-test-db)', () => {
  const suffix = Date.now().toString().slice(-6)
  const compAId = `f2_comp_a_${suffix}`
  const compBId = `f2_comp_b_${suffix}`

  const saUserId = `f2_sa_${suffix}`
  const adminAUserId = `f2_adma_${suffix}`
  const adminBUserId = `f2_admb_${suffix}`
  const hrAUserId = `f2_hra_${suffix}`
  const mgrAUserId = `f2_mgra_${suffix}`
  const empAUserId = `f2_empa_${suffix}`
  const empBUserId = `f2_empb_${suffix}`

  const mgrAEmpId = `f2_em_mgr_${suffix}`
  const empAEmpId = `f2_em_a_${suffix}`
  const empBEmpId = `f2_em_b_${suffix}`

  const SALARY_CANARY_A = '47251'
  const SALARY_CANARY_B = '68352'

  beforeAll(async () => {
    const rows = (await db.$queryRawUnsafe(
      'SELECT current_database() AS db, current_user AS usr'
    )) as Array<{ db: string; usr: string }>
    expect(rows[0].db).toBe('unihr_test')
    expect(rows[0].usr).toBe('unihr_tester')

    await db.company.createMany({
      data: [
        { id: compAId, name: `F2 Co A ${suffix}`, code: `F2A_${suffix}`, timezone: 'Asia/Kolkata', weeklyOffDays: [0] },
        { id: compBId, name: `F2 Co B ${suffix}`, code: `F2B_${suffix}`, timezone: 'Asia/Kolkata', weeklyOffDays: [0] },
      ],
    })

    await db.user.createMany({
      data: [
        { id: saUserId, email: `f2_sa_${suffix}@unihr.test`, name: 'F2 SA', role: 'SUPER_ADMIN', passwordHash: 'x', isActive: true },
        { id: adminAUserId, email: `f2_adma_${suffix}@unihr.test`, name: 'F2 Admin A', role: 'COMPANY_ADMIN', passwordHash: 'x', isActive: true },
        { id: adminBUserId, email: `f2_admb_${suffix}@unihr.test`, name: 'F2 Admin B', role: 'COMPANY_ADMIN', passwordHash: 'x', isActive: true },
        { id: hrAUserId, email: `f2_hra_${suffix}@unihr.test`, name: 'F2 HR A', role: 'HR', passwordHash: 'x', isActive: true },
        { id: mgrAUserId, email: `f2_mgra_${suffix}@unihr.test`, name: 'F2 Mgr A', role: 'MANAGER', passwordHash: 'x', isActive: true },
        { id: empAUserId, email: `f2_empa_${suffix}@unihr.test`, name: 'F2 Emp A', role: 'EMPLOYEE', passwordHash: 'x', isActive: true },
        { id: empBUserId, email: `f2_empb_${suffix}@unihr.test`, name: 'F2 Emp B', role: 'EMPLOYEE', passwordHash: 'x', isActive: true },
      ],
    })

    await db.userCompanyScope.createMany({
      data: [
        { userId: adminAUserId, companyId: compAId },
        { userId: adminBUserId, companyId: compBId },
        { userId: hrAUserId, companyId: compAId },
      ],
    })

    await db.employee.create({
      data: {
        id: mgrAEmpId,
        userId: mgrAUserId,
        employeeCode: `F2M_${suffix}`,
        designation: 'Manager',
        status: 'ACTIVE',
        joinedAt: new Date('2025-01-01T00:00:00.000Z'),
        baseSalary: new Prisma.Decimal('81111.00'),
        assignments: { create: { companyId: compAId, isPrimary: true } },
      },
    })

    await db.employee.create({
      data: {
        id: empAEmpId,
        userId: empAUserId,
        employeeCode: `F2EA_${suffix}`,
        designation: 'Engineer A',
        status: 'ACTIVE',
        managerId: mgrAEmpId,
        joinedAt: new Date('2025-01-01T00:00:00.000Z'),
        baseSalary: new Prisma.Decimal(`${SALARY_CANARY_A}.00`),
        assignments: { create: { companyId: compAId, isPrimary: true } },
      },
    })

    await db.employee.create({
      data: {
        id: empBEmpId,
        userId: empBUserId,
        employeeCode: `F2EB_${suffix}`,
        designation: 'Engineer B',
        status: 'ACTIVE',
        joinedAt: new Date('2025-01-01T00:00:00.000Z'),
        baseSalary: new Prisma.Decimal(`${SALARY_CANARY_B}.00`),
        assignments: { create: { companyId: compBId, isPrimary: true } },
      },
    })

    await db.attendance.create({
      data: {
        employeeId: empAEmpId,
        companyId: compAId,
        date: new Date('2026-09-10T00:00:00.000Z'),
        status: 'PRESENT',
        source: 'MANUAL',
      },
    })

    await db.payroll.create({
      data: {
        employeeId: empAEmpId,
        month: 8,
        year: 2026,
        basic: new Prisma.Decimal('28000.00'),
        allowances: new Prisma.Decimal('4000.00'),
        deductions: new Prisma.Decimal('0.00'),
        netPay: new Prisma.Decimal('32000.00'),
        status: 'PAID',
        paidAt: new Date('2026-09-01T10:00:00.000Z'),
      },
    })

    await db.auditLog.create({
      data: {
        userId: saUserId,
        action: 'PAYROLL_MANUAL_EDIT',
        entity: 'Payroll',
        entityId: empAEmpId,
        meta: JSON.stringify({ baseSalary: SALARY_CANARY_A, basic: '28000.00' }),
      },
    })
  })

  afterAll(async () => {
    await db.auditLog.deleteMany({ where: { userId: { in: [saUserId, hrAUserId, adminAUserId, adminBUserId] } } })
    await db.attendance.deleteMany({ where: { companyId: { in: [compAId, compBId] } } })
    await db.payroll.deleteMany({ where: { employeeId: { in: [empAEmpId, empBEmpId, mgrAEmpId] } } })
    await db.employeeCompanyAssignment.deleteMany({ where: { companyId: { in: [compAId, compBId] } } })
    await db.userCompanyScope.deleteMany({ where: { companyId: { in: [compAId, compBId] } } })
    await db.employee.deleteMany({ where: { id: { in: [empAEmpId, empBEmpId, mgrAEmpId] } } })
    await db.company.deleteMany({ where: { id: { in: [compAId, compBId] } } })
    await db.user.deleteMany({ where: { id: { in: [saUserId, adminAUserId, adminBUserId, hrAUserId, mgrAUserId, empAUserId, empBUserId] } } })
    await db.$disconnect()
  })

  function safeStringify(val: unknown): string {
    const seen = new WeakSet()
    return JSON.stringify(val, (_k, v) => {
      if (typeof v === 'function') return undefined
      if (typeof v === 'object' && v !== null) {
        if (seen.has(v)) return '[Circular]'
        seen.add(v)
      }
      return v
    })
  }

  function assertNoSalaryLeak(payload: unknown, canaryValue: string) {
    const serialized = safeStringify(payload)
    expect(serialized).not.toContain('baseSalary')
    expect(serialized).not.toContain('salaryStructures')
    expect(serialized).not.toContain('salaryRevisions')
    expect(serialized).not.toContain('previousBase')
    expect(serialized).not.toContain('newBase')
    expect(serialized).not.toContain('previousGross')
    expect(serialized).not.toContain('newGross')
    expect(serialized).not.toContain('grossSalary')
    expect(serialized).not.toContain('ctc')
    expect(serialized).not.toContain(canaryValue)
  }

  it('1. GET /api/employees omits baseSalary for HR and cross-company COMPANY_ADMIN, while allowing in-scope COMPANY_ADMIN and SUPER_ADMIN', async () => {
    currentAuthUser = { id: hrAUserId, role: 'HR', employeeId: null }
    const hrRes = await employeesGET(new Request('http://localhost:3001/api/employees'))
    expect(hrRes.status).toBe(200)
    const hrJson = await hrRes.json()
    expect(hrJson.data.length).toBeGreaterThan(0)
    assertNoSalaryLeak(hrJson, SALARY_CANARY_A)

    currentAuthUser = { id: adminAUserId, role: 'COMPANY_ADMIN', employeeId: null }
    const admARes = await employeesGET(new Request('http://localhost:3001/api/employees'))
    expect(admARes.status).toBe(200)
    const admAJson = await admARes.json()
    const empARow = admAJson.data.find((e: { id: string }) => e.id === empAEmpId)
    expect(empARow?.baseSalary).toBe(Number(SALARY_CANARY_A))
    expect(JSON.stringify(admAJson)).not.toContain(SALARY_CANARY_B)

    currentAuthUser = { id: saUserId, role: 'SUPER_ADMIN', employeeId: null }
    const saRes = await employeesGET(new Request(`http://localhost:3001/api/employees?q=F2EA_${suffix}`))
    expect(saRes.status).toBe(200)
    const saJson = await saRes.json()
    expect(saJson.data[0].baseSalary).toBe(Number(SALARY_CANARY_A))
  })

  function collectClientBoundData(node: unknown): {
    allDataProps: Record<string, unknown>[]
    findComponentProps: (target: unknown) => Record<string, unknown> | undefined
  } {
    const allDataProps: Record<string, unknown>[] = []
    const componentEntries: Array<{ type: unknown; props: Record<string, unknown> }> = []
    const visited = new WeakSet<object>()

    function extractData(value: unknown): unknown {
      if (value === null || value === undefined || typeof value !== 'object') {
        return typeof value === 'function' ? undefined : value
      }
      if (isValidElement(value)) {
        visit(value)
        return undefined
      }
      if (Array.isArray(value)) {
        return value.map(extractData)
      }
      if (value instanceof Date) return value.toISOString()
      if (visited.has(value)) return undefined
      visited.add(value)
      const out: Record<string, unknown> = {}
      for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
        const extracted = extractData(v)
        if (extracted !== undefined) out[k] = extracted
      }
      return out
    }

    function visit(current: unknown): void {
      if (Array.isArray(current)) {
        for (const item of current) visit(item)
        return
      }
      if (!isValidElement(current)) return
      const props = (current.props ?? {}) as Record<string, unknown>
      const dataOnly: Record<string, unknown> = {}
      for (const [key, val] of Object.entries(props)) {
        if (key === 'children') {
          visit(val)
          continue
        }
        if (isValidElement(val) || (Array.isArray(val) && val.some((x) => isValidElement(x)))) {
          visit(val)
          continue
        }
        const extracted = extractData(val)
        if (extracted !== undefined) dataOnly[key] = extracted
      }
      if (Object.keys(dataOnly).length > 0) {
        allDataProps.push(dataOnly)
      }
      componentEntries.push({ type: current.type, props: dataOnly })
    }

    visit(node)
    return {
      allDataProps,
      findComponentProps: (target: unknown) =>
        componentEntries.find((entry) => entry.type === target)?.props,
    }
  }

  it('2. /employees RSC never embeds baseSalary for HR, while scoped COMPANY_ADMIN retains authorized salary access without leaking foreign companies', async () => {
    currentAuthUser = { id: hrAUserId, role: 'HR', employeeId: null }
    const hrTree = await EmployeesPage({ searchParams: Promise.resolve({}) })
    const hrCollected = collectClientBoundData(hrTree)
    const hrAddProps = hrCollected.findComponentProps(AddEmployeeButton)
    const hrDirProps = hrCollected.findComponentProps(EmployeeDirectoryClient) as
      | { initialData: { rows: Array<{ id: string }> } }
      | undefined

    expect(hrAddProps).toBeDefined()
    expect(hrAddProps?.canManageSalary).toBe(false)
    expect(hrDirProps).toBeDefined()
    expect(hrDirProps?.initialData.rows.some((r) => r.id === empAEmpId)).toBe(true)
    expect(hrDirProps?.initialData.rows.some((r) => r.id === empBEmpId)).toBe(false)

    // Check every client-bound prop across the entire /employees RSC tree (no fields discarded)
    assertNoSalaryLeak(hrCollected.allDataProps, SALARY_CANARY_A)
    assertNoSalaryLeak(hrCollected.allDataProps, SALARY_CANARY_B)
    const hrSerialized = JSON.stringify(hrCollected.allDataProps)
    expect(hrSerialized).not.toContain('47,251')
    expect(hrSerialized).not.toContain('68,352')

    // Authorized positive control: scoped COMPANY_ADMIN A gets canManageSalary=true on /employees
    // and can read own-company salary via GET /api/employees, while directory stays salary-free (E08)
    // and foreign Company B salary never leaks anywhere.
    currentAuthUser = { id: adminAUserId, role: 'COMPANY_ADMIN', employeeId: null }
    const admATree = await EmployeesPage({ searchParams: Promise.resolve({}) })
    const admCollected = collectClientBoundData(admATree)
    const admAddProps = admCollected.findComponentProps(AddEmployeeButton)
    const admDirProps = admCollected.findComponentProps(EmployeeDirectoryClient) as
      | { initialData: { rows: Array<{ id: string }> } }
      | undefined

    expect(admAddProps).toBeDefined()
    expect(admAddProps?.canManageSalary).toBe(true)
    expect(admDirProps).toBeDefined()
    expect(admDirProps?.initialData.rows.some((r) => r.id === empAEmpId)).toBe(true)
    expect(admDirProps?.initialData.rows.some((r) => r.id === empBEmpId)).toBe(false)
    assertNoSalaryLeak(admCollected.allDataProps, SALARY_CANARY_A)
    assertNoSalaryLeak(admCollected.allDataProps, SALARY_CANARY_B)

    const admApiRes = await employeesGET(new Request(`http://localhost:3001/api/employees?q=F2EA_${suffix}`))
    expect(admApiRes.status).toBe(200)
    const admApiJson = await admApiRes.json()
    const admEmpARow = admApiJson.data.find((e: { id: string }) => e.id === empAEmpId)
    expect(admEmpARow?.baseSalary).toBe(Number(SALARY_CANARY_A))
    expect(JSON.stringify(admApiJson)).not.toContain(SALARY_CANARY_B)
  })

  it('3. GET /api/attendance never leaks employee.baseSalary to HR, MANAGER, or EMPLOYEE', async () => {
    for (const actor of [
      { id: hrAUserId, role: 'HR', employeeId: null },
      { id: empAUserId, role: 'EMPLOYEE', employeeId: empAEmpId },
      { id: mgrAUserId, role: 'MANAGER', employeeId: mgrAEmpId },
    ]) {
      currentAuthUser = actor
      const res = await attendanceGET(new Request(`http://localhost:3001/api/attendance?employeeId=${empAEmpId}`))
      expect(res.status).toBe(200)
      const json = await res.json()
      assertNoSalaryLeak(json, SALARY_CANARY_A)
    }
  })

  it('4. GET /api/payroll never leaks employee.baseSalary in legacy fallback to EMPLOYEE, HR, or MANAGER', async () => {
    currentAuthUser = { id: empAUserId, role: 'EMPLOYEE', employeeId: empAEmpId }
    const empRes = await payrollGET(new Request('http://localhost:3001/api/payroll'))
    expect(empRes.status).toBe(200)
    const empJson = await empRes.json()
    expect(empJson.data.length).toBeGreaterThan(0)
    assertNoSalaryLeak(empJson, SALARY_CANARY_A)

    currentAuthUser = { id: hrAUserId, role: 'HR', employeeId: null }
    const hrRes = await payrollGET(new Request('http://localhost:3001/api/payroll'))
    expect(hrRes.status).toBe(200)
    assertNoSalaryLeak(await hrRes.json(), SALARY_CANARY_A)

    currentAuthUser = { id: mgrAUserId, role: 'MANAGER', employeeId: mgrAEmpId }
    const mgrRes = await payrollGET(new Request('http://localhost:3001/api/payroll'))
    expect(mgrRes.status).toBe(200)
    assertNoSalaryLeak(await mgrRes.json(), SALARY_CANARY_A)
  })

  it('5. GET /api/audit, /api/leaves, /api/kpis, and /api/reviews never leak employee.baseSalary to HR (and HR gets 403 on ?scope=all)', async () => {
    currentAuthUser = { id: hrAUserId, role: 'HR', employeeId: null }
    for (const fn of [
      () => auditGET(new Request('http://localhost:3001/api/audit')),
      () => kpisGET(new Request('http://localhost:3001/api/kpis')),
      () => reviewsGET(new Request('http://localhost:3001/api/reviews')),
    ]) {
      const res = await fn()
      expect(res.status).toBe(200)
      assertNoSalaryLeak(await res.json(), SALARY_CANARY_A)
    }
    const hrLeavesAll = await leavesGET(new Request('http://localhost:3001/api/leaves?scope=all'))
    expect(hrLeavesAll.status).toBe(403)
  })

  it('6. HR PATCH /api/employees without baseSalary succeeds (200) and preserves DB baseSalary; sending baseSalary is rejected with 403', async () => {
    currentAuthUser = { id: hrAUserId, role: 'HR', employeeId: null }
    const forbiddenRes = await employeesPATCH(
      new Request(`http://localhost:3001/api/employees?id=${empAEmpId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ baseSalary: 99999 }),
      })
    )
    expect(forbiddenRes.status).toBe(403)

    const okRes = await employeesPATCH(
      new Request(`http://localhost:3001/api/employees?id=${empAEmpId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          designation: 'Senior Engineer A',
          effectiveDate: '2026-12-21',
          reason: 'Batch salary privacy regression verification',
        }),
      })
    )
    expect(okRes.status).toBe(200)

    const empInDb = await db.employee.findUnique({ where: { id: empAEmpId } })
    expect(empInDb?.baseSalary.toFixed(2)).toBe(`${SALARY_CANARY_A}.00`)
  })

  it('7. Audit log salary change details are hidden from HR/MANAGER/EMPLOYEE and visible to in-scope COMPANY_ADMIN & SUPER_ADMIN', async () => {
    const SALARY_CANARY_REV = '58362'
    const CTC_CANARY = '700344'

    // Company Admin updates baseSalary -> must write salary change audit entry
    currentAuthUser = { id: adminAUserId, role: 'COMPANY_ADMIN', employeeId: null }
    const patchRes = await employeesPATCH(
      new Request(`http://localhost:3001/api/employees?id=${empAEmpId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ baseSalary: Number(SALARY_CANARY_REV) }),
      })
    )
    expect(patchRes.status).toBe(200)

    // Also seed a non-PAYROLL_* employee/salary revision audit log entry with nested salary fields
    await db.auditLog.create({
      data: {
        userId: adminAUserId,
        action: 'SALARY_REVISION',
        entity: 'Employee',
        entityId: empAEmpId,
        meta: JSON.stringify({
          employeeId: empAEmpId,
          previousBase: SALARY_CANARY_A,
          newBase: SALARY_CANARY_REV,
          grossSalary: SALARY_CANARY_REV,
          ctc: CTC_CANARY,
        }),
      },
    })

    // HR: GET /api/audit & /audit RSC must contain NO salary keys and NO salary values
    currentAuthUser = { id: hrAUserId, role: 'HR', employeeId: null }
    const hrAuditRes = await auditGET(new Request('http://localhost:3001/api/audit'))
    expect(hrAuditRes.status).toBe(200)
    const hrAuditJson = await hrAuditRes.json()
    assertNoSalaryLeak(hrAuditJson, SALARY_CANARY_A)
    assertNoSalaryLeak(hrAuditJson, SALARY_CANARY_REV)
    assertNoSalaryLeak(hrAuditJson, CTC_CANARY)

    const hrAuditTree = await AuditPage()
    assertNoSalaryLeak(hrAuditTree, SALARY_CANARY_A)
    assertNoSalaryLeak(hrAuditTree, SALARY_CANARY_REV)
    assertNoSalaryLeak(hrAuditTree, CTC_CANARY)

    // MANAGER and EMPLOYEE(other id): GET /api/audit -> 403 and no salary keys/values
    for (const actor of [
      { id: mgrAUserId, role: 'MANAGER', employeeId: mgrAEmpId },
      { id: empBUserId, role: 'EMPLOYEE', employeeId: empBEmpId },
    ]) {
      currentAuthUser = actor
      const res = await auditGET(new Request('http://localhost:3001/api/audit'))
      expect(res.status).toBe(403)
      const json = await res.json()
      assertNoSalaryLeak(json, SALARY_CANARY_A)
      assertNoSalaryLeak(json, SALARY_CANARY_REV)
    }

    // In-scope COMPANY_ADMIN A and SUPER_ADMIN DO receive the salary audit details
    for (const adminActor of [
      { id: adminAUserId, role: 'COMPANY_ADMIN', employeeId: null },
      { id: saUserId, role: 'SUPER_ADMIN', employeeId: null },
    ]) {
      currentAuthUser = adminActor
      const res = await auditGET(new Request('http://localhost:3001/api/audit'))
      expect(res.status).toBe(200)
      const str = JSON.stringify(await res.json())
      expect(str).toContain(SALARY_CANARY_REV)
    }

    // Cross-company COMPANY_ADMIN B must NOT see Company A's salary audit details
    currentAuthUser = { id: adminBUserId, role: 'COMPANY_ADMIN', employeeId: null }
    const admBRes = await auditGET(new Request('http://localhost:3001/api/audit'))
    expect(admBRes.status).toBe(200)
    const admBJson = await admBRes.json()
    assertNoSalaryLeak(admBJson, SALARY_CANARY_REV)
  })

  it('8. Remaining surfaces (/api/employees?q=, /api/notifications, /profile RSC, /companies/[id] RSC) never leak salary to HR/MANAGER/EMPLOYEE', async () => {
    currentAuthUser = { id: hrAUserId, role: 'HR', employeeId: null }
    const hrSearch = await employeesGET(new Request(`http://localhost:3001/api/employees?q=F2EA_${suffix}`))
    expect(hrSearch.status).toBe(200)
    assertNoSalaryLeak(await hrSearch.json(), SALARY_CANARY_A)

    const hrNotif = await notificationsGET(new Request('http://localhost:3001/api/notifications'))
    expect(hrNotif.status).toBe(200)
    assertNoSalaryLeak(await hrNotif.json(), SALARY_CANARY_A)

    currentAuthUser = { id: empAUserId, role: 'EMPLOYEE', employeeId: empAEmpId }
    const profileTree = await ProfilePage()
    assertNoSalaryLeak(profileTree, SALARY_CANARY_A)

    for (const actor of [
      { id: mgrAUserId, role: 'MANAGER', employeeId: mgrAEmpId },
      { id: empBUserId, role: 'EMPLOYEE', employeeId: empBEmpId },
    ]) {
      currentAuthUser = actor
      const empSearch = await employeesGET(new Request(`http://localhost:3001/api/employees?q=F2EA_${suffix}`))
      expect(empSearch.status).toBe(200)
      const empSearchJson = await empSearch.json()
      expect(empSearchJson.data).toEqual([])
      assertNoSalaryLeak(empSearchJson, SALARY_CANARY_A)
    }

    currentAuthUser = { id: hrAUserId, role: 'HR', employeeId: null }
    const compTree = await CompanyDrillDownPage({ params: Promise.resolve({ id: compAId }) })
    assertNoSalaryLeak(compTree, SALARY_CANARY_A)
  })
})
