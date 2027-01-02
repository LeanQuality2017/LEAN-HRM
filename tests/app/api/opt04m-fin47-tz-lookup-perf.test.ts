import { describe, it, expect, beforeEach, vi } from 'vitest'
import { ROLES, PAYROLL_STATUS, LEAVE_ENCASHMENT_STATUS } from '@/lib/constants'
import type { AuthContext } from '@/lib/api-auth'
import { Prisma } from '@prisma/client'
import { assertAttendanceNotLocked, isAttendanceLocked, lockPayrollRunForDate } from '@/lib/attendance/lock'

const { mockDb, getAuth, setAuth, getScopedIds, setScopedIds } = vi.hoisted(() => {
  let currentAuth: AuthContext | null = null
  let scopedIds: string[] | null = ['comp_a']
  const db = {
    company: {
      findUnique: vi.fn(),
    },
    companyPayRule: {
      findUnique: vi.fn().mockResolvedValue({
        workingDaysBasis: 'FIXED_30',
        lopDeductionMode: 'BASIC',
        lopDivisor: null,
        otMultiplier: '0.00',
        payrollCutoffDay: 31,
        regularisationWindowDays: 7,
        currency: 'INR',
        timezone: 'Asia/Kolkata',
      }),
    },
    companyPayRuleVersion: {
      findMany: vi.fn().mockResolvedValue([]),
    },
    attendance: {
      findUnique: vi.fn(),
      update: vi.fn(),
      upsert: vi.fn(),
    },
    attendanceRegularisation: {
      findUnique: vi.fn(),
      update: vi.fn().mockResolvedValue({ id: 'reg_1', status: 'APPROVED' }),
      updateMany: vi.fn().mockResolvedValue({ count: 1 }),
    },
    payroll: {
      findFirst: vi.fn().mockResolvedValue(null),
    },
    payrollRun: {
      findUnique: vi.fn().mockResolvedValue(null),
    },
    holiday: {
      findUnique: vi.fn(),
      create: vi.fn(),
      update: vi.fn(),
      delete: vi.fn(),
    },
    calendarOverride: {
      findUnique: vi.fn(),
      delete: vi.fn(),
    },
    leaveEncashmentRequest: {
      findUnique: vi.fn(),
      update: vi.fn(),
    },
    leaveBalance: {
      findUnique: vi.fn(),
    },
    leaveRequest: {
      findMany: vi.fn().mockResolvedValue([]),
    },
    leaveAccrualLedger: {
      create: vi.fn().mockResolvedValue({ id: 'led_1' }),
    },
    notification: {
      create: vi.fn().mockResolvedValue({ id: 'notif_1' }),
    },
    auditLog: {
      create: vi.fn().mockResolvedValue({ id: 'aud_1' }),
    },
    $queryRaw: vi.fn().mockResolvedValue([]),
    $executeRaw: vi.fn().mockResolvedValue(1),
    $transaction: vi.fn(async (cb: (tx: typeof db) => Promise<unknown>) => cb(db)),
  }
  return {
    mockDb: db,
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
vi.mock('@/lib/feature-gates', () => ({ isPayrollEnabled: () => true }))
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
        throw new actual.ApiError(403, 'Forbidden')
      }
    }),
  }
})
vi.mock('@/lib/calendar', () => ({
  getCompanyDayStatus: vi.fn().mockResolvedValue('WORKING_DAY'),
  normalizeDateKey: (d: string) => d.slice(0, 10),
  dateKeyToUtcDate: (dk: string) => new Date(`${dk}T00:00:00.000Z`),
  utcDateKey: (d: Date) => d.toISOString().slice(0, 10),
}))
vi.mock('@/lib/calendar/resolver', () => ({
  getCompanyDayStatus: vi.fn().mockResolvedValue('WORKING_DAY'),
}))
vi.mock('@/lib/calendar/safety', () => ({
  evaluateCalendarChange: vi.fn().mockResolvedValue({ blocked: false, affected: [] }),
}))
vi.mock('@/lib/attendance', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/attendance')>()
  return {
    ...actual,
    resolveShiftForDate: vi.fn().mockResolvedValue({
      shift: {
        id: 'shift_1',
        name: 'General',
        startTime: '09:00',
        endTime: '18:00',
        graceMinutes: 15,
        breakMinutes: 60,
        halfDayThresholdMinutes: 240,
      },
      source: 'DEFAULT',
    }),
    classifyDay: vi.fn().mockReturnValue({
      status: 'PRESENT',
      lateMinutes: new Prisma.Decimal('0.00'),
      earlyExitMinutes: new Prisma.Decimal('0.00'),
      otHours: new Prisma.Decimal('0.00'),
      isLop: false,
    }),
  }
})
vi.mock('@/lib/leave/reservations-runner', () => ({
  pendingEncashments: vi.fn().mockResolvedValue(new Map()),
}))
vi.mock('@/lib/payroll/recalculate-draft', () => ({
  recalculateDraftEmployeeLine: vi.fn().mockResolvedValue({ recalculated: false }),
}))

