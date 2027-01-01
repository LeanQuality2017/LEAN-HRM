import { describe, it, expect, beforeEach, vi } from 'vitest'
import { Prisma } from '@prisma/client'
import { ROLES, ATTENDANCE_STATUS, PAYROLL_STATUS } from '@/lib/constants'
import type { AuthContext } from '@/lib/api-auth'
import { summarizeAttendance } from '@/lib/payroll/inputs'
import { computeMonthlyLateMarkSummary } from '@/lib/attendance/late-marks'

const { mockDb, mockClassifyDay, getAuth, setAuth, getScopedIds, setScopedIds } = vi.hoisted(() => {
  let currentAuth: AuthContext | null = null
  let scopedIds: string[] | null = ['comp_ny']
  const classifySpy = vi.fn()
  const db = {
    company: {
      findUnique: vi.fn(),
    },
    attendance: {
      findUnique: vi.fn(),
      findMany: vi.fn(),
      update: vi.fn(),
    },
    payrollRun: {
      findUnique: vi.fn().mockResolvedValue(null),
    },
    employeeCompanyAssignment: {
      findFirst: vi.fn().mockResolvedValue({ id: 'assign_1', companyId: 'comp_ny', isActive: true }),
    },
    auditLog: {
      create: vi.fn().mockResolvedValue({ id: 'audit_1' }),
    },
    $queryRaw: vi.fn().mockResolvedValue([]),
    $executeRaw: vi.fn().mockResolvedValue(1),
    $transaction: vi.fn(async (cb: (tx: typeof db) => Promise<unknown>) => cb(db)),
  }
  return {
    mockDb: db,
    mockClassifyDay: classifySpy,
    getAuth: () => currentAuth,
    setAuth: (a: AuthContext | null) => {
      currentAuth = a
    },
    getScopedIds: () => scopedIds,
    setScopedIds: (s: string[] | null) => {
      scopedIds = s
    },
  }
})

vi.mock('@/lib/db', () => ({ db: mockDb }))
vi.mock('@/lib/api-auth', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/api-auth')>()
  return {
    ...actual,
    requireAuth: vi.fn(async (roles?: string[]) => {
      const auth = getAuth()
      if (!auth) throw new actual.ApiError(401, 'Unauthorized')
      if (roles && roles.length > 0 && !roles.includes(auth.role)) {
        throw new actual.ApiError(403, 'Forbidden')
      }
      return auth
    }),
    getScopedCompanyIds: vi.fn(async () => getScopedIds()),
    getAdministeredCompanyIds: vi.fn(async () => getScopedIds()),
    assertCompanyInScope: vi.fn((companyId: string, scoped: string[] | null) => {
      if (scoped && !scoped.includes(companyId)) {
        throw new actual.ApiError(403, 'Forbidden: company out of scope')
      }
    }),
  }
})
vi.mock('@/lib/calendar', () => ({
  getCompanyDayStatus: vi.fn().mockResolvedValue('WORKING_DAY'),
}))
vi.mock('@/lib/attendance', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/attendance')>()
  return {
    ...actual,
    resolveShiftForDate: vi.fn().mockResolvedValue({
      shift: {
        id: 'shift_ny',
        name: 'NY Day',
        startTime: '09:00',
        endTime: '17:00',
        graceMinutes: 15,
        breakMinutes: 60,
        halfDayThresholdMinutes: 240,
      },
      source: 'DEFAULT',
    }),
    classifyDay: mockClassifyDay,
  }
})

