import { describe, it, expect, vi, beforeEach } from 'vitest'
import { Prisma } from '@prisma/client'
import { ROLES, AUDIT_ACTIONS } from '@/lib/constants'
import type { AuthContext } from '@/lib/api-auth'
import { GET, POST } from '@/app/api/leave/accrual/route'

interface MockBalanceRow {
  id: string
  employeeId: string
  leaveTypeId: string
  year: number
  credited: Prisma.Decimal
  used: Prisma.Decimal
  carriedForward: Prisma.Decimal
  lapsed: Prisma.Decimal
  lastAccruedMonth: number | null
}

const {
  mockDb,
  mockLogAudit,
  resetBalances,
  getBalances,
} = vi.hoisted(() => {
  let balances: MockBalanceRow[] = []
  let seq = 1

  const companies = [
    { id: 'comp_lqs', code: 'LQS', name: 'LeanQuality Solutions', isActive: true, timezone: 'Asia/Kolkata' },
    { id: 'comp_lke', code: 'LKE', name: 'Lean K Services', isActive: true, timezone: 'Asia/Kolkata' },
  ]

  const employeesByCompany: Record<string, Array<{ id: string; employeeCode: string; joinedAt: Date }>> = {
    comp_lqs: [
      { id: 'emp_1', employeeCode: 'LQS-001', joinedAt: new Date('2025-01-01T00:00:00.000Z') },
    ],
    comp_lke: [
      { id: 'emp_2', employeeCode: 'LKE-001', joinedAt: new Date('2025-01-01T00:00:00.000Z') },
    ],
  }

  const leaveTypesByCompany: Record<
    string,
    Array<{ id: string; companyId: string; name: string; isUnpaid: boolean; accrualRule: { frequency: string; amount: string } }>
  > = {
    comp_lqs: [
      {
        id: 'lt_cl_lqs',
        companyId: 'comp_lqs',
        name: 'Casual Leave',
        isUnpaid: false,
        accrualRule: { frequency: 'MONTHLY', amount: '1.50' },
      },
    ],
    comp_lke: [
      {
        id: 'lt_cl_lke',
        companyId: 'comp_lke',
        name: 'Casual Leave',
        isUnpaid: false,
        accrualRule: { frequency: 'MONTHLY', amount: '1.00' },
      },
    ],
  }

  const db = {
    company: {
      findUnique: vi.fn(async ({ where }: { where: { id: string } }) => {
        return companies.find((c) => c.id === where.id) ?? null
      }),
    },
    employee: {
      findMany: vi.fn(async ({ where }: { where: { assignments?: { some?: { companyId: string } } } }) => {
        const companyId = where?.assignments?.some?.companyId
        return companyId ? (employeesByCompany[companyId] ?? []) : []
      }),
    },
    leaveType: {
      findMany: vi.fn(async ({ where }: { where: { companyId: string } }) => {
        return leaveTypesByCompany[where.companyId] ?? []
      }),
    },
    leaveBalance: {
      findUnique: vi.fn(
        async ({
          where,
        }: {
          where: { employeeId_leaveTypeId_year: { employeeId: string; leaveTypeId: string; year: number } }
        }) => {
          const key = where.employeeId_leaveTypeId_year
          return (
            balances.find(
              (b) => b.employeeId === key.employeeId && b.leaveTypeId === key.leaveTypeId && b.year === key.year
            ) ?? null
          )
        }
      ),
      create: vi.fn(async ({ data }: { data: Omit<MockBalanceRow, 'id'> }) => {
        const row: MockBalanceRow = { id: `bal_${seq++}`, ...data }
        balances.push(row)
        return row
      }),
      update: vi.fn(
        async ({
          where,
          data,
        }: {
          where: { id: string }
          data: { credited: Prisma.Decimal; lastAccruedMonth: number }
        }) => {
          const idx = balances.findIndex((b) => b.id === where.id)
          if (idx === -1) throw new Error('Balance not found')
          balances[idx] = { ...balances[idx], ...data }
          return balances[idx]
        }
      ),
      findMany: vi.fn(async ({ where }: { where: { year: number; leaveType: { companyId: string } } }) => {
        const ltIds = new Set((leaveTypesByCompany[where.leaveType.companyId] ?? []).map((lt) => lt.id))
        return balances
          .filter((b) => b.year === where.year && ltIds.has(b.leaveTypeId))
          .map((b) => ({
            ...b,
            employee: { employeeCode: 'LQS-001', user: { name: 'Asha Rao' } },
            leaveType: { name: 'Casual Leave' },
          }))
      }),
    },
    $transaction: vi.fn(async <T>(cb: (tx: typeof db) => Promise<T>): Promise<T> => {
      const snapshot = balances.map((b) => ({ ...b }))
      try {
        return await cb(db)
      } catch (err) {
        balances = snapshot
        throw err
      }
    }),
  }

  return {
    mockDb: db,
    mockLogAudit: vi.fn().mockResolvedValue({ id: 'audit_1' }),
    resetBalances: () => {
      balances = []
      seq = 1
    },
    getBalances: () => balances,
  }
})

vi.mock('@/lib/db', () => ({ db: mockDb }))

// Mock api-auth using hoisted state
const apiAuthState = vi.hoisted(() => ({
  auth: null as AuthContext | null,
  scopedIds: null as string[] | null,
}))

vi.mock('@/lib/api-auth', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/api-auth')>()
  return {
    ...actual,
    requireAuth: vi.fn(async (allowedRoles?: string[]) => {
      if (!apiAuthState.auth) throw new actual.ApiError(401, 'Unauthorized')
      if (allowedRoles && !allowedRoles.includes(apiAuthState.auth.role)) {
        throw new actual.ApiError(403, 'Forbidden: insufficient permissions')
      }
      return apiAuthState.auth
    }),
    getScopedCompanyIds: vi.fn(async () => apiAuthState.scopedIds),
  }
})

