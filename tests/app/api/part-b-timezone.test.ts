import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { POST as punchAttendance } from '@/app/api/attendance/route'
import { todayISO, fmtDate, fmtTime } from '@/lib/constants'
import { zonedDateKey, startOfZonedDay } from '@/lib/attendance/timezone'
import { ROLES } from '@/lib/constants'
import type { AuthContext } from '@/lib/api-auth'
import fs from 'fs'
import path from 'path'

const { mockDb, getAuthContext, setAuthContext } = vi.hoisted(() => {
  let currentAuth: AuthContext | null = null

  const db: any = {
    attendance: {
      findUnique: vi.fn(),
      findFirst: vi.fn(),
      create: vi.fn(),
      update: vi.fn(),
      groupBy: vi.fn(),
    },
    employee: {
      findUnique: vi.fn(),
    },
    company: {
      findUnique: vi.fn(),
    },
    companyPayRule: {
      findUnique: vi.fn(),
    },
    employeeCompanyAssignment: {
      findFirst: vi.fn(),
      findMany: vi.fn(),
    },
    employeeShiftAssignment: {
      findFirst: vi.fn().mockResolvedValue(null),
    },
    shift: {
      findUnique: vi.fn(),
      findFirst: vi.fn(),
    },
    payrollRun: {
      findUnique: vi.fn().mockResolvedValue(null),
    },
    calendarOverride: {
      findUnique: vi.fn().mockResolvedValue(null),
    },
    holiday: {
      findUnique: vi.fn().mockResolvedValue(null),
      findFirst: vi.fn().mockResolvedValue(null),
    },
    $queryRaw: vi.fn().mockResolvedValue([]),
    $transaction: vi.fn(async (cb: any) => cb(db)),
  }

  return {
    mockDb: db,
    getAuthContext: () => currentAuth,
    setAuthContext: (ctx: Partial<AuthContext> | null) => {
      currentAuth = ctx
        ? ({
            userId: ctx.userId || 'u_emp_tz',
            role: ctx.role || ROLES.EMPLOYEE,
            employeeId: ctx.employeeId !== undefined ? ctx.employeeId : 'emp_tz_1',
            name: ctx.name || 'TZ Employee',
          } as AuthContext)
        : null
    },
  }
})

vi.mock('@/lib/db', () => ({
  db: mockDb,
}))

vi.mock('@/lib/api-auth', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/api-auth')>()
  return {
    ...actual,
    requireAuth: vi.fn(async (roles?: string[]) => {
      const auth = getAuthContext()
      if (!auth) throw new actual.ApiError(401, 'Unauthorized')
      if (roles && roles.length > 0 && !roles.includes(auth.role)) {
        throw new actual.ApiError(403, 'Forbidden: insufficient permissions')
      }
      return auth
    }),
  }
})

describe('PART B - Timezone Governance & UTC Independence', () => {
  const origTz = process.env.TZ

  beforeEach(() => {
    vi.clearAllMocks()
    process.env.TZ = 'UTC'
  })

  afterEach(() => {
    process.env.TZ = origTz
    vi.useRealTimers()
  })

  // B1: Verify that no getTimezoneOffset() exists in src/
  it('B1: ensures zero occurrences of getTimezoneOffset() remain in src/', () => {
    const srcDir = path.resolve(process.cwd(), 'src')
    function scanDir(dir: string): string[] {
      const results: string[] = []
      const list = fs.readdirSync(dir)
      for (const file of list) {
        const fullPath = path.join(dir, file)
        const stat = fs.statSync(fullPath)
        if (stat.isDirectory()) {
          results.push(...scanDir(fullPath))
        } else if (file.endsWith('.ts') || file.endsWith('.tsx')) {
          const content = fs.readFileSync(fullPath, 'utf-8')
          if (content.includes('getTimezoneOffset(')) {
            results.push(fullPath)
          }
        }
      }
      return results
    }

    const offendingFiles = scanDir(srcDir)
    expect(offendingFiles).toEqual([])
  })

  // B2: Test with TZ=UTC process env: punch at 2026-03-31T19:00:00Z (= 00:30 IST Apr 1) must be stored on Apr 1
  it('B2: punch at 2026-03-31T19:00:00Z (= 00:30 IST Apr 1) must be stored on Apr 1 date under TZ=UTC', async () => {
    // Simulate instant 2026-03-31T19:00:00.000Z
    vi.useFakeTimers({ now: new Date('2026-03-31T19:00:00.000Z') })

    // Self-punch via the web toggle is MANAGER+ only; EMPLOYEE is forbidden (see attendance-self-punch-authz.test.ts).
    setAuthContext({
      userId: 'u_emp_tz',
      employeeId: 'emp_tz_1',
      role: ROLES.COMPANY_ADMIN,
    })

    mockDb.employeeCompanyAssignment.findMany.mockResolvedValue([
      { companyId: 'comp_tz_1', isPrimary: true },
    ])

    mockDb.company.findUnique.mockResolvedValue({
      id: 'comp_tz_1',
      timezone: 'Asia/Kolkata',
      weeklyOffDays: [0],
    })

    mockDb.shift.findFirst.mockResolvedValue({
      id: 'shift_gen',
      startTime: '09:00',
      endTime: '18:00',
      graceMinutes: 15,
      breakMinutes: 60,
      companyId: 'comp_tz_1',
      isDefault: true,
    })

    mockDb.attendance.findUnique.mockResolvedValue(null)
    mockDb.attendance.create.mockImplementation(async ({ data }: any) => ({
      id: 'att_created',
      ...data,
    }))

    const res = await punchAttendance()
    expect(res.status).toBe(200)

    // Verify date stored in DB is April 1, 2026
    expect(mockDb.attendance.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          date: new Date('2026-04-01T00:00:00.000Z'),
        }),
      })
    )
  })

  // B2: 23:45 IST on Apr 1 (= 2026-04-01T18:15:00Z) must also stay on April 1
  it('B2: punch at 23:45 IST on Apr 1 (= 2026-04-01T18:15:00Z) stays on April 1', () => {
    const instant = '2026-04-01T18:15:00.000Z'
    const key = zonedDateKey(instant, 'Asia/Kolkata')
    expect(key).toBe('2026-04-01')

    const startDay = startOfZonedDay(instant, 'Asia/Kolkata')
    expect(startDay.toISOString()).toBe('2026-04-01T00:00:00.000Z')
  })
})