describe('OPT-04M M2 (FIN-46): negative-TZ dates, LATE isLop reset, late-marks TZ parity', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mockClassifyDay.mockReturnValue({
      status: 'PRESENT',
      lateMinutes: new Prisma.Decimal('0.00'),
      earlyExitMinutes: new Prisma.Decimal('0.00'),
      otHours: new Prisma.Decimal('0.00'),
      isLop: false,
    })
    setAuth({ userId: 'usr_hr', role: ROLES.HR, employeeId: null, name: 'HR' })
    setScopedIds(['comp_ny'])
    mockDb.payrollRun.findUnique.mockResolvedValue(null)
    mockDb.$queryRaw.mockResolvedValue([])
    mockDb.company.findUnique.mockResolvedValue({ timezone: 'America/New_York' })
    mockDb.attendance.update.mockImplementation(async ({ data }: { data: Record<string, unknown> }) => ({
      id: 'att_1',
      ...data,
    }))
  })

  it('M2-A: PATCH /api/attendance uses utcDateKey for stored business date in negative TZ', async () => {
    const { PATCH } = await import('@/app/api/attendance/route')
    mockDb.attendance.findUnique.mockResolvedValue({
      id: 'att_1',
      employeeId: 'emp_1',
      companyId: 'comp_ny',
      date: new Date('2026-10-16T00:00:00.000Z'),
      checkIn: null,
      checkOut: null,
      status: 'ABSENT',
      source: 'MANUAL',
      lateMinutes: 0,
      earlyExitMinutes: 0,
      otMinutes: 0,
      isLop: true,
    })

    const res = await PATCH(
      new Request('http://localhost/api/attendance?id=att_1', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          checkIn: '2026-10-16T13:00:00.000Z',
          checkOut: '2026-10-16T21:00:00.000Z',
        }),
      })
    )
    expect(res.status).toBe(200)
    expect(mockClassifyDay).toHaveBeenCalledTimes(1)
    expect(mockClassifyDay.mock.calls[0][0].dateKey).toBe('2026-10-16')
  })

  it('M2-A: summarizeAttendance preserves UTC-midnight business dates in negative TZ while projecting real instants', () => {
    const summary = summarizeAttendance(
      [
        {
          // Stored DB business date for Oct 16 MUST NOT shift to Oct 15 in America/New_York
          date: new Date('2026-10-16T00:00:00.000Z'),
          status: 'ABSENT',
          isLop: true,
          checkIn: null,
          checkOut: null,
        },
        {
          // Stored DB business date for Oct 1 (period start!) MUST NOT shift out to Sep 30
          date: new Date('2026-10-01T00:00:00.000Z'),
          status: 'PRESENT',
          isLop: false,
          checkIn: null,
          checkOut: null,
        },
        {
          // Genuine cross-midnight instant: 2026-11-01T02:00:00Z = 2026-10-31 22:00 EDT (in Oct!)
          date: new Date('2026-11-01T02:00:00.000Z'),
          status: 'LATE',
          isLop: false,
          checkIn: null,
          checkOut: null,
        },
      ],
      [
        {
          status: 'APPROVED',
          // Single-day unpaid leave on Oct 16 stored as UTC midnight MUST dedup with Oct 16 ABSENT (1.00, not 2.00!)
          startDate: new Date('2026-10-16T00:00:00.000Z'),
          endDate: new Date('2026-10-16T00:00:00.000Z'),
          deductibleDays: '1.00',
          leaveType: { isUnpaid: true, companyId: 'comp_ny' },
        },
      ],
      {
        periodStart: '2026-10-01',
        periodEnd: '2026-10-31',
        companyId: 'comp_ny',
        timeZone: 'America/New_York',
        applyLateMarkDeduction: true,
      }
    )

    expect(summary.presentDays.toFixed(2)).toBe('2.00') // Oct 1 + Oct 31 (late)
    expect(summary.lopDays.toFixed(2)).toBe('1.00') // deduped Oct 16 ONLY (not 2.00!)
    expect(summary.lateMarkCount).toBe(1)
  })

  it('M2-B: manual PATCH to LATE clears stale isLop from LOP, ABSENT, and HALF_DAY', async () => {
    const { PATCH } = await import('@/app/api/attendance/route')
    for (const prevStatus of [ATTENDANCE_STATUS.LOP, ATTENDANCE_STATUS.ABSENT, ATTENDANCE_STATUS.HALF_DAY]) {
      mockDb.attendance.findUnique.mockResolvedValueOnce({
        id: 'att_1',
        employeeId: 'emp_1',
        companyId: 'comp_ny',
        date: new Date('2026-10-16T00:00:00.000Z'),
        checkIn: new Date('2026-10-16T13:45:00.000Z'),
        checkOut: new Date('2026-10-16T21:45:00.000Z'),
        status: prevStatus,
        source: 'WEB',
        lateMinutes: 30,
        earlyExitMinutes: 0,
        otMinutes: 0,
        isLop: true,
        note: 'existing note',
      })

      const res = await PATCH(
        new Request('http://localhost/api/attendance?id=att_1', {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ status: ATTENDANCE_STATUS.LATE }),
        })
      )
      expect(res.status).toBe(200)
      const json = await res.json()
      expect(json.data.status).toBe(ATTENDANCE_STATUS.LATE)
      expect(json.data.isLop).toBe(false)
      expect(json.data.lateMinutes).toBe(30)
      expect(json.data.checkIn).toBeTruthy()
    }
  })

  it('M2-B: retains isLop=true for ABSENT/LOP/HALF_DAY and blocks locked/unauthorized/cross-company edits', async () => {
    const { PATCH } = await import('@/app/api/attendance/route')
    for (const lopStatus of [ATTENDANCE_STATUS.ABSENT, ATTENDANCE_STATUS.LOP, ATTENDANCE_STATUS.HALF_DAY]) {
      mockDb.attendance.findUnique.mockResolvedValueOnce({
        id: 'att_2',
        employeeId: 'emp_1',
        companyId: 'comp_ny',
        date: new Date('2026-10-16T00:00:00.000Z'),
        checkIn: null,
        checkOut: null,
        status: ATTENDANCE_STATUS.PRESENT,
        source: 'MANUAL',
        lateMinutes: 0,
        earlyExitMinutes: 0,
        otMinutes: 0,
        isLop: false,
      })
      const res = await PATCH(
        new Request('http://localhost/api/attendance?id=att_2', {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ status: lopStatus }),
        })
      )
      expect(res.status).toBe(200)
      expect((await res.json()).data.isLop).toBe(true)
    }

    // Locked period
    mockDb.attendance.update.mockClear()
    mockDb.attendance.findUnique.mockResolvedValueOnce({
      id: 'att_lock',
      employeeId: 'emp_1',
      companyId: 'comp_ny',
      date: new Date('2026-10-16T00:00:00.000Z'),
      status: ATTENDANCE_STATUS.LOP,
      isLop: true,
    })
    mockDb.payrollRun.findUnique.mockResolvedValueOnce({
      id: 'run_oct',
      companyId: 'comp_ny',
      month: 10,
      year: 2026,
      status: PAYROLL_STATUS.LOCKED,
    })
    const lockedRes = await PATCH(
      new Request('http://localhost/api/attendance?id=att_lock', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ status: ATTENDANCE_STATUS.LATE }),
      })
    )
    expect(lockedRes.status).toBe(409)
    expect(mockDb.attendance.update).not.toHaveBeenCalled()

    // Cross-company
    setScopedIds(['comp_other'])
    mockDb.attendance.findUnique.mockResolvedValueOnce({
      id: 'att_x',
      employeeId: 'emp_1',
      companyId: 'comp_ny',
      date: new Date('2026-10-16T00:00:00.000Z'),
      status: ATTENDANCE_STATUS.LOP,
      isLop: true,
    })
    const xRes = await PATCH(
      new Request('http://localhost/api/attendance?id=att_x', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ status: ATTENDANCE_STATUS.LATE }),
      })
    )
    expect(xRes.status).toBe(403)
    expect(mockDb.attendance.update).not.toHaveBeenCalled()
  })

  it('M2-C: GET /api/attendance/late-marks matches company TZ and summarizeAttendance across month boundaries', async () => {
    const { GET } = await import('@/app/api/attendance/late-marks/route')

    // Case 1: Asia/Kolkata — 2026-03-31T20:00:00Z is 2026-04-01 IST (April, NOT March!)
    mockDb.company.findUnique.mockResolvedValue({ timezone: 'Asia/Kolkata' })
    const istRows = [
      { date: new Date('2026-03-31T20:00:00.000Z'), status: 'LATE', lateMinutes: 20, isLop: false },
      { date: new Date('2026-04-02T00:00:00.000Z'), status: 'LATE', lateMinutes: 15, isLop: false },
      { date: new Date('2026-04-03T00:00:00.000Z'), status: 'LATE', lateMinutes: 10, isLop: false },
    ]
    mockDb.attendance.findMany.mockResolvedValueOnce(istRows)

    const aprRes = await GET(
      new Request('http://localhost/api/attendance/late-marks?companyId=comp_ny&year=2026&month=4&employeeId=emp_1')
    )
    expect(aprRes.status).toBe(200)
    const aprJson = await aprRes.json()
    expect(aprJson.data.eligibleLateCount).toBe(3)
    expect(aprJson.data.lateMarkLopDays).toBe('0.50')
    expect(aprJson.data.eligibleDates).toEqual(['2026-04-01', '2026-04-02', '2026-04-03'])

    // Parity with payroll summarizeAttendance
    const payrollApr = summarizeAttendance(
      istRows.map((r) => ({ ...r, checkIn: null, checkOut: null })),
      [],
      { periodStart: '2026-04-01', periodEnd: '2026-04-30', timeZone: 'Asia/Kolkata', applyLateMarkDeduction: true }
    )
    expect(payrollApr.lateMarkCount).toBe(3)
    expect(payrollApr.lateMarkLopDays?.toFixed(2)).toBe('0.50')

    // Case 2: America/New_York — DB UTC-midnight 2026-04-01T00:00:00Z stays in April (NOT shifted to Mar 31)
    mockDb.company.findUnique.mockResolvedValue({ timezone: 'America/New_York' })
    const nyRows = [
      { date: new Date('2026-04-01T00:00:00.000Z'), status: 'LATE', lateMinutes: 10, isLop: false },
      { date: new Date('2026-04-02T00:00:00.000Z'), status: 'LATE', lateMinutes: 10, isLop: false },
      { date: new Date('2026-04-03T00:00:00.000Z'), status: 'LATE', lateMinutes: 10, isLop: false },
    ]
    mockDb.attendance.findMany.mockResolvedValueOnce(nyRows)

    const nyAprRes = await GET(
      new Request('http://localhost/api/attendance/late-marks?companyId=comp_ny&year=2026&month=4&employeeId=emp_1')
    )
    const nyAprJson = await nyAprRes.json()
    expect(nyAprJson.data.eligibleLateCount).toBe(3)
    expect(nyAprJson.data.lateMarkLopDays).toBe('0.50')
    expect(nyAprJson.data.eligibleDates).toEqual(['2026-04-01', '2026-04-02', '2026-04-03'])

    // Direct helper parity with threshold drop (3 -> 2)
    const twoLates = computeMonthlyLateMarkSummary(nyRows.slice(0, 2), 'America/New_York')
    expect(twoLates.eligibleLateCount).toBe(2)
    expect(twoLates.lateMarkLopDays.toFixed(2)).toBe('0.00')
  })
})
