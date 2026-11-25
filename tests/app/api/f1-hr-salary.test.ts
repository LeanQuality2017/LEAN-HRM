import { describe, it, expect, vi, beforeEach } from 'vitest'
import { POST as createEmployee, PATCH as patchEmployee } from '@/app/api/employees/route'
import { GET as getExport } from '@/app/api/export/[type]/route'
import { ROLES } from '@/lib/constants'
import type { AuthContext } from '@/lib/api-auth'

const { mockDb, getAuthContext, setAuthContext } = vi.hoisted(() => {
  let currentAuth: AuthContext | null = null

  const db: any = {
    employee: {
      findUnique: vi.fn(),
      findMany: vi.fn(),
      create: vi.fn(),
      update: vi.fn(),
    },
    user: {
      findUnique: vi.fn(),
      findFirst: vi.fn(),
      create: vi.fn(),
    },
    userCompanyScope: {
      findMany: vi.fn().mockResolvedValue([]),
    },
    employeeCompanyAssignment: {
      findMany: vi.fn().mockResolvedValue([]),
      createMany: vi.fn(),
    },
    company: {
      findUnique: vi.fn(),
      findMany: vi.fn(),
    },
    auditLog: {
      create: vi.fn().mockResolvedValue({ id: 'audit_1' }),
    },
    $transaction: vi.fn(async (cb: any) => cb(db)),
  }

  return {
    mockDb: db,
    getAuthContext: () => currentAuth,
    setAuthContext: (ctx: Partial<AuthContext> | null) => {
      currentAuth = ctx
        ? ({
            userId: ctx.userId || 'u_hr',
            role: ctx.role || ROLES.HR,
            employeeId: ctx.employeeId !== undefined ? ctx.employeeId : 'emp_hr',
            name: ctx.name || 'HR User',
          } as AuthContext)
        : null
    },
  }
})

vi.mock('@/lib/db', () => ({
  db: mockDb,
}))

vi.mock('@/lib/feature-gates', () => ({
  isPayrollEnabled: () => true,
  isInstituteEnabled: () => true,
}))

vi.mock('@/lib/api-auth', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/api-auth')>()
  return {
    ...actual,
    requireAuth: vi.fn(async (allowedRoles?: string[]) => {
      const auth = getAuthContext()
      if (!auth) throw new actual.ApiError(401, 'Unauthorized')
      if (allowedRoles && allowedRoles.length > 0 && !allowedRoles.includes(auth.role)) {
        throw new actual.ApiError(403, 'Forbidden: insufficient role permissions')
      }
      return auth
    }),
    getScopedCompanyIds: vi.fn(async (auth: AuthContext) => {
      if (auth.role === ROLES.SUPER_ADMIN) return null
      return ['comp_alpha']
    }),
    getAdministeredCompanyIds: vi.fn(async (auth: AuthContext) => {
      if (auth.role === ROLES.SUPER_ADMIN) return null
      return ['comp_alpha']
    }),
  }
})

describe('F1: HR BaseSalary & Payroll Export Permissions', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    setAuthContext({ role: ROLES.HR, userId: 'u_hr', employeeId: 'emp_hr' })
  })

  it('rejects HR specifying baseSalary: 0 on POST /api/employees with 403', async () => {
    const req = new Request('http://localhost:3000/api/employees', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'New Dev',
        email: 'newdev@alpha.com',
        password: 'Password123!',
        employeeCode: 'NEW001',
        companyId: 'comp_alpha',
        designation: 'Developer',
        baseSalary: 0,
      }),
    })

    const res = await createEmployee(req)
    expect(res.status).toBe(403)
  })

  it('rejects HR attempting GET /api/export/payroll with 403', async () => {
    const req = new Request('http://localhost:3000/api/export/payroll', { method: 'GET' })
    const res = await getExport(req, { params: Promise.resolve({ type: 'payroll' }) })
    expect(res.status).toBe(403)
  })
})
