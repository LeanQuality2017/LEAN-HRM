import { describe, it, expect } from 'vitest'
import { Prisma } from '@prisma/client'
import {
  canViewFullAndFinalAmounts,
  serializeFullAndFinalCase,
  type FullAndFinalCaseViewInput,
} from '@/lib/settlement/view'
import { ROLES } from '@/lib/constants'

const AMOUNT = '12345.67'

function makeRow(): FullAndFinalCaseViewInput {
  const decimal = new Prisma.Decimal(AMOUNT)
  return {
    id: 'ff_1',
    companyId: 'comp_1',
    employeeId: 'emp_1',
    exitDate: new Date('2026-12-15T00:00:00.000Z'),
    status: 'PREPARED',
    finalGross: decimal,
    finalDeductions: decimal,
    finalStatutory: decimal,
    finalTds: decimal,
    finalNet: decimal,
    daysPaid: new Prisma.Decimal('20.00'),
    lopDays: new Prisma.Decimal('2.00'),
    componentBreakdown: `{"earnings":[{"name":"BASIC","amount":"${AMOUNT}"}]}`,
    salaryMonth: 12,
    salaryYear: 2026,
    salaryComputedAt: new Date('2026-12-16T00:00:00.000Z'),
    blockReason: null,
    totalAdditions: decimal,
    totalDeductions: decimal,
    netPayable: decimal,
    recoverableBalance: new Prisma.Decimal('0.00'),
    finalSalaryIncluded: true,
    overlapReviewRequired: false,
    overlapPayrollRunId: null,
    overlapReviewNote: `Payroll already paid ${AMOUNT}`,
    overlapReviewedAt: null,
    overlapReviewedById: null,
    preparedById: 'u_hr',
    preparedAt: new Date('2026-12-16T00:00:00.000Z'),
    approvedById: null,
    approvedAt: null,
    paidById: null,
    paidAt: null,
    paymentNote: `Paid ${AMOUNT} externally`,
    createdById: 'u_hr',
    createdAt: new Date('2026-12-01T00:00:00.000Z'),
    updatedAt: new Date('2026-12-16T00:00:00.000Z'),
    company: { name: 'LeanQuality', code: 'LQS' },
    employee: {
      id: 'emp_1',
      employeeCode: 'LQS-001',
      designation: 'Engineer',
      joinedAt: new Date('2024-01-01T00:00:00.000Z'),
      exitDate: new Date('2026-12-15T00:00:00.000Z'),
      user: { name: 'Employee One', email: 'employee@example.com' },
    },
    createdBy: { id: 'u_hr', name: 'HR User' },
    preparedBy: { id: 'u_hr', name: 'HR User' },
    approvedBy: null,
    paidBy: null,
    overlapReviewedBy: null,
    lineItems: [
      {
        id: 'line_1',
        type: 'ADDITION',
        category: 'LEAVE_ENCASHMENT',
        label: 'Leave encashment',
        amount: decimal,
        reason: `Encash ${AMOUNT}`,
        createdAt: new Date('2026-12-16T00:00:00.000Z'),
        createdBy: { id: 'u_sa', name: 'Super Admin' },
      },
    ],
  }
}

describe('Full and Final case views', () => {
  it('grants amounts only to SUPER_ADMIN', () => {
    expect(canViewFullAndFinalAmounts(ROLES.SUPER_ADMIN)).toBe(true)
    for (const role of [ROLES.HR, ROLES.COMPANY_ADMIN, ROLES.MANAGER, ROLES.EMPLOYEE, ROLES.STUDENT]) {
      expect(canViewFullAndFinalAmounts(role)).toBe(false)
    }
  })

  it('serializes every amount for SUPER_ADMIN as a 2-decimal string', () => {
    const view = serializeFullAndFinalCase(makeRow(), ROLES.SUPER_ADMIN)
    expect(view.finalNet).toBe(AMOUNT)
    expect(view.totalAdditions).toBe(AMOUNT)
    expect(view.netPayable).toBe(AMOUNT)
    expect(view.finalSalaryIncluded).toBe(true)
    expect(view.componentBreakdown).toContain(AMOUNT)
    expect((view.lineItems as Array<{ amount: string }>)[0].amount).toBe(AMOUNT)
  })

  it('strips every monetary field, line item and free-text note from the HR view', () => {
    const view = serializeFullAndFinalCase(makeRow(), ROLES.HR)
    const json = JSON.stringify(view)

    expect(json).not.toContain(AMOUNT)
    for (const key of [
      'finalGross',
      'finalDeductions',
      'finalStatutory',
      'finalTds',
      'finalNet',
      'componentBreakdown',
      'totalAdditions',
      'totalDeductions',
      'netPayable',
      'recoverableBalance',
      'finalSalaryIncluded',
      'overlapReviewNote',
      'paymentNote',
      'lineItems',
    ]) {
      expect(view).not.toHaveProperty(key)
    }

    // HR still gets the workflow state it needs to prepare the case.
    expect(view.status).toBe('PREPARED')
    expect(view.salaryComputed).toBe(true)
    expect(view.exitDate).toBe('2026-12-15')
    expect((view.employee as { employeeCode: string }).employeeCode).toBe('LQS-001')
  })
})
