import { describe, it, expect, vi, beforeEach } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import type { PageAuthContext } from '@/lib/page-auth'
import { checkPageAccess } from '@/lib/page-guard'
import { getVisibleNavItems } from '@/lib/nav'

const { mockDb, mockGetReadiness, mockGetPolicyState, getAuthContext, setAuthContext } = vi.hoisted(() => {
  let currentAuth: PageAuthContext | null = null

  const db = {
    company: {
      findMany: vi.fn(),
    },
  }

  return {
    mockDb: db,
    mockGetReadiness: vi.fn(),
    mockGetPolicyState: vi.fn(),
    getAuthContext: () => currentAuth,
    setAuthContext: (ctx: PageAuthContext | null) => {
      currentAuth = ctx
    },
  }
})

vi.mock('@/lib/db', () => ({ db: mockDb }))
vi.mock('@/lib/page-auth', () => ({
  requirePageAuth: vi.fn(async (allowedRoles?: string[]) => {
    const auth = getAuthContext()
    if (!auth) throw new Error('Unauthorized')
    if (allowedRoles && !allowedRoles.includes(auth.role)) {
      throw new Error('Forbidden')
    }
    return auth
  }),
}))
vi.mock('@/lib/payroll/readiness', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/payroll/readiness')>()
  return {
    ...actual,
    getCompanyPayrollReadiness: mockGetReadiness,
  }
})
vi.mock('@/lib/payroll/policy', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/payroll/policy')>()
  return {
    ...actual,
    getCompanyPayrollPolicyState: mockGetPolicyState,
  }
})
vi.mock('next/navigation', () => ({
  useRouter: () => ({ replace: vi.fn(), push: vi.fn(), refresh: vi.fn() }),
  usePathname: () => '/settings/payroll',
  useSearchParams: () => new URLSearchParams(),
}))

import PayrollSettingsPage from '@/app/(app)/settings/payroll/page'
import { evaluatePayrollReadiness } from '@/lib/payroll/readiness'

const LQS = { id: 'comp_lqs', code: 'LQS', name: 'LeanQuality Solutions India Pvt. Ltd.', type: 'NORMAL', timezone: 'Asia/Kolkata', isActive: true }
const LKE = { id: 'comp_lke', code: 'LKE', name: 'Lean K (KEI) Services (I) Pvt. Ltd.', type: 'NORMAL', timezone: 'Asia/Kolkata', isActive: true }
const YBW = { id: 'comp_ybw', code: 'YBW', name: 'Ybroworlld Placement Institute', type: 'INSTITUTE', timezone: 'Asia/Kolkata', isActive: true }

describe('PayrollSettingsPage access & rendering (Phase 08B.4B)', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mockGetPolicyState.mockResolvedValue({
      activePolicy: null,
      scheduledPolicies: [],
      history: [],
      currentMonth: '2026-12',
      nextSelectableMonth: '2027-01',
    })
  })

  it('allows SUPER_ADMIN and COMPANY_ADMIN via checkPageAccess and denies HR and EMPLOYEE', () => {
    expect(checkPageAccess('SUPER_ADMIN', '/settings/payroll')).toBeNull()
    expect(checkPageAccess('COMPANY_ADMIN', '/settings/payroll')).toBeNull()
    expect(checkPageAccess('HR', '/settings/payroll')).toBe('/dashboard')
    expect(checkPageAccess('EMPLOYEE', '/settings/payroll')).toBe('/dashboard')
  })

  it('exposes /settings/payroll in nav to SUPER_ADMIN and COMPANY_ADMIN even when operational payroll is disabled', () => {
    for (const role of ['SUPER_ADMIN', 'COMPANY_ADMIN']) {
      const hrefs = getVisibleNavItems(role, { payroll: false }).map((i) => i.href)
      expect(hrefs).toContain('/settings/payroll')
      expect(hrefs).not.toContain('/payroll')
    }
    for (const role of ['HR', 'EMPLOYEE']) {
      const hrefs = getVisibleNavItems(role, { payroll: true }).map((i) => i.href)
      expect(hrefs).not.toContain('/settings/payroll')
    }
  })

  it('SUPER_ADMIN sees company selector and unconfigured state without fabricated defaults', async () => {
    setAuthContext({
      userId: 'u_sa',
      employeeId: null,
      role: 'SUPER_ADMIN',
      name: 'Super Admin',
      administeredCompanyIds: null,
      employedCompanyIds: [],
    })
    mockDb.company.findMany.mockResolvedValue([LQS, LKE, YBW])
    mockGetReadiness.mockResolvedValue(
      evaluatePayrollReadiness({
        company: LQS,
        payRule: null,
        activeEmployees: [],
        runStatusCounts: [],
        operationalPayrollEnabled: false,
      })
    )

    const html = renderToStaticMarkup(await PayrollSettingsPage({ searchParams: Promise.resolve({}) }))

    expect(html).toContain('Payroll Settings')
    expect(html).toContain('Not configured')
    expect(html).toContain('Disabled (read-only phase)')
    expect(html).toContain('FIXED_30')
    expect(html).toContain('BASIC')
    expect(html).not.toContain('Save')
  })

  it('COMPANY_ADMIN is restricted to administeredCompanyIds and warns on unauthorized query', async () => {
    setAuthContext({
      userId: 'u_ca',
      employeeId: 'e_ca',
      role: 'COMPANY_ADMIN',
      name: 'Company Admin',
      administeredCompanyIds: ['comp_lqs'],
      employedCompanyIds: ['comp_lqs', 'comp_ybw'],
    })
    mockDb.company.findMany.mockResolvedValue([LQS])
    mockGetReadiness.mockResolvedValue(
      evaluatePayrollReadiness({
        company: LQS,
        payRule: null,
        activeEmployees: [],
        runStatusCounts: [],
        operationalPayrollEnabled: false,
      })
    )

    const html = renderToStaticMarkup(
      await PayrollSettingsPage({ searchParams: Promise.resolve({ company: 'YBW' }) })
    )

    expect(mockDb.company.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: { in: ['comp_lqs'] } },
      })
    )
    expect(mockGetReadiness).toHaveBeenCalledWith('comp_lqs')
    expect(html).toContain('is not in your authorized scope')
    expect(html).toContain('LQS')
  })

  it('rejects HR and EMPLOYEE server-side via requirePageAuth', async () => {
    for (const role of ['HR', 'EMPLOYEE']) {
      setAuthContext({
        userId: `u_${role}`,
        employeeId: `e_${role}`,
        role,
        name: role,
        administeredCompanyIds: ['comp_lqs'],
        employedCompanyIds: ['comp_lqs'],
      })
      await expect(PayrollSettingsPage({})).rejects.toThrow('Forbidden')
    }
  })

  it('renders empty state cleanly when user has zero administered companies', async () => {
    setAuthContext({
      userId: 'u_ca_empty',
      employeeId: 'e_ca_empty',
      role: 'COMPANY_ADMIN',
      name: 'Empty Admin',
      administeredCompanyIds: [],
      employedCompanyIds: ['comp_lqs'],
    })

    const html = renderToStaticMarkup(await PayrollSettingsPage({}))

    expect(mockDb.company.findMany).not.toHaveBeenCalled()
    expect(html).toContain('No authorized companies')
  })
})
