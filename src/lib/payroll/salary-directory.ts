import { EXCLUDE_OWNER_EMPLOYEE_WHERE } from '@/lib/employees/owner-eligibility'
import { Prisma } from '@prisma/client'
import { db } from '@/lib/db'
import { serializeMoney } from './money'
import {
  deriveSalaryStructureLifecycleState,
  normalizeComponentCode,
  SALARY_PROPOSAL_STATUS,
} from './salary-structure'

export type SalaryDirectoryTab = 'employees' | 'drafts' | 'pending' | 'scheduled'

export type SalaryDirectoryStatus =
  | 'NOT_CONFIGURED'
  | 'DRAFT'
  | 'PENDING_APPROVAL'
  | 'SCHEDULED'
  | 'ACTIVE'
  | 'REJECTED'

export interface SalaryDirectoryComponentDTO {
  code: string
  displayName: string
  type: 'EARNING' | 'DEDUCTION'
  calculationType: 'FIXED_AMOUNT' | 'PERCENTAGE'
  fixedAmount: string | null
  percentageValue: string | null
  percentageBasis: string | null
  resolvedAmount: string
  isTaxable: boolean
}

export interface SalaryDirectoryProposalDTO {
  id: string
  status: string
  effectiveFrom: string | null
  isInitialSetup: boolean
  isDraftComplete: boolean
  changeReason: string | null
  reviewComment: string | null
  version: number
  submittedAt: string | null
  submittedByName: string | null
  createdById: string | null
  submittedById: string | null
  monthlyBasic: string | null
  monthlyGross: string | null
  monthlyFixedDeductions: string | null
  annualizedGross: string | null
  preStatutoryBalance: string | null
  previousMonthlyGross: string | null
  monthlyDifference: string | null
  incrementPercentage: string | null
  components: SalaryDirectoryComponentDTO[]
}

export interface SalaryDirectoryStructureDTO {
  id: string
  effectiveFrom: string
  effectiveTo: string | null
  lifecycleState: 'SCHEDULED' | 'ACTIVE' | 'SUPERSEDED'
  monthlyBasic: string
  monthlyGross: string
  components: SalaryDirectoryComponentDTO[]
}

export interface SalaryDirectoryRow {
  rowKey: string
  employeeId: string
  employeeName: string
  employeeCode: string
  companyId: string
  companyCode: string
  companyName: string
  designation: string
  monthlyBasic: string | null
  monthlyGross: string | null
  effectiveDate: string | null
  /** Indicates whether the displayed primary amount is approved or an unapproved proposal. */
  amountSource: 'ACTIVE_APPROVED' | 'SCHEDULED_APPROVED' | 'DRAFT_PROPOSAL' | 'PENDING_PROPOSAL' | 'REJECTED_PROPOSAL' | 'NONE'
  status: SalaryDirectoryStatus
  secondaryNotes: string[]
  hasApprovedActive: boolean
  approvedVersionCount: number
  canReviewPending: boolean
  hasAmbiguousLegacy: boolean
  editableProposal: SalaryDirectoryProposalDTO | null
  pendingProposal: SalaryDirectoryProposalDTO | null
  activeStructure: SalaryDirectoryStructureDTO | null
  scheduledStructure: SalaryDirectoryStructureDTO | null
}

export interface SalaryDirectoryResult {
  rows: SalaryDirectoryRow[]
  total: number
  page: number
  pageSize: number
  counts: {
    employees: number
    drafts: number
    pending: number
    scheduled: number
  }
}

export interface SalaryTemplateOption {
  id: string
  companyId: string
  name: string
  description: string | null
  archivedAt?: string | null
  archivedById?: string | null
  archivedByName?: string | null
  components: Array<{
    code: string
    displayName: string
    type: 'EARNING' | 'DEDUCTION'
    calculationType: 'FIXED_AMOUNT' | 'PERCENTAGE'
    isTaxable: boolean
  }>
}

