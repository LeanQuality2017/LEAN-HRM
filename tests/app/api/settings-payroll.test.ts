import { describe, it, expect, vi, beforeEach } from 'vitest'
import { Prisma } from '@prisma/client'
import type { AuthContext } from '@/lib/api-auth'
import { getNextPayrollMonth } from '@/lib/payroll/policy'

const { mockDb, mockLogAudit, getAuth, setAuth, getAdminIds, setAdminIds } = vi.hoisted(() => {
  let auth: AuthContext | null = null
  let adminIds: string[] | null = null

  const tx = {
    $executeRaw: vi.fn().mockResolvedValue(1),
    companyPayRuleVersion: {
      findUnique: vi.fn(),
      findMany: vi.fn(),
      create: vi.fn(),
    },
    companyPayRule: {
      findUnique: vi.fn(),
    },
  }

  const db = {
    company: {
      findUnique: vi.fn(),
    },
    companyPayRule: {
      findUnique: vi.fn(),
    },
    companyPayRuleVersion: {
      findMany: vi.fn(),
    },
    $transaction: vi.fn(async (cb: (client: typeof tx) => Promise<unknown>) => cb(tx)),
    __tx: tx,
  }

  return {
    mockDb: db,
    mockLogAudit: vi.fn().mockResolvedValue({}),
    getAuth: () => auth,
    setAuth: (ctx: AuthContext | null) => {
      auth = ctx
    },
    getAdminIds: () => adminIds,
    setAdminIds: (ids: string[] | null) => {
      adminIds = ids
    },
  }
})

vi.mock('@/lib/db', () => ({ db: mockDb }))
vi.mock('@/lib/audit', () => ({ logAudit: mockLogAudit }))
vi.mock('@/lib/api-auth', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/api-auth')>()
  return {
    ...actual,
    requireAuth: vi.fn(async (roles?: string[]) => {
      const a = getAuth()
      if (!a) throw new actual.ApiError(401, 'Unauthorized')
      if (roles && roles.length > 0 && !roles.includes(a.role)) {
        throw new actual.ApiError(403, 'Forbidden: insufficient permissions')
      }
      return a
    }),
    getAdministeredCompanyIds: vi.fn(async () => getAdminIds()),
  }
})

import { GET, POST } from '@/app/api/settings/payroll/route'

const NEXT_MONTH = getNextPayrollMonth(new Date(), 'Asia/Kolkata')

function makePostRequest(body: Record<string, unknown>) {
  return new Request('http://localhost/api/settings/payroll', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })
}

const VALID_PAYLOAD = {
  companyId: 'comp_lqs',
  workingDaysBasis: 'FIXED_30',
  lopDeductionMode: 'BASIC',
  lopDivisor: null,
  otMultiplier: '0.00',
  payrollCutoffDay: 31,
  regularisationWindowDays: 30,
  currency: 'INR',
  timezone: 'Asia/Kolkata',
  effectiveMonth: NEXT_MONTH,
  changeReason: 'Approved organization payroll policy configuration',
}

