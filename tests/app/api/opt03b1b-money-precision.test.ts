import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createElement, isValidElement, type ReactElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { Prisma } from '@prisma/client'
import type { AuthContext } from '@/lib/api-auth'
import type { PageAuthContext } from '@/lib/page-auth'
import { fmtMoney, ROLES } from '@/lib/constants'
import { serializeMoney } from '@/lib/shared/money'
import { stripSalaryFields } from '@/lib/shared/salary-visibility'

const {
  mockDb,
  getApiAuth,
  setApiAuth,
  getPageAuth,
  setPageAuth,
  getAdminScopes,
  setAdminScopes,
} = vi.hoisted(() => {
  let currentApiAuth: AuthContext | null = null
  let currentPageAuth: PageAuthContext | null = null
  let currentAdminScopes: string[] | null = ['comp_a']

  const db = {
    employee: {
      count: vi.fn(),
      findMany: vi.fn(),
      findUnique: vi.fn(),
      create: vi.fn(),
    },
    user: {
      findUnique: vi.fn(),
      findFirst: vi.fn(),
      create: vi.fn(),
    },
    userCompanyScope: {
      createMany: vi.fn(),
    },
    employeeCompanyAssignment: {
      findFirst: vi.fn(),
      createMany: vi.fn(),
    },
    auditLog: {
      create: vi.fn().mockResolvedValue({ id: 'audit_1' }),
    },
    payrollLine: {
      count: vi.fn(),
      findMany: vi.fn(),
    },
    payroll: {
      count: vi.fn(),
      findMany: vi.fn(),
      groupBy: vi.fn(),
    },
    latePunchQueue: {
      count: vi.fn(),
    },
    payrollRun: {
      findMany: vi.fn(),
      groupBy: vi.fn(),
    },
    company: {
      findMany: vi.fn(),
    },
    payrollAdjustment: {
      findMany: vi.fn(),
    },
    $transaction: vi.fn(async (cb: (tx: typeof db) => Promise<unknown>) => cb(db)),
  }

  return {
    mockDb: db,
    getApiAuth: () => currentApiAuth,
    setApiAuth: (ctx: Partial<AuthContext> | null) => {
      currentApiAuth = ctx
        ? ({
            userId: ctx.userId ?? 'u_test',
            role: ctx.role ?? ROLES.HR,
            employeeId: ctx.employeeId !== undefined ? ctx.employeeId : null,
            name: ctx.name ?? 'Test User',
          } as AuthContext)
        : null
    },
    getPageAuth: () => currentPageAuth,
    setPageAuth: (ctx: Partial<PageAuthContext> | null) => {
      currentPageAuth = ctx
        ? ({
            userId: ctx.userId ?? 'u_test',
            role: ctx.role ?? ROLES.HR,
            employeeId: ctx.employeeId !== undefined ? ctx.employeeId : null,
            name: ctx.name ?? 'Test User',
            administeredCompanyIds: ctx.administeredCompanyIds !== undefined ? ctx.administeredCompanyIds : null,
            employedCompanyIds: ctx.employedCompanyIds ?? [],
          } as PageAuthContext)
        : null
    },
    getAdminScopes: () => currentAdminScopes,
    setAdminScopes: (scopes: string[] | null) => {
      currentAdminScopes = scopes
    },
  }
})

vi.mock('@/lib/db', () => ({ db: mockDb }))

vi.mock('@/lib/api-auth', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/api-auth')>()
  return {
    ...actual,
    requireAuth: vi.fn(async (allowedRoles?: string[]) => {
      const auth = getApiAuth()
      if (!auth) throw new actual.ApiError(401, 'Unauthorized')
      if (allowedRoles && allowedRoles.length > 0 && !allowedRoles.includes(auth.role)) {
        throw new actual.ApiError(403, 'Forbidden: insufficient role permissions')
      }
      return auth
    }),
    getAdministeredCompanyIds: vi.fn(async (auth: AuthContext) => {
      if (auth.role === ROLES.SUPER_ADMIN) return null
      return getAdminScopes()
    }),
  }
})

vi.mock('@/lib/page-auth', () => ({
  requirePageAuth: vi.fn(async () => {
    const auth = getPageAuth()
    if (!auth) throw new Error('Unauthorized')
    return auth
  }),
}))

