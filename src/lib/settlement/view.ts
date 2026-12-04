import { Prisma } from '@prisma/client'
import { ROLES, type FullAndFinalStatus } from '@/lib/constants'
import { serializeMoney } from '@/lib/payroll/money'

export interface FullAndFinalEmployeeView {
  id: string
  employeeCode: string
  designation: string
  joinedAt: Date
  exitDate: Date | null
  user: { name: string | null; email: string | null } | null
}

export interface FullAndFinalActorView {
  id: string
  name: string | null
}

export interface FullAndFinalLineItemView {
  id: string
  type: string
  category: string
  label: string
  amount: Prisma.Decimal
  reason: string
  createdAt: Date
  createdBy?: FullAndFinalActorView | null
}

export interface FullAndFinalSerializedActor {
  id: string
  name: string | null
}

export interface FullAndFinalSerializedLineItem {
  id: string
  type: string
  category: string
  label: string
  amount: string
  reason: string
  createdAt: string
  createdBy: FullAndFinalSerializedActor | null
}

/**
 * Serialized, JSON-safe settlement case. Monetary and free-text settlement
 * fields are optional because the HR view never receives them.
 */
export interface FullAndFinalCaseSerialized {
  id: string
  companyId: string
  company: { name: string; code: string } | null
  employeeId: string
  employee: {
    id: string
    employeeCode: string
    name: string | null
    email: string | null
    designation: string
    joinedAt: string
    exitDate: string | null
  } | null
  exitDate: string
  status: string
  salaryComputed: boolean
  salaryMonth: number | null
  salaryYear: number | null
  blockReason: string | null
  daysPaid: string | null
  lopDays: string | null
  overlapReviewRequired: boolean
  overlapPayrollRunId: string | null
  overlapReviewedAt: string | null
  overlapReviewedBy: FullAndFinalSerializedActor | null
  preparedBy: FullAndFinalSerializedActor | null
  preparedAt: string | null
  approvedBy: FullAndFinalSerializedActor | null
  approvedAt: string | null
  paidBy: FullAndFinalSerializedActor | null
  paidAt: string | null
  createdBy: FullAndFinalSerializedActor | null
  createdAt: string
  updatedAt: string
  finalGross?: string | null
  finalDeductions?: string | null
  finalStatutory?: string | null
  finalTds?: string | null
  finalNet?: string | null
  componentBreakdown?: string | null
  finalSalaryIncluded?: boolean
  totalAdditions?: string
  totalDeductions?: string
  netPayable?: string
  recoverableBalance?: string
  overlapReviewNote?: string | null
  paymentNote?: string | null
  lineItems?: FullAndFinalSerializedLineItem[]
}

export interface FullAndFinalCaseViewInput {
  id: string
  companyId: string
  employeeId: string
  exitDate: Date
  status: string
  finalGross: Prisma.Decimal | null
  finalDeductions: Prisma.Decimal | null
  finalStatutory: Prisma.Decimal | null
  finalTds: Prisma.Decimal | null
  finalNet: Prisma.Decimal | null
  daysPaid: Prisma.Decimal | null
  lopDays: Prisma.Decimal | null
  componentBreakdown: string | null
  salaryMonth: number | null
  salaryYear: number | null
  salaryComputedAt: Date | null
  blockReason: string | null
  totalAdditions: Prisma.Decimal
  totalDeductions: Prisma.Decimal
  netPayable: Prisma.Decimal
  recoverableBalance: Prisma.Decimal
  finalSalaryIncluded: boolean
  overlapReviewRequired: boolean
  overlapPayrollRunId: string | null
  overlapReviewNote: string | null
  overlapReviewedAt: Date | null
  overlapReviewedById: string | null
  preparedById: string | null
  preparedAt: Date | null
  approvedById: string | null
  approvedAt: Date | null
  paidById: string | null
  paidAt: Date | null
  paymentNote: string | null
  createdById: string
  createdAt: Date
  updatedAt: Date
  company?: { name: string; code: string } | null
  employee?: FullAndFinalEmployeeView | null
  createdBy?: FullAndFinalActorView | null
  preparedBy?: FullAndFinalActorView | null
  approvedBy?: FullAndFinalActorView | null
  paidBy?: FullAndFinalActorView | null
  overlapReviewedBy?: FullAndFinalActorView | null
  lineItems?: FullAndFinalLineItemView[]
}

/**
 * Only SUPER_ADMIN may read settlement amounts. HR prepares cases and must never
 * receive salary or settlement figures from the API, including inside free-text
 * notes and component snapshots.
 */
export function canViewFullAndFinalAmounts(role: string): boolean {
  return role === ROLES.SUPER_ADMIN
}

function moneyOrNull(value: Prisma.Decimal | null): string | null {
  return value === null ? null : serializeMoney(value)
}

function dateKey(value: Date): string {
  return value.toISOString().slice(0, 10)
}

function actor(
  value: FullAndFinalActorView | null | undefined
): FullAndFinalSerializedActor | null {
  return value ? { id: value.id, name: value.name } : null
}

/**
 * Role-aware case serializer. The HR branch deliberately omits every monetary
 * field, every line item, the component snapshot, and both free-text notes.
 */
