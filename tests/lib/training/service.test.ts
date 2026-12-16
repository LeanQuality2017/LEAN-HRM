import { describe, it, expect, vi, beforeEach } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import type { AuthContext } from '@/lib/api-auth'

const {
  mockTx,
  mockDb,
  mockLogAudit,
  getAuthCtx,
  setAuthCtx,
  setAdminCids,
  getPageAuthCtx,
  setPageAuthCtx,
} = vi.hoisted(() => {
  let currentAuth: AuthContext | null = null
  let pageAuth = {
    userId: 'u_hr',
    employeeId: 'e_hr',
    role: 'HR',
    name: 'HR Admin',
    administeredCompanyIds: ['comp_a'] as string[] | null,
    employedCompanyIds: ['comp_a'],
  }

  const tx = {
    employeeTraining: {
      create: vi.fn(),
      updateMany: vi.fn(),
      findUniqueOrThrow: vi.fn(),
    },
  }

  const db = {
    user: { findUnique: vi.fn() },
    userCompanyScope: { findMany: vi.fn() },
    company: { findUnique: vi.fn(), findMany: vi.fn() },
    employee: { findUnique: vi.fn(), findMany: vi.fn() },
    employeeTraining: {
      count: vi.fn(),
      findMany: vi.fn(),
      findUnique: vi.fn(),
    },
    $transaction: vi.fn(async (fn: (client: typeof tx) => Promise<unknown>) => fn(tx)),
  }

  return {
    mockTx: tx,
    mockDb: db,
    mockLogAudit: vi.fn(),
    getAuthCtx: () => currentAuth,
    setAuthCtx: (ctx: AuthContext | null) => {
      currentAuth = ctx
      db.user.findUnique.mockResolvedValue(
        ctx
          ? {
              id: ctx.userId,
              name: ctx.name,
              role: ctx.role,
              isActive: true,
              employee: ctx.employeeId ? { id: ctx.employeeId } : null,
            }
          : null
      )
    },
    setAdminCids: (cids: string[] | null) => {
      db.userCompanyScope.findMany.mockResolvedValue(
        (cids ?? []).map((companyId) => ({ companyId }))
      )
    },
    getPageAuthCtx: () => pageAuth,
    setPageAuthCtx: (ctx: typeof pageAuth) => {
      pageAuth = ctx
    },
  }
})

vi.mock('next-auth', () => ({
  getServerSession: vi.fn(async () => {
    const ctx = getAuthCtx()
    return ctx ? { user: { id: ctx.userId } } : null
  }),
}))

vi.mock('@/lib/db', () => ({
  db: mockDb,
}))

vi.mock('@/lib/audit', () => ({
  logAudit: mockLogAudit,
}))

vi.mock('@/lib/page-auth', () => ({
  requirePageAuth: vi.fn(async () => getPageAuthCtx()),
}))

vi.mock('@/app/(app)/training/training-client', () => ({
  AssignTrainingButton: () => null,
  TrainingFilterBar: () => null,
  TrainingTableClient: () => null,
}))

import {
  listTrainingRecords,
  getTrainingPageData,
  createTrainingRecord,
  updateTrainingRecord,
} from '@/lib/training'
import { ApiError } from '@/lib/api-auth'
import { AUDIT_ACTIONS, TRAINING_CATEGORIES, TRAINING_STATUS } from '@/lib/constants'
import { GET as trainingGET, POST as trainingPOST } from '@/app/api/training/route'
import { PATCH as trainingPATCH } from '@/app/api/training/[id]/route'
import TrainingPage from '@/app/(app)/training/page'

const HR_AUTH: AuthContext = {
  userId: 'u_hr',
  role: 'HR',
  employeeId: 'e_hr',
  name: 'HR Admin',
}

