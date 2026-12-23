import { describe, it, expect, beforeEach, vi } from 'vitest'
import { getCompanyDayStatus, getWorkingDaysInRange } from '@/lib/calendar'
import { ROLES } from '@/lib/constants'
import type { AuthContext } from '@/lib/api-auth'

const { mockDb, getAuthContext, setAuthContext } = vi.hoisted(() => {
  let currentAuth: AuthContext | null = null
  const db = {
    company: { findUnique: vi.fn() },
    calendarOverride: { findUnique: vi.fn(), findMany: vi.fn(), upsert: vi.fn() },
    holiday: { findFirst: vi.fn(), findMany: vi.fn() },
    leaveRequest: { findMany: vi.fn().mockResolvedValue([]) },
    payrollRun: { findUnique: vi.fn().mockResolvedValue(null), findFirst: vi.fn().mockResolvedValue(null) },
    auditLog: { create: vi.fn() },
  }
  return {
    mockDb: db,
    getAuthContext: () => currentAuth,
    setAuthContext: (val: AuthContext | null) => { currentAuth = val },
  }
})

vi.mock('@/lib/db', () => ({ db: mockDb }))
vi.mock('@/lib/api-auth', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/api-auth')>()
  return {
    ...actual,
    requireAuth: vi.fn(async (roles?: string[]) => {
      const auth = getAuthContext()
      if (!auth) throw new actual.ApiError(401, 'Unauthorized')
      if (roles && roles.length > 0 && !roles.includes(auth.role)) {
        throw new actual.ApiError(403, 'Forbidden')
      }
      return auth
    }),
  }
})

