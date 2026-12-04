import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

let currentAuth = {
  userId: 'u-sa',
  role: 'SUPER_ADMIN',
  employeeId: null as string | null,
  tokenVersion: 1,
  administeredCompanyIds: null as string[] | null,
  employedCompanyIds: [] as string[],
}

vi.mock('@/lib/api-auth', async () => {
  const actual = await vi.importActual<typeof import('@/lib/api-auth')>('@/lib/api-auth')
  return {
    ...actual,
    requireAuth: vi.fn(async (roles?: string[]) => {
      if (roles && !roles.includes(currentAuth.role)) {
        throw new actual.ApiError(403, 'Forbidden')
      }
      return currentAuth
    }),
    getScopedCompanyIds: vi.fn(async () => currentAuth.administeredCompanyIds),
  }
})

vi.mock('@/lib/db', () => ({
  db: {
    payrollRun: {
      findMany: vi.fn().mockResolvedValue([]),
      findUnique: vi.fn().mockResolvedValue({
        id: 'run_1',
        companyId: 'comp_a',
        month: 10,
        year: 2026,
        status: 'LOCKED',
      }),
      count: vi.fn().mockResolvedValue(0),
    },
    payrollLine: {
      findMany: vi.fn().mockResolvedValue([]),
      findUnique: vi.fn().mockResolvedValue(null),
      count: vi.fn().mockResolvedValue(0),
    },
    payroll: {
      findMany: vi.fn().mockResolvedValue([]),
      count: vi.fn().mockResolvedValue(0),
    },
    payrollAdjustment: {
      findMany: vi.fn().mockResolvedValue([]),
      findUnique: vi.fn().mockResolvedValue(null),
    },
  },
}))

import { GET as payrollGET, POST as payrollPOST } from '@/app/api/payroll/route'
import { GET as exceptionsGET, POST as exceptionsPOST } from '@/app/api/payroll/[id]/exceptions/route'
import { POST as revertPOST } from '@/app/api/payroll/[id]/revert/route'
import { GET as adjustmentsGET, POST as adjustmentsPOST } from '@/app/api/payroll/adjustments/route'
import { DELETE as adjustmentDELETE } from '@/app/api/payroll/adjustments/[id]/route'
import { GET as pdfGET } from '@/app/api/payroll/[id]/pdf/route'
import { checkPageAccess } from '@/lib/page-guard'

describe('Payroll production enablement gate (fail-closed default OFF)', () => {
  beforeEach(() => {
    currentAuth = {
      userId: 'u-sa',
      role: 'SUPER_ADMIN',
      employeeId: null,
      tokenVersion: 1,
      administeredCompanyIds: null,
      employedCompanyIds: [],
    }
    vi.stubEnv('NODE_ENV', 'production')
    delete process.env.ENABLE_PAYROLL
    delete process.env.ENABLE_DEMO_MODULES
  })

  afterEach(() => {
    vi.unstubAllEnvs()
  })

  it('blocks all payroll API endpoints and /payroll page in production when ENABLE_PAYROLL is unset (even with ENABLE_DEMO_MODULES=true)', async () => {
    vi.stubEnv('ENABLE_DEMO_MODULES', 'true')

    expect(checkPageAccess('SUPER_ADMIN', '/payroll')).toBe('/dashboard')

    const getRes = await payrollGET(new Request('http://localhost:3001/api/payroll'))
    expect(getRes.status).toBe(200)
    expect((await getRes.json()).data).toEqual([])

    const postRes = await payrollPOST(
      new Request('http://localhost:3001/api/payroll', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ month: 10, year: 2026 }),
      })
    )
    expect(postRes.status).toBe(403)

    const excGet = await exceptionsGET(
      new Request('http://localhost:3001/api/payroll/run_1/exceptions'),
      { params: Promise.resolve({ id: 'run_1' }) }
    )
    expect(excGet.status).toBe(403)

    const excPost = await exceptionsPOST(
      new Request('http://localhost:3001/api/payroll/run_1/exceptions', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ employeeId: 'e1', date: '2026-10-01', action: 'MARK_LOP' }),
      }),
      { params: Promise.resolve({ id: 'run_1' }) }
    )
    expect(excPost.status).toBe(403)

    const revPost = await revertPOST(
      new Request('http://localhost:3001/api/payroll/run_1/revert', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ reason: 'Valid revert reason' }),
      }),
      { params: Promise.resolve({ id: 'run_1' }) }
    )
    expect(revPost.status).toBe(403)

    const adjGet = await adjustmentsGET(new Request('http://localhost:3001/api/payroll/adjustments'))
    expect(adjGet.status).toBe(200)
    expect((await adjGet.json()).data).toEqual([])

    const adjPost = await adjustmentsPOST(
      new Request('http://localhost:3001/api/payroll/adjustments', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({}),
      })
    )
    expect(adjPost.status).toBe(403)

    const adjDel = await adjustmentDELETE(
      new Request('http://localhost:3001/api/payroll/adjustments/adj_1', {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ reason: 'Cancel' }),
      }),
      { params: Promise.resolve({ id: 'adj_1' }) }
    )
    expect(adjDel.status).toBe(403)

    const pdfRes = await pdfGET(
      new Request('http://localhost:3001/api/payroll/line_1/pdf'),
      { params: Promise.resolve({ id: 'line_1' }) }
    )
    expect(pdfRes.status).toBe(403)
  })

  it('opens payroll routes when ENABLE_PAYROLL="true" in production while preserving role and company-scope checks', async () => {
    vi.stubEnv('ENABLE_PAYROLL', 'true')

    expect(checkPageAccess('SUPER_ADMIN', '/payroll')).toBeNull()
    expect(checkPageAccess('COMPANY_ADMIN', '/payroll')).toBeNull()
    expect(checkPageAccess('EMPLOYEE', '/payroll')).toBeNull()
    expect(checkPageAccess('STUDENT', '/payroll')).toBe('/dashboard')

    // Out-of-scope COMPANY_ADMIN is still blocked (403) on exceptions and revert
    currentAuth = {
      userId: 'u-ca-b',
      role: 'COMPANY_ADMIN',
      employeeId: null,
      tokenVersion: 1,
      administeredCompanyIds: ['comp_b'],
      employedCompanyIds: [],
    }

    const outOfScopeExc = await exceptionsGET(
      new Request('http://localhost:3001/api/payroll/run_1/exceptions'),
      { params: Promise.resolve({ id: 'run_1' }) }
    )
    expect(outOfScopeExc.status).toBe(403)

    const outOfScopeRevert = await revertPOST(
      new Request('http://localhost:3001/api/payroll/run_1/revert', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ reason: 'Valid revert reason' }),
      }),
      { params: Promise.resolve({ id: 'run_1' }) }
    )
    expect(outOfScopeRevert.status).toBe(403)

    // HR and EMPLOYEE remain blocked (403) from admin-only adjustments and revert
    currentAuth = {
      userId: 'u-hr',
      role: 'HR',
      employeeId: 'emp_hr',
      tokenVersion: 1,
      administeredCompanyIds: ['comp_a'],
      employedCompanyIds: ['comp_a'],
    }
    const hrAdj = await adjustmentsGET(new Request('http://localhost:3001/api/payroll/adjustments'))
    expect(hrAdj.status).toBe(403)

    const hrRevert = await revertPOST(
      new Request('http://localhost:3001/api/payroll/run_1/revert', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ reason: 'Valid revert reason' }),
      }),
      { params: Promise.resolve({ id: 'run_1' }) }
    )
    expect(hrRevert.status).toBe(403)
  })
})
