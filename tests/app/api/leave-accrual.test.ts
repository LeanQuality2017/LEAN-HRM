import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { Prisma } from '@prisma/client'
import { ROLES, AUDIT_ACTIONS } from '@/lib/constants'
import type { AuthContext } from '@/lib/api-auth'
import { GET, POST } from '@/app/api/leave/accrual/route'
import { snapshotOpeningLeaveBalances } from '@/lib/leave/accrual-runner'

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

interface MockLedgerRow {
  id: string
  companyId: string
  employeeId: string
  leaveTypeId: string
  year: number
  month: number
  entryType: string
  deltaDays: Prisma.Decimal
  ruleSnapshot?: string | null
  reason?: string | null
  runId?: string | null
  actorUserId?: string | null
}

interface MockRunRow {
  id: string
  companyId: string
  year: number
  month: number
  dryRun: boolean
  status: string
  totalEmployees: number
  processedRecords: number
  creditedRecords: number
  skippedRecords: number
  writtenRecords: number
  errorSummary?: string | null
  startedById?: string | null
  finishedAt?: Date | null
}

const {
  mockDb,
  mockLogAudit,
  resetBalances,
  getBalances,
  getLedgers,
  getRuns,
} = vi.hoisted(() => {
  let balances: MockBalanceRow[] = []
  let ledgers: MockLedgerRow[] = []
  let runs: MockRunRow[] = []
  let seq = 1

  const companies = [
    { id: 'comp_lqs', code: 'LQS', name: 'LeanQuality Solutions', isActive: true, timezone: 'Asia/Kolkata' },
    { id: 'comp_lke', code: 'LKE', name: 'Lean K Services', isActive: true, timezone: 'Asia/Kolkata' },
    { id: 'comp_multi', code: 'MLT', name: 'Multi Staff Co', isActive: true, timezone: 'Asia/Kolkata' },
    { id: 'comp_qtr', code: 'QTR', name: 'Quarterly Co', isActive: true, timezone: 'Asia/Kolkata' },
  ]

  const employeesByCompany: Record<string, Array<{ id: string; employeeCode: string; joinedAt: Date }>> = {
    comp_lqs: [
      { id: 'emp_1', employeeCode: 'LQS-001', joinedAt: new Date('2025-01-01T00:00:00.000Z') },
    ],
    comp_lke: [
      { id: 'emp_2', employeeCode: 'LKE-001', joinedAt: new Date('2025-01-01T00:00:00.000Z') },
    ],
    comp_multi: [
      { id: 'emp_m1', employeeCode: 'MLT-001', joinedAt: new Date('2025-01-01T00:00:00.000Z') },
      { id: 'emp_m2', employeeCode: 'MLT-002', joinedAt: new Date('2025-01-01T00:00:00.000Z') },
    ],
    comp_qtr: [
      { id: 'emp_q1', employeeCode: 'QTR-001', joinedAt: new Date('2025-01-01T00:00:00.000Z') },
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
    comp_multi: [
      {
        id: 'lt_cl_multi',
        companyId: 'comp_multi',
        name: 'Casual Leave',
        isUnpaid: false,
        accrualRule: { frequency: 'MONTHLY', amount: '1.50' },
      },
    ],
    comp_qtr: [
      {
        id: 'lt_qtr',
        companyId: 'comp_qtr',
        name: 'Quarterly Leave',
        isUnpaid: false,
        accrualRule: { frequency: 'QUARTERLY', amount: '4.50' },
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
      findMany: vi.fn(
        async ({
          where,
        }: {
          where: {
            year?: number
            leaveType: { companyId: string }
            OR?: Array<{ credited?: { gt: Prisma.Decimal }; lastAccruedMonth?: { not: null } }>
          }
        }) => {
          const ltIds = new Set((leaveTypesByCompany[where.leaveType.companyId] ?? []).map((lt) => lt.id))
          return balances
            .filter((b) => {
              if (where.year !== undefined && b.year !== where.year) return false
              if (!ltIds.has(b.leaveTypeId)) return false
              if (where.OR) {
                return b.credited.greaterThan(0) || b.lastAccruedMonth !== null
              }
              return true
            })
            .map((b) => ({
              ...b,
              employee: { employeeCode: 'LQS-001', user: { name: 'Asha Rao' } },
              leaveType: { name: 'Casual Leave' },
            }))
        }
      ),
    },
    leaveAccrualRun: {
      create: vi.fn(async ({ data }: { data: Partial<MockRunRow> & { companyId: string; year: number; month: number } }) => {
        const row: MockRunRow = {
          id: `run_${seq++}`,
          companyId: data.companyId,
          year: data.year,
          month: data.month,
          dryRun: data.dryRun ?? false,
          status: data.status ?? 'RUNNING',
          totalEmployees: data.totalEmployees ?? 0,
          processedRecords: data.processedRecords ?? 0,
          creditedRecords: data.creditedRecords ?? 0,
          skippedRecords: data.skippedRecords ?? 0,
          writtenRecords: data.writtenRecords ?? 0,
          errorSummary: data.errorSummary ?? null,
          startedById: data.startedById ?? null,
          finishedAt: data.finishedAt ?? null,
        }
        runs.push(row)
        return row
      }),
      update: vi.fn(async ({ where, data }: { where: { id: string }; data: Partial<MockRunRow> }) => {
        const idx = runs.findIndex((r) => r.id === where.id)
        if (idx === -1) throw new Error('Run not found')
        runs[idx] = { ...runs[idx], ...data }
        return runs[idx]
      }),
    },
    leaveAccrualLedger: {
      findFirst: vi.fn(
        async ({
          where,
        }: {
          where: { employeeId: string; leaveTypeId: string; year: number; month?: number; entryType: string }
        }) => {
          return (
            ledgers.find(
              (l) =>
                l.employeeId === where.employeeId &&
                l.leaveTypeId === where.leaveTypeId &&
                l.year === where.year &&
                (where.month === undefined || l.month === where.month) &&
                l.entryType === where.entryType
            ) ?? null
          )
        }
      ),
      findMany: vi.fn(
        async ({
          where,
        }: {
          where: { companyId?: string; year?: number; month?: number; entryType?: string }
        }) => {
          return ledgers.filter(
            (l) =>
              (!where.companyId || l.companyId === where.companyId) &&
              (where.year === undefined || l.year === where.year) &&
              (where.month === undefined || l.month === where.month) &&
              (!where.entryType || l.entryType === where.entryType)
          )
        }
      ),
      count: vi.fn(async ({ where }: { where: { runId?: string } }) => {
        return ledgers.filter((l) => !where.runId || l.runId === where.runId).length
      }),
      groupBy: vi.fn(
        async ({
          where,
        }: {
          where: { companyId?: string; year?: number }
        }) => {
          const grouped = new Map<string, { employeeId: string; leaveTypeId: string; year: number; sum: Prisma.Decimal }>()
          for (const l of ledgers) {
            if (where.companyId && l.companyId !== where.companyId) continue
            if (where.year !== undefined && l.year !== where.year) continue
            const key = `${l.employeeId}:${l.leaveTypeId}:${l.year}`
            const prev = grouped.get(key) ?? {
              employeeId: l.employeeId,
              leaveTypeId: l.leaveTypeId,
              year: l.year,
              sum: new Prisma.Decimal('0.00'),
            }
            prev.sum = prev.sum.add(l.deltaDays)
            grouped.set(key, prev)
          }
          return Array.from(grouped.values()).map((g) => ({
            employeeId: g.employeeId,
            leaveTypeId: g.leaveTypeId,
            year: g.year,
            _sum: { deltaDays: g.sum },
          }))
        }
      ),
      create: vi.fn(async ({ data }: { data: Omit<MockLedgerRow, 'id'> }) => {
        const dup = ledgers.find(
          (l) =>
            l.employeeId === data.employeeId &&
            l.leaveTypeId === data.leaveTypeId &&
            l.year === data.year &&
            l.month === data.month &&
            l.entryType === data.entryType
        )
        if (dup) {
          const err = new Error('Unique constraint failed') as Error & { code: string }
          err.code = 'P2002'
          throw err
        }
        const row: MockLedgerRow = { id: `led_${seq++}`, ...data }
        ledgers.push(row)
        return row
      }),
    },
    $transaction: vi.fn(async <T>(cb: (tx: typeof db) => Promise<T>): Promise<T> => {
      const balSnapshot = balances.map((b) => ({ ...b }))
      const ledSnapshot = ledgers.map((l) => ({ ...l }))
      try {
        return await cb(db)
      } catch (err) {
        balances = balSnapshot
        ledgers = ledSnapshot
        throw err
      }
    }),
  }

  return {
    mockDb: db,
    mockLogAudit: vi.fn().mockResolvedValue({ id: 'audit_1' }),
    resetBalances: () => {
      balances = []
      ledgers = []
      runs = []
      seq = 1
    },
    getBalances: () => balances,
    getLedgers: () => ledgers,
    getRuns: () => runs,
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
  let prevLedgerStart: string | undefined

  beforeEach(() => {
    vi.clearAllMocks()
    resetBalances()
    setAuth(null, null)
    prevLedgerStart = process.env.LEAVE_ACCRUAL_LEDGER_START
    process.env.LEAVE_ACCRUAL_LEDGER_START = '2026-01'
  })

  afterEach(() => {
    if (prevLedgerStart === undefined) {
      delete process.env.LEAVE_ACCRUAL_LEDGER_START
    } else {
      process.env.LEAVE_ACCRUAL_LEDGER_START = prevLedgerStart
    }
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

    // Rollback/read-only dry-run must leave LeaveBalance, LeaveAccrualLedger, and LeaveAccrualRun untouched
    expect(getBalances()).toHaveLength(0)
    expect(getLedgers()).toHaveLength(0)
    expect(getRuns()).toHaveLength(0)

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

  it('retries safely on P2002 concurrent first-time balance creation without double-crediting', async () => {
    setAuth({ userId: 'hr_lqs', role: ROLES.HR }, ['comp_lqs'])

    const origTx = mockDb.$transaction.getMockImplementation()!
    const baseBalCreate = mockDb.leaveBalance.create.getMockImplementation()!
    const baseLedCreate = mockDb.leaveAccrualLedger.create.getMockImplementation()!
    let racedOnce = false
    mockDb.$transaction.mockImplementationOnce(async (cb) => {
      try {
        return await origTx(cb)
      } catch (err) {
        if (!racedOnce) {
          racedOnce = true
          // Simulate the winning concurrent request having committed both ledger + balance rows
          await baseLedCreate({
            data: {
              companyId: 'comp_lqs',
              employeeId: 'emp_1',
              leaveTypeId: 'lt_cl_lqs',
              year: 2026,
              month: 6,
              entryType: 'ACCRUAL',
              deltaDays: new Prisma.Decimal('1.50'),
              runId: 'run_other',
              actorUserId: 'hr_lqs',
            },
          })
          await baseBalCreate({
            data: {
              employeeId: 'emp_1',
              leaveTypeId: 'lt_cl_lqs',
              year: 2026,
              credited: new Prisma.Decimal('1.50'),
              used: new Prisma.Decimal('0.00'),
              carriedForward: new Prisma.Decimal('0.00'),
              lapsed: new Prisma.Decimal('0.00'),
              lastAccruedMonth: 6,
            },
          })
        }
        throw err
      }
    })
    mockDb.leaveBalance.create.mockImplementationOnce(async () => {
      const err = new Error('Unique constraint failed') as Error & { code: string }
      err.code = 'P2002'
      throw err
    })

    const res = await postAccrual({ companyId: 'comp_lqs', year: 2026, month: 6 })
    expect(res.status).toBe(200)
    const json = await res.json()
    expect(json.data.creditedRecords).toBe(0)
    expect(json.data.skippedRecords).toBe(1)

    const rows = getBalances()
    expect(rows).toHaveLength(1)
    expect(rows[0].credited.toFixed(2)).toBe('1.50')
    expect(rows[0].lastAccruedMonth).toBe(6)
    expect(getLedgers()).toHaveLength(1)
  })

  it('audits partial progress on mid-run failure and resumes cleanly on rerun', async () => {
    setAuth({ userId: 'hr_multi', role: ROLES.HR }, ['comp_multi'])

    const baseCreate = mockDb.leaveBalance.create.getMockImplementation()!
    let createCalls = 0
    mockDb.leaveBalance.create.mockImplementation(async ({ data }) => {
      createCalls++
      if (createCalls === 2) {
        throw new Error('Transient connection failure on second employee')
      }
      return baseCreate({ data })
    })

    try {
      const failRes = await postAccrual({ companyId: 'comp_multi', year: 2026, month: 6 })
      expect(failRes.status).toBe(500)

      // First employee persisted both balance and ledger; second employee rolled back both
      const rowsAfterFail = getBalances()
      expect(rowsAfterFail).toHaveLength(1)
      expect(rowsAfterFail[0].employeeId).toBe('emp_m1')
      expect(rowsAfterFail[0].credited.toFixed(2)).toBe('1.50')
      expect(getLedgers()).toHaveLength(1)
      expect(getRuns()[0]?.status).toBe('PARTIAL_FAILED')

      // Partial failure must not be silently unaudited
      expect(mockLogAudit).toHaveBeenCalledWith(
        mockDb,
        'hr_multi',
        AUDIT_ACTIONS.LEAVE_ACCRUAL_RUN,
        'Company',
        'comp_multi',
        expect.objectContaining({
          dryRun: false,
          partial: true,
          writtenRecords: 1,
          creditedRecords: 1,
          processedRecords: 1,
          error: 'Transient connection failure on second employee',
        })
      )
    } finally {
      mockDb.leaveBalance.create.mockImplementation(baseCreate)
    }

    // Rerun same month -> resumes for emp_m2 without double-crediting emp_m1
    const rerunRes = await postAccrual({ companyId: 'comp_multi', year: 2026, month: 6 })
    expect(rerunRes.status).toBe(200)
    const rerunJson = await rerunRes.json()
    expect(rerunJson.data.creditedRecords).toBe(1)
    expect(rerunJson.data.skippedRecords).toBe(1)

    const rowsAfterRerun = getBalances()
    expect(rowsAfterRerun).toHaveLength(2)
    expect(rowsAfterRerun.find((r) => r.employeeId === 'emp_m1')?.credited.toFixed(2)).toBe('1.50')
    expect(rowsAfterRerun.find((r) => r.employeeId === 'emp_m2')?.credited.toFixed(2)).toBe('1.50')
    expect(getLedgers()).toHaveLength(2)
  })

  it('logs redacted error when partial-failure audit write rejects without altering 500 error shape', async () => {
    setAuth({ userId: 'hr_multi', role: ROLES.HR }, ['comp_multi'])

    const baseCreate = mockDb.leaveBalance.create.getMockImplementation()!
    let createCalls = 0
    mockDb.leaveBalance.create.mockImplementation(async ({ data }) => {
      createCalls++
      if (createCalls === 2) {
        throw new Error('Transient DB error on second employee')
      }
      return baseCreate({ data })
    })
    mockLogAudit.mockRejectedValueOnce(new Error('Audit DB write failed postgresql://user:secret@host/db'))
    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {})

    try {
      const failRes = await postAccrual({ companyId: 'comp_multi', year: 2026, month: 6 })
      expect(failRes.status).toBe(500)
      const json = await failRes.json()
      expect(json).toEqual({ error: 'Internal server error' })

      expect(errSpy).toHaveBeenCalledWith(
        '[LEAVE_ACCRUAL_AUDIT_FAILED]',
        expect.objectContaining({
          companyId: 'comp_multi',
          year: 2026,
          month: 6,
          writtenRecords: 1,
          error: expect.objectContaining({
            message: expect.not.stringContaining('secret'),
          }),
        })
      )
    } finally {
      errSpy.mockRestore()
      mockDb.leaveBalance.create.mockImplementation(baseCreate)
    }
  })

  it('blocks periods preceding configured LEAVE_ACCRUAL_LEDGER_START with 400 and allows >= start', async () => {
    setAuth({ userId: 'hr_lqs', role: ROLES.HR }, ['comp_lqs'])
    const prev = process.env.LEAVE_ACCRUAL_LEDGER_START
    process.env.LEAVE_ACCRUAL_LEDGER_START = '2026-04'
    try {
      const blocked = await postAccrual({ companyId: 'comp_lqs', year: 2026, month: 3 })
      expect(blocked.status).toBe(400)
      const blockedJson = await blocked.json()
      expect(blockedJson.error).toContain('2026-03')
      expect(blockedJson.error).toContain('2026-04')
      expect(getBalances()).toHaveLength(0)
      expect(getLedgers()).toHaveLength(0)
      expect(getRuns()).toHaveLength(0)

      const allowed = await postAccrual({ companyId: 'comp_lqs', year: 2026, month: 4 })
      expect(allowed.status).toBe(200)
      expect(getLedgers()).toHaveLength(1)
    } finally {
      if (prev === undefined) {
        delete process.env.LEAVE_ACCRUAL_LEDGER_START
      } else {
        process.env.LEAVE_ACCRUAL_LEDGER_START = prev
      }
    }
  })

  it('fails closed before any run or balance write when LEAVE_ACCRUAL_LEDGER_START is unset (even for old periods)', async () => {
    setAuth({ userId: 'hr_lqs', role: ROLES.HR }, ['comp_lqs'])
    delete process.env.LEAVE_ACCRUAL_LEDGER_START

    const res = await postAccrual({ companyId: 'comp_lqs', year: 2020, month: 1 })
    expect(res.status).toBe(500)
    const json = await res.json()
    expect(json).toEqual({
      error: 'LEAVE_ACCRUAL_LEDGER_START configuration is required for live leave accrual',
    })

    expect(getRuns()).toHaveLength(0)
    expect(getLedgers()).toHaveLength(0)
    expect(getBalances()).toHaveLength(0)
    expect(mockLogAudit).not.toHaveBeenCalled()
  })

  it('skips zero-credit months without writing ledger or balance rows while keeping response shape intact', async () => {
    setAuth({ userId: 'hr_qtr', role: ROLES.HR }, ['comp_qtr'])

    // Month 5 is not a quarterly credit month (credits land in Jul/Oct/Jan) -> 0.00 credit
    const res = await postAccrual({ companyId: 'comp_qtr', year: 2026, month: 5 })
    expect(res.status).toBe(200)
    const json = await res.json()
    expect(json).toEqual({
      ok: true,
      data: {
        companyId: 'comp_qtr',
        year: 2026,
        month: 5,
        totalEmployees: 1,
        processedRecords: 1,
        creditedRecords: 0,
        skippedRecords: 1,
        dryRun: false,
      },
    })

    expect(getLedgers()).toHaveLength(0)
    expect(getBalances()).toHaveLength(0)
    expect(getRuns()).toHaveLength(1)
    expect(getRuns()[0]?.status).toBe('COMPLETED')
    expect(getRuns()[0]?.writtenRecords).toBe(0)
  })

  it('blocks live accrual when a positive legacy balance has no opening ledger until explicitly snapshotted', async () => {
    setAuth({ userId: 'hr_lqs', role: ROLES.HR }, ['comp_lqs'])

    await mockDb.leaveBalance.create({
      data: {
        employeeId: 'emp_1',
        leaveTypeId: 'lt_cl_lqs',
        year: 2026,
        credited: new Prisma.Decimal('7.50'),
        used: new Prisma.Decimal('0.00'),
        carriedForward: new Prisma.Decimal('0.00'),
        lapsed: new Prisma.Decimal('0.00'),
        lastAccruedMonth: 5,
      },
    })

    // Before baseline snapshot: live accrual must fail closed without changing balance, ledger, or runs
    const blockedRes = await postAccrual({ companyId: 'comp_lqs', year: 2026, month: 6 })
    expect(blockedRes.status).toBe(409)
    const blockedJson = await blockedRes.json()
    expect(blockedJson.error).toContain('do not reconcile with LeaveAccrualLedger')

    expect(getBalances()).toHaveLength(1)
    expect(getBalances()[0].credited.toFixed(2)).toBe('7.50')
    expect(getBalances()[0].lastAccruedMonth).toBe(5)
    expect(getLedgers()).toHaveLength(0)
    expect(getRuns()).toHaveLength(0)

    // Explicit baseline snapshot creates OPENING_LEGACY without altering balance
    const snap = await snapshotOpeningLeaveBalances({
      companyId: 'comp_lqs',
      year: 2026,
      actorUserId: 'hr_lqs',
    })
    expect(snap.createdSnapshots).toBe(1)
    expect(getLedgers()).toHaveLength(1)
    expect(getLedgers()[0].entryType).toBe('OPENING_LEGACY')
    expect(getLedgers()[0].deltaDays.toFixed(2)).toBe('7.50')
    expect(getBalances()[0].credited.toFixed(2)).toBe('7.50')

    // After explicit snapshot: live accrual succeeds with unchanged response shape and credits 1.50 -> 9.00
    const liveRes = await postAccrual({ companyId: 'comp_lqs', year: 2026, month: 6 })
    expect(liveRes.status).toBe(200)
    const liveJson = await liveRes.json()
    expect(liveJson).toEqual({
      ok: true,
      data: {
        companyId: 'comp_lqs',
        year: 2026,
        month: 6,
        totalEmployees: 1,
        processedRecords: 1,
        creditedRecords: 1,
        skippedRecords: 0,
        dryRun: false,
      },
    })
    expect(getBalances()[0].credited.toFixed(2)).toBe('9.00')
    expect(getBalances()[0].lastAccruedMonth).toBe(6)
    expect(getLedgers()).toHaveLength(2)
  })
})