describe('2.2 Dynamic Calendar & Asia/Kolkata Timezone Resolver', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    setAuthContext(null)
    // Default company: Asia/Kolkata timezone, weeklyOffDays: [0] (Sunday)
    mockDb.company.findUnique.mockResolvedValue({
      id: 'comp_test',
      timezone: 'Asia/Kolkata',
      weeklyOffDays: [0],
    })
    mockDb.calendarOverride.findUnique.mockResolvedValue(null)
    mockDb.calendarOverride.findMany.mockResolvedValue([])
    mockDb.holiday.findFirst.mockResolvedValue(null)
    mockDb.holiday.findMany.mockResolvedValue([])
    mockDb.leaveRequest.findMany.mockResolvedValue([])
  })

  it('resolves Sunday as regular WEEK_OFF', async () => {
    // 2026-11-15 is Sunday
    const status = await getCompanyDayStatus('comp_test', '2026-11-15')
    expect(status).toBe('WEEK_OFF')
  })

  it('resolves regular weekday as WORKING_DAY', async () => {
    // 2026-11-16 is Monday
    const status = await getCompanyDayStatus('comp_test', '2026-11-16')
    expect(status).toBe('WORKING_DAY')
  })

  it('resolves custom second-Saturday off via CalendarOverride as WEEK_OFF', async () => {
    // 2026-11-14 is 2nd Saturday. Normal Saturday is a working day (weeklyOffDays=[0])
    const normalSaturday = await getCompanyDayStatus('comp_test', '2026-11-14')
    expect(normalSaturday).toBe('WORKING_DAY')

    // Override 2026-11-14 as WEEK_OFF
    mockDb.calendarOverride.findUnique.mockResolvedValue({
      id: 'ov_sat',
      companyId: 'comp_test',
      date: new Date('2026-11-14T00:00:00.000Z'),
      type: 'WEEK_OFF',
      description: 'Second Saturday',
    })

    const overriddenSat = await getCompanyDayStatus('comp_test', '2026-11-14')
    expect(overriddenSat).toBe('WEEK_OFF')
  })

  it('resolves holiday override turning a working day into holiday', async () => {
    // 2026-11-18 is Wednesday (normal working day)
    mockDb.calendarOverride.findUnique.mockResolvedValue({
      id: 'ov_hol',
      companyId: 'comp_test',
      date: new Date('2026-11-18T00:00:00.000Z'),
      type: 'HOLIDAY',
      description: 'Festival Holiday Override',
    })

    const status = await getCompanyDayStatus('comp_test', '2026-11-18')
    expect(status).toBe('HOLIDAY')
  })

  it('resolves working day override turning a Sunday into working day', async () => {
    // 2026-11-22 is Sunday (normal off)
    mockDb.calendarOverride.findUnique.mockResolvedValue({
      id: 'ov_work',
      companyId: 'comp_test',
      date: new Date('2026-11-22T00:00:00.000Z'),
      type: 'WORKING_DAY',
      description: 'Compensatory Working Sunday',
    })

    const status = await getCompanyDayStatus('comp_test', '2026-11-22')
    expect(status).toBe('WORKING_DAY')
  })

  it('getWorkingDaysInRange computes exact working days and dates across range', async () => {
    // Range: 2026-11-01 to 2026-11-07 (7 days: Sun Nov 1 to Sat Nov 7)
    // Sundays: Nov 1 (WEEK_OFF)
    // Normal working days: Nov 2, 3, 4, 5, 6, 7 (6 days)
    // Add Holiday on Nov 4 (Wednesday)
    mockDb.holiday.findMany.mockResolvedValue([
      { companyId: 'comp_test', date: new Date('2026-11-04T00:00:00.000Z') },
    ])
    // Add WORKING_DAY override on Sunday Nov 1
    mockDb.calendarOverride.findMany.mockResolvedValue([
      { companyId: 'comp_test', date: new Date('2026-11-01T00:00:00.000Z'), type: 'WORKING_DAY' },
    ])

    const res = await getWorkingDaysInRange('comp_test', '2026-11-01', '2026-11-07')

    // Nov 1: WORKING_DAY (via override)
    // Nov 2: WORKING_DAY
    // Nov 3: WORKING_DAY
    // Nov 4: HOLIDAY
    // Nov 5: WORKING_DAY
    // Nov 6: WORKING_DAY
    // Nov 7: WORKING_DAY
    // Expected working days: 6 (Nov 1, 2, 3, 5, 6, 7)
    expect(res.totalWorkingDays).toBe(6)
    expect(res.workingDates).toEqual([
      '2026-11-01',
      '2026-11-02',
      '2026-11-03',
      '2026-11-05',
      '2026-11-06',
      '2026-11-07',
    ])
  })

  it('POST /api/calendar/overrides requires SUPER_ADMIN role (rejects HR with 403)', async () => {
    const { POST } = await import('@/app/api/calendar/overrides/route')
    setAuthContext({ userId: 'usr_hr', role: ROLES.HR, employeeId: null, name: 'HR Officer' })

    const req = new Request('http://localhost:3001/api/calendar/overrides', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        companyId: 'comp_test',
        date: '2026-11-14',
        type: 'WEEK_OFF',
        description: 'Second Saturday',
      }),
    })
    const res = await POST(req)
    expect(res.status).toBe(403)
  })

  it('POST /api/calendar/overrides allows SUPER_ADMIN to upsert override (returns 201)', async () => {
    const { POST } = await import('@/app/api/calendar/overrides/route')
    setAuthContext({ userId: 'usr_super', role: ROLES.SUPER_ADMIN, employeeId: null, name: 'Super Admin' })

    mockDb.calendarOverride.upsert.mockResolvedValue({
      id: 'ov_new',
      companyId: 'comp_test',
      date: new Date('2026-11-14T00:00:00.000Z'),
      type: 'WEEK_OFF',
      description: 'Second Saturday',
    })

    const req = new Request('http://localhost:3001/api/calendar/overrides', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        companyId: 'comp_test',
        date: '2026-11-14',
        type: 'WEEK_OFF',
        description: 'Second Saturday',
      }),
    })
    const res = await POST(req)
    expect(res.status).toBe(201)
    const json = await res.json()
    expect(json.ok).toBe(true)
    expect(json.data.type).toBe('WEEK_OFF')
  })
})