function summarizeStructure(
  s: {
    id: string
    effectiveFrom: Date
    effectiveTo: Date | null
    components: Array<{
      name: string
      code: string | null
      displayName: string | null
      type: string
      calculationType: string
      percentageValue: Prisma.Decimal | null
      percentageBasis: string | null
      amount: Prisma.Decimal
      isTaxable: boolean
    }>
  },
  asOf: Date
): SalaryDirectoryStructureDTO {
  let basic = new Prisma.Decimal('0.00')
  let gross = new Prisma.Decimal('0.00')

  const components: SalaryDirectoryComponentDTO[] = s.components.map((c) => {
    const code = normalizeComponentCode(c.code || c.name)
    const isDeduction = c.type.toUpperCase() === 'DEDUCTION'
    if (!isDeduction) {
      gross = gross.add(c.amount)
      if (code === 'BASIC') basic = basic.add(c.amount)
    }
    return {
      code,
      displayName: (c.displayName || c.name).trim(),
      type: isDeduction ? 'DEDUCTION' : 'EARNING',
      calculationType: c.calculationType === 'PERCENTAGE' ? 'PERCENTAGE' : 'FIXED_AMOUNT',
      fixedAmount: c.calculationType === 'PERCENTAGE' ? null : serializeMoney(c.amount),
      percentageValue: c.percentageValue ? c.percentageValue.toFixed(4) : null,
      percentageBasis: c.percentageBasis,
      resolvedAmount: serializeMoney(c.amount),
      isTaxable: c.isTaxable,
    }
  })

  return {
    id: s.id,
    effectiveFrom: s.effectiveFrom.toISOString().slice(0, 10),
    effectiveTo: s.effectiveTo ? s.effectiveTo.toISOString().slice(0, 10) : null,
    lifecycleState: deriveSalaryStructureLifecycleState(s, asOf),
    monthlyBasic: serializeMoney(basic),
    monthlyGross: serializeMoney(gross),
    components,
  }
}

