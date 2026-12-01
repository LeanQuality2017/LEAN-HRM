import { describe, it, expect, vi, beforeEach } from 'vitest'
import { ROLES } from '@/lib/constants'
import type { AuthContext } from '@/lib/api-auth'
import { POST as bulkAssignPOST } from '@/app/api/shift-assignments/route'

const { mockDb, getAuthContext, setAuthContext, getScopedIds, setScopedIds } = vi.hoisted(() => {
  let currentAuth: AuthContext | null = null
  let scopedIds: string[] | null = null

  interface TransactionCallback<T> {
    (tx: typeof db): Promise<T>
  }

  const db = {
    shift: {
      findUnique: vi.fn(),
    },
    employee: {
      findMany: vi.fn(),
    },
    employeeShiftAssignment: {
      findMany: vi.fn(),
      updateMany: vi.fn(),
      create: vi.fn(),
    },
    auditLog: {
      create: vi.fn().mockResolvedValue({ id: 'audit_1' }),
    },
    $transaction: vi.fn(async <T>(cb: TransactionCallback<T>): Promise<T> => cb(db)),
  }

  return {
    mockDb: db,
    getAuthContext: () => currentAuth,
    setAuthContext: (ctx: Partial<AuthContext> | null) => {
      currentAuth = ctx
        ? ({
            userId: ctx.userId || 'user_hr_1',
            role: ctx.role || ROLES.HR,
            employeeId: ctx.employeeId !== undefined ? ctx.employeeId : 'emp_hr_1',
            name: ctx.name || 'HR User',
          } as AuthContext)
        : null
    },
    getScopedIds: () => scopedIds,
    setScopedIds: (ids: string[] | null) => {
      scopedIds = ids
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
    requireAuth: vi.fn(async (allowedRoles?: string[]) => {
      const auth = getAuthContext()
      if (!auth) throw new actual.ApiError(401, 'Unauthorized')
      if (allowedRoles && !allowedRoles.includes(auth.role)) {
        throw new actual.ApiError(403, 'Forbidden')
      }
      return auth
    }),
    getScopedCompanyIds: vi.fn(async () => getScopedIds()),
  }
})

function makePostRequest(body: unknown): Request {
  return new Request('http://localhost/api/shift-assignments', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })
}

describe('POST /api/shift-assignments', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    setAuthContext({ userId: 'user_hr_1', role: ROLES.HR })
    setScopedIds(['comp_a'])
  })

  it('rejects when the shift is outside the caller companies (403)', async () => {
    mockDb.shift.findUnique.mockResolvedValue({
      id: 'shift_b',
      companyId: 'comp_b',
      name: 'Beta Shift',
      isDefault: false,
    })

    const res = await bulkAssignPOST(
      makePostRequest({
        shiftId: 'shift_b',
        employeeIds: ['emp_1'],
        effectiveFrom: '2026-04-10',
      })
    )

    expect(res.status).toBe(403)
    expect(mockDb.employeeShiftAssignment.create).not.toHaveBeenCalled()
    expect(mockDb.employeeShiftAssignment.updateMany).not.toHaveBeenCalled()
  })

  it('rejects the whole batch when one employee is outside scope (403) and writes nothing', async () => {
    mockDb.shift.findUnique.mockResolvedValue({
      id: 'shift_a',
      companyId: 'comp_a',
      name: 'Alpha Shift',
      isDefault: false,
    })
    mockDb.employee.findMany.mockResolvedValue([
      {
        id: 'emp_a',
        assignments: [{ companyId: 'comp_a' }],
        shiftAssignments: [],
      },
      {
        id: 'emp_b',
        assignments: [{ companyId: 'comp_b' }],
        shiftAssignments: [],
      },
    ])

    const res = await bulkAssignPOST(
      makePostRequest({
        shiftId: 'shift_a',
        employeeIds: ['emp_a', 'emp_b'],
        effectiveFrom: '2026-04-10',
      })
    )
    const json = await res.json()

    expect(res.status).toBe(403)
    expect(json.error).toBe('One or more employees are outside your companies')
    expect(mockDb.employeeShiftAssignment.create).not.toHaveBeenCalled()
    expect(mockDb.employeeShiftAssignment.updateMany).not.toHaveBeenCalled()
  })

  it('closes the previous open assignment with effectiveTo = day before effectiveFrom', async () => {
    mockDb.shift.findUnique.mockResolvedValue({
      id: 'shift_new',
      companyId: 'comp_a',
      name: 'Evening Shift',
      isDefault: false,
    })
    mockDb.employee.findMany.mockResolvedValue([
      {
        id: 'emp_1',
        assignments: [{ companyId: 'comp_a' }],
        shiftAssignments: [{ id: 'assign_old', shiftId: 'shift_old' }],
      },
    ])
    mockDb.employeeShiftAssignment.updateMany.mockResolvedValue({ count: 1 })
    mockDb.employeeShiftAssignment.create.mockResolvedValue({ id: 'assign_new' })

    const res = await bulkAssignPOST(
      makePostRequest({
        shiftId: 'shift_new',
        employeeIds: ['emp_1'],
        effectiveFrom: '2026-04-10',
        replaceOpenAssignment: true,
      })
    )
    const json = await res.json()

    expect(res.status).toBe(200)
    expect(json.data).toEqual({ assigned: 1, skipped: [] })
    expect(mockDb.employeeShiftAssignment.updateMany).toHaveBeenCalledWith({
      where: { id: { in: ['assign_old'] }, effectiveTo: null },
      data: { effectiveTo: new Date('2026-04-09T00:00:00.000Z') },
    })
    expect(mockDb.employeeShiftAssignment.create).toHaveBeenCalledWith({
      data: {
        employeeId: 'emp_1',
        shiftId: 'shift_new',
        effectiveFrom: new Date('2026-04-10T00:00:00.000Z'),
        effectiveTo: null,
      },
    })
  })

  it('skips an employee already on that shift', async () => {
    mockDb.shift.findUnique.mockResolvedValue({
      id: 'shift_a',
      companyId: 'comp_a',
      name: 'General Shift',
      isDefault: true,
    })
    mockDb.employee.findMany.mockResolvedValue([
      {
        id: 'emp_1',
        assignments: [{ companyId: 'comp_a' }],
        shiftAssignments: [{ id: 'assign_existing', shiftId: 'shift_a' }],
      },
    ])

    const res = await bulkAssignPOST(
      makePostRequest({
        shiftId: 'shift_a',
        employeeIds: ['emp_1'],
        effectiveFrom: '2026-04-10',
      })
    )
    const json = await res.json()

    expect(res.status).toBe(200)
    expect(json.data).toEqual({
      assigned: 0,
      skipped: [{ employeeId: 'emp_1', reason: 'Already on this shift' }],
    })
    expect(mockDb.employeeShiftAssignment.create).not.toHaveBeenCalled()
    expect(mockDb.employeeShiftAssignment.updateMany).not.toHaveBeenCalled()
  })

  it('caps at 200 employee ids (400 above that)', async () => {
    const tooMany = Array.from({ length: 201 }, (_, i) => `emp_${i}`)

    const res = await bulkAssignPOST(
      makePostRequest({
        shiftId: 'shift_a',
        employeeIds: tooMany,
        effectiveFrom: '2026-04-10',
      })
    )

    expect(res.status).toBe(400)
    expect(mockDb.shift.findUnique).not.toHaveBeenCalled()
  })
})