vi.mock('next/navigation', () => ({
  useRouter: () => ({ replace: vi.fn(), push: vi.fn(), refresh: vi.fn() }),
  usePathname: () => '/payroll',
  useSearchParams: () => new URLSearchParams(),
}))

import { GET as getEmployees, POST as postEmployee } from '@/app/api/employees/route'
import PayrollPage from '@/app/(app)/payroll/page'
import { PayrollRunsSection, type PayrollRunData } from '@/app/(app)/payroll/payroll-runs-section'
import { PayrollTable, type PayrollRowViewModel } from '@/app/(app)/payroll/payroll-table-columns'

function findComponentProps<T>(node: unknown, targetComponent: unknown): T | undefined {
  if (node === null || node === undefined || typeof node !== 'object') return undefined
  if (Array.isArray(node)) {
    for (const item of node) {
      const found = findComponentProps<T>(item, targetComponent)
      if (found !== undefined) return found
    }
    return undefined
  }
  if (isValidElement(node)) {
    const el = node as ReactElement<Record<string, unknown>>
    if (el.type === targetComponent) {
      return el.props as T
    }
    return findComponentProps<T>(el.props?.children, targetComponent)
  }
  return undefined
}

function makeEmployeeRow(id: string, companyId: string, baseSalary: Prisma.Decimal) {
  return {
    id,
    userId: `u_${id}`,
    employeeCode: `EMP-${id}`,
    designation: 'Engineer',
    joinedAt: new Date('2025-01-01T00:00:00.000Z'),
    exitDate: null,
    status: 'ACTIVE',
    managerId: null,
    createdAt: new Date('2025-01-01T00:00:00.000Z'),
    updatedAt: new Date('2025-01-01T00:00:00.000Z'),
    baseSalary,
    user: {
      id: `u_${id}`,
      name: `Employee ${id}`,
      email: `${id}@unihr.test`,
      role: 'EMPLOYEE',
      phone: null,
      isActive: true,
    },
    assignments: [
      {
        id: `asgn_${id}`,
        employeeId: id,
        companyId,
        isPrimary: true,
        designation: 'Engineer',
        company: { id: companyId, name: 'Company A', code: 'CMA' },
      },
    ],
  }
}

