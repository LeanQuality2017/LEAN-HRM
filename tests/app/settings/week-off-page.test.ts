import { describe, it, expect, vi, beforeEach } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import type { PageAuthContext } from '@/lib/page-auth'

const { mockDb, getAuthContext, setAuthContext } = vi.hoisted(() => {
  let currentAuth: PageAuthContext | null = null

  const db = {
    company: {
      findMany: vi.fn(),
    },
  }

  return {
    mockDb: db,
    getAuthContext: () => currentAuth,
    setAuthContext: (ctx: PageAuthContext | null) => {
      currentAuth = ctx
    },
  }
})

vi.mock('@/lib/db', () => ({
  db: mockDb,
}))

vi.mock('@/lib/page-auth', () => ({
  requirePageAuth: vi.fn(async () => {
    const auth = getAuthContext()
    if (!auth) throw new Error('Unauthorized')
    return auth
  }),
}))

vi.mock('next/navigation', () => ({
  useRouter: () => ({
    push: vi.fn(),
    refresh: vi.fn(),
  }),
}))

import WeekOffPage from '@/app/(app)/settings/week-off/page'

describe('WeekOffPage', () => {
  const lqs = {
    id: 'comp_lqs',
    code: 'LQS',
    name: 'LeanQuality Solutions India Pvt. Ltd.',
    timezone: 'Asia/Kolkata',
    isActive: true,
    weeklyOffDays: [0],
  }
  const lke = {
    id: 'comp_lke',
    code: 'LKE',
    name: 'Lean K (KEI) Services (I) Pvt. Ltd.',
    timezone: 'Asia/Kolkata',
    isActive: true,
    weeklyOffDays: [0],
  }
  const ybw = {
    id: 'comp_ybw',
    code: 'YBW',
    name: 'Ybroworlld Placement Institute',
    timezone: 'Asia/Kolkata',
    isActive: true,
    weeklyOffDays: [0],
  }

  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('SUPER_ADMIN sees LQS, LKE, and YBW with Edit controls', async () => {
    setAuthContext({
      userId: 'user_sa_1',
      employeeId: null,
      role: 'SUPER_ADMIN',
      name: 'Super Admin',
      administeredCompanyIds: null,
      employedCompanyIds: [],
    })
    mockDb.company.findMany.mockResolvedValue([lqs, lke, ybw])

    const html = renderToStaticMarkup(await WeekOffPage())

    expect(html).toContain('LQS')
    expect(html).toContain('LKE')
    expect(html).toContain('YBW')
    expect(html).toContain('6 days / week')
    expect(html).toContain('>Actions<')
    expect(html).toContain('Edit')
  })

  it('COMPANY_ADMIN sees only administeredCompanyIds with Edit controls', async () => {
    setAuthContext({
      userId: 'user_ca_1',
      employeeId: 'emp_ca_1',
      role: 'COMPANY_ADMIN',
      name: 'Company Admin',
      administeredCompanyIds: ['comp_lqs', 'comp_lke'],
      employedCompanyIds: ['comp_lqs', 'comp_lke', 'comp_ybw'],
    })
    mockDb.company.findMany.mockResolvedValue([lqs, lke])

    const html = renderToStaticMarkup(await WeekOffPage())

    expect(mockDb.company.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: { in: ['comp_lqs', 'comp_lke'] } },
      })
    )
    expect(html).toContain('LQS')
    expect(html).toContain('LKE')
    expect(html).not.toContain('YBW')
    expect(html).toContain('>Actions<')
    expect(html).toContain('Edit')
  })

  it('HR sees read-only view with no Actions column or Edit button', async () => {
    setAuthContext({
      userId: 'user_hr_1',
      employeeId: 'emp_hr_1',
      role: 'HR',
      name: 'HR User',
      administeredCompanyIds: ['comp_lqs'],
      employedCompanyIds: ['comp_lqs', 'comp_lke'],
    })
    mockDb.company.findMany.mockResolvedValue([lqs])

    const html = renderToStaticMarkup(await WeekOffPage())

    expect(mockDb.company.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: { in: ['comp_lqs'] } },
      })
    )
    expect(html).toContain('Read-only view for your assigned companies.')
    expect(html).toContain('LQS')
    expect(html).not.toContain('>Actions<')
    expect(html).not.toContain('>Edit<')
  })

  it('renders empty state when user has no companies in scope', async () => {
    setAuthContext({
      userId: 'user_hr_empty',
      employeeId: 'emp_hr_empty',
      role: 'HR',
      name: 'HR Empty',
      administeredCompanyIds: [],
      employedCompanyIds: ['comp_lqs'],
    })

    const html = renderToStaticMarkup(await WeekOffPage())

    expect(mockDb.company.findMany).not.toHaveBeenCalled()
    expect(html).toContain('No companies in your scope.')
  })
})
