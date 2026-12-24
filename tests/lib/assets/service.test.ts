import { createElement } from 'react'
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
    asset: {
      create: vi.fn(),
      update: vi.fn(),
      updateMany: vi.fn(),
    },
    assetAssignment: {
      findFirst: vi.fn(),
      findUnique: vi.fn(),
      create: vi.fn(),
      updateMany: vi.fn(),
    },
  }

  const db = {
    user: { findUnique: vi.fn() },
    userCompanyScope: { findMany: vi.fn() },
    company: { findUnique: vi.fn(), findMany: vi.fn() },
    employee: { findUnique: vi.fn(), findMany: vi.fn() },
    asset: {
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

vi.mock('@/components/page-header', () => ({
  PageHeader: ({ title, description }: { title: string; description: string }) =>
    createElement('div', null, createElement('h1', null, title), createElement('p', null, description)),
}))

vi.mock('@/app/(app)/assets/assets-client', () => ({
  AssetsFilterBar: () => null,
  AssetsTableClient: () => null,
  RegisterAssetButton: () => null,
}))

import {
  isValidAssetStatus,
  isValidAssetCategory,
  getAssetMetadataStatusError,
  resolveAssetReturnPlan,
  listAssets,
  getAssetDetail,
  getAssetsPageData,
  createAsset,
  updateAsset,
  issueAsset,
  returnAsset,
} from '@/lib/assets'
import { ASSET_EMPLOYEE_SELECT } from '@/lib/assets/queries'
import {
  ASSET_ASSIGNMENT_OUTCOME,
  ASSET_CATEGORIES,
  ASSET_CONDITIONS,
  ASSET_STATUS,
  AUDIT_ACTIONS,
} from '@/lib/constants'
import { GET as assetsGET, POST as assetsPOST } from '@/app/api/assets/route'
import { GET as assetDetailGET, PATCH as assetPATCH } from '@/app/api/assets/[id]/route'
import { POST as assetIssuePOST } from '@/app/api/assets/[id]/issue/route'
import { POST as assetReturnPOST } from '@/app/api/assets/[id]/return/route'
import AssetsPage from '@/app/(app)/assets/page'

const HR_AUTH: AuthContext = {
  userId: 'u_hr',
  role: 'HR',
  employeeId: 'e_hr',
  name: 'HR Admin',
}

function makeAssetRecord(overrides: Record<string, unknown> = {}) {
  return {
    id: 'asset_1',
    companyId: 'comp_a',
    assetTag: 'LQS-LAP-001',
    category: ASSET_CATEGORIES[0],
    make: 'Dell',
    model: 'Latitude 5440',
    serialNumber: 'SN-123',
    status: ASSET_STATUS.AVAILABLE,
    condition: ASSET_CONDITIONS[1],
    notes: null,
    createdAt: new Date('2026-12-01T00:00:00.000Z'),
    updatedAt: new Date('2026-12-01T00:00:00.000Z'),
    company: { id: 'comp_a', code: 'LQS', name: 'LeanQuality Solutions' },
    assignments: [],
    ...overrides,
  }
}

function makeAssignmentRecord(overrides: Record<string, unknown> = {}) {
  return {
    id: 'asg_1',
    assetId: 'asset_1',
    employeeId: 'emp_1',
    outcome: ASSET_ASSIGNMENT_OUTCOME.ACTIVE,
    issuedById: 'u_hr',
    issuedAt: new Date('2026-12-10T00:00:00.000Z'),
    issueCondition: ASSET_CONDITIONS[1],
    issueNotes: null,
    acknowledgementRef: 'ACK-01',
    returnedAt: null,
    lostAt: null,
    closedById: null,
    returnCondition: null,
    closeNotes: null,
    createdAt: new Date('2026-12-10T00:00:00.000Z'),
    updatedAt: new Date('2026-12-10T00:00:00.000Z'),
    employee: {
      id: 'emp_1',
      employeeCode: 'LQS-001',
      status: 'ACTIVE',
      user: { name: 'Employee One' },
    },
    ...overrides,
  }
}

describe('Assets module (non-DB unit & route contract tests)', () => {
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

  describe('pure status & transition rules', () => {
    it('validates asset status and category constants', () => {
      expect(isValidAssetStatus(ASSET_STATUS.AVAILABLE)).toBe(true)
      expect(isValidAssetStatus('BOGUS')).toBe(false)
      expect(isValidAssetCategory(ASSET_CATEGORIES[0])).toBe(true)
      expect(isValidAssetCategory('BOGUS')).toBe(false)
    })

    it('blocks direct status changes on ISSUED or LOST assets during metadata updates', () => {
      expect(getAssetMetadataStatusError(ASSET_STATUS.ISSUED, undefined)).toBeNull()
      expect(getAssetMetadataStatusError(ASSET_STATUS.AVAILABLE, ASSET_STATUS.UNDER_REPAIR)).toBeNull()
      expect(getAssetMetadataStatusError(ASSET_STATUS.ISSUED, ASSET_STATUS.AVAILABLE)).toBe(
        'Cannot change status of an issued asset directly; return or mark lost first'
      )
      expect(getAssetMetadataStatusError(ASSET_STATUS.LOST, ASSET_STATUS.AVAILABLE)).toBe(
        'Lost asset status cannot be changed via metadata update'
      )
    })

    it('resolves RETURNED and LOST closure plans deterministically', () => {
      const now = new Date('2026-12-16T09:00:00.000Z')

      const returnedPlan = resolveAssetReturnPlan(
        {
          outcome: ASSET_ASSIGNMENT_OUTCOME.RETURNED,
          returnCondition: 'FAIR',
          nextAssetStatus: ASSET_STATUS.UNDER_REPAIR,
          closeNotes: 'Screen hinge loose',
        },
        now
      )
      expect(returnedPlan).toEqual({
        isLost: false,
        nextAssetStatus: ASSET_STATUS.UNDER_REPAIR,
        returnedAt: now,
        lostAt: null,
        returnCondition: 'FAIR',
        closeNotes: 'Screen hinge loose',
        auditAction: AUDIT_ACTIONS.ASSET_RETURNED,
      })

      const lostPlan = resolveAssetReturnPlan(
        {
          outcome: ASSET_ASSIGNMENT_OUTCOME.LOST,
          returnCondition: 'GOOD',
          nextAssetStatus: ASSET_STATUS.AVAILABLE,
          closeNotes: 'Missing in transit',
        },
        now
      )
      expect(lostPlan).toEqual({
        isLost: true,
        nextAssetStatus: ASSET_STATUS.LOST,
        returnedAt: null,
        lostAt: now,
        returnCondition: null,
        closeNotes: 'Missing in transit',
        auditAction: AUDIT_ACTIONS.ASSET_MARKED_LOST,
      })
    })
  })

  describe('queries (listAssets, getAssetDetail, getAssetsPageData)', () => {
    it('keeps employee select free of salary fields and designation', () => {
      expect(ASSET_EMPLOYEE_SELECT).toEqual({
        id: true,
        employeeCode: true,
        status: true,
        user: { select: { name: true } },
      })
      expect('designation' in ASSET_EMPLOYEE_SELECT).toBe(false)
      expect('baseSalary' in ASSET_EMPLOYEE_SELECT).toBe(false)
    })

    it('listAssets short-circuits when administeredIds is empty without hitting DB', async () => {
      const res = await listAssets({
        administeredIds: [],
        page: 1,
        pageSize: 25,
        skip: 0,
      })
      expect(res).toEqual({ data: [], page: 1, pageSize: 25, total: 0 })
      expect(mockDb.asset.count).not.toHaveBeenCalled()
      expect(mockDb.asset.findMany).not.toHaveBeenCalled()
    })

    it('listAssets enforces out-of-scope companyId 403 and filter 400 checks', async () => {
      await expect(
        listAssets({
          administeredIds: ['comp_a'],
          companyId: 'comp_b',
          page: 1,
          pageSize: 25,
          skip: 0,
        })
      ).rejects.toMatchObject({ status: 403 })

      await expect(
        listAssets({
          administeredIds: ['comp_a'],
          status: 'BOGUS',
          page: 1,
          pageSize: 25,
          skip: 0,
        })
      ).rejects.toMatchObject({ status: 400, message: 'Unknown asset status filter' })

      await expect(
        listAssets({
          administeredIds: ['comp_a'],
          category: 'BOGUS',
          page: 1,
          pageSize: 25,
          skip: 0,
        })
      ).rejects.toMatchObject({ status: 400, message: 'Unknown asset category filter' })
    })

    it('listAssets scopes to administeredIds and applies employee/search filters', async () => {
      mockDb.asset.count.mockResolvedValue(1)
      mockDb.asset.findMany.mockResolvedValue([makeAssetRecord()])

      const res = await listAssets({
        administeredIds: ['comp_a', 'comp_b'],
        status: ASSET_STATUS.AVAILABLE,
        employeeId: 'emp_1',
        q: 'Latitude',
        page: 1,
        pageSize: 25,
        skip: 0,
      })

      expect(res.total).toBe(1)
      expect(mockDb.asset.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({
            companyId: { in: ['comp_a', 'comp_b'] },
            status: ASSET_STATUS.AVAILABLE,
            assignments: {
              some: { employeeId: 'emp_1', outcome: ASSET_ASSIGNMENT_OUTCOME.ACTIVE },
            },
            OR: expect.any(Array),
          }),
        })
      )
    })

    it('getAssetDetail preserves 404 before 403 ordering', async () => {
      mockDb.asset.findUnique.mockResolvedValue(null)
      await expect(getAssetDetail(['comp_a'], 'missing_id')).rejects.toMatchObject({
        status: 404,
        message: 'Asset not found',
      })

      mockDb.asset.findUnique.mockResolvedValue(makeAssetRecord({ companyId: 'comp_b' }))
      await expect(getAssetDetail(['comp_a'], 'asset_b')).rejects.toMatchObject({
        status: 403,
      })

      const detail = {
        ...makeAssetRecord(),
        assignments: [
          {
            ...makeAssignmentRecord(),
            issuedBy: { id: 'u_hr', name: 'HR Admin' },
            closedBy: null,
          },
        ],
      }
      mockDb.asset.findUnique.mockResolvedValue(detail)
      const res = await getAssetDetail(['comp_a'], 'asset_1')
      expect(res.id).toBe('asset_1')
      expect(res.assignments).toHaveLength(1)
    })

    it('getAssetsPageData fails closed on empty scope and preserves SSR out-of-scope fallback', async () => {
      const emptyData = await getAssetsPageData({
        role: 'HR',
        administeredCompanyIds: [],
        companyId: 'comp_a',
        status: 'BOGUS',
        q: '  dell ',
      })

      expect(emptyData).toEqual({
        companies: [],
        employees: [],
        assets: [],
        filters: { companyId: 'comp_a', status: '', q: 'dell' },
      })
      expect(mockDb.asset.findMany).not.toHaveBeenCalled()

      mockDb.company.findMany.mockResolvedValue([
        { id: 'comp_a', code: 'LQS', name: 'LeanQuality Solutions' },
      ])
      mockDb.asset.findMany.mockResolvedValue([
        makeAssetRecord({ assignments: [makeAssignmentRecord()] }),
      ])
      mockDb.employee.findMany.mockResolvedValue([
        {
          id: 'emp_1',
          employeeCode: 'LQS-001',
          user: { name: 'Employee One' },
          assignments: [{ companyId: 'comp_a' }],
        },
      ])

      const fallbackData = await getAssetsPageData({
        role: 'HR',
        administeredCompanyIds: ['comp_a'],
        companyId: 'comp_other',
      })

      expect(mockDb.asset.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({
            companyId: { in: ['comp_a'] },
          }),
        })
      )
      expect(fallbackData.assets).toHaveLength(1)
      expect(typeof fallbackData.assets[0]?.assignments[0]?.issuedAt).toBe('string')
      expect(fallbackData.employees).toEqual([
        {
          id: 'emp_1',
          employeeCode: 'LQS-001',
          name: 'Employee One',
          companyIds: ['comp_a'],
        },
      ])
    })

    it('getAssetsPageData loads active companies and applies companyId filter for SUPER_ADMIN', async () => {
      const activeCompanies = [
        { id: 'comp_a', code: 'LQS', name: 'LeanQuality Solutions' },
        { id: 'comp_b', code: 'LKE', name: 'Lean K Services' },
      ]
      mockDb.company.findMany.mockResolvedValue(activeCompanies)
      mockDb.asset.findMany.mockResolvedValue([makeAssetRecord()])
      mockDb.employee.findMany.mockResolvedValue([])

      const unfiltered = await getAssetsPageData({
        role: 'SUPER_ADMIN',
        administeredCompanyIds: null,
      })

      expect(mockDb.company.findMany).toHaveBeenCalledWith({
        where: { isActive: true },
        select: { id: true, code: true, name: true },
        orderBy: { createdAt: 'asc' },
      })
      expect(mockDb.asset.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: {},
        })
      )
      expect(mockDb.employee.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: {
            status: 'ACTIVE',
            user: { role: { not: 'SUPER_ADMIN' } },
            assignments: { some: { companyId: { in: ['comp_a', 'comp_b'] } } },
          },
        })
      )
      expect(unfiltered.companies).toEqual(activeCompanies)

      mockDb.asset.findMany.mockClear()
      const filtered = await getAssetsPageData({
        role: 'SUPER_ADMIN',
        administeredCompanyIds: null,
        companyId: 'comp_b',
      })

      expect(mockDb.asset.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { companyId: 'comp_b' },
        })
      )
      expect(filtered.filters.companyId).toBe('comp_b')
    })
  })

  describe('service mutations & concurrency guards', () => {
    it('createAsset enforces scope and active company and writes audit log', async () => {
      await expect(
        createAsset(HR_AUTH, ['comp_a'], {
          companyId: 'comp_b',
          assetTag: 'TAG-1',
          category: 'LAPTOP',
          model: 'MacBook',
          condition: 'GOOD',
        })
      ).rejects.toMatchObject({ status: 403 })

      mockDb.company.findUnique.mockResolvedValue({ id: 'comp_a', code: 'LQS', isActive: false })
      await expect(
        createAsset(HR_AUTH, ['comp_a'], {
          companyId: 'comp_a',
          assetTag: 'TAG-1',
          category: 'LAPTOP',
          model: 'MacBook',
          condition: 'GOOD',
        })
      ).rejects.toMatchObject({ status: 404, message: 'Active company not found' })

      mockDb.company.findUnique.mockResolvedValue({ id: 'comp_a', code: 'LQS', isActive: true })
      mockTx.asset.create.mockResolvedValue(makeAssetRecord())

      const created = await createAsset(HR_AUTH, ['comp_a'], {
        companyId: 'comp_a',
        assetTag: 'LQS-LAP-001',
        category: 'LAPTOP',
        make: 'Dell',
        model: 'Latitude 5440',
        serialNumber: 'SN-123',
        condition: 'GOOD',
        notes: null,
      })

      expect(created.id).toBe('asset_1')
      expect(mockLogAudit).toHaveBeenCalledWith(
        mockTx,
        HR_AUTH.userId,
        AUDIT_ACTIONS.ASSET_CREATED,
        'Asset',
        'asset_1',
        expect.objectContaining({
          companyId: 'comp_a',
          assetTag: 'LQS-LAP-001',
        })
      )
    })

    it('updateAsset rejects missing/out-of-scope/ISSUED/LOST status changes and audits updates', async () => {
      mockDb.asset.findUnique.mockResolvedValue(null)
      await expect(
        updateAsset(HR_AUTH, ['comp_a'], 'missing', { notes: 'x' })
      ).rejects.toMatchObject({ status: 404 })

      mockDb.asset.findUnique.mockResolvedValue({
        id: 'asset_b',
        companyId: 'comp_b',
        status: ASSET_STATUS.AVAILABLE,
        assetTag: 'B-1',
      })
      await expect(
        updateAsset(HR_AUTH, ['comp_a'], 'asset_b', { notes: 'x' })
      ).rejects.toMatchObject({ status: 403 })

      mockDb.asset.findUnique.mockResolvedValue({
        id: 'asset_1',
        companyId: 'comp_a',
        status: ASSET_STATUS.ISSUED,
        assetTag: 'LQS-LAP-001',
      })
      await expect(
        updateAsset(HR_AUTH, ['comp_a'], 'asset_1', { status: ASSET_STATUS.AVAILABLE })
      ).rejects.toMatchObject({ status: 409 })

      mockDb.asset.findUnique.mockResolvedValue({
        id: 'asset_1',
        companyId: 'comp_a',
        status: ASSET_STATUS.AVAILABLE,
        assetTag: 'LQS-LAP-001',
      })
      mockTx.asset.update.mockResolvedValue(makeAssetRecord({ notes: 'Updated' }))

      const updated = await updateAsset(HR_AUTH, ['comp_a'], 'asset_1', { notes: 'Updated' })
      expect(updated.notes).toBe('Updated')
      expect(mockLogAudit).toHaveBeenCalledWith(
        mockTx,
        HR_AUTH.userId,
        AUDIT_ACTIONS.ASSET_UPDATED,
        'Asset',
        'asset_1',
        expect.objectContaining({ changes: ['notes'] })
      )
    })

    it('issueAsset enforces employee status, company assignment, and atomic updateMany guard', async () => {
      mockDb.asset.findUnique.mockResolvedValue({
        id: 'asset_1',
        companyId: 'comp_a',
        assetTag: 'LQS-LAP-001',
        status: ASSET_STATUS.AVAILABLE,
        condition: 'GOOD',
      })

      mockDb.employee.findUnique.mockResolvedValue({
        id: 'emp_inactive',
        employeeCode: 'LQS-099',
        status: 'INACTIVE',
        assignments: [{ id: 'asg_emp' }],
      })
      await expect(
        issueAsset(HR_AUTH, ['comp_a'], 'asset_1', { employeeId: 'emp_inactive' })
      ).rejects.toMatchObject({ status: 409 })

      mockDb.employee.findUnique.mockResolvedValue({
        id: 'emp_b',
        employeeCode: 'LKE-001',
        status: 'ACTIVE',
        assignments: [],
      })
      await expect(
        issueAsset(HR_AUTH, ['comp_a'], 'asset_1', { employeeId: 'emp_b' })
      ).rejects.toMatchObject({
        status: 403,
        message: 'Forbidden: employee is not assigned to the asset owning company',
      })

      // Atomic concurrency guard: updateMany returns count 0
      mockDb.employee.findUnique.mockResolvedValue({
        id: 'emp_1',
        employeeCode: 'LQS-001',
        status: 'ACTIVE',
        assignments: [{ id: 'asg_emp' }],
      })
      mockTx.asset.updateMany.mockResolvedValue({ count: 0 })

      await expect(
        issueAsset(HR_AUTH, ['comp_a'], 'asset_1', { employeeId: 'emp_1' })
      ).rejects.toMatchObject({ status: 409, message: 'Asset is not available for issue' })

      // Happy path
      mockTx.asset.updateMany.mockResolvedValue({ count: 1 })
      mockTx.assetAssignment.create.mockResolvedValue(makeAssignmentRecord())

      const issued = await issueAsset(HR_AUTH, ['comp_a'], 'asset_1', {
        employeeId: 'emp_1',
        acknowledgementRef: 'ACK-01',
      })
      expect(issued.employeeId).toBe('emp_1')
      expect(mockLogAudit).toHaveBeenCalledWith(
        mockTx,
        HR_AUTH.userId,
        AUDIT_ACTIONS.ASSET_ISSUED,
        'Asset',
        'asset_1',
        expect.objectContaining({
          assignmentId: 'asg_1',
          employeeCode: 'LQS-001',
        })
      )
    })

    it('returnAsset enforces ISSUED status, concurrent assignment close guard, and RETURNED vs LOST updates', async () => {
      mockDb.asset.findUnique.mockResolvedValue({
        id: 'asset_1',
        companyId: 'comp_a',
        assetTag: 'LQS-LAP-001',
        status: ASSET_STATUS.AVAILABLE,
      })
      await expect(
        returnAsset(HR_AUTH, ['comp_a'], 'asset_1', {
          outcome: ASSET_ASSIGNMENT_OUTCOME.RETURNED,
          returnCondition: 'GOOD',
        })
      ).rejects.toMatchObject({ status: 409, message: 'Asset is not currently issued' })

      mockDb.asset.findUnique.mockResolvedValue({
        id: 'asset_1',
        companyId: 'comp_a',
        assetTag: 'LQS-LAP-001',
        status: ASSET_STATUS.ISSUED,
      })
      mockTx.assetAssignment.findFirst.mockResolvedValue({ id: 'asg_1', employeeId: 'emp_1' })
      mockTx.assetAssignment.updateMany.mockResolvedValue({ count: 0 })

      await expect(
        returnAsset(HR_AUTH, ['comp_a'], 'asset_1', {
          outcome: ASSET_ASSIGNMENT_OUTCOME.RETURNED,
          returnCondition: 'GOOD',
        })
      ).rejects.toMatchObject({
        status: 409,
        message: 'Asset assignment was already closed concurrently',
      })

      mockTx.assetAssignment.updateMany.mockResolvedValue({ count: 1 })
      mockTx.asset.update.mockResolvedValue(makeAssetRecord({ status: ASSET_STATUS.LOST }))
      mockTx.assetAssignment.findUnique.mockResolvedValue(
        makeAssignmentRecord({
          outcome: ASSET_ASSIGNMENT_OUTCOME.LOST,
          lostAt: new Date('2026-12-16T09:00:00.000Z'),
        })
      )

      const lost = await returnAsset(HR_AUTH, ['comp_a'], 'asset_1', {
        outcome: ASSET_ASSIGNMENT_OUTCOME.LOST,
        closeNotes: 'Lost off-site',
      })
      expect(lost?.outcome).toBe(ASSET_ASSIGNMENT_OUTCOME.LOST)
      expect(mockLogAudit).toHaveBeenCalledWith(
        mockTx,
        HR_AUTH.userId,
        AUDIT_ACTIONS.ASSET_MARKED_LOST,
        'Asset',
        'asset_1',
        expect.objectContaining({
          nextAssetStatus: ASSET_STATUS.LOST,
          closeNotes: 'Lost off-site',
        })
      )
    })

    it('returnAsset closes assignment as RETURNED, updates asset status/condition, and preserves ASSET_RETURNED audit data', async () => {
      const returnedAt = new Date('2026-12-16T09:15:00.000Z')
      mockDb.asset.findUnique.mockResolvedValue({
        id: 'asset_1',
        companyId: 'comp_a',
        assetTag: 'LQS-LAP-001',
        status: ASSET_STATUS.ISSUED,
      })
      mockTx.assetAssignment.findFirst.mockResolvedValue({ id: 'asg_1', employeeId: 'emp_1' })
      mockTx.assetAssignment.updateMany.mockResolvedValue({ count: 1 })
      mockTx.asset.update.mockResolvedValue(
        makeAssetRecord({ status: ASSET_STATUS.UNDER_REPAIR, condition: 'FAIR' })
      )
      mockTx.assetAssignment.findUnique.mockResolvedValue(
        makeAssignmentRecord({
          outcome: ASSET_ASSIGNMENT_OUTCOME.RETURNED,
          returnedAt,
          lostAt: null,
          closedById: HR_AUTH.userId,
          returnCondition: 'FAIR',
          closeNotes: 'Returned cleanly',
        })
      )

      const returned = await returnAsset(HR_AUTH, ['comp_a'], 'asset_1', {
        outcome: ASSET_ASSIGNMENT_OUTCOME.RETURNED,
        returnCondition: 'FAIR',
        nextAssetStatus: ASSET_STATUS.UNDER_REPAIR,
        closeNotes: 'Returned cleanly',
      })

      expect(mockTx.assetAssignment.updateMany).toHaveBeenCalledWith({
        where: { id: 'asg_1', outcome: ASSET_ASSIGNMENT_OUTCOME.ACTIVE },
        data: {
          outcome: ASSET_ASSIGNMENT_OUTCOME.RETURNED,
          returnedAt: expect.any(Date),
          lostAt: null,
          closedById: HR_AUTH.userId,
          returnCondition: 'FAIR',
          closeNotes: 'Returned cleanly',
        },
      })
      expect(mockTx.asset.update).toHaveBeenCalledWith({
        where: { id: 'asset_1' },
        data: {
          status: ASSET_STATUS.UNDER_REPAIR,
          condition: 'FAIR',
        },
      })
      expect(returned).toMatchObject({
        outcome: ASSET_ASSIGNMENT_OUTCOME.RETURNED,
        returnedAt,
        lostAt: null,
        returnCondition: 'FAIR',
      })
      expect(mockLogAudit).toHaveBeenCalledWith(
        mockTx,
        HR_AUTH.userId,
        AUDIT_ACTIONS.ASSET_RETURNED,
        'Asset',
        'asset_1',
        {
          companyId: 'comp_a',
          assetTag: 'LQS-LAP-001',
          assignmentId: 'asg_1',
          employeeId: 'emp_1',
          outcome: ASSET_ASSIGNMENT_OUTCOME.RETURNED,
          nextAssetStatus: ASSET_STATUS.UNDER_REPAIR,
          returnCondition: 'FAIR',
          closeNotes: 'Returned cleanly',
        }
      )

      // Default nextAssetStatus falls back to AVAILABLE when omitted
      vi.clearAllMocks()
      mockDb.asset.findUnique.mockResolvedValue({
        id: 'asset_1',
        companyId: 'comp_a',
        assetTag: 'LQS-LAP-001',
        status: ASSET_STATUS.ISSUED,
      })
      mockTx.assetAssignment.findFirst.mockResolvedValue({ id: 'asg_1', employeeId: 'emp_1' })
      mockTx.assetAssignment.updateMany.mockResolvedValue({ count: 1 })
      mockTx.asset.update.mockResolvedValue(
        makeAssetRecord({ status: ASSET_STATUS.AVAILABLE, condition: 'GOOD' })
      )
      mockTx.assetAssignment.findUnique.mockResolvedValue(
        makeAssignmentRecord({
          outcome: ASSET_ASSIGNMENT_OUTCOME.RETURNED,
          returnedAt,
          lostAt: null,
          returnCondition: 'GOOD',
        })
      )

      await returnAsset(HR_AUTH, ['comp_a'], 'asset_1', {
        outcome: ASSET_ASSIGNMENT_OUTCOME.RETURNED,
        returnCondition: 'GOOD',
      })

      expect(mockTx.asset.update).toHaveBeenCalledWith({
        where: { id: 'asset_1' },
        data: {
          status: ASSET_STATUS.AVAILABLE,
          condition: 'GOOD',
        },
      })
      expect(mockLogAudit).toHaveBeenCalledWith(
        mockTx,
        HR_AUTH.userId,
        AUDIT_ACTIONS.ASSET_RETURNED,
        'Asset',
        'asset_1',
        expect.objectContaining({
          nextAssetStatus: ASSET_STATUS.AVAILABLE,
          returnCondition: 'GOOD',
          closeNotes: null,
        })
      )
    })
  })

  describe('Route & Page thin adapters', () => {
    it('GET & POST /api/assets preserve auth, JSON error handling, and response envelopes', async () => {
      setAuthCtx(null)
      expect((await assetsGET(new Request('http://localhost/api/assets'))).status).toBe(401)

      setAuthCtx({ ...HR_AUTH, role: 'EMPLOYEE' })
      expect((await assetsGET(new Request('http://localhost/api/assets'))).status).toBe(403)

      setAuthCtx(HR_AUTH)
      mockDb.asset.count.mockResolvedValue(1)
      mockDb.asset.findMany.mockResolvedValue([makeAssetRecord()])
      const listRes = await assetsGET(new Request('http://localhost/api/assets?page=1&pageSize=10'))
      expect(listRes.status).toBe(200)
      const listJson = await listRes.json()
      expect(listJson.ok).toBe(true)
      expect(listJson.page).toBe(1)
      expect(listJson.pageSize).toBe(10)
      expect(listJson.total).toBe(1)

      const badJsonPost = await assetsPOST(
        new Request('http://localhost/api/assets', { method: 'POST', body: '{bad' })
      )
      expect(badJsonPost.status).toBe(400)

      mockDb.company.findUnique.mockResolvedValue({ id: 'comp_a', code: 'LQS', isActive: true })
      mockTx.asset.create.mockResolvedValue(makeAssetRecord())
      const okPost = await assetsPOST(
        new Request('http://localhost/api/assets', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            companyId: 'comp_a',
            assetTag: 'LQS-LAP-001',
            category: 'LAPTOP',
            model: 'Latitude 5440',
          }),
        })
      )
      expect(okPost.status).toBe(201)
    })

    it('GET/PATCH /api/assets/[id], issue, and return preserve status codes and validation', async () => {
      mockDb.asset.findUnique.mockResolvedValue(null)
      const missingRes = await assetDetailGET(new Request('http://localhost/api/assets/missing'), {
        params: Promise.resolve({ id: 'missing' }),
      })
      expect(missingRes.status).toBe(404)

      const badPatch = await assetPATCH(
        new Request('http://localhost/api/assets/asset_1', { method: 'PATCH', body: '{bad' }),
        { params: Promise.resolve({ id: 'asset_1' }) }
      )
      expect(badPatch.status).toBe(400)

      const badIssue = await assetIssuePOST(
        new Request('http://localhost/api/assets/asset_1/issue', { method: 'POST', body: '{bad' }),
        { params: Promise.resolve({ id: 'asset_1' }) }
      )
      expect(badIssue.status).toBe(400)

      const invalidReturn = await assetReturnPOST(
        new Request('http://localhost/api/assets/asset_1/return', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ outcome: 'RETURNED' }),
        }),
        { params: Promise.resolve({ id: 'asset_1' }) }
      )
      expect(invalidReturn.status).toBe(400)
    })

    it('AssetsPage renders via getAssetsPageData without inline Prisma calls', async () => {
      mockDb.company.findMany.mockResolvedValue([
        { id: 'comp_a', code: 'LQS', name: 'LeanQuality Solutions' },
      ])
      mockDb.asset.findMany.mockResolvedValue([makeAssetRecord()])
      mockDb.employee.findMany.mockResolvedValue([])

      const html = renderToStaticMarkup(await AssetsPage({}))
      expect(html).toContain('Asset Register')
      expect(html).toContain('1 assets')
    })
  })
})