function serializeProposalDTO(p: {
  id: string
  status: string
  effectiveFrom: Date | null
  isInitialSetup: boolean
  isDraftComplete: boolean
  draftPayloadJson: string | null
  changeReason: string | null
  reviewComment: string | null
  version: number
  submittedAt: Date | null
  createdById: string | null
  submittedById: string | null
  submittedBy: { name: string } | null
  monthlyBasic: Prisma.Decimal | null
  monthlyGross: Prisma.Decimal | null
  monthlyFixedDeductions: Prisma.Decimal | null
  annualizedGross: Prisma.Decimal | null
  preStatutoryBalance: Prisma.Decimal | null
  components: Array<{
    code: string
    displayName: string
    type: string
    calculationType: string
    fixedAmount: Prisma.Decimal | null
    percentageValue: Prisma.Decimal | null
    percentageBasis: string | null
    resolvedAmount: Prisma.Decimal
    isTaxable: boolean
    sortOrder: number
  }>
}, baselineGross?: Prisma.Decimal | null): SalaryDirectoryProposalDTO {
  let components: SalaryDirectoryComponentDTO[] = []

  if (!p.isDraftComplete && p.draftPayloadJson) {
    try {
      const parsed = JSON.parse(p.draftPayloadJson) as Array<{
        code?: string
        displayName?: string
        type?: string
        calculationType?: string
        fixedAmount?: string | null
        percentageValue?: string | null
        percentageBasis?: string | null
        isTaxable?: boolean
      }>
      if (Array.isArray(parsed)) {
        components = parsed.map((c) => ({
          code: c.code ?? '',
          displayName: c.displayName ?? '',
          type: c.type?.toUpperCase() === 'DEDUCTION' ? 'DEDUCTION' : 'EARNING',
          calculationType: c.calculationType === 'PERCENTAGE' ? 'PERCENTAGE' : 'FIXED_AMOUNT',
          fixedAmount: c.fixedAmount ?? null,
          percentageValue: c.percentageValue ?? null,
          percentageBasis: c.percentageBasis ?? null,
          resolvedAmount: '',
          isTaxable: c.isTaxable !== false,
        }))
      }
    } catch {
      components = []
    }
  } else {
    components = p.components
      .slice()
      .sort((a, b) => a.sortOrder - b.sortOrder)
      .map((c) => ({
        code: c.code,
        displayName: c.displayName,
        type: c.type.toUpperCase() === 'DEDUCTION' ? 'DEDUCTION' : 'EARNING',
        calculationType: c.calculationType === 'PERCENTAGE' ? 'PERCENTAGE' : 'FIXED_AMOUNT',
        fixedAmount: c.fixedAmount ? serializeMoney(c.fixedAmount) : null,
        percentageValue: c.percentageValue ? c.percentageValue.toFixed(4) : null,
        percentageBasis: c.percentageBasis,
        resolvedAmount: serializeMoney(c.resolvedAmount),
        isTaxable: c.isTaxable,
      }))
  }

  const hasPositiveBaseline = Boolean(baselineGross && baselineGross.greaterThan(0))
  const hasCompleteGross = p.isDraftComplete && p.monthlyGross !== null
  const monthlyDiffDec =
    hasCompleteGross && hasPositiveBaseline
      ? p.monthlyGross!.sub(baselineGross!).toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP)
      : null
  const incrementPct =
    monthlyDiffDec !== null && baselineGross
      ? monthlyDiffDec
          .div(baselineGross)
          .mul(new Prisma.Decimal('100'))
          .toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP)
          .toFixed(2)
      : null

  return {
    id: p.id,
    status: p.status,
    effectiveFrom: p.effectiveFrom ? p.effectiveFrom.toISOString().slice(0, 10) : null,
    isInitialSetup: p.isInitialSetup,
    isDraftComplete: p.isDraftComplete,
    changeReason: p.changeReason,
    reviewComment: p.reviewComment,
    version: p.version,
    submittedAt: p.submittedAt ? p.submittedAt.toISOString() : null,
    submittedByName: p.submittedBy?.name ?? null,
    createdById: p.createdById,
    submittedById: p.submittedById,
    monthlyBasic: p.isDraftComplete && p.monthlyBasic !== null ? serializeMoney(p.monthlyBasic) : null,
    monthlyGross: p.isDraftComplete && p.monthlyGross !== null ? serializeMoney(p.monthlyGross) : null,
    monthlyFixedDeductions:
      p.isDraftComplete && p.monthlyFixedDeductions !== null
        ? serializeMoney(p.monthlyFixedDeductions)
        : null,
    annualizedGross:
      p.isDraftComplete && p.annualizedGross !== null ? serializeMoney(p.annualizedGross) : null,
    preStatutoryBalance:
      p.isDraftComplete && p.preStatutoryBalance !== null
        ? serializeMoney(p.preStatutoryBalance)
        : null,
    previousMonthlyGross: hasPositiveBaseline ? serializeMoney(baselineGross!) : null,
    monthlyDifference: monthlyDiffDec !== null ? serializeMoney(monthlyDiffDec) : null,
    incrementPercentage: incrementPct,
    components,
  }
}