export function serializeFullAndFinalCase(
  row: FullAndFinalCaseViewInput,
  role: string
): FullAndFinalCaseSerialized {
  const base: FullAndFinalCaseSerialized = {
    id: row.id,
    companyId: row.companyId,
    company: row.company ? { name: row.company.name, code: row.company.code } : null,
    employeeId: row.employeeId,
    employee: row.employee
      ? {
          id: row.employee.id,
          employeeCode: row.employee.employeeCode,
          name: row.employee.user?.name ?? null,
          email: row.employee.user?.email ?? null,
          designation: row.employee.designation,
          joinedAt: row.employee.joinedAt.toISOString(),
          exitDate: row.employee.exitDate ? dateKey(row.employee.exitDate) : null,
        }
      : null,
    exitDate: dateKey(row.exitDate),
    status: row.status,
    salaryComputed: row.salaryComputedAt !== null,
    salaryMonth: row.salaryMonth,
    salaryYear: row.salaryYear,
    blockReason: row.blockReason,
    daysPaid: row.daysPaid === null ? null : row.daysPaid.toString(),
    lopDays: row.lopDays === null ? null : row.lopDays.toString(),
    overlapReviewRequired: row.overlapReviewRequired,
    overlapPayrollRunId: row.overlapPayrollRunId,
    overlapReviewedAt: row.overlapReviewedAt ? row.overlapReviewedAt.toISOString() : null,
    overlapReviewedBy: actor(row.overlapReviewedBy),
    preparedBy: actor(row.preparedBy),
    preparedAt: row.preparedAt ? row.preparedAt.toISOString() : null,
    approvedBy: actor(row.approvedBy),
    approvedAt: row.approvedAt ? row.approvedAt.toISOString() : null,
    paidBy: actor(row.paidBy),
    paidAt: row.paidAt ? row.paidAt.toISOString() : null,
    createdBy: actor(row.createdBy),
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  }

  if (!canViewFullAndFinalAmounts(role)) {
    return base
  }

  return {
    ...base,
    finalGross: moneyOrNull(row.finalGross),
    finalDeductions: moneyOrNull(row.finalDeductions),
    finalStatutory: moneyOrNull(row.finalStatutory),
    finalTds: moneyOrNull(row.finalTds),
    finalNet: moneyOrNull(row.finalNet),
    componentBreakdown: row.componentBreakdown,
    finalSalaryIncluded: row.finalSalaryIncluded,
    totalAdditions: serializeMoney(row.totalAdditions),
    totalDeductions: serializeMoney(row.totalDeductions),
    netPayable: serializeMoney(row.netPayable),
    recoverableBalance: serializeMoney(row.recoverableBalance),
    overlapReviewNote: row.overlapReviewNote,
    paymentNote: row.paymentNote,
    lineItems: (row.lineItems ?? []).map((item) => ({
      id: item.id,
      type: item.type,
      category: item.category,
      label: item.label,
      amount: serializeMoney(item.amount),
      reason: item.reason,
      createdAt: item.createdAt.toISOString(),
      createdBy: actor(item.createdBy),
    })),
  }
}

export interface FullAndFinalStatementInput extends FullAndFinalCaseViewInput {
  company: { name: string; code: string }
  employee: FullAndFinalEmployeeView
  lineItems: FullAndFinalLineItemView[]
}

/**
 * Post-payment statement. Callers must enforce SUPER_ADMIN + PAID before using
 * this serializer. Values are strings only, never JavaScript numbers.
 */
export function serializeFullAndFinalStatement(row: FullAndFinalStatementInput): Record<string, unknown> {
  return {
    caseId: row.id,
    status: row.status as FullAndFinalStatus,
    exitDate: dateKey(row.exitDate),
    company: { name: row.company.name, code: row.company.code },
    employee: {
      id: row.employee.id,
      employeeCode: row.employee.employeeCode,
      name: row.employee.user?.name ?? null,
      email: row.employee.user?.email ?? null,
      designation: row.employee.designation,
      joinedAt: row.employee.joinedAt.toISOString(),
    },
    salary: {
      month: row.salaryMonth,
      year: row.salaryYear,
      computedAt: row.salaryComputedAt ? row.salaryComputedAt.toISOString() : null,
      includedInTotals: row.finalSalaryIncluded,
      gross: moneyOrNull(row.finalGross),
      deductions: moneyOrNull(row.finalDeductions),
      statutory: moneyOrNull(row.finalStatutory),
      tds: moneyOrNull(row.finalTds),
      net: moneyOrNull(row.finalNet),
      daysPaid: row.daysPaid === null ? null : row.daysPaid.toString(),
      lopDays: row.lopDays === null ? null : row.lopDays.toString(),
      componentBreakdown: row.componentBreakdown,
    },
    lineItems: row.lineItems.map((item) => ({
      type: item.type,
      category: item.category,
      label: item.label,
      amount: serializeMoney(item.amount),
      reason: item.reason,
      createdAt: item.createdAt.toISOString(),
    })),
    totals: {
      totalAdditions: serializeMoney(row.totalAdditions),
      totalDeductions: serializeMoney(row.totalDeductions),
      netPayable: serializeMoney(row.netPayable),
      recoverableBalance: serializeMoney(row.recoverableBalance),
    },
    overlap: {
      payrollRunId: row.overlapPayrollRunId,
      reviewRequired: row.overlapReviewRequired,
      reviewedAt: row.overlapReviewedAt ? row.overlapReviewedAt.toISOString() : null,
      note: row.overlapReviewNote,
    },
    approvals: {
      preparedAt: row.preparedAt ? row.preparedAt.toISOString() : null,
      approvedAt: row.approvedAt ? row.approvedAt.toISOString() : null,
      paidAt: row.paidAt ? row.paidAt.toISOString() : null,
      paymentNote: row.paymentNote,
    },
  }
}
