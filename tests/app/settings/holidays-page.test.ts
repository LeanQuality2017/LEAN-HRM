import { describe, it, expect, vi, beforeEach } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import type { PageAuthContext } from '@/lib/page-auth'

const { mockDb, getAuthContext, setAuthContext } = vi.hoisted(() => {
  let currentAuth: PageAuthContext | null = null

  const db = {
    company: {
      findMany: vi.fn(),
    },
    holiday: {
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

import HolidaysPage from '@/app/(app)/settings/holidays/page'

describe('HolidaysPage', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('non-admin (HR) sees no create, edit, or delete controls', async () => {
    setAuthContext({
      userId: 'user_hr_1',
      employeeId: 'emp_hr_1',
      role: 'HR',
      name: 'HR User',
      administeredCompanyIds: ['comp_alpha'],
      employedCompanyIds: ['comp_alpha'],
    })

    mockDb.company.findMany.mockResolvedValue([
      { id: 'comp_alpha', code: 'ALPHA', name: 'Alpha Technologies' },
    ])
    mockDb.holiday.findMany.mockResolvedValue([
      {
        id: 'hol_1',
        companyId: 'comp_alpha',
        date: new Date('2026-01-26T00:00:00.000Z'),
        name: 'Republic Day',
        isOptional: false,
        company: { code: 'ALPHA', name: 'Alpha Technologies' },
      },
    ])

    const html = renderToStaticMarkup(await HolidaysPage({ searchParams: Promise.resolve({ year: '2026' }) }))

    expect(html).toContain('Republic Day')
    expect(html).not.toContain('Add Holiday')
    expect(html).not.toContain('Edit Republic Day')
    expect(html).not.toContain('Delete Republic Day')
    expect(html).not.toContain('>Actions<')
  })

  it('non-admin (HR) empty state omits the add prompt', async () => {
    setAuthContext({
      userId: 'user_hr_1',
      employeeId: 'emp_hr_1',
      role: 'HR',
      name: 'HR User',
      administeredCompanyIds: ['comp_alpha'],
      employedCompanyIds: ['comp_alpha'],
    })

    mockDb.company.findMany.mockResolvedValue([
      { id: 'comp_alpha', code: 'ALPHA', name: 'Alpha Technologies' },
    ])
    mockDb.holiday.findMany.mockResolvedValue([])

    const html = renderToStaticMarkup(await HolidaysPage({ searchParams: Promise.resolve({ year: '2026' }) }))

    expect(html).toContain('No holidays recorded for 2026.')
    expect(html).not.toContain('Add the first one.')
    expect(html).not.toContain('Add Holiday')
  })

  it('SUPER_ADMIN sees create, edit, and delete controls', async () => {
    setAuthContext({
      userId: 'user_sa_1',
      employeeId: null,
      role: 'SUPER_ADMIN',
      name: 'Super Admin',
      administeredCompanyIds: null,
      employedCompanyIds: [],
    })

    mockDb.company.findMany.mockResolvedValue([
      { id: 'comp_alpha', code: 'ALPHA', name: 'Alpha Technologies' },
    ])
    mockDb.holiday.findMany.mockResolvedValue([
      {
        id: 'hol_1',
        companyId: 'comp_alpha',
        date: new Date('2026-01-26T00:00:00.000Z'),
        name: 'Republic Day',
        isOptional: false,
        company: { code: 'ALPHA', name: 'Alpha Technologies' },
      },
    ])

    const html = renderToStaticMarkup(await HolidaysPage({ searchParams: Promise.resolve({ year: '2026' }) }))

    expect(html).toContain('Add Holiday')
    expect(html).toContain('Edit Republic Day')
    expect(html).toContain('Delete Republic Day')
    expect(html).toContain('>Actions<')
  })

  it('filters by year=2026 and excludes 2025 holidays', async () => {
    setAuthContext({
      userId: 'user_sa_1',
      employeeId: null,
      role: 'SUPER_ADMIN',
      name: 'Super Admin',
      administeredCompanyIds: null,
      employedCompanyIds: [],
    })

    const allHolidays = [
      {
        id: 'hol_2025',
        companyId: 'comp_alpha',
        date: new Date('2025-12-25T00:00:00.000Z'),
        name: 'Christmas 2025',
        isOptional: false,
        company: { code: 'ALPHA', name: 'Alpha Technologies' },
      },
      {
        id: 'hol_2026',
        companyId: 'comp_alpha',
        date: new Date('2026-08-15T00:00:00.000Z'),
        name: 'Independence Day 2026',
        isOptional: false,
        company: { code: 'ALPHA', name: 'Alpha Technologies' },
      },
    ]

    mockDb.company.findMany.mockResolvedValue([
      { id: 'comp_alpha', code: 'ALPHA', name: 'Alpha Technologies' },
    ])
    mockDb.holiday.findMany.mockImplementation(async (args?: { where?: { date?: { gte: Date; lte: Date } } }) => {
      const range = args?.where?.date
      if (!range) return allHolidays
      return allHolidays.filter((h) => h.date >= range.gte && h.date <= range.lte)
    })

    const html = renderToStaticMarkup(await HolidaysPage({ searchParams: Promise.resolve({ year: '2026' }) }))

    expect(mockDb.holiday.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          date: {
            gte: new Date('2026-01-01T00:00:00.000Z'),
            lte: new Date('2026-12-31T23:59:59.999Z'),
          },
        }),
      })
    )
    expect(html).toContain('Independence Day 2026')
    expect(html).not.toContain('Christmas 2025')
  })

  it('formats UTC date near midnight Asia/Kolkata without off-by-one', async () => {
    setAuthContext({
      userId: 'user_sa_1',
      employeeId: null,
      role: 'SUPER_ADMIN',
      name: 'Super Admin',
      administeredCompanyIds: null,
      employedCompanyIds: [],
    })

    mockDb.company.findMany.mockResolvedValue([
      { id: 'comp_alpha', code: 'ALPHA', name: 'Alpha Technologies' },
    ])
    // 2026-01-25T18:30:00.000Z is 2026-01-26 00:00:00 Asia/Kolkata (Monday)
    mockDb.holiday.findMany.mockResolvedValue([
      {
        id: 'hol_midnight',
        companyId: 'comp_alpha',
        date: new Date('2026-01-25T18:30:00.000Z'),
        name: 'Republic Day',
        isOptional: false,
        company: { code: 'ALPHA', name: 'Alpha Technologies' },
      },
    ])

    const html = renderToStaticMarkup(await HolidaysPage({ searchParams: Promise.resolve({ year: '2026' }) }))

    expect(html).toContain('26 Jan 2026')
    expect(html).toContain('Monday')
  })
})
