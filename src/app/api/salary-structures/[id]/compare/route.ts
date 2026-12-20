import { db } from '@/lib/db'
import {
  requireAuth,
  handle,
  ApiError,
  getAdministeredCompanyIds,
  assertCompanyInScope,
} from '@/lib/api-auth'
import { ADMIN_ROLES, ROLES } from '@/lib/constants'
import {
  buildDetailedSalaryComparison,
  compareSalaryStructures,
  normalizeComponentCode,
  SALARY_PROPOSAL_STATUS,
  type DetailedComparableComponent,
} from '@/lib/payroll/salary-structure'
import {
  PRIVATE_NO_STORE_HEADERS,
  toComparableComponents,
} from '@/lib/payroll/salary-structure-api'

/**
 * GET /api/salary-structures/[id]/compare
 * Compares a salary structure proposal against the approved salary structure
 * applicable immediately BEFORE the proposal's effective date (never blindly
 * today's salary when an earlier scheduled revision exists).
 *
 * Strictly SUPER_ADMIN and scoped COMPANY_ADMIN only.
 * Returns server-computed `canReview` enforcing independent reviewer separation.
 */
export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  return handle(async () => {
    const auth = await requireAuth(ADMIN_ROLES)
    const { id } = await params
    if (!id) throw new ApiError(400, 'id is required')

    const proposal = await db.salaryStructureProposal.findUnique({
      where: { id },
      include: {
        components: { orderBy: { sortOrder: 'asc' } },
        company: { select: { id: true, code: true, name: true } },
        employee: {
          select: {
            id: true,
            userId: true,
            employeeCode: true,
            designation: true,
            user: { select: { name: true } },
          },
        },
        createdBy: { select: { id: true, name: true } },
        submittedBy: { select: { id: true, name: true } },
        reviewedBy: { select: { id: true, name: true } },
      },
    })

    if (!proposal) {
      throw new ApiError(404, 'Salary structure proposal not found')
    }

    const administeredIds = await getAdministeredCompanyIds(auth)
    assertCompanyInScope(proposal.companyId, administeredIds)

    // Always resolve baseline immediately BEFORE the proposal's effectiveFrom date.
    // Falls back to no baseline (initial setup) when effectiveFrom is null or no prior approved version exists.
    const baselineStructure = proposal.effectiveFrom
      ? await db.salaryStructure.findFirst({
          where: {
            companyId: proposal.companyId,
            employeeId: proposal.employeeId,
            effectiveFrom: { lt: proposal.effectiveFrom },
          },
          include: { components: true },
          orderBy: [{ effectiveFrom: 'desc' }, { versionNumber: 'desc' }],
        })
      : null

    const currentDetailed: DetailedComparableComponent[] | null = baselineStructure
      ? baselineStructure.components.map((c) => ({
          code: normalizeComponentCode(c.code || c.name),
          displayName: (c.displayName || c.name).trim(),
          type: c.type.toUpperCase() === 'DEDUCTION' ? 'DEDUCTION' : 'EARNING',
          resolvedAmount: c.amount,
          calculationType: c.calculationType,
          percentageValue: c.percentageValue,
          percentageBasis: c.percentageBasis,
        }))
      : null

    const proposedDetailed: DetailedComparableComponent[] = proposal.components.map((c) => ({
      code: normalizeComponentCode(c.code),
      displayName: c.displayName.trim(),
      type: c.type.toUpperCase() === 'DEDUCTION' ? 'DEDUCTION' : 'EARNING',
      resolvedAmount: c.resolvedAmount,
      calculationType: c.calculationType,
      percentageValue: c.percentageValue,
      percentageBasis: c.percentageBasis,
    }))

    const comparison = compareSalaryStructures(
      baselineStructure ? toComparableComponents(baselineStructure.components) : null,
      toComparableComponents(proposal.components)
    )
    const detailedComparison = buildDetailedSalaryComparison(currentDetailed, proposedDetailed)

    // Server-computed review eligibility: never rely on client role alone
    const isSelf =
      (auth.employeeId && auth.employeeId === proposal.employeeId) ||
      auth.userId === proposal.employee.userId
    const isPreparer = Boolean(proposal.createdById && auth.userId === proposal.createdById)
    const isSubmitter = Boolean(proposal.submittedById && auth.userId === proposal.submittedById)
    const canReview =
      auth.role === ROLES.SUPER_ADMIN &&
      proposal.status === SALARY_PROPOSAL_STATUS.PENDING_APPROVAL &&
      !isSelf &&
      !isPreparer &&
      !isSubmitter

    let reviewBlockedReason: string | null = null
    if (auth.role === ROLES.SUPER_ADMIN && proposal.status === SALARY_PROPOSAL_STATUS.PENDING_APPROVAL) {
      if (isSelf) {
        reviewBlockedReason = 'You cannot approve or reject your own employee salary.'
      } else if (isPreparer) {
        reviewBlockedReason = 'You created this proposal. An independent Super Admin reviewer is required.'
      } else if (isSubmitter) {
        reviewBlockedReason = 'You submitted this proposal. An independent Super Admin reviewer is required.'
      }
    }

    return Response.json(
      {
        ok: true,
        data: {
          proposalId: proposal.id,
          companyId: proposal.companyId,
          employeeId: proposal.employeeId,
          company: proposal.company,
          employee: {
            id: proposal.employee.id,
            employeeCode: proposal.employee.employeeCode,
            designation: proposal.employee.designation,
            name: proposal.employee.user.name,
          },
          status: proposal.status,
          version: proposal.version,
          isDraftComplete: proposal.isDraftComplete,
          isInitialSetup: proposal.isInitialSetup,
          previousStructureId: baselineStructure?.id ?? null,
          previousEffectiveFrom: baselineStructure
            ? baselineStructure.effectiveFrom.toISOString().slice(0, 10)
            : null,
          effectiveFrom: proposal.effectiveFrom
            ? proposal.effectiveFrom.toISOString().slice(0, 10)
            : null,
          changeReason: proposal.changeReason,
          preparedByName: proposal.createdBy?.name ?? null,
          submittedByName: proposal.submittedBy?.name ?? null,
          submittedAt: proposal.submittedAt ? proposal.submittedAt.toISOString() : null,
          reviewedByName: proposal.reviewedBy?.name ?? null,
          reviewedAt: proposal.reviewedAt ? proposal.reviewedAt.toISOString() : null,
          reviewComment: proposal.reviewComment,
          canReview,
          reviewBlockedReason,
          comparison,
          detailedComparison,
        },
      },
      { headers: PRIVATE_NO_STORE_HEADERS }
    )
  })
}