function buildStatusWhere(
  companyIds: string[],
  status: SalaryDirectoryStatus,
  now: Date
): Prisma.EmployeeCompanyAssignmentWhereInput {
  const companyFilter = { in: companyIds }

  const activeStructureSome: Prisma.SalaryStructureWhereInput = {
    OR: [{ companyId: companyFilter }, { companyId: null }],
    effectiveFrom: { lte: now },
    AND: [{ OR: [{ effectiveTo: null }, { effectiveTo: { gte: now } }] }],
  }

  const scheduledStructureSome: Prisma.SalaryStructureWhereInput = {
    companyId: companyFilter,
    effectiveFrom: { gt: now },
  }

  switch (status) {
    case 'DRAFT':
      return {
        employee: {
          salaryStructureProposals: {
            some: { companyId: companyFilter, status: SALARY_PROPOSAL_STATUS.DRAFT },
          },
        },
      }
    case 'PENDING_APPROVAL':
      return {
        employee: {
          salaryStructureProposals: {
            some: { companyId: companyFilter, status: SALARY_PROPOSAL_STATUS.PENDING_APPROVAL },
          },
        },
      }
    case 'SCHEDULED':
      return {
        employee: {
          salaryStructures: { some: scheduledStructureSome },
        },
      }
    case 'ACTIVE':
      return {
        employee: {
          salaryStructures: { some: activeStructureSome },
        },
      }
    case 'REJECTED':
      return {
        employee: {
          salaryStructureProposals: {
            some: { companyId: companyFilter, status: SALARY_PROPOSAL_STATUS.REJECTED },
          },
        },
      }
    case 'NOT_CONFIGURED':
      return {
        employee: {
          AND: [
            {
              salaryStructures: {
                none: {
                  OR: [{ companyId: companyFilter }, { companyId: null }],
                  AND: [{ OR: [{ effectiveTo: null }, { effectiveTo: { gte: now } }] }],
                },
              },
            },
            {
              salaryStructureProposals: {
                none: {
                  companyId: companyFilter,
                  status: {
                    in: [
                      SALARY_PROPOSAL_STATUS.DRAFT,
                      SALARY_PROPOSAL_STATUS.PENDING_APPROVAL,
                      SALARY_PROPOSAL_STATUS.REJECTED,
                    ],
                  },
                },
              },
            },
          ],
        },
      }
  }
}

/**
 * Loads a single paginated page of the administrative salary directory using
 * database-level count/filtering/pagination with unique tie-breaker ordering.
 * Never loads full salary structures or components for off-page employees.
 */