vi.mock('@/lib/audit', () => ({
  logAudit: mockLogAudit,
}))

function setAuth(ctx: Partial<AuthContext> | null, scopedIds: string[] | null = null) {
  apiAuthState.auth = ctx
    ? ({
        userId: ctx.userId || 'user_hr_1',
        role: ctx.role || ROLES.HR,
        employeeId: ctx.employeeId ?? null,
        name: ctx.name || 'HR User',
      } as AuthContext)
    : null
  apiAuthState.scopedIds = scopedIds
}

function postAccrual(body: Record<string, unknown>) {
  return POST(
    new Request('http://localhost/api/leave/accrual', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    })
  )
}

describe('/api/leave/accrual', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    resetBalances()
    setAuth(null, null)
  })

  it('allows HR to run accrual for their scoped company (200, creditedRecords > 0) and writes LEAVE_ACCRUAL_RUN audit', async () => {
    setAuth({ userId: 'hr_lqs', role: ROLES.HR }, ['comp_lqs'])

    const res = await postAccrual({ companyId: 'comp_lqs', year: 2026, month: 3 })
    expect(res.status).toBe(200)
    const json = await res.json()
    expect(json.ok).toBe(true)
    expect(json.data.creditedRecords).toBe(1)
    expect(json.data.skippedRecords).toBe(0)
    expect(json.data.dryRun).toBe(false)

    const rows = getBalances()
    expect(rows).toHaveLength(1)
    expect(rows[0].credited.toFixed(2)).toBe('1.50')
    expect(rows[0].lastAccruedMonth).toBe(3)

    expect(mockLogAudit).toHaveBeenCalledWith(
      mockDb,
      'hr_lqs',
      AUDIT_ACTIONS.LEAVE_ACCRUAL_RUN,
      'Company',
      'comp_lqs',
      expect.objectContaining({
        year: 2026,
        month: 3,
        dryRun: false,
        creditedRecords: 1,
        skippedRecords: 0,
      })
    )
  })

  it('returns 403 when HR targets a company outside their scope', async () => {
    setAuth({ userId: 'hr_lqs', role: ROLES.HR }, ['comp_lqs'])

    const res = await postAccrual({ companyId: 'comp_lke', year: 2026, month: 3 })
    expect(res.status).toBe(403)
    expect(getBalances()).toHaveLength(0)

    const getRes = await GET(new Request('http://localhost/api/leave/accrual?companyId=comp_lke&year=2026'))
    expect(getRes.status).toBe(403)
  })

  it('returns 403 for EMPLOYEE and MANAGER roles', async () => {
    for (const role of [ROLES.EMPLOYEE, ROLES.MANAGER]) {
      setAuth({ userId: `user_${role}`, role }, ['comp_lqs'])

      const postRes = await postAccrual({ companyId: 'comp_lqs', year: 2026, month: 3 })
      expect(postRes.status).toBe(403)

      const getRes = await GET(new Request('http://localhost/api/leave/accrual?companyId=comp_lqs&year=2026'))
      expect(getRes.status).toBe(403)
    }
  })

  it('is idempotent when running the same year+month twice (second call skips and does not double credited)', async () => {
    setAuth({ userId: 'hr_lqs', role: ROLES.HR }, ['comp_lqs'])

    const first = await postAccrual({ companyId: 'comp_lqs', year: 2026, month: 5 })
    expect(first.status).toBe(200)
    const firstJson = await first.json()
    expect(firstJson.data.creditedRecords).toBe(1)

    const second = await postAccrual({ companyId: 'comp_lqs', year: 2026, month: 5 })
    expect(second.status).toBe(200)
    const secondJson = await second.json()
    expect(secondJson.data.creditedRecords).toBe(0)
    expect(secondJson.data.skippedRecords).toBe(1)

    const rows = getBalances()
    expect(rows).toHaveLength(1)
    expect(rows[0].credited.toFixed(2)).toBe('1.50')
  })

  it('rejects future periods with 400 and exact message', async () => {
    setAuth({ userId: 'hr_lqs', role: ROLES.HR }, ['comp_lqs'])

    const res = await postAccrual({ companyId: 'comp_lqs', year: 2099, month: 1 })
    expect(res.status).toBe(400)
    const json = await res.json()
    expect(json.error).toBe('Cannot run accrual for a future period')
  })

  it('supports dryRun: true, returning preview counts without writing to LeaveBalance', async () => {
    setAuth({ userId: 'hr_lqs', role: ROLES.HR }, ['comp_lqs'])

    const res = await postAccrual({ companyId: 'comp_lqs', year: 2026, month: 4, dryRun: true })
    expect(res.status).toBe(200)
    const json = await res.json()
    expect(json.ok).toBe(true)
    expect(json.data.dryRun).toBe(true)
    expect(json.data.creditedRecords).toBe(1)
    expect(json.data.skippedRecords).toBe(0)

    // Rollback must leave LeaveBalance completely untouched
    expect(getBalances()).toHaveLength(0)

    // Audit row is still recorded with dryRun: true
    expect(mockLogAudit).toHaveBeenCalledWith(
      mockDb,
      'hr_lqs',
      AUDIT_ACTIONS.LEAVE_ACCRUAL_RUN,
      'Company',
      'comp_lqs',
      expect.objectContaining({
        year: 2026,
        month: 4,
        dryRun: true,
        creditedRecords: 1,
      })
    )
  })
})