describe('/api/settings/payroll route (Phase 08B.4C)', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mockDb.company.findUnique.mockResolvedValue({
      id: 'comp_lqs',
      code: 'LQS',
      name: 'LeanQuality Solutions India Pvt. Ltd.',
      type: 'NORMAL',
      timezone: 'Asia/Kolkata',
      isActive: true,
    })
    mockDb.__tx.companyPayRuleVersion.findUnique.mockResolvedValue(null)
    mockDb.__tx.companyPayRuleVersion.findMany.mockResolvedValue([])
    mockDb.__tx.companyPayRule.findUnique.mockResolvedValue(null)
    mockDb.__tx.companyPayRuleVersion.create.mockResolvedValue({
      id: 'ver_new',
      companyId: 'comp_lqs',
      workingDaysBasis: 'FIXED_30',
      lopDeductionMode: 'BASIC',
      lopDivisor: null,
      otMultiplier: new Prisma.Decimal('0.00'),
      payrollCutoffDay: 31,
      regularisationWindowDays: 30,
      currency: 'INR',
      timezone: 'Asia/Kolkata',
      effectiveFrom: new Date(`${NEXT_MONTH}-01T00:00:00.000Z`),
      changeReason: VALID_PAYLOAD.changeReason,
      createdAt: new Date(),
    })
  })

  it('denies HR and EMPLOYEE on both GET and POST (403)', async () => {
    for (const role of ['HR', 'EMPLOYEE']) {
      setAuth({ userId: `u_${role}`, role, employeeId: `e_${role}`, name: role })
      setAdminIds(['comp_lqs'])

      const getRes = await GET(new Request('http://localhost/api/settings/payroll?companyId=comp_lqs'))
      expect(getRes.status).toBe(403)

      const postRes = await POST(makePostRequest(VALID_PAYLOAD))
      expect(postRes.status).toBe(403)
    }
  })

  it('denies COMPANY_ADMIN for unauthorized company (403)', async () => {
    setAuth({ userId: 'u_ca', role: 'COMPANY_ADMIN', employeeId: 'e_ca', name: 'CA' })
    setAdminIds(['comp_lke'])

    const res = await POST(makePostRequest(VALID_PAYLOAD))
    expect(res.status).toBe(403)
    expect(mockDb.__tx.companyPayRuleVersion.create).not.toHaveBeenCalled()
  })

  it('rejects conflicting custom lopDivisor on FIXED_30 (400)', async () => {
    setAuth({ userId: 'u_sa', role: 'SUPER_ADMIN', employeeId: null, name: 'SA' })
    setAdminIds(null)

    const res = await POST(makePostRequest({ ...VALID_PAYLOAD, lopDivisor: '26' }))
    expect(res.status).toBe(400)
  })

  it('rejects past effective month (400)', async () => {
    setAuth({ userId: 'u_sa', role: 'SUPER_ADMIN', employeeId: null, name: 'SA' })
    setAdminIds(null)

    const res = await POST(makePostRequest({ ...VALID_PAYLOAD, effectiveMonth: '2026-01' }))
    expect(res.status).toBe(400)
  })

  it('rejects duplicate scheduled period with 409', async () => {
    setAuth({ userId: 'u_sa', role: 'SUPER_ADMIN', employeeId: null, name: 'SA' })
    setAdminIds(null)
    mockDb.__tx.companyPayRuleVersion.findUnique.mockResolvedValue({ id: 'existing_ver' })

    const res = await POST(makePostRequest(VALID_PAYLOAD))
    expect(res.status).toBe(409)
    expect(mockDb.__tx.companyPayRuleVersion.create).not.toHaveBeenCalled()
  })

  it('rejects positive OT multiplier under centralized zero-OT policy (400)', async () => {
    setAuth({ userId: 'u_sa', role: 'SUPER_ADMIN', employeeId: null, name: 'SA' })
    setAdminIds(null)

    const res = await POST(makePostRequest({ ...VALID_PAYLOAD, otMultiplier: '1.50' }))
    expect(res.status).toBe(400)
    const json = (await res.json()) as { error?: string; field?: string }
    expect(json.field).toBe('otMultiplier')
    expect(mockDb.__tx.companyPayRuleVersion.create).not.toHaveBeenCalled()
  })

  it('allows assigned COMPANY_ADMIN to schedule future policy and logs audit transactionally (201)', async () => {
    setAuth({ userId: 'u_ca', role: 'COMPANY_ADMIN', employeeId: 'e_ca', name: 'Company Admin' })
    setAdminIds(['comp_lqs'])

    const res = await POST(makePostRequest(VALID_PAYLOAD))
    expect(res.status).toBe(201)
    expect(mockDb.__tx.$executeRaw).toHaveBeenCalled()
    expect(mockDb.__tx.companyPayRuleVersion.create).toHaveBeenCalled()
    expect(mockLogAudit).toHaveBeenCalledWith(
      mockDb.__tx,
      'u_ca',
      'PAYROLL_POLICY_SCHEDULE',
      'CompanyPayRuleVersion',
      'ver_new',
      expect.objectContaining({
        companyId: 'comp_lqs',
        effectiveMonth: NEXT_MONTH,
      })
    )
    const json = (await res.json()) as { ok: boolean; data: { otMultiplier: string; effectiveLopDivisor: string } }
    expect(json.ok).toBe(true)
    expect(json.data.otMultiplier).toBe('0.00')
    expect(json.data.effectiveLopDivisor).toBe('30')
  })
})
