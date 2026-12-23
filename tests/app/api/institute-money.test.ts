import { beforeEach, describe, expect, it, vi } from 'vitest'
import { Prisma } from '@prisma/client'
import { renderToStaticMarkup } from 'react-dom/server'
import type { AuthContext } from '@/lib/api-auth'
import { ROLES } from '@/lib/constants'

const { mockDb, getAuthContext, setAuthContext } = vi.hoisted(() => {
  let currentAuth: AuthContext | null = null

  const db = {
    course: {
      findUnique: vi.fn(),
      findMany: vi.fn(),
      create: vi.fn(),
      update: vi.fn(),
    },
    document: { findMany: vi.fn() },
    placement: {
      count: vi.fn(),
      aggregate: vi.fn(),
      findUnique: vi.fn(),
      findMany: vi.fn(),
      create: vi.fn(),
      update: vi.fn(),
    },
    student: {
      findUnique: vi.fn(),
      findMany: vi.fn(),
      update: vi.fn(),
      count: vi.fn(),
    },
    company: {
      findUnique: vi.fn(),
      findMany: vi.fn(),
    },
    userCompanyScope: {
      findMany: vi.fn(),
    },
    notification: {
      create: vi.fn(),
    },
    payroll: {
      findMany: vi.fn(),
    },
    payrollLine: {
      findMany: vi.fn().mockResolvedValue([]),
    },
    auditLog: {
      create: vi.fn(),
    },
    $transaction: vi.fn(),
  }

  return {
    mockDb: db,
    getAuthContext: () => currentAuth,
    setAuthContext: (auth: AuthContext | null) => {
      currentAuth = auth
    },
  }
})

vi.mock('@/lib/db', () => ({ db: mockDb }))

vi.mock('@/lib/feature-gates', () => ({
  isInstituteEnabled: () => true,
  isPayrollEnabled: () => true,
}))

vi.mock('@/lib/api-auth', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/api-auth')>()
  return {
    ...actual,
    getAuth: vi.fn(async () => getAuthContext()),
    requireAuth: vi.fn(async (roles?: string[]) => {
      const auth = getAuthContext()
      if (!auth) throw new actual.ApiError(401, 'Unauthorized')
      if (roles && !roles.includes(auth.role)) {
        throw new actual.ApiError(403, 'Forbidden: insufficient permissions')
      }
      return auth
    }),
    getScopedCompanyIds: vi.fn(async (auth: AuthContext) => (
      auth.role === ROLES.SUPER_ADMIN ? null : ['inst_1']
    )),
  }
})

vi.mock('@/app/(app)/institute/placements/actions', () => ({
  RecordPlacementButton: () => null,
}))

import * as coursesRoute from '@/app/api/courses/route'
import * as placementsRoute from '@/app/api/placements/route'
import * as studentsRoute from '@/app/api/students/route'
import { GET as exportGet } from '@/app/api/export/[type]/route'
import PlacementsPage from '@/app/(app)/institute/placements/page'

const superAdmin: AuthContext = {
  userId: 'user_sa',
  role: ROLES.SUPER_ADMIN,
  employeeId: null,
  name: 'Test Admin',
}

function jsonRequest(url: string, method: 'POST' | 'PATCH', body: unknown): Request {
  return new Request(url, {
    method,
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })
}

async function responseJson<T>(response: Response): Promise<T> {
  return await response.json() as T
}