export async function loadSalaryDirectory(params: {
  companyIds: string[]
  tab: SalaryDirectoryTab
  search?: string
  statusFilter?: SalaryDirectoryStatus | ''
  page?: number
  pageSize?: number
  viewer?: { userId: string; role: string; employeeId: string | null }
}): Promise<SalaryDirectoryResult> {
  const { companyIds, tab, search, statusFilter, viewer } = params
  const pageSize = Math.min(Math.max(1, params.pageSize ?? 20), 100)
  const page = Math.max(1, params.page ?? 1)

  if (companyIds.length === 0) {
    return {
      rows: [],
      total: 0,
      page,
      pageSize,
      counts: { employees: 0, drafts: 0, pending: 0, scheduled: 0 },
    }
  }

  const trimmedSearch = search?.trim() || ''
  const now = new Date()
  const companyFilter = { in: companyIds }

  const baseWhere: Prisma.EmployeeCompanyAssignmentWhereInput = {
    companyId: companyFilter,
    employee: {
      status: 'ACTIVE',
      ...EXCLUDE_OWNER_EMPLOYEE_WHERE,
      ...(trimmedSearch
        ? {
            OR: [
              { employeeCode: { contains: trimmedSearch, mode: 'insensitive' } },
              { user: { name: { contains: trimmedSearch, mode: 'insensitive' } } },
            ],
          }
        : {}),
    },
  }

  const draftsWhere: Prisma.EmployeeCompanyAssignmentWhereInput = {
    AND: [
      baseWhere,
      {
        employee: {
          salaryStructureProposals: {
            some: { companyId: companyFilter, status: SALARY_PROPOSAL_STATUS.DRAFT },
          },
        },
      },
    ],
  }

  const pendingWhere: Prisma.EmployeeCompanyAssignmentWhereInput = {
    AND: [
      baseWhere,
      {
        employee: {
          salaryStructureProposals: {
            some: { companyId: companyFilter, status: SALARY_PROPOSAL_STATUS.PENDING_APPROVAL },
          },
        },
      },
    ],
  }

  const scheduledWhere: Prisma.EmployeeCompanyAssignmentWhereInput = {
    AND: [
      baseWhere,
      {
        employee: {
          salaryStructures: {
            some: { companyId: companyFilter, effectiveFrom: { gt: now } },
          },
        },
      },
    ],
  }

  const tabWhere =
    tab === 'drafts'
      ? draftsWhere
      : tab === 'pending'
        ? pendingWhere
        : tab === 'scheduled'
          ? scheduledWhere
          : baseWhere

  const filteredWhere: Prisma.EmployeeCompanyAssignmentWhereInput = statusFilter
    ? { AND: [tabWhere, buildStatusWhere(companyIds, statusFilter, now)] }
    : tabWhere

  const skip = (page - 1) * pageSize

  // Bounded parallel queries: 4 tab counts + optional filtered count + 1 paginated page fetch
  const [
    employeesCount,
    draftsCount,
    pendingCount,
    scheduledCount,
    filteredTotal,
    assignments,
  ] = await Promise.all([
    db.employeeCompanyAssignment.count({ where: baseWhere }),
    db.employeeCompanyAssignment.count({ where: draftsWhere }),
    db.employeeCompanyAssignment.count({ where: pendingWhere }),
    db.employeeCompanyAssignment.count({ where: scheduledWhere }),
    statusFilter ? db.employeeCompanyAssignment.count({ where: filteredWhere }) : Promise.resolve(null),
    db.employeeCompanyAssignment.findMany({
      where: filteredWhere,
      orderBy: [
        { company: { code: 'asc' } },
        { employee: { employeeCode: 'asc' } },
        { id: 'asc' },
      ],
      skip,
      take: pageSize,
      select: {
        id: true,
        companyId: true,
        company: { select: { id: true, code: true, name: true } },
        employee: {
          select: {
            id: true,
            userId: true,
            employeeCode: true,
            designation: true,
            user: { select: { name: true } },
            assignments: { select: { companyId: true } },
            salaryStructures: {
              where: {
                OR: [{ companyId: companyFilter }, { companyId: null }],
              },
              include: { components: true },
              orderBy: [{ effectiveFrom: 'desc' }, { versionNumber: 'desc' }],
            },
            salaryStructureProposals: {
              where: {
                companyId: companyFilter,
                status: {
                  in: [
                    SALARY_PROPOSAL_STATUS.DRAFT,
                    SALARY_PROPOSAL_STATUS.PENDING_APPROVAL,
                    SALARY_PROPOSAL_STATUS.REJECTED,
                  ],
                },
              },
              include: {
                components: { orderBy: { sortOrder: 'asc' } },
                submittedBy: { select: { name: true } },
              },
              orderBy: { updatedAt: 'desc' },
            },
          },
        },
      },
    }),
  ])

  const total =
    filteredTotal !== null
      ? filteredTotal
      : tab === 'drafts'
        ? draftsCount
        : tab === 'pending'
          ? pendingCount
          : tab === 'scheduled'
            ? scheduledCount
            : employeesCount

  const rows: SalaryDirectoryRow[] = assignments.map((row) => {
    const emp = row.employee
    const companyId = row.companyId
    const totalDistinctCompanies = new Set(emp.assignments.map((a) => a.companyId)).size

    const ownedStructures = emp.salaryStructures.filter((s) => s.companyId === companyId)
    const legacyUnscoped = emp.salaryStructures.filter((s) => s.companyId === null)
    const hasAmbiguousLegacy =
      ownedStructures.length === 0 && legacyUnscoped.length > 0 && totalDistinctCompanies > 1
    const eligibleStructures =
      ownedStructures.length > 0
        ? ownedStructures
        : totalDistinctCompanies === 1
          ? legacyUnscoped
          : []

    let activeStructure: SalaryDirectoryStructureDTO | null = null
    let scheduledStructure: SalaryDirectoryStructureDTO | null = null

    for (const s of eligibleStructures) {
      const dto = summarizeStructure(s, now)
      if (dto.lifecycleState === 'ACTIVE' && !activeStructure) {
        activeStructure = dto
      } else if (dto.lifecycleState === 'SCHEDULED' && !scheduledStructure) {
        scheduledStructure = dto
      }
    }

    const companyProposals = emp.salaryStructureProposals.filter((p) => p.companyId === companyId)
    const pendingProposalRaw =
      companyProposals.find((p) => p.status === SALARY_PROPOSAL_STATUS.PENDING_APPROVAL) ?? null
    const draftProposalRaw =
      companyProposals.find((p) => p.status === SALARY_PROPOSAL_STATUS.DRAFT) ?? null
    const rejectedProposalRaw =
      companyProposals.find((p) => p.status === SALARY_PROPOSAL_STATUS.REJECTED) ?? null

    // Resolve baseline immediately before pendingProposal's effectiveFrom (never blindly today's structure)
    const pendingBaselineGross = (() => {
      if (!pendingProposalRaw?.effectiveFrom) return null
      const prior = eligibleStructures.find(
        (s) => s.effectiveFrom.getTime() < pendingProposalRaw.effectiveFrom!.getTime()
      )
      if (!prior) return null
      return prior.components
        .filter((c) => c.type.toUpperCase() === 'EARNING')
        .reduce((acc, c) => acc.add(c.amount), new Prisma.Decimal('0.00'))
    })()

    const pendingProposal = pendingProposalRaw
      ? serializeProposalDTO(pendingProposalRaw, pendingBaselineGross)
      : null
    const draftProposal = draftProposalRaw ? serializeProposalDTO(draftProposalRaw) : null
    const rejectedProposal = rejectedProposalRaw ? serializeProposalDTO(rejectedProposalRaw) : null
    const editableProposal = draftProposal ?? rejectedProposal

    const canReviewPending = Boolean(
      viewer &&
        viewer.role === 'SUPER_ADMIN' &&
        pendingProposalRaw &&
        viewer.userId !== emp.userId &&
        viewer.employeeId !== emp.id &&
        viewer.userId !== pendingProposalRaw.createdById &&
        viewer.userId !== pendingProposalRaw.submittedById
    )

    // Tab-accurate primary amount & status projection (never mix active/scheduled/draft values)
    let derivedStatus: SalaryDirectoryStatus = 'NOT_CONFIGURED'
    let amountSource: SalaryDirectoryRow['amountSource'] = 'NONE'
    let monthlyBasic: string | null = null
    let monthlyGross: string | null = null
    let effectiveDate: string | null = null
    const secondaryNotes: string[] = []

    if (tab === 'drafts' && draftProposal) {
      derivedStatus = 'DRAFT'
      amountSource = 'DRAFT_PROPOSAL'
      monthlyBasic = draftProposal.isDraftComplete ? draftProposal.monthlyBasic : null
      monthlyGross = draftProposal.isDraftComplete ? draftProposal.monthlyGross : null
      effectiveDate = draftProposal.effectiveFrom
      if (!draftProposal.isDraftComplete) secondaryNotes.push('Incomplete draft')
      if (activeStructure) secondaryNotes.push('Active salary remains in effect')
      if (scheduledStructure) secondaryNotes.push(`Scheduled ${scheduledStructure.effectiveFrom}`)
    } else if (tab === 'pending' && pendingProposal) {
      derivedStatus = 'PENDING_APPROVAL'
      amountSource = 'PENDING_PROPOSAL'
      monthlyBasic = pendingProposal.monthlyBasic
      monthlyGross = pendingProposal.monthlyGross
      effectiveDate = pendingProposal.effectiveFrom
      if (activeStructure) secondaryNotes.push('Active salary remains in effect')
      if (scheduledStructure) secondaryNotes.push(`Scheduled ${scheduledStructure.effectiveFrom}`)
    } else if (tab === 'scheduled' && scheduledStructure) {
      derivedStatus = 'SCHEDULED'
      amountSource = 'SCHEDULED_APPROVED'
      monthlyBasic = scheduledStructure.monthlyBasic
      monthlyGross = scheduledStructure.monthlyGross
      effectiveDate = scheduledStructure.effectiveFrom
      if (activeStructure) secondaryNotes.push('Replaces active salary on effective date')
      if (draftProposal) secondaryNotes.push('Draft revision open')
      if (pendingProposal) secondaryNotes.push('Pending proposal open')
    } else {
      // Employees tab: ALWAYS show current approved effective salary as primary when available
      if (activeStructure) {
        derivedStatus = 'ACTIVE'
        amountSource = 'ACTIVE_APPROVED'
        monthlyBasic = activeStructure.monthlyBasic
        monthlyGross = activeStructure.monthlyGross
        effectiveDate = activeStructure.effectiveFrom
        if (scheduledStructure) secondaryNotes.push(`Scheduled ${scheduledStructure.effectiveFrom}`)
        if (pendingProposal) secondaryNotes.push('Pending approval')
        else if (draftProposal) secondaryNotes.push('Draft revision')
        else if (rejectedProposal) secondaryNotes.push('Rejected revision')
      } else if (scheduledStructure) {
        derivedStatus = 'SCHEDULED'
        amountSource = 'SCHEDULED_APPROVED'
        monthlyBasic = scheduledStructure.monthlyBasic
        monthlyGross = scheduledStructure.monthlyGross
        effectiveDate = scheduledStructure.effectiveFrom
        if (pendingProposal) secondaryNotes.push('Pending approval')
        else if (draftProposal) secondaryNotes.push('Draft revision')
      } else if (pendingProposal) {
        derivedStatus = 'PENDING_APPROVAL'
        amountSource = 'PENDING_PROPOSAL'
        monthlyBasic = pendingProposal.monthlyBasic
        monthlyGross = pendingProposal.monthlyGross
        effectiveDate = pendingProposal.effectiveFrom
      } else if (draftProposal) {
        derivedStatus = 'DRAFT'
        amountSource = 'DRAFT_PROPOSAL'
        monthlyBasic = draftProposal.isDraftComplete ? draftProposal.monthlyBasic : null
        monthlyGross = draftProposal.isDraftComplete ? draftProposal.monthlyGross : null
        effectiveDate = draftProposal.effectiveFrom
        if (!draftProposal.isDraftComplete) secondaryNotes.push('Incomplete draft')
      } else if (rejectedProposal) {
        derivedStatus = 'REJECTED'
        amountSource = 'REJECTED_PROPOSAL'
        monthlyBasic = rejectedProposal.isDraftComplete ? rejectedProposal.monthlyBasic : null
        monthlyGross = rejectedProposal.isDraftComplete ? rejectedProposal.monthlyGross : null
        effectiveDate = rejectedProposal.effectiveFrom
      }
    }

    return {
      rowKey: `${companyId}:${emp.id}`,
      employeeId: emp.id,
      employeeName: emp.user.name,
      employeeCode: emp.employeeCode,
      companyId,
      companyCode: row.company.code,
      companyName: row.company.name,
      designation: emp.designation,
      monthlyBasic,
      monthlyGross,
      effectiveDate,
      amountSource,
      status: derivedStatus,
      secondaryNotes,
      hasApprovedActive: Boolean(activeStructure),
      approvedVersionCount: eligibleStructures.length,
      canReviewPending,
      hasAmbiguousLegacy,
      editableProposal,
      pendingProposal,
      activeStructure,
      scheduledStructure,
    }
  })

  return {
    rows,
    total,
    page,
    pageSize,
    counts: {
      employees: employeesCount,
      drafts: draftsCount,
      pending: pendingCount,
      scheduled: scheduledCount,
    },
  }
}

export async function loadSalaryTemplatesForCompanies(
  companyIds: string[],
  options?: { includeArchived?: boolean }
): Promise<SalaryTemplateOption[]> {
  if (companyIds.length === 0) return []
  const rows = await db.salaryTemplate.findMany({
    where: {
      companyId: { in: companyIds },
      ...(options?.includeArchived ? {} : { archivedAt: null }),
    },
    include: { archivedBy: { select: { name: true } } },
    orderBy: { name: 'asc' },
  })
  return rows.map((t) => ({
    id: t.id,
    companyId: t.companyId,
    name: t.name,
    description: t.description,
    archivedAt: t.archivedAt ? t.archivedAt.toISOString() : null,
    archivedById: t.archivedById,
    archivedByName: t.archivedBy?.name ?? null,
    components: JSON.parse(t.componentsJson),
  }))
}
