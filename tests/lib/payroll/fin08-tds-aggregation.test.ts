import { describe, it, expect, vi, beforeEach } from 'vitest'
import { Prisma } from '@prisma/client'
import { PAYROLL_STATUS } from '@/lib/constants'
import {
  loadBatchPriorTdsByEmployee,
  loadTdsContext,
  PRIOR_TDS_ELIGIBLE_RUN_STATUSES,
} from '@/lib/payroll/inputs'

describe('FIN-08: Prior FY TDS aggregation unit guards', () => {
  const findMany = vi.fn()
  const mockTx = {
    payrollLine: { findMany },
  } as unknown as Prisma.TransactionClient

  beforeEach(() => {
    vi.clearAllMocks()
    findMany.mockResolvedValue([])
  })

  it('filters strictly by PRIOR_TDS_ELIGIBLE_RUN_STATUSES (PAID only pending CA confirmation)', async () => {
    expect(PRIOR_TDS_ELIGIBLE_RUN_STATUSES).toEqual([PAYROLL_STATUS.PAID])

    await loadBatchPriorTdsByEmployee(mockTx, {
      companyId: 'comp-a',
      employeeIds: ['emp-1'],
      month: 7,
      year: 2026,
      excludeRunId: 'run-cur',
    })

    expect(findMany).toHaveBeenCalledTimes(1)
    const arg = findMany.mock.calls[0][0]
    expect(arg.where.run.status).toEqual({ in: [PAYROLL_STATUS.PAID] })
    expect(arg.where.run.companyId).toBe('comp-a')
    expect(arg.where.runId).toEqual({ not: 'run-cur' })
  })

  it('returns zero immediately in April (first month of Indian FY) without querying DB', async () => {
    const batch = await loadBatchPriorTdsByEmployee(mockTx, {
      companyId: 'comp-a',
      employeeIds: ['emp-1'],
      month: 4,
      year: 2026,
    })
    const single = await loadTdsContext(mockTx, {
      employeeId: 'emp-1',
      companyId: 'comp-a',
      month: 4,
      year: 2026,
      declarations: JSON.stringify({ section80C: '150000' }),
    })

    expect(findMany).not.toHaveBeenCalled()
    expect(batch.size).toBe(0)
    expect(single.previousTdsDeducted.toFixed(2)).toBe('0.00')
    expect(single.declaredDeductions).toEqual({ section80C: '150000' })
  })

  it('deduplicates repeated employee+period rows and preserves exact Decimal precision', async () => {
    findMany.mockResolvedValueOnce([
      { employeeId: 'emp-1', tds: new Prisma.Decimal('1000.15'), run: { year: 2026, month: 4 } },
      { employeeId: 'emp-1', tds: new Prisma.Decimal('1000.15'), run: { year: 2026, month: 4 } }, // duplicate period
      { employeeId: 'emp-1', tds: new Prisma.Decimal('2000.25'), run: { year: 2026, month: 5 } },
      { employeeId: 'emp-1', tds: new Prisma.Decimal('3000.35'), run: { year: 2026, month: 6 } },
    ])

    const batch = await loadBatchPriorTdsByEmployee(mockTx, {
      companyId: 'comp-a',
      employeeIds: ['emp-1'],
      month: 7,
      year: 2026,
    })

    expect(batch.get('emp-1')?.toFixed(2)).toBe('6000.75')
  })

  it('rejects invalid month outside 1..12', async () => {
    await expect(
      loadBatchPriorTdsByEmployee(mockTx, {
        companyId: 'comp-a',
        employeeIds: ['emp-1'],
        month: 13,
        year: 2026,
      })
    ).rejects.toThrow(/month/i)
  })
})