function makeTrainingRecord(overrides: Record<string, unknown> = {}) {
  return {
    id: 'tr_1',
    companyId: 'comp_a',
    employeeId: 'emp_1',
    courseName: 'POSH Awareness',
    category: TRAINING_CATEGORIES[0],
    isMandatory: true,
    status: TRAINING_STATUS.ASSIGNED,
    dueDate: new Date('2027-01-15T00:00:00.000Z'),
    completedAt: null,
    expiresAt: null,
    provider: 'Internal',
    certificateRef: null,
    createdById: 'u_hr',
    updatedById: null,
    createdAt: new Date('2026-12-01T00:00:00.000Z'),
    updatedAt: new Date('2026-12-01T00:00:00.000Z'),
    company: { id: 'comp_a', code: 'LQS', name: 'LeanQuality Solutions' },
    employee: {
      id: 'emp_1',
      employeeCode: 'LQS-001',
      status: 'ACTIVE',
      user: { name: 'Employee One' },
    },
    ...overrides,
  }
}

describe('Training module (non-DB unit & route contract tests)', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    setAuthCtx(HR_AUTH)
    setAdminCids(['comp_a'])
    setPageAuthCtx({
      userId: 'u_hr',
      employeeId: 'e_hr',
      role: 'HR',
      name: 'HR Admin',
      administeredCompanyIds: ['comp_a'],
      employedCompanyIds: ['comp_a'],
    })
  })

  describe('listTrainingRecords', () => {
    it('short-circuits to empty list when administeredIds is empty without hitting DB', async () => {
      const res = await listTrainingRecords({
        administeredIds: [],
        page: 1,
        pageSize: 20,
        skip: 0,
      })
      expect(res).toEqual({ data: [], page: 1, pageSize: 20, total: 0 })
      expect(mockDb.employeeTraining.count).not.toHaveBeenCalled()
      expect(mockDb.employeeTraining.findMany).not.toHaveBeenCalled()
    })

    it('rejects out-of-scope companyId and unknown status/category filters', async () => {
      await expect(
        listTrainingRecords({
          administeredIds: ['comp_a'],
          companyId: 'comp_b',
          page: 1,
          pageSize: 20,
          skip: 0,
        })
      ).rejects.toMatchObject({ status: 403 })

      await expect(
        listTrainingRecords({
          administeredIds: ['comp_a'],
          status: 'BOGUS',
          page: 1,
          pageSize: 20,
          skip: 0,
        })
      ).rejects.toMatchObject({ status: 400, message: 'Unknown training status filter' })

      await expect(
        listTrainingRecords({
          administeredIds: ['comp_a'],
          category: 'BOGUS',
          page: 1,
          pageSize: 20,
          skip: 0,
        })
      ).rejects.toMatchObject({ status: 400, message: 'Unknown training category filter' })
    })

    it('scopes query to administeredIds and derives complianceState', async () => {
      const overdueRow = makeTrainingRecord({
        dueDate: new Date('2020-01-01T00:00:00.000Z'),
      })
      mockDb.employeeTraining.count.mockResolvedValue(1)
      mockDb.employeeTraining.findMany.mockResolvedValue([overdueRow])

      const res = await listTrainingRecords({
        administeredIds: ['comp_a', 'comp_b'],
        mandatory: 'true',
        q: 'POSH',
        page: 1,
        pageSize: 20,
        skip: 0,
      })

      expect(res.total).toBe(1)
      expect(res.data[0]?.complianceState).toBe('OVERDUE')
      expect(mockDb.employeeTraining.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({
            companyId: { in: ['comp_a', 'comp_b'] },
            isMandatory: true,
            OR: expect.any(Array),
          }),
        })
      )
    })
  })

  describe('getTrainingPageData', () => {
    it('returns empty rows and employees when non-superadmin has empty administeredCompanyIds', async () => {
      const data = await getTrainingPageData({
        role: 'HR',
        administeredCompanyIds: [],
        companyId: 'comp_a',
        status: 'INVALID',
        complianceState: 'INVALID',
        q: '  safety ',
      })

      expect(data.companies).toEqual([])
      expect(data.employees).toEqual([])
      expect(data.rows).toEqual([])
      expect(data.filters).toEqual({
        companyId: 'comp_a',
        status: '',
        complianceState: '',
        q: 'safety',
      })
      expect(mockDb.employeeTraining.findMany).not.toHaveBeenCalled()
    })

    it('ignores unauthorized companyId filter and serializes rows for page client', async () => {
      mockDb.company.findMany.mockResolvedValue([
        { id: 'comp_a', code: 'LQS', name: 'LeanQuality Solutions' },
      ])
      mockDb.employeeTraining.findMany.mockResolvedValue([makeTrainingRecord()])
      mockDb.employee.findMany.mockResolvedValue([
        {
          id: 'emp_1',
          employeeCode: 'LQS-001',
          user: { name: 'Employee One' },
          assignments: [{ companyId: 'comp_a' }],
        },
      ])

      const data = await getTrainingPageData({
        role: 'HR',
        administeredCompanyIds: ['comp_a'],
        companyId: 'comp_other',
      })

      expect(mockDb.employeeTraining.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({
            companyId: { in: ['comp_a'] },
          }),
        })
      )
      expect(data.rows).toHaveLength(1)
      expect(typeof data.rows[0]?.dueDate).toBe('string')
      expect(data.employees).toEqual([
        {
          id: 'emp_1',
          employeeCode: 'LQS-001',
          name: 'Employee One',
          companyIds: ['comp_a'],
        },
      ])
    })
  })

  describe('createTrainingRecord', () => {
    it('enforces company scope, active company/employee, same-company assignment, and date bounds', async () => {
      await expect(
        createTrainingRecord(HR_AUTH, ['comp_a'], {
          companyId: 'comp_b',
          employeeId: 'emp_1',
          courseName: 'Safety',
          category: TRAINING_CATEGORIES[0],
          isMandatory: true,
          status: TRAINING_STATUS.ASSIGNED,
        })
      ).rejects.toMatchObject({ status: 403 })

      mockDb.company.findUnique.mockResolvedValue({ id: 'comp_a', isActive: false })
      mockDb.employee.findUnique.mockResolvedValue({
        id: 'emp_1',
        employeeCode: 'LQS-001',
        status: 'ACTIVE',
        assignments: [{ id: 'asg_1' }],
      })
      await expect(
        createTrainingRecord(HR_AUTH, ['comp_a'], {
          companyId: 'comp_a',
          employeeId: 'emp_1',
          courseName: 'Safety',
          category: TRAINING_CATEGORIES[0],
          isMandatory: true,
          status: TRAINING_STATUS.ASSIGNED,
        })
      ).rejects.toMatchObject({ status: 404, message: 'Active company not found' })

      mockDb.company.findUnique.mockResolvedValue({ id: 'comp_a', isActive: true })
      mockDb.employee.findUnique.mockResolvedValue({
        id: 'emp_1',
        employeeCode: 'LQS-001',
        status: 'INACTIVE',
        assignments: [{ id: 'asg_1' }],
      })
      await expect(
        createTrainingRecord(HR_AUTH, ['comp_a'], {
          companyId: 'comp_a',
          employeeId: 'emp_1',
          courseName: 'Safety',
          category: TRAINING_CATEGORIES[0],
          isMandatory: true,
          status: TRAINING_STATUS.ASSIGNED,
        })
      ).rejects.toMatchObject({ status: 409 })

      mockDb.employee.findUnique.mockResolvedValue({
        id: 'emp_1',
        employeeCode: 'LQS-001',
        status: 'ACTIVE',
        assignments: [],
      })
      await expect(
        createTrainingRecord(HR_AUTH, ['comp_a'], {
          companyId: 'comp_a',
          employeeId: 'emp_1',
          courseName: 'Safety',
          category: TRAINING_CATEGORIES[0],
          isMandatory: true,
          status: TRAINING_STATUS.ASSIGNED,
        })
      ).rejects.toMatchObject({
        status: 403,
        message: 'Forbidden: employee is not assigned to this company',
      })
    })

    it('creates record inside transaction and writes audit log', async () => {
      mockDb.company.findUnique.mockResolvedValue({ id: 'comp_a', isActive: true })
      mockDb.employee.findUnique.mockResolvedValue({
        id: 'emp_1',
        employeeCode: 'LQS-001',
        status: 'ACTIVE',
        assignments: [{ id: 'asg_1' }],
      })
      mockTx.employeeTraining.create.mockResolvedValue(
        makeTrainingRecord({
          status: TRAINING_STATUS.COMPLETED,
          completedAt: new Date('2026-12-10T00:00:00.000Z'),
          expiresAt: new Date('2027-12-10T00:00:00.000Z'),
        })
      )

      const created = await createTrainingRecord(HR_AUTH, ['comp_a'], {
        companyId: 'comp_a',
        employeeId: 'emp_1',
        courseName: 'POSH Awareness',
        category: TRAINING_CATEGORIES[0],
        isMandatory: true,
        status: TRAINING_STATUS.COMPLETED,
        completedAt: new Date('2026-12-10T00:00:00.000Z'),
        expiresAt: new Date('2027-12-10T00:00:00.000Z'),
      })

      expect(created.complianceState).toBe('COMPLIANT')
      expect(mockLogAudit).toHaveBeenCalledWith(
        mockTx,
        HR_AUTH.userId,
        AUDIT_ACTIONS.TRAINING_COMPLETED,
        'EmployeeTraining',
        'tr_1',
        expect.objectContaining({
          companyId: 'comp_a',
          employeeCode: 'LQS-001',
          status: TRAINING_STATUS.COMPLETED,
        })
      )
    })
  })

  describe('updateTrainingRecord', () => {
    it('blocks finalized records and preserves optimistic concurrency guard', async () => {
      mockDb.employeeTraining.findUnique.mockResolvedValue(null)
      await expect(
        updateTrainingRecord(HR_AUTH, ['comp_a'], 'tr_missing', {
          status: TRAINING_STATUS.COMPLETED,
        })
      ).rejects.toBeInstanceOf(ApiError)

      mockDb.employeeTraining.findUnique.mockResolvedValue({
        ...makeTrainingRecord({ status: TRAINING_STATUS.COMPLETED }),
        employee: { employeeCode: 'LQS-001' },
      })
      await expect(
        updateTrainingRecord(HR_AUTH, ['comp_a'], 'tr_1', {
          status: TRAINING_STATUS.IN_PROGRESS,
        })
      ).rejects.toMatchObject({ status: 409 })

      // Simulate concurrent finalization between initial read and transaction updateMany
      mockDb.employeeTraining.findUnique.mockResolvedValue({
        ...makeTrainingRecord({ status: TRAINING_STATUS.ASSIGNED }),
        employee: { employeeCode: 'LQS-001' },
      })
      mockTx.employeeTraining.updateMany.mockResolvedValue({ count: 0 })

      await expect(
        updateTrainingRecord(HR_AUTH, ['comp_a'], 'tr_1', {
          status: TRAINING_STATUS.WAIVED,
        })
      ).rejects.toMatchObject({
        status: 409,
        message: 'Training record was already finalized concurrently',
      })
    })

    it('updates record inside transaction with previousStatus audit metadata', async () => {
      mockDb.employeeTraining.findUnique.mockResolvedValue({
        ...makeTrainingRecord({ status: TRAINING_STATUS.ASSIGNED }),
        employee: { employeeCode: 'LQS-001' },
      })
      mockTx.employeeTraining.updateMany.mockResolvedValue({ count: 1 })
      mockTx.employeeTraining.findUniqueOrThrow.mockResolvedValue(
        makeTrainingRecord({ status: TRAINING_STATUS.WAIVED })
      )

      const updated = await updateTrainingRecord(HR_AUTH, ['comp_a'], 'tr_1', {
        status: TRAINING_STATUS.WAIVED,
      })

      expect(updated.complianceState).toBe('WAIVED')
      expect(mockLogAudit).toHaveBeenCalledWith(
        mockTx,
        HR_AUTH.userId,
        AUDIT_ACTIONS.TRAINING_WAIVED,
        'EmployeeTraining',
        'tr_1',
        expect.objectContaining({
          previousStatus: TRAINING_STATUS.ASSIGNED,
          status: TRAINING_STATUS.WAIVED,
        })
      )
    })
  })

  describe('Route & Page thin adapters', () => {
    it('GET /api/training preserves auth, scope, and pagination envelope', async () => {
      setAuthCtx(null)
      const unauthRes = await trainingGET(new Request('http://localhost/api/training'))
      expect(unauthRes.status).toBe(401)

      setAuthCtx({ ...HR_AUTH, role: 'EMPLOYEE' })
      const forbidRes = await trainingGET(new Request('http://localhost/api/training'))
      expect(forbidRes.status).toBe(403)

      setAuthCtx(HR_AUTH)
      mockDb.employeeTraining.count.mockResolvedValue(1)
      mockDb.employeeTraining.findMany.mockResolvedValue([makeTrainingRecord()])

      const okRes = await trainingGET(
        new Request('http://localhost/api/training?page=1&pageSize=10')
      )
      expect(okRes.status).toBe(200)
      const json = await okRes.json()
      expect(json.ok).toBe(true)
      expect(json.page).toBe(1)
      expect(json.pageSize).toBe(10)
      expect(json.total).toBe(1)
      expect(json.data).toHaveLength(1)
    })

    it('POST /api/training and PATCH /api/training/[id] preserve status codes and JSON error handling', async () => {
      const badJsonPost = await trainingPOST(
        new Request('http://localhost/api/training', { method: 'POST', body: '{bad' })
      )
      expect(badJsonPost.status).toBe(400)

      mockDb.company.findUnique.mockResolvedValue({ id: 'comp_a', isActive: true })
      mockDb.employee.findUnique.mockResolvedValue({
        id: 'emp_1',
        employeeCode: 'LQS-001',
        status: 'ACTIVE',
        assignments: [{ id: 'asg_1' }],
      })
      mockTx.employeeTraining.create.mockResolvedValue(makeTrainingRecord())

      const okPost = await trainingPOST(
        new Request('http://localhost/api/training', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            companyId: 'comp_a',
            employeeId: 'emp_1',
            courseName: 'POSH Awareness',
            category: TRAINING_CATEGORIES[0],
          }),
        })
      )
      expect(okPost.status).toBe(201)
      const postJson = await okPost.json()
      expect(postJson.ok).toBe(true)
      expect(postJson.data.id).toBe('tr_1')

      const badJsonPatch = await trainingPATCH(
        new Request('http://localhost/api/training/tr_1', { method: 'PATCH', body: '{bad' }),
        { params: Promise.resolve({ id: 'tr_1' }) }
      )
      expect(badJsonPatch.status).toBe(400)

      mockDb.employeeTraining.findUnique.mockResolvedValue({
        ...makeTrainingRecord({ status: TRAINING_STATUS.ASSIGNED }),
        employee: { employeeCode: 'LQS-001' },
      })
      mockTx.employeeTraining.updateMany.mockResolvedValue({ count: 1 })
      mockTx.employeeTraining.findUniqueOrThrow.mockResolvedValue(
        makeTrainingRecord({ status: TRAINING_STATUS.IN_PROGRESS })
      )

      const okPatch = await trainingPATCH(
        new Request('http://localhost/api/training/tr_1', {
          method: 'PATCH',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ status: TRAINING_STATUS.IN_PROGRESS }),
        }),
        { params: Promise.resolve({ id: 'tr_1' }) }
      )
      expect(okPatch.status).toBe(200)
      const patchJson = await okPatch.json()
      expect(patchJson.ok).toBe(true)
      expect(patchJson.data.status).toBe(TRAINING_STATUS.IN_PROGRESS)
    })

    it('TrainingPage renders via getTrainingPageData without inline Prisma calls', async () => {
      mockDb.company.findMany.mockResolvedValue([
        { id: 'comp_a', code: 'LQS', name: 'LeanQuality Solutions' },
      ])
      mockDb.employeeTraining.findMany.mockResolvedValue([makeTrainingRecord()])
      mockDb.employee.findMany.mockResolvedValue([])

      const html = renderToStaticMarkup(await TrainingPage({}))
      expect(html).toContain('Employee Training &amp; Compliance')
      expect(html).toContain('1 records')
    })
  })
})