describe('OPT-04M M3 (FIN-47): company timezone lookup performance & safe reuse', () => {
  const tzLookupCount = () =>
    mockDb.company.findUnique.mock.calls.filter(([args]) => {
      const sel = (args as { select?: Record<string, boolean> } | undefined)?.select
      return !sel || sel.timezone === true
    }).length

  beforeEach(() => {
    vi.clearAllMocks()
    setAuth({ userId: 'usr_sa', role: ROLES.SUPER_ADMIN, employeeId: null, name: 'SA' })
    setScopedIds(null)
    mockDb.payrollRun.findUnique.mockResolvedValue(null)
    mockDb.payroll.findFirst.mockResolvedValue(null)
    mockDb.$queryRaw.mockResolvedValue([])
    mockDb.$executeRaw.mockResolvedValue(1)
    mockDb.company.findUnique.mockImplementation(async ({ where }: { where: { id: string } }) => ({
      id: where.id,
      timezone: where.id === 'comp_ny' ? 'America/New_York' : 'Asia/Kolkata',
    }))
  })

  it('lock helpers perform zero DB company lookups when explicit timezone is provided and observe updated timezone across calls', async () => {
    await lockPayrollRunForDate(
      mockDb as unknown as Prisma.TransactionClient,
      'comp_a',
      new Date('2026-10-15T00:00:00.000Z'),
      'Asia/Kolkata'
    )
    await assertAttendanceNotLocked(
      'comp_a',
      new Date('2026-10-15T00:00:00.000Z'),
      mockDb as unknown as Prisma.TransactionClient,
      'Asia/Kolkata'
    )
    await isAttendanceLocked(
      'comp_a',
      new Date('2026-10-15T00:00:00.000Z'),
      mockDb as unknown as Prisma.TransactionClient,
      'Asia/Kolkata'
    )
    expect(mockDb.company.findUnique).toHaveBeenCalledTimes(0)

    // Fallback path when omitted
    mockDb.company.findUnique.mockResolvedValueOnce({ timezone: 'Asia/Kolkata' })
    await isAttendanceLocked(
      'comp_a',
      '2026-10-31T20:00:00.000Z',
      mockDb as unknown as Prisma.TransactionClient
    )
    expect(mockDb.company.findUnique).toHaveBeenCalledTimes(1)

    // Changed timezone between independent requests is observed immediately (no global cache)
    mockDb.company.findUnique.mockResolvedValueOnce({ timezone: 'America/New_York' })
    const nyLock = await isAttendanceLocked(
      'comp_a',
      '2026-11-01T02:00:00.000Z',
      mockDb as unknown as Prisma.TransactionClient
    )
    expect(mockDb.company.findUnique).toHaveBeenCalledTimes(2)
    expect(nyLock.month).toBe(10)
  })

  it('PATCH /api/attendance looks up company timezone at most once (including punch reclassification)', async () => {
    const { PATCH } = await import('@/app/api/attendance/route')
    mockDb.attendance.findUnique.mockResolvedValue({
      id: 'att_1',
      employeeId: 'emp_1',
      companyId: 'comp_a',
      date: new Date('2026-10-15T00:00:00.000Z'),
      checkIn: null,
      checkOut: null,
      status: 'ABSENT',
      source: 'MANUAL',
      lateMinutes: 0,
      earlyExitMinutes: 0,
      otMinutes: 0,
      isLop: true,
    })
    mockDb.attendance.update.mockResolvedValue({ id: 'att_1', status: 'PRESENT' })

    const res = await PATCH(
      new Request('http://localhost/api/attendance?id=att_1', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          checkIn: '2026-10-15T03:30:00.000Z',
          checkOut: '2026-10-15T12:30:00.000Z',
        }),
      })
    )
    expect(res.status).toBe(200)
    expect(tzLookupCount()).toBeLessThanOrEqual(1)
  })

  it('PATCH /api/attendance/regularisation/[id] looks up company timezone at most once', async () => {
    const { PATCH } = await import('@/app/api/attendance/regularisation/[id]/route')
    mockDb.attendanceRegularisation.findUnique.mockResolvedValue({
      id: 'reg_1',
      employeeId: 'emp_1',
      companyId: 'comp_a',
      date: new Date('2026-10-15T00:00:00.000Z'),
      status: 'PENDING',
      requestedCheckIn: new Date('2026-10-15T03:30:00.000Z'),
      requestedCheckOut: new Date('2026-10-15T12:30:00.000Z'),
      employee: { id: 'emp_1', employeeCode: 'E01', managerId: null, userId: 'u_emp', user: { id: 'u_emp', role: ROLES.EMPLOYEE } },
    })
    mockDb.attendance.findUnique.mockResolvedValue(null)
    mockDb.attendance.upsert.mockResolvedValue({ id: 'att_1', status: 'PRESENT' })

    const res = await PATCH(
      new Request('http://localhost/api/attendance/regularisation/reg_1', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'APPROVE', reviewComment: 'OK' }),
      }),
      { params: Promise.resolve({ id: 'reg_1' }) }
    )
    expect(res.status).toBe(200)
    expect(tzLookupCount()).toBeLessThanOrEqual(1)
  })

  it('POST /api/holidays and PATCH /api/holidays/[id] look up company timezone at most once', async () => {
    const { POST } = await import('@/app/api/holidays/route')
    const { PATCH } = await import('@/app/api/holidays/[id]/route')

    mockDb.holiday.findUnique.mockResolvedValue(null)
    mockDb.holiday.create.mockResolvedValue({ id: 'hol_1', companyId: 'comp_a', name: 'Test', date: new Date('2026-10-20T00:00:00.000Z') })
    const postRes = await POST(
      new Request('http://localhost/api/holidays', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ companyId: 'comp_a', date: '2026-10-20', name: 'Test' }),
      })
    )
    expect(postRes.status).toBe(201)
    expect(tzLookupCount()).toBe(1)

    mockDb.company.findUnique.mockClear()
    mockDb.holiday.findUnique
      .mockResolvedValueOnce({ id: 'hol_1', companyId: 'comp_a', date: new Date('2026-10-20T00:00:00.000Z'), name: 'Test' })
      .mockResolvedValueOnce(null)
    mockDb.holiday.update.mockResolvedValue({ id: 'hol_1', companyId: 'comp_a', date: new Date('2026-10-21T00:00:00.000Z'), name: 'Test' })
    const patchRes = await PATCH(
      new Request('http://localhost/api/holidays/hol_1', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ date: '2026-10-21' }),
      }),
      { params: Promise.resolve({ id: 'hol_1' }) }
    )
    expect(patchRes.status).toBe(200)
    expect(tzLookupCount()).toBe(1)
  })

  it('DELETE /api/calendar/overrides looks up company timezone at most once', async () => {
    const { DELETE } = await import('@/app/api/calendar/overrides/route')
    mockDb.calendarOverride.findUnique.mockResolvedValue({
      id: 'ov_1',
      companyId: 'comp_a',
      date: new Date('2026-10-20T00:00:00.000Z'),
    })
    mockDb.calendarOverride.delete.mockResolvedValue({ id: 'ov_1' })

    const res = await DELETE(
      new Request('http://localhost/api/calendar/overrides?companyId=comp_a&date=2026-10-20', {
        method: 'DELETE',
      })
    )
    expect(res.status).toBe(200)
    expect(tzLookupCount()).toBe(1)
  })

  it('PATCH /api/leave/encashment/[id] performs zero extra company.findUnique calls (reuses fresh.company.timezone)', async () => {
    const { PATCH } = await import('@/app/api/leave/encashment/[id]/route')
    mockDb.leaveEncashmentRequest.findUnique
      .mockResolvedValueOnce({
        id: 'enc_1',
        companyId: 'comp_a',
        employeeId: 'emp_1',
        leaveTypeId: 'lt_1',
        year: 2026,
        days: new Prisma.Decimal('2.00'),
        status: LEAVE_ENCASHMENT_STATUS.PENDING,
        employee: { userId: 'u_emp', assignments: [{ companyId: 'comp_a', isActive: true }], user: { id: 'u_emp', role: ROLES.EMPLOYEE } },
        leaveType: { id: 'lt_1', name: 'EL', isUnpaid: false, isEncashable: true },
      })
      .mockResolvedValueOnce({
        id: 'enc_1',
        companyId: 'comp_a',
        employeeId: 'emp_1',
        leaveTypeId: 'lt_1',
        year: 2026,
        days: new Prisma.Decimal('2.00'),
        status: LEAVE_ENCASHMENT_STATUS.PENDING,
        company: { id: 'comp_a', isActive: true, timezone: 'Asia/Kolkata' },
        employee: { id: 'emp_1', userId: 'u_emp', status: 'ACTIVE', assignments: [{ id: 'a_1' }] },
        leaveType: { id: 'lt_1', name: 'EL', isActive: true, isUnpaid: false, isEncashable: true },
      })
    mockDb.leaveBalance.findUnique.mockResolvedValue({
      id: 'bal_1',
      credited: new Prisma.Decimal('10.00'),
      carriedForward: new Prisma.Decimal('0.00'),
      used: new Prisma.Decimal('0.00'),
      encashed: new Prisma.Decimal('0.00'),
      lapsed: new Prisma.Decimal('0.00'),
    })
    mockDb.leaveEncashmentRequest.update.mockResolvedValue({
      id: 'enc_1',
      status: LEAVE_ENCASHMENT_STATUS.APPROVED,
    })

    const res = await PATCH(
      new Request('http://localhost/api/leave/encashment/enc_1', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'APPROVE', comment: 'Approved' }),
      }),
      { params: Promise.resolve({ id: 'enc_1' }) }
    )
    expect(res.status).toBe(200)
    expect(tzLookupCount()).toBe(0)
  })

  it('POST /api/payroll/[id]/exceptions still blocks locked month and looks up company timezone once', async () => {
    const { POST } = await import('@/app/api/payroll/[id]/exceptions/route')
    mockDb.payrollRun.findUnique.mockResolvedValueOnce({
      id: 'run_1',
      companyId: 'comp_a',
      month: 10,
      year: 2026,
      status: PAYROLL_STATUS.DRAFT,
      company: { timezone: 'Asia/Kolkata' },
    })
    mockDb.$queryRaw.mockResolvedValueOnce([
      { id: 'run_1', companyId: 'comp_a', month: 10, year: 2026, status: PAYROLL_STATUS.DRAFT },
    ])
    mockDb.payrollRun.findUnique.mockResolvedValueOnce({
      status: PAYROLL_STATUS.PROCESSED,
    })

    const res = await POST(
      new Request('http://localhost/api/payroll/run_1/exceptions', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          employeeId: 'emp_1',
          date: '2026-10-15',
          action: 'MARK_LOP',
        }),
      }),
      { params: Promise.resolve({ id: 'run_1' }) }
    )
    expect(res.status).toBe(409)
    expect(tzLookupCount()).toBe(0)
  })
})
