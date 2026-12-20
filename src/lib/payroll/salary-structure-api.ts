import type { Prisma } from '@prisma/client'
import { ApiError } from '@/lib/api-auth'
import { DEFAULT_TIMEZONE, startOfZonedDay } from '@/lib/shared/timezone'
import { serializeMoney } from './money'
import {
  deriveSalaryStructureLifecycleState,
  normalizeComponentCode,
  type ComparableComponent,
} from './salary-structure'

export const PRIVATE_NO_STORE_HEADERS = {
  'Cache-Control': 'no-store, private',
} as const

export interface SerializableProposalComponent {
  id: string
  code: string
  displayName: string
  type: string
  calculationType: string
  fixedAmount: Prisma.Decimal | null
  percentageValue: Prisma.Decimal | null
  percentageBasis: string | null
  resolvedAmount: Prisma.Decimal
  isTaxable: boolean
  isStatutory: boolean
  sortOrder: number
}

export interface SerializableProposal {
  id: string
  companyId: string
  employeeId: string
  status: string
  effectiveFrom: Date | null
  isInitialSetup: boolean
  isDraftComplete: boolean
  draftPayloadJson: string | null
  changeReason: string | null
  previousStructureId: string | null
  approvedStructureId: string | null
  createdById: string | null
  submittedById: string | null
  submittedAt: Date | null
  reviewedById: string | null
  reviewedAt: Date | null
  reviewComment: string | null
  version: number
  monthlyBasic: Prisma.Decimal | null
  monthlyGross: Prisma.Decimal | null
  monthlyFixedDeductions: Prisma.Decimal | null
  annualizedGross: Prisma.Decimal | null
  preStatutoryBalance: Prisma.Decimal | null
  createdAt: Date
  updatedAt: Date
  components: SerializableProposalComponent[]
  employee?: {
    id: string
    employeeCode: string
    designation: string
    user: { name: string }
  }
}

export function serializeProposal(proposal: SerializableProposal) {
  const hasCompleteSummary =
    proposal.isDraftComplete &&
    proposal.monthlyBasic !== null &&
    proposal.monthlyGross !== null &&
    proposal.monthlyFixedDeductions !== null &&
    proposal.annualizedGross !== null &&
    proposal.preStatutoryBalance !== null

  let draftComponents: Array<Record<string, unknown>> | null = null
  if (!proposal.isDraftComplete && proposal.draftPayloadJson) {
    try {
      const parsed = JSON.parse(proposal.draftPayloadJson)
      if (Array.isArray(parsed)) draftComponents = parsed
    } catch {
      draftComponents = null
    }
  }

  return {
    id: proposal.id,
    companyId: proposal.companyId,
    employeeId: proposal.employeeId,
    status: proposal.status,
    effectiveFrom: proposal.effectiveFrom ? proposal.effectiveFrom.toISOString().slice(0, 10) : null,
    isInitialSetup: proposal.isInitialSetup,
    isDraftComplete: proposal.isDraftComplete,
    changeReason: proposal.changeReason,
    previousStructureId: proposal.previousStructureId,
    approvedStructureId: proposal.approvedStructureId,
    createdById: proposal.createdById,
    submittedById: proposal.submittedById,
    submittedAt: proposal.submittedAt ? proposal.submittedAt.toISOString() : null,
    reviewedById: proposal.reviewedById,
    reviewedAt: proposal.reviewedAt ? proposal.reviewedAt.toISOString() : null,
    reviewComment: proposal.reviewComment,
    version: proposal.version,
    summary: hasCompleteSummary
      ? {
          monthlyBasic: serializeMoney(proposal.monthlyBasic!),
          monthlyTotalEarnings: serializeMoney(proposal.monthlyGross!),
          monthlyGross: serializeMoney(proposal.monthlyGross!),
          monthlyFixedDeductions: serializeMoney(proposal.monthlyFixedDeductions!),
          annualizedGross: serializeMoney(proposal.annualizedGross!),
          annualizedFixedDeductions: serializeMoney(proposal.monthlyFixedDeductions!.mul(12)),
          preStatutoryBalance: serializeMoney(proposal.preStatutoryBalance!),
        }
      : null,
    components:
      draftComponents !== null
        ? draftComponents
        : proposal.components
            .slice()
            .sort((a, b) => a.sortOrder - b.sortOrder)
            .map((c) => ({
              id: c.id,
              code: c.code,
              displayName: c.displayName,
              type: c.type,
              calculationType: c.calculationType,
              fixedAmount: c.fixedAmount ? serializeMoney(c.fixedAmount) : null,
              percentageValue: c.percentageValue ? c.percentageValue.toFixed(4) : null,
              percentageBasis: c.percentageBasis,
              resolvedAmount: serializeMoney(c.resolvedAmount),
              isTaxable: c.isTaxable,
              isStatutory: c.isStatutory,
              sortOrder: c.sortOrder,
            })),
    ...(proposal.employee
      ? {
          employee: {
            id: proposal.employee.id,
            employeeCode: proposal.employee.employeeCode,
            designation: proposal.employee.designation,
            name: proposal.employee.user.name,
          },
        }
      : {}),
    createdAt: proposal.createdAt.toISOString(),
    updatedAt: proposal.updatedAt.toISOString(),
  }
}

