import { describe, it, expect, beforeEach, vi } from 'vitest'
import { Prisma } from '@prisma/client'
import { POST as syncAttendance } from '@/app/api/attendance/sync/route'

const { mockDb } = vi.hoisted(() => {
  const db: any = {
    company: {
      findUnique: vi.fn(),
    },
    companyPayRule: {
      findUnique: vi.fn(),
    },
    payrollRun: {
      findFirst: vi.fn(),
      findUnique: vi.fn(),
    },
    employee: {
      findUnique: vi.fn(),
    },
    employeeCompanyAssignment: {
      findMany: vi.fn(),
    },
    shift: {
      findFirst: vi.fn(),
    },
    employeeShiftAssignment: {
      findFirst: vi.fn(),
    },
    latePunchQueue: {
      upsert: vi.fn(),
      update: vi.fn(),
    },
    user: {
      findFirst: vi.fn().mockResolvedValue({ id: 'u_super' }),
    },
    auditLog: {
      create: vi.fn().mockResolvedValue({ id: 'aud_1' }),
    },
    calendarOverride: {
      findUnique: vi.fn().mockResolvedValue(null),
      findMany: vi.fn().mockResolvedValue([]),
    },
    holiday: {
      findFirst: vi.fn().mockResolvedValue(null),
      findMany: vi.fn().mockResolvedValue([]),
    },
    attendance: {
      findUnique: vi.fn(),
      create: vi.fn(),
      update: vi.fn(),
    },
    $transaction: vi.fn(async (cb: any) => cb(db)),
  }
  return { mockDb: db }
})

vi.mock('@/lib/db', () => ({ db: mockDb }))

describe('H5: LatePunchQueue Concurrency P2002 Retry', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    process.env.BIOMETRIC_API_KEY = 'test_secret_key'
  })

  it('recovers from P2002 unique constraint race on upsert by falling back to update', async () => {
    mockDb.employee.findUnique.mockResolvedValue({
      id: 'emp_race',
      employeeCode: 'EMP-RACE',
      assignments: [{ companyId: 'comp_1', isPrimary: true }],
    })
    mockDb.employeeCompanyAssignment.findMany.mockResolvedValue([
      { companyId: 'comp_1', isPrimary: true },
    ])
    mockDb.company.findUnique.mockResolvedValue({
      id: 'comp_1',
      timezone: 'Asia/Kolkata',
      weeklyOffDays: [0],
    })
    mockDb.companyPayRule.findUnique.mockResolvedValue({
      companyId: 'comp_1',
      timezone: 'Asia/Kolkata',
    })
    mockDb.shift.findFirst.mockResolvedValue({
      id: 'shift_gen',
      companyId: 'comp_1',
      name: 'General Shift',
      startTime: '09:00',
      endTime: '18:00',
    })

    // Month is locked -> pushes to LatePunchQueue
    mockDb.payrollRun.findUnique.mockResolvedValue({
      id: 'run_oct',
      status: 'PROCESSED',
      month: 10,
      year: 2026,
    })

    // Simulate Prisma throwing P2002 on upsert due to concurrent insert
    const p2002Error = new Prisma.PrismaClientKnownRequestError(
      'Unique constraint failed on the fields: (`employeeId`,`punchDate`)',
      {
        code: 'P2002',
        clientVersion: '6.0.0',
      }
    )
    mockDb.latePunchQueue.upsert.mockRejectedValueOnce(p2002Error)
    mockDb.latePunchQueue.update.mockResolvedValueOnce({ id: 'lpq_updated' })

    const req = new Request('http://localhost:3000/api/attendance/sync', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-api-key': 'test_secret_key',
      },
      body: JSON.stringify({
        punches: [
          {
            employeeCode: 'EMP-RACE',
            date: '2026-10-15',
            checkIn: '2026-10-15T09:30:00.000Z',
            companyId: 'comp_1',
          },
        ],
      }),
    })

    const res = await syncAttendance(req)
    expect(res.status).toBe(200)
    const json = await res.json()
    expect(json.errors).toEqual([])

    // Verify latePunchQueue.update was called on fallback
    expect(mockDb.latePunchQueue.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          employeeId_punchDate: {
            employeeId: 'emp_race',
            punchDate: new Date('2026-10-15T00:00:00.000Z'),
          },
        },
      })
    )
  })
})