describe('OPT-03B.1B (OPT03-F02): Salary & Financial Decimal Precision', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    setAdminScopes(['comp_a'])
  })

  describe('GET /api/employees baseSalary precision & backward compatibility', () => {
    it('preserves Decimal rounding for zero, fractional, large valid, and half-up boundaries while keeping numeric compatibility', async () => {
      setApiAuth({ userId: 'u_sa', role: ROLES.SUPER_ADMIN, employeeId: null })
      const rows = [
        makeEmployeeRow('zero', 'comp_a', new Prisma.Decimal('0.00')),
        makeEmployeeRow('frac', 'comp_a', new Prisma.Decimal('45678.50')),
        makeEmployeeRow('large', 'comp_a', new Prisma.Decimal('9999999999.99')),
        makeEmployeeRow('halfup_10', 'comp_a', new Prisma.Decimal('10.005')),
        makeEmployeeRow('halfup_100', 'comp_a', new Prisma.Decimal('100.005')),
        makeEmployeeRow('halfdown', 'comp_a', new Prisma.Decimal('10.004')),
      ]
      mockDb.employee.count.mockResolvedValue(rows.length)
      mockDb.employee.findMany.mockResolvedValue(rows)

      const res = await getEmployees(new Request('http://localhost:3001/api/employees'))
      expect(res.status).toBe(200)
      const json = (await res.json()) as {
        ok: boolean
        data: Array<{ id: string; baseSalary: number; baseSalaryFormatted: string }>
      }

      const byId = new Map(json.data.map((r) => [r.id, r]))

      expect(byId.get('zero')?.baseSalary).toBe(0)
      expect(typeof byId.get('zero')?.baseSalary).toBe('number')
      expect(byId.get('zero')?.baseSalaryFormatted).toBe('0.00')

      expect(byId.get('frac')?.baseSalary).toBe(45678.5)
      expect(byId.get('frac')?.baseSalaryFormatted).toBe('45678.50')

      expect(byId.get('large')?.baseSalary).toBe(9999999999.99)
      expect(byId.get('large')?.baseSalaryFormatted).toBe('9999999999.99')

      // IEEE-754 float trap: 100.005 * 100 === 10000.499999999998 in JS Number; Decimal.ROUND_HALF_UP yields 100.01
      expect(byId.get('halfup_10')?.baseSalary).toBe(10.01)
      expect(byId.get('halfup_10')?.baseSalaryFormatted).toBe('10.01')
      expect(byId.get('halfup_100')?.baseSalary).toBe(100.01)
      expect(byId.get('halfup_100')?.baseSalaryFormatted).toBe('100.01')

      expect(byId.get('halfdown')?.baseSalary).toBe(10)
      expect(byId.get('halfdown')?.baseSalaryFormatted).toBe('10.00')
    })

    it('masks both baseSalary and baseSalaryFormatted for HR and cross-company COMPANY_ADMIN', async () => {
      const sensitiveRow = makeEmployeeRow('secret', 'comp_b', new Prisma.Decimal('87654.32'))
      mockDb.employee.count.mockResolvedValue(1)
      mockDb.employee.findMany.mockResolvedValue([sensitiveRow])

      setApiAuth({ userId: 'u_hr', role: ROLES.HR, employeeId: null })
      const hrRes = await getEmployees(new Request('http://localhost:3001/api/employees'))
      expect(hrRes.status).toBe(200)
      const hrBody = await hrRes.text()
      expect(hrBody).not.toContain('baseSalary')
      expect(hrBody).not.toContain('baseSalaryFormatted')
      expect(hrBody).not.toContain('87654')

      setApiAuth({ userId: 'u_ca', role: ROLES.COMPANY_ADMIN, employeeId: null })
      setAdminScopes(['comp_a'])
      const caRes = await getEmployees(new Request('http://localhost:3001/api/employees'))
      expect(caRes.status).toBe(200)
      const caBody = await caRes.text()
      expect(caBody).not.toContain('baseSalary')
      expect(caBody).not.toContain('baseSalaryFormatted')
      expect(caBody).not.toContain('87654')

      const stripped = stripSalaryFields({
        id: 'emp_1',
        baseSalary: 50000,
        baseSalaryFormatted: '50000.00',
      })
      expect(stripped).toEqual({ id: 'emp_1' })
    })
  })

  describe('POST /api/employees Decimal baseSalary persistence', () => {
    it('persists baseSalary as rounded Prisma.Decimal for zero, large valid, and half-up values', async () => {
      setApiAuth({ userId: 'u_sa', role: ROLES.SUPER_ADMIN, employeeId: null })
      mockDb.user.findUnique.mockResolvedValue(null)
      mockDb.user.findFirst.mockResolvedValue(null)
      mockDb.employee.findUnique.mockResolvedValue(null)
      mockDb.user.create.mockResolvedValue({ id: 'u_new' })
      mockDb.employee.create.mockImplementation(async ({ data }: { data: { baseSalary: Prisma.Decimal } }) => ({
        id: 'emp_new',
        baseSalary: data.baseSalary,
      }))

      for (const [input, expected] of [
        [0, '0.00'],
        [100.005, '100.01'],
        [9999999999.99, '9999999999.99'],
      ] as const) {
        mockDb.employee.create.mockClear()
        const res = await postEmployee(
          new Request('http://localhost:3001/api/employees', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              name: 'Decimal Emp',
              email: `dec_${expected}@unihr.test`,
              companyId: 'comp_a',
              employeeCode: `DEC-${expected}`,
              designation: 'Engineer',
              baseSalary: input,
            }),
          })
        )
        expect(res.status).toBe(201)
        const createCall = mockDb.employee.create.mock.calls[0]?.[0] as {
          data: { baseSalary: Prisma.Decimal }
        }
        expect(createCall.data.baseSalary).toBeInstanceOf(Prisma.Decimal)
        expect(createCall.data.baseSalary.toFixed(2)).toBe(expected)
      }
    })
  })

  describe('PayrollPage & PayrollRunsSection serialized money prop contract', () => {
    it('passes serializeMoney() strings for totalNet, totalGross, totalDeductions and renders exact formatted values', async () => {
      setPageAuth({
        userId: 'u_sa',
        role: ROLES.SUPER_ADMIN,
        employeeId: null,
        administeredCompanyIds: null,
      })

      mockDb.user.findUnique.mockResolvedValue({ email: 'sa@unihr.test' })
      mockDb.payrollLine.count.mockResolvedValue(1)
      mockDb.payrollLine.findMany.mockResolvedValue([
        {
          id: 'line_1',
          employeeId: 'emp_1',
          gross: new Prisma.Decimal('123456.78'),
          deductions: new Prisma.Decimal('12345.67'),
          statutory: new Prisma.Decimal('0.00'),
          net: new Prisma.Decimal('111111.11'),
          componentBreakdown: JSON.stringify({
            earnings: [{ name: 'BASIC', amount: '123456.78' }],
          }),
          run: { month: 11, year: 2026, status: 'PAID' },
          employee: { employeeCode: 'E001', user: { name: 'Alpha Emp' } },
        },
      ])
      mockDb.latePunchQueue.count.mockResolvedValue(0)
      mockDb.payrollRun.findMany.mockResolvedValue([
        {
          id: 'run_frac',
          companyId: 'comp_a',
          month: 11,
          year: 2026,
          status: 'PAID',
          totalGross: new Prisma.Decimal('123456.78'),
          totalDeductions: new Prisma.Decimal('12345.67'),
          totalNet: new Prisma.Decimal('111111.11'),
          paymentMode: 'BANK_TRANSFER',
          paymentReference: 'UTR1',
          company: { name: 'Company A' },
          paidBy: { name: 'Owner' },
        },
        {
          id: 'run_zero',
          companyId: 'comp_a',
          month: 10,
          year: 2026,
          status: 'LOCKED',
          totalGross: new Prisma.Decimal('0.00'),
          totalDeductions: new Prisma.Decimal('0.00'),
          totalNet: new Prisma.Decimal('0.00'),
          paymentMode: null,
          paymentReference: null,
          company: { name: 'Company A' },
          paidBy: null,
        },
        {
          id: 'run_large',
          companyId: 'comp_a',
          month: 9,
          year: 2026,
          status: 'PROCESSED',
          totalGross: new Prisma.Decimal('999999999999.99'),
          totalDeductions: new Prisma.Decimal('100000000000.00'),
          totalNet: new Prisma.Decimal('899999999999.99'),
          paymentMode: null,
          paymentReference: null,
          company: { name: 'Company A' },
          paidBy: null,
        },
        {
          id: 'run_boundary',
          companyId: 'comp_a',
          month: 8,
          year: 2026,
          status: 'PROCESSED',
          totalGross: new Prisma.Decimal('100.005'),
          totalDeductions: new Prisma.Decimal('0.004'),
          totalNet: new Prisma.Decimal('100.005'),
          paymentMode: null,
          paymentReference: null,
          company: { name: 'Company A' },
          paidBy: null,
        },
      ])
      mockDb.company.findMany.mockResolvedValue([])
      mockDb.employee.findMany.mockResolvedValue([])
      mockDb.payrollAdjustment.findMany.mockResolvedValue([])
      mockDb.payrollRun.groupBy.mockResolvedValue([
        { status: 'PAID', _sum: { totalNet: new Prisma.Decimal('111111.11') } },
      ])

      const pageTree = await PayrollPage({ searchParams: Promise.resolve({}) })
      const runsProps = findComponentProps<{ runs: PayrollRunData[] }>(pageTree, PayrollRunsSection)
      expect(runsProps).toBeDefined()
      expect(runsProps?.runs).toHaveLength(4)

      const [fracRun, zeroRun, largeRun, boundaryRun] = runsProps!.runs
      expect(fracRun.totalGross).toBe('123456.78')
      expect(fracRun.totalDeductions).toBe('12345.67')
      expect(fracRun.totalNet).toBe('111111.11')
      expect(typeof fracRun.totalNet).toBe('string')

      expect(zeroRun.totalGross).toBe('0.00')
      expect(zeroRun.totalDeductions).toBe('0.00')
      expect(zeroRun.totalNet).toBe('0.00')

      expect(largeRun.totalGross).toBe('999999999999.99')
      expect(largeRun.totalDeductions).toBe('100000000000.00')
      expect(largeRun.totalNet).toBe('899999999999.99')

      expect(boundaryRun.totalGross).toBe('100.01')
      expect(boundaryRun.totalDeductions).toBe('0.00')
      expect(boundaryRun.totalNet).toBe('100.01')

      const html = renderToStaticMarkup(
        createElement(PayrollRunsSection, {
          runs: runsProps!.runs,
          isSuperAdmin: true,
          isCompanyAdmin: false,
          userEmail: 'sa@unihr.test',
        })
      )
      expect(html).toContain('₹1,11,111.11')
      expect(html).toContain('₹0.00')
      expect(html).toContain('₹8,99,99,99,99,999.99')
      expect(html).toContain('₹100.01')
    })

    it('passes serializeMoney() strings for legacy PayrollRowActions props and hides PayrollRunsSection from HR', async () => {
      setPageAuth({
        userId: 'u_sa',
        role: ROLES.SUPER_ADMIN,
        employeeId: null,
        administeredCompanyIds: null,
      })

      mockDb.user.findUnique.mockResolvedValue({ email: 'sa@unihr.test' })
      mockDb.payrollLine.count.mockResolvedValue(0)
      mockDb.payrollLine.findMany.mockResolvedValue([])
      mockDb.payroll.count.mockResolvedValue(1)
      mockDb.payroll.findMany.mockResolvedValue([
        {
          id: 'leg_1',
          employeeId: 'emp_1',
          month: 11,
          year: 2026,
          basic: new Prisma.Decimal('25000.50'),
          allowances: new Prisma.Decimal('5000.25'),
          deductions: new Prisma.Decimal('100.005'),
          netPay: new Prisma.Decimal('29900.74'),
          status: 'DRAFT',
          employee: { employeeCode: 'E001', user: { name: 'Alpha Emp' } },
        },
      ])
      mockDb.payroll.groupBy.mockResolvedValue([
        { status: 'DRAFT', _sum: { netPay: new Prisma.Decimal('29900.74') } },
      ])
      mockDb.latePunchQueue.count.mockResolvedValue(0)
      mockDb.payrollRun.findMany.mockResolvedValue([])
      mockDb.company.findMany.mockResolvedValue([])
      mockDb.employee.findMany.mockResolvedValue([])
      mockDb.payrollAdjustment.findMany.mockResolvedValue([])

      const saTree = await PayrollPage({ searchParams: Promise.resolve({}) })
      const tableProps = findComponentProps<{ rows: PayrollRowViewModel[] }>(saTree, PayrollTable)
      expect(tableProps?.rows[0].legacyBasic).toBe('25000.50')
      expect(tableProps?.rows[0].legacyAllowances).toBe('5000.25')
      expect(tableProps?.rows[0].legacyDeductions).toBe('100.01')

      // HR does not receive PayrollRunsSection or run totals
      setPageAuth({
        userId: 'u_hr',
        role: ROLES.HR,
        employeeId: 'emp_hr',
        administeredCompanyIds: ['comp_a'],
      })
      mockDb.payrollLine.count.mockResolvedValue(0)
      mockDb.payroll.count.mockResolvedValue(0)
      mockDb.payroll.findMany.mockResolvedValue([])
      const hrTree = await PayrollPage({ searchParams: Promise.resolve({}) })
      const hrRunsProps = findComponentProps<{ runs: PayrollRunData[] }>(hrTree, PayrollRunsSection)
      expect(hrRunsProps).toBeUndefined()
    })

    it('maintains serializeMoney() and fmtMoney() consistency across Decimal, string, and safe numbers', () => {
      for (const [raw, serialized, formatted] of [
        [new Prisma.Decimal('0.00'), '0.00', '₹0.00'],
        [new Prisma.Decimal('1234.5'), '1234.50', '₹1,234.50'],
        [new Prisma.Decimal('100.005'), '100.01', '₹100.01'],
        [new Prisma.Decimal('999999999999.99'), '999999999999.99', '₹9,99,99,99,99,999.99'],
      ] as const) {
        expect(serializeMoney(raw)).toBe(serialized)
        expect(serializeMoney(serialized)).toBe(serialized)
        expect(fmtMoney(raw)).toBe(formatted)
        expect(fmtMoney(serializeMoney(raw))).toBe(formatted)
        expect(fmtMoney(Number(serializeMoney(raw)))).toBe(formatted)
      }
    })
  })
})