describe('Institute money API boundaries', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    setAuthContext(superAdmin)
    mockDb.document.findMany.mockResolvedValue([{type:"RESUME", id:"resume", createdAt:new Date()}])
    mockDb.company.findMany.mockResolvedValue([{ id: 'inst_1' }])
    mockDb.auditLog.create.mockResolvedValue({ id: 'audit_1' })
    mockDb.$transaction.mockImplementation(async (
      callback: (client: typeof mockDb) => Promise<unknown>
    ) => callback(mockDb))
  })

  it('POST /api/courses writes Decimal and returns a fixed-2 string', async () => {
    mockDb.course.findUnique.mockResolvedValue(null)
    mockDb.course.create.mockResolvedValue({
      id: 'course_1', companyId: 'inst_1', name: 'Python', code: 'PY',
      description: null, durationWeeks: 8, fee: new Prisma.Decimal('45000.10'),
    })

    const response = await coursesRoute.POST(jsonRequest('http://localhost/api/courses', 'POST', {
      name: 'Python', code: 'PY', fee: '45000.10',
    }))
    const body = await responseJson<{ data: { fee: string } }>(response)
    const write = mockDb.course.create.mock.calls[0]?.[0] as { data: { fee: Prisma.Decimal } }

    expect(response.status).toBe(200)
    expect(write.data.fee).toBeInstanceOf(Prisma.Decimal)
    expect(write.data.fee.toFixed(2)).toBe('45000.10')
    expect(body.data.fee).toBe('45000.10')
    expect(typeof body.data.fee).toBe('string')
  })

  it('POST /api/courses maps blank fee to Decimal zero and fixed-2 output', async () => {
    mockDb.course.findUnique.mockResolvedValue(null)
    mockDb.course.create.mockResolvedValue({
      id: 'course_2', companyId: 'inst_1', name: 'Java', code: 'JAVA',
      description: null, durationWeeks: 8, fee: new Prisma.Decimal('0.00'),
    })

    const response = await coursesRoute.POST(jsonRequest('http://localhost/api/courses', 'POST', {
      name: 'Java', code: 'JAVA', fee: '',
    }))
    const body = await responseJson<{ data: { fee: string } }>(response)
    const write = mockDb.course.create.mock.calls[0]?.[0] as { data: { fee: Prisma.Decimal } }

    expect(write.data.fee.toFixed(2)).toBe('0.00')
    expect(body.data.fee).toBe('0.00')
  })

  it('PATCH and GET /api/courses preserve Decimal writes and string responses', async () => {
    const course = {
      id: 'course_1', companyId: 'inst_1', name: 'Python', code: 'PY',
      description: null, durationWeeks: 8, fee: new Prisma.Decimal('4999.99'),
    }
    mockDb.course.findUnique.mockResolvedValue(course)
    mockDb.course.update.mockResolvedValue(course)

    const patchResponse = await coursesRoute.PATCH(jsonRequest(
      'http://localhost/api/courses?id=course_1', 'PATCH', { fee: 4999.99 }
    ))
    const patchBody = await responseJson<{ data: { fee: string } }>(patchResponse)
    const write = mockDb.course.update.mock.calls[0]?.[0] as { data: { fee: Prisma.Decimal } }

    expect(write.data.fee).toBeInstanceOf(Prisma.Decimal)
    expect(write.data.fee.toFixed(2)).toBe('4999.99')
    expect(patchBody.data.fee).toBe('4999.99')

    const getResponse = await coursesRoute.GET(new Request('http://localhost/api/courses?id=course_1'))
    const getBody = await responseJson<{ data: { fee: string } }>(getResponse)
    expect(getBody.data.fee).toBe('4999.99')
    expect(typeof getBody.data.fee).toBe('string')
  })

  it('POST /api/placements maps blank salary to null', async () => {
    mockDb.student.findUnique.mockResolvedValue({ id: 'student_1', companyId: 'inst_1', archivedAt: null })
    mockDb.placement.create.mockResolvedValue({
      id: 'placement_1', companyId: 'inst_1', studentId: 'student_1',
      companyName: 'Acme', role: 'Developer', salary: null,
      placedAt: new Date('2026-12-01T00:00:00.000Z'), status: 'PLACED',
    })

    const response = await placementsRoute.POST(jsonRequest('http://localhost/api/placements', 'POST', {
      studentId: 'student_1', companyName: 'Acme', role: 'Developer', salary: '',
    }))
    const body = await responseJson<{ data: { salary: string | null } }>(response)
    const write = mockDb.placement.create.mock.calls[0]?.[0] as { data: { salary: Prisma.Decimal | null } }

    expect(write.data.salary).toBeNull()
    expect(body.data.salary).toBeNull()
  })

  it('POST, PATCH, and GET /api/placements preserve Decimal salary and fixed-2 output', async () => {
    const placement = {
      id: 'placement_1', companyId: 'inst_1', studentId: 'student_1',
      companyName: 'Acme', role: 'Developer', salary: new Prisma.Decimal('350000.50'),
      placedAt: new Date('2026-12-01T00:00:00.000Z'), status: 'PLACED',
    }
    mockDb.student.findUnique.mockResolvedValue({ id: 'student_1', companyId: 'inst_1', archivedAt: null })
    mockDb.placement.findUnique.mockResolvedValue(placement)
    mockDb.placement.create.mockResolvedValue(placement)
    mockDb.placement.update.mockResolvedValue(placement)

    const postResponse = await placementsRoute.POST(jsonRequest('http://localhost/api/placements', 'POST', {
      studentId: 'student_1', companyName: 'Acme', role: 'Developer', salary: '350000.5',
    }))
    const postBody = await responseJson<{ data: { salary: string } }>(postResponse)
    const postWrite = mockDb.placement.create.mock.calls[0]?.[0] as { data: { salary: Prisma.Decimal } }
    expect(postWrite.data.salary.toFixed(2)).toBe('350000.50')
    expect(postBody.data.salary).toBe('350000.50')

    const patchResponse = await placementsRoute.PATCH(jsonRequest(
      'http://localhost/api/placements?id=placement_1', 'PATCH', { salary: '350000.5' }
    ))
    const patchBody = await responseJson<{ data: { salary: string } }>(patchResponse)
    const patchWrite = mockDb.placement.update.mock.calls[0]?.[0] as { data: { salary: Prisma.Decimal } }
    expect(patchWrite.data.salary.toFixed(2)).toBe('350000.50')
    expect(patchBody.data.salary).toBe('350000.50')

    mockDb.placement.update.mockResolvedValue({ ...placement, salary: null })
    await placementsRoute.PATCH(jsonRequest(
      'http://localhost/api/placements?id=placement_1', 'PATCH', { salary: '' }
    ))
    const blankPatchWrite = mockDb.placement.update.mock.calls[1]?.[0] as { data: { salary: null } }
    expect(blankPatchWrite.data.salary).toBeNull()

    const getResponse = await placementsRoute.GET(new Request('http://localhost/api/placements?id=placement_1'))
    const getBody = await responseJson<{ data: { salary: string } }>(getResponse)
    expect(getBody.data.salary).toBe('350000.50')
    expect(typeof getBody.data.salary).toBe('string')
  })

  it.each([
    [ROLES.HR, 'user_hr'],
    [ROLES.COMPANY_ADMIN, 'user_cadmin'],
    [ROLES.SUPER_ADMIN, 'user_sa'],
  ])('GET /api/students serializes nested money for %s', async (role, userId) => {
    setAuthContext({ userId, role, employeeId: null, name: 'Test User' })
    mockDb.userCompanyScope.findMany.mockResolvedValue([{ companyId: 'inst_1' }])
    mockDb.document.findMany.mockResolvedValue([{type:"RESUME", id:"resume", createdAt:new Date()}])
    mockDb.company.findMany.mockResolvedValue([{ id: 'inst_1' }])
    mockDb.student.findMany.mockResolvedValue([{
      id: 'student_1', companyId: 'inst_1',
      code: 'STU-0001', name: 'Student', email: null, phone: null,
      qualification: null, status: 'ENROLLED', archivedAt: null, archivedById: null,
      createdAt: new Date('2026-01-01T00:00:00.000Z'),
      updatedAt: new Date('2026-01-01T00:00:00.000Z'),
      payments: [{ id: 'payment_1', amount: new Prisma.Decimal('50000.00') }],
      enrollments: [{
        id: 'enrollment_1',
        batch: {
          id: 'batch_1',
          course: { id: 'course_1', fee: new Prisma.Decimal('50000.00') },
        },
      }],
    }])

    const response = await studentsRoute.GET(new Request('http://localhost/api/students'))
    const body = await responseJson<{
      data: Array<{
        payments: Array<{ amount: string }>
        enrollments: Array<{ batch: { course: { fee: string } } }>
      }>
    }>(response)

    expect(response.status).toBe(200)
    expect(body.data[0]?.payments[0]?.amount).toBe('50000.00')
    expect(body.data[0]?.enrollments[0]?.batch.course.fee).toBe('50000.00')
  })

  it('GET /api/export/payroll emits exact fixed-2 CSV money strings', async () => {
    mockDb.payrollLine.findMany.mockResolvedValue([])
    mockDb.payroll.findMany.mockResolvedValue([{
      employeeId: 'emp_1',
      month: 11,
      year: 2026,
      basic: new Prisma.Decimal('45000.10'),
      allowances: new Prisma.Decimal('45000.10'),
      deductions: new Prisma.Decimal('45000.10'),
      netPay: new Prisma.Decimal('45000.10'),
      status: 'PAID',
      paidAt: new Date('2026-12-01T00:00:00.000Z'),
      employee: { id: 'emp_1', employeeCode: 'EMP-001', user: { name: 'Employee' } },
    }])

    const response = await exportGet(
      new Request('http://localhost/api/export/payroll'),
      { params: Promise.resolve({ type: 'payroll' }) }
    )
    const csv = await response.text()

    expect(response.status).toBe(200)
    expect(csv).toContain('45000.10,45000.10,90000.20,')
    expect(csv).toContain(',45000.10,,,45000.10,PAID,')
    expect(csv).not.toContain('45000.099')
  })

  it('PlacementsPage averages recorded salaries and renders null salaries as unavailable', async () => {
    mockDb.placement.count.mockResolvedValue(3)
    mockDb.placement.aggregate.mockResolvedValue({
      _sum: { salary: new Prisma.Decimal('70000') }, _count: { salary: 2 },
    })
    mockDb.placement.findMany.mockResolvedValue([
      {
        id: 'placement_1', companyId: 'inst_1', companyName: 'A', role: 'Developer',
        salary: new Prisma.Decimal('30000'), placedAt: new Date('2026-11-01'), status: 'PLACED',
        student: { name: 'One', code: 'STU-1', qualification: null },
      },
      {
        id: 'placement_2', companyId: 'inst_1', companyName: 'B', role: 'Developer',
        salary: new Prisma.Decimal('40000'), placedAt: new Date('2026-11-02'), status: 'PLACED',
        student: { name: 'Two', code: 'STU-2', qualification: null },
      },
      {
        id: 'placement_3', companyId: 'inst_1', companyName: 'No Salary Ltd', role: 'Developer',
        salary: null, placedAt: new Date('2026-11-03'), status: 'PLACED',
        student: { name: 'Three', code: 'STU-3', qualification: null },
      },
    ])
    mockDb.student.findMany.mockResolvedValue([])
    mockDb.student.count.mockResolvedValueOnce(3).mockResolvedValueOnce(3)

    const markup = renderToStaticMarkup(await PlacementsPage())

    expect(mockDb.placement.aggregate).toHaveBeenCalledWith({
      where: { ...mockDb.placement.findMany.mock.calls[0][0].where, status: 'JOINED', salary: { not: null } },
      _sum: { salary: true },
      _count: { salary: true },
    })
    expect(markup).toContain('₹35,000.00')
    expect(markup).toContain('No Salary Ltd')
    expect(markup).toContain('—')
  })

  it('PlacementsPage renders unavailable Avg CTC when all salaries are null', async () => {
    mockDb.placement.count.mockResolvedValue(1)
    mockDb.placement.aggregate.mockResolvedValue({
      _sum: { salary: null }, _count: { salary: 0 },
    })
    mockDb.placement.findMany.mockResolvedValue([{
      id: 'placement_1', companyId: 'inst_1', companyName: 'No Salary Ltd', role: 'Developer',
      salary: null, placedAt: new Date('2026-11-03'), status: 'PLACED',
      student: { name: 'Three', code: 'STU-3', qualification: null },
    }])
    mockDb.student.findMany.mockResolvedValue([])
    mockDb.student.count.mockResolvedValueOnce(1).mockResolvedValueOnce(1)

    const markup = renderToStaticMarkup(await PlacementsPage())

    expect(markup).toContain('Avg CTC')
    expect(markup).not.toContain('₹')
    expect(markup).toContain('—')
  })
})
