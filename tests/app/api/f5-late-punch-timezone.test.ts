import { describe, it, expect, vi, beforeEach } from 'vitest'
import { POST as syncAttendance } from '@/app/api/attendance/sync/route'
import { startOfZonedDay } from '@/lib/attendance/timezone'

const { mockDb } = vi.hoisted(() => {
  const db: any = {
    user: {
      findFirst: vi.fn().mockResolvedValue({ id: 'u_sys' }),
    },
    employee: {
      findUnique: vi.fn(),
    },
    companyPayRule: {
      findUnique: vi.fn(),
    },
    payrollRun: {
      findFirst: vi.fn(),
      findUnique: vi.fn(),
    },
    latePunchQueue: {
      upsert: vi.fn(),
    },
    attendance: {
      findUnique: vi.fn(),
      upsert: vi.fn(),
    },
    auditLog: {
      create: vi.fn().mockResolvedValue({ id: 'aud_1' }),
    },
    $queryRaw: vi.fn().mockResolvedValue([{ id: 'u_sys' }]),
    $transaction: vi.fn(async (cb: any) => cb(db)),
  }
  return { mockDb: db }
})

vi.mock('@/lib/db', () => ({
  db: mockDb,
}))

vi.mock('@/lib/calendar', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/calendar')>()
  return {
    ...actual,
    getCompanyDayStatus: vi.fn().mockResolvedValue('WORKING_DAY'),
  }
})

vi.mock('@/lib/attendance', () => ({
  resolveAttendanceCompanyId: vi.fn().mockResolvedValue('comp_alpha'),
  resolveShiftForDate: vi.fn().mockResolvedValue({
    shift: {
      id: 'shift_gen',
      name: 'General',
      startTime: '09:00',
      endTime: '18:00',
      graceMinutes: 15,
      halfDayMinutes: 240,
      workHours: 8,
    },
  }),
  classifyDay: vi.fn().mockReturnValue({ status: 'PRESENT', isLop: false }),
  ShiftResolutionError: class ShiftResolutionError extends Error {},
}))

describe('F5: LatePunchQueue punchDate Normalization to Company Timezone', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    process.env.BIOMETRIC_API_KEY = 'test-secret-key'
  })

  it('normalizes punchDate to company-timezone start-of-day for late punch in locked month', async () => {
    mockDb.employee.findUnique.mockResolvedValue({
      id: 'emp_1',
      employeeCode: 'EMP001',
      assignments: [{ companyId: 'comp_alpha', isPrimary: true }],
    })

    // Company timezone is Asia/Kolkata
    mockDb.companyPayRule.findUnique.mockResolvedValue({
      companyId: 'comp_alpha',
      timezone: 'Asia/Kolkata',
    })

    // Lock payroll for Oct / Nov
    mockDb.payrollRun.findUnique.mockResolvedValue({
      id: 'run_locked',
      companyId: 'comp_alpha',
      month: 10,
      year: 2026,
      status: 'PROCESSED',
    })

    // Check-in timestamp: 2026-10-31T20:30:00.000Z
    // In Asia/Kolkata (+5:30), 20:30 on Oct 31 is 02:00 on Nov 1!
    // Therefore the company-timezone start of day is 2026-11-01T00:00:00.000Z.
    const expectedNormalizedDate = startOfZonedDay(new Date('2026-10-31T20:30:00.000Z'), 'Asia/Kolkata')
    expect(expectedNormalizedDate.toISOString()).toBe('2026-11-01T00:00:00.000Z')

    const req = new Request('http://localhost:3000/api/attendance/sync', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-api-key': 'test-secret-key',
      },
      body: JSON.stringify({
        deviceId: 'dev_01',
        punches: [
          {
            employeeCode: 'EMP001',
            date: '2026-10-31',
            checkIn: '2026-10-31T20:30:00.000Z',
          },
        ],
      }),
    })

    const res = await syncAttendance(req)
    expect(res.status).toBe(200)

    expect(mockDb.latePunchQueue.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          employeeId_punchDate: {
            employeeId: 'emp_1',
            punchDate: expectedNormalizedDate,
          },
        },
        create: expect.objectContaining({
          punchDate: expectedNormalizedDate,
        }),
      })
    )
  })
})