export interface SerializableApprovedStructure {
  id: string
  companyId: string | null
  employeeId: string
  effectiveFrom: Date
  effectiveTo: Date | null
  sourceProposalId: string | null
  approvedById: string | null
  approvedAt: Date | null
  changeReason: string | null
  versionNumber: number
  createdAt: Date
  components: Array<{
    id: string
    name: string
    code: string | null
    displayName: string | null
    type: string
    calculationType: string
    percentageValue: Prisma.Decimal | null
    percentageBasis: string | null
    amount: Prisma.Decimal
    isTaxable: boolean
    isStatutory: boolean
  }>
}

export function serializeApprovedStructure(
  structure: SerializableApprovedStructure,
  asOf: Date = new Date()
) {
  let monthlyBasic = structure.components[0]?.amount.mul(0) ?? null
  let monthlyGross = monthlyBasic
  let monthlyFixedDeductions = monthlyBasic

  const serializedComponents = structure.components.map((c) => {
    const code = normalizeComponentCode(c.code || c.name)
    if (c.type.toUpperCase() === 'EARNING') {
      monthlyGross = monthlyGross ? monthlyGross.add(c.amount) : c.amount
      if (code === 'BASIC') {
        monthlyBasic = monthlyBasic ? monthlyBasic.add(c.amount) : c.amount
      }
    } else {
      monthlyFixedDeductions = monthlyFixedDeductions
        ? monthlyFixedDeductions.add(c.amount)
        : c.amount
    }

    return {
      id: c.id,
      code,
      displayName: (c.displayName || c.name).trim(),
      type: c.type.toUpperCase() === 'DEDUCTION' ? 'DEDUCTION' : 'EARNING',
      calculationType: c.calculationType,
      percentageValue: c.percentageValue ? c.percentageValue.toFixed(4) : null,
      percentageBasis: c.percentageBasis,
      resolvedAmount: serializeMoney(c.amount),
      isTaxable: c.isTaxable,
      isStatutory: c.isStatutory,
    }
  })

  const basicStr = serializeMoney(monthlyBasic ?? '0.00')
  const grossStr = serializeMoney(monthlyGross ?? '0.00')
  const fixedDedStr = serializeMoney(monthlyFixedDeductions ?? '0.00')
  const annualizedGrossStr = monthlyGross ? serializeMoney(monthlyGross.mul(12)) : '0.00'
  const annualizedDedStr = monthlyFixedDeductions
    ? serializeMoney(monthlyFixedDeductions.mul(12))
    : '0.00'
  const preStatutoryStr =
    monthlyGross && monthlyFixedDeductions
      ? serializeMoney(monthlyGross.sub(monthlyFixedDeductions))
      : '0.00'

  return {
    id: structure.id,
    companyId: structure.companyId,
    employeeId: structure.employeeId,
    lifecycleState: deriveSalaryStructureLifecycleState(structure, asOf),
    effectiveFrom: structure.effectiveFrom.toISOString().slice(0, 10),
    effectiveTo: structure.effectiveTo ? structure.effectiveTo.toISOString().slice(0, 10) : null,
    sourceProposalId: structure.sourceProposalId,
    approvedById: structure.approvedById,
    approvedAt: structure.approvedAt ? structure.approvedAt.toISOString() : null,
    changeReason: structure.changeReason,
    versionNumber: structure.versionNumber,
    summary: {
      monthlyBasic: basicStr,
      monthlyTotalEarnings: grossStr,
      monthlyGross: grossStr,
      monthlyFixedDeductions: fixedDedStr,
      annualizedGross: annualizedGrossStr,
      annualizedFixedDeductions: annualizedDedStr,
      preStatutoryBalance: preStatutoryStr,
    },
    components: serializedComponents,
    createdAt: structure.createdAt.toISOString(),
  }
}

