import { describe, it, expect, vi, beforeEach } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import type { PageAuthContext } from '@/lib/page-auth'

const { mockDb, getAuthContext, setAuthContext } = vi.hoisted(() => {
  let currentAuth: PageAuthContext | null = null

  const db = {
    company: {
      findMany: vi.fn(),
    },
    shift: {
      findMany: vi.fn(),
    },
    employee: {
      findMany: vi.fn().mockResolvedValue([]),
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
    refresh: vi.fn(),
  }),
}))

import ShiftsPage from '@/app/(app)/settings/shifts/page'
import { canDeleteShift } from '@/lib/shifts/format'

describe('ShiftsPage', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    setAuthContext({
      userId: 'user_hr_1',
      employeeId: 'emp_hr_1',
      role: 'HR',
      name: 'HR User',
      administeredCompanyIds: ['comp_alpha'],
      employedCompanyIds: ['comp_alpha'],
    })
  })

  it('HR sees only shifts of companies they administer', async () => {
    mockDb.company.findMany.mockResolvedValue([
      { id: 'comp_alpha', code: 'ALPHA', name: 'Alpha Technologies' },
    ])
    mockDb.shift.findMany.mockResolvedValue([
      {
        id: 'shift_1',
        companyId: 'comp_alpha',
        name: 'General Shift',
        startTime: '09:30',
        endTime: '18:30',
        breakMinutes: 60,
        graceMinutes: 15,
        isDefault: true,
        weekoffMultiplier: '2.00',
        company: { id: 'comp_alpha', code: 'ALPHA', name: 'Alpha Technologies' },
        _count: { assignments: 0 },
      },
    ])

    const html = renderToStaticMarkup(await ShiftsPage())

    expect(mockDb.company.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: { in: ['comp_alpha'] } },
      })
    )
    expect(mockDb.shift.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { companyId: { in: ['comp_alpha'] } },
      })
    )
    expect(html).toContain('ALPHA · Alpha Technologies')
    expect(html).toContain('General Shift')
    expect(html).not.toContain('BETA')
  })

  it('renders empty state text when there are no shifts', async () => {
    mockDb.company.findMany.mockResolvedValue([
      { id: 'comp_alpha', code: 'ALPHA', name: 'Alpha Technologies' },
    ])
    mockDb.shift.findMany.mockResolvedValue([])

    const html = renderToStaticMarkup(await ShiftsPage())

    expect(html).toContain('No shifts yet. Create the first shift for a company.')
  })

  it('renders overnight badge when endTime <= startTime', async () => {
    mockDb.company.findMany.mockResolvedValue([
      { id: 'comp_alpha', code: 'ALPHA', name: 'Alpha Technologies' },
    ])
    mockDb.shift.findMany.mockResolvedValue([
      {
        id: 'shift_night',
        companyId: 'comp_alpha',
        name: 'Night Shift',
        startTime: '22:00',
        endTime: '06:00',
        breakMinutes: 45,
        graceMinutes: 10,
        isDefault: false,
        weekoffMultiplier: '2.00',
        company: { id: 'comp_alpha', code: 'ALPHA', name: 'Alpha Technologies' },
        _count: { assignments: 0 },
      },
    ])

    const html = renderToStaticMarkup(await ShiftsPage())

    expect(html).toContain('22:00 - 06:00')
    expect(html).toContain('overnight')
  })

  it('renders employee count and blocks delete when assignments > 0', async () => {
    mockDb.company.findMany.mockResolvedValue([
      { id: 'comp_alpha', code: 'ALPHA', name: 'Alpha Technologies' },
    ])
    mockDb.shift.findMany.mockResolvedValue([
      {
        id: 'shift_assigned',
        companyId: 'comp_alpha',
        name: 'Day Shift',
        startTime: '09:00',
        endTime: '18:00',
        breakMinutes: 60,
        graceMinutes: 15,
        isDefault: true,
        weekoffMultiplier: '2.00',
        company: { id: 'comp_alpha', code: 'ALPHA', name: 'Alpha Technologies' },
        _count: { assignments: 4 },
      },
    ])

    const html = renderToStaticMarkup(await ShiftsPage())

    expect(html).toContain('>4<')
    expect(canDeleteShift(4)).toBe(false)
  })
})
