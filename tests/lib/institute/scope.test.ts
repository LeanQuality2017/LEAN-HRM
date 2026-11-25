import { describe, it, expect, vi, beforeEach } from 'vitest'

const mockDb = vi.hoisted(() => ({
  company: {
    findMany: vi.fn(),
    findUnique: vi.fn(),
  },
  userCompanyScope: {
    findMany: vi.fn(),
  },
}))

vi.mock('@/lib/db', () => ({ db: mockDb }))

import {
  getInstituteScope,
  assertRecordInInstituteScope,
  resolveCreateCompanyId,
  assertSameInstituteCompany,
  buildInstituteCompanyFilter,
} from '@/lib/institute/scope'
import { ROLES } from '@/lib/constants'

describe('T2: Institute Shared Scope Helper (src/lib/institute/scope.ts)', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('allows SUPER_ADMIN with null (all companies) and rejects MANAGER/EMPLOYEE with 403', async () => {
    const superScope = await getInstituteScope({
      userId: 'u_sa',
      role: ROLES.SUPER_ADMIN,
      employeeId: null,
      name: 'SA',
    })
    expect(superScope).toBeNull()

    await expect(
      getInstituteScope({ userId: 'u_mgr', role: ROLES.MANAGER, employeeId: 'e1', name: 'Mgr' })
    ).rejects.toMatchObject({ status: 403 })

    await expect(
      getInstituteScope({ userId: 'u_emp', role: ROLES.EMPLOYEE, employeeId: 'e2', name: 'Emp' })
    ).rejects.toMatchObject({ status: 403 })
  })

  it('scopes COMPANY_ADMIN and HR strictly to assigned INSTITUTE companies and rejects 403 if none', async () => {
    mockDb.userCompanyScope.findMany.mockResolvedValueOnce([{ companyId: 'comp_inst_a' }, { companyId: 'comp_norm' }])
    mockDb.company.findMany.mockResolvedValueOnce([{ id: 'comp_inst_a' }])

    const scope = await getInstituteScope({
      userId: 'u_hr',
      role: ROLES.HR,
      employeeId: null,
      name: 'HR A',
    })
    expect(scope).toEqual(['comp_inst_a'])

    mockDb.userCompanyScope.findMany.mockResolvedValueOnce([{ companyId: 'comp_norm' }])
    mockDb.company.findMany.mockResolvedValueOnce([])

    await expect(
      getInstituteScope({ userId: 'u_hr2', role: ROLES.HR, employeeId: null, name: 'HR Norm' })
    ).rejects.toMatchObject({ status: 403 })
  })

  it('returns 404 (not 403) when record is missing or belongs to another institute company', () => {
    expect(() =>
      assertRecordInInstituteScope(null, ['comp_a'], 'Student')
    ).toThrow(expect.objectContaining({ status: 404 }))

    expect(() =>
      assertRecordInInstituteScope({ companyId: 'comp_b' }, ['comp_a'], 'Student')
    ).toThrow(expect.objectContaining({ status: 404 }))

    expect(() =>
      assertRecordInInstituteScope({ companyId: 'comp_b' }, null, 'Student')
    ).not.toThrow()
  })

  it('builds tenant filter cleanly for list queries', () => {
    expect(buildInstituteCompanyFilter(null)).toEqual({})
    expect(buildInstituteCompanyFilter(['comp_a'])).toEqual({ companyId: { in: ['comp_a'] } })
  })

  it('rejects parent/child company mismatch and cross-company parent with 400 on create', async () => {
    await expect(
      resolveCreateCompanyId(['comp_a'], {
        requestedCompanyId: 'comp_a',
        parentCompanyId: 'comp_b',
      })
    ).rejects.toMatchObject({ status: 400 })

    await expect(
      resolveCreateCompanyId(['comp_a'], {
        parentCompanyId: 'comp_b',
      })
    ).rejects.toMatchObject({ status: 400 })

    await expect(
      resolveCreateCompanyId(['comp_a'], {
        requestedCompanyId: 'comp_a',
        parentCompanyId: 'comp_a',
      })
    ).resolves.toBe('comp_a')

    expect(() => assertSameInstituteCompany('comp_a', 'comp_b', 'Student and Batch')).toThrow(
      expect.objectContaining({ status: 400 })
    )
  })
})