export function assertNotSelfApproval(
  auth: { userId: string; employeeId: string | null },
  proposal: {
    employeeId: string
    createdById?: string | null
    submittedById?: string | null
    employee: { userId: string }
  }
): void {
  const isSelf =
    (auth.employeeId && auth.employeeId === proposal.employeeId) ||
    auth.userId === proposal.employee.userId
  if (isSelf) {
    throw new ApiError(
      403,
      'Forbidden: self-approval or self-review of your own salary is not permitted. An independent Super Admin reviewer is required.'
    )
  }

  if (proposal.createdById && auth.userId === proposal.createdById) {
    throw new ApiError(
      403,
      'Forbidden: preparer cannot approve or reject a salary proposal they created. An independent Super Admin reviewer is required.'
    )
  }

  if (proposal.submittedById && auth.userId === proposal.submittedById) {
    throw new ApiError(
      403,
      'Forbidden: submitter cannot approve or reject a salary proposal they submitted. An independent Super Admin reviewer is required.'
    )
  }
}

export async function getCompanyBusinessDate(
  client: Pick<Prisma.TransactionClient, 'company'>,
  companyId: string,
  instant: Date = new Date()
): Promise<{ timeZone: string; businessDate: Date; businessDateKey: string }> {
  const company = await client.company.findUnique({
    where: { id: companyId },
    select: { timezone: true },
  })
  const timeZone = company?.timezone?.trim() || DEFAULT_TIMEZONE
  const businessDate = startOfZonedDay(instant, timeZone)
  const businessDateKey = businessDate.toISOString().slice(0, 10)
  return { timeZone, businessDate, businessDateKey }
}

export async function loadActiveApprovedStructure(
  client: Pick<Prisma.TransactionClient, 'salaryStructure'>,
  companyId: string,
  employeeId: string,
  asOf: Date = new Date()
) {
  return client.salaryStructure.findFirst({
    where: {
      companyId,
      employeeId,
      effectiveFrom: { lte: asOf },
      OR: [{ effectiveTo: null }, { effectiveTo: { gte: asOf } }],
    },
    include: { components: true },
    orderBy: [{ effectiveFrom: 'desc' }, { versionNumber: 'desc' }],
  })
}

export function toComparableComponents(
  components: ReadonlyArray<{
    code?: string | null
    name?: string
    displayName?: string | null
    type: string
    amount?: Prisma.Decimal
    resolvedAmount?: Prisma.Decimal
  }>
): ComparableComponent[] {
  return components.map((c) => ({
    code: normalizeComponentCode(c.code || c.name || c.displayName || ''),
    displayName: (c.displayName || c.name || c.code || '').trim(),
    type: c.type.toUpperCase() === 'DEDUCTION' ? 'DEDUCTION' : 'EARNING',
    resolvedAmount: c.resolvedAmount ?? c.amount ?? '0.00',
  }))
}
