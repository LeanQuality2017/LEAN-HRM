import { db } from '@/lib/db'
import { requireAuth, handle, ApiError } from '@/lib/api-auth'
import { AUDIT_ACTIONS, ROLES } from '@/lib/constants'
import { logAudit } from '@/lib/audit'
import { validateBody } from '@/lib/validation'
import {
  calculateSalaryStructure,
  SALARY_PROPOSAL_STATUS,
  salaryStructureApproveSchema,
  SalaryStructureValidationError,
} from '@/lib/payroll/salary-structure'
import {
  assertNotSelfApproval,
  PRIVATE_NO_STORE_HEADERS,
  serializeApprovedStructure,
  serializeProposal,
} from '@/lib/payroll/salary-structure-api'

/**
 * POST /api/salary-structures/[id]/approve
 * SUPER_ADMIN ONLY.
 * Prevents self-approval.
 * Inside ONE atomic transaction with PostgreSQL advisory lock:
 * - Verifies PENDING_APPROVAL + optimistic concurrency version
 * - Prevents overlapping/duplicate approved structures for the same company + employee
 * - Closes the immediately preceding open-ended approved structure to the day before effectiveFrom
 * - Creates a new immutable approved SalaryStructure + SalaryComponent rows
 * - Marks proposal APPROVED and links approvedStructureId
 * - Records AuditLog (SALARY_PROPOSAL_APPROVE)
 */
export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  return handle(async () => {
    const auth = await requireAuth([ROLES.SUPER_ADMIN])
    const { id } = await params
    if (!id) throw new ApiError(400, 'id is required')

    const raw = await req.json().catch(() => null)
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
      throw new ApiError(400, 'Invalid JSON body')
    }

    const body = validateBody(salaryStructureApproveSchema, raw)

    const result = await db.$transaction(async (tx) => {
      const proposal = await tx.salaryStructureProposal.findUnique({
        where: { id },
        include: {
          components: { orderBy: { sortOrder: 'asc' } },
          employee: { select: { id: true, userId: true } },
        },
      })

      if (!proposal) {
        throw new ApiError(404, 'Salary structure proposal not found')
      }

      assertNotSelfApproval(auth, proposal)

      // Serialize concurrent approvals for the same company + employee
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`salary_proposal:${proposal.companyId}:${proposal.employeeId}`}))`

      if (proposal.status !== SALARY_PROPOSAL_STATUS.PENDING_APPROVAL) {
        throw new ApiError(
          409,
          `Proposal in status ${proposal.status} cannot be approved. Only PENDING_APPROVAL proposals are eligible.`
        )
      }

      if (proposal.version !== body.expectedVersion) {
        throw new ApiError(
          409,
          'Conflict: proposal was modified or already reviewed. Reload and retry.'
        )
      }

      if (!proposal.isDraftComplete || !proposal.effectiveFrom || proposal.components.length === 0) {
        throw new ApiError(
          400,
          'Cannot approve an incomplete salary draft. A valid effective date and complete salary components are required.',
          { code: 'INCOMPLETE_PROPOSAL' }
        )
      }

      // Re-run authoritative calculation engine before persisting operational structure
      let calculated: ReturnType<typeof calculateSalaryStructure>
      try {
        calculated = calculateSalaryStructure(
          proposal.components.map((c) => ({
            code: c.code,
            displayName: c.displayName,
            type: c.type === 'DEDUCTION' ? 'DEDUCTION' : 'EARNING',
            calculationType: c.calculationType === 'PERCENTAGE' ? 'PERCENTAGE' : 'FIXED_AMOUNT',
            fixedAmount: c.fixedAmount,
            percentageValue: c.percentageValue,
            percentageBasis: c.percentageBasis,
            isTaxable: c.isTaxable,
            isStatutory: c.isStatutory,
            sortOrder: c.sortOrder,
          }))
        )
      } catch (err) {
        if (err instanceof SalaryStructureValidationError) {
          throw new ApiError(400, err.message, { code: err.code, field: err.field })
        }
        throw err
      }

      const newEffectiveFrom = proposal.effectiveFrom
      const dayBeforeMs = newEffectiveFrom.getTime() - 1
      const dayBefore = new Date(dayBeforeMs)

      // Revalidate employee still has active assignment to this company
      const assignment = await tx.employeeCompanyAssignment.findUnique({
        where: {
          employeeId_companyId: {
            employeeId: proposal.employeeId,
            companyId: proposal.companyId,
          },
        },
        select: { id: true },
      })
      if (!assignment) {
        throw new ApiError(
          409,
          'Cannot approve: employee is no longer assigned to this company.'
        )
      }

      // Revalidate comparison baseline immediately before newEffectiveFrom (mandatory stale comparison guard)
      const currentBaseline = await tx.salaryStructure.findFirst({
        where: {
          companyId: proposal.companyId,
          employeeId: proposal.employeeId,
          effectiveFrom: { lt: newEffectiveFrom },
        },
        orderBy: [{ effectiveFrom: 'desc' }, { versionNumber: 'desc' }],
        include: { components: true },
      })
      if ((currentBaseline?.id ?? null) !== body.expectedPreviousStructureId) {
        throw new ApiError(
          409,
          'Comparison is outdated: the previous approved salary structure changed after you opened this review. Reload and review the updated comparison before approving.',
          { code: 'STALE_COMPARISON_BASELINE' }
        )
      }

      // Server-side authoritative salary reduction check (never trust client comparison totals)
      const baselineGross = currentBaseline
        ? currentBaseline.components
            .filter((c) => c.type.toUpperCase() === 'EARNING')
            .reduce((sum, c) => sum.add(c.amount), calculated.summary.monthlyGross.mul(0))
        : null
      const isSalaryReduction = Boolean(
        baselineGross &&
          baselineGross.greaterThan(0) &&
          calculated.summary.monthlyGross.lessThan(baselineGross)
      )
      if (isSalaryReduction && body.confirmSalaryReduction !== true) {
        throw new ApiError(
          400,
          'Explicit salary reduction confirmation is required before approving a proposal that lowers monthly gross salary.',
          { code: 'REDUCTION_CONFIRMATION_REQUIRED', field: 'confirmSalaryReduction' }
        )
      }

      // Reject exact duplicate or future-overlapping approved structures for same company & employee
      const overlappingOrSame = await tx.salaryStructure.findFirst({
        where: {
          companyId: proposal.companyId,
          employeeId: proposal.employeeId,
          effectiveFrom: { gte: newEffectiveFrom },
        },
        select: { id: true, effectiveFrom: true },
      })
      if (overlappingOrSame) {
        throw new ApiError(
          409,
          `Cannot approve: an approved salary structure already exists on or after ${newEffectiveFrom.toISOString().slice(0, 10)}.`
        )
      }

      // Determine next version number for this company/employee
      const latestVersionRow = await tx.salaryStructure.findFirst({
        where: {
          companyId: proposal.companyId,
          employeeId: proposal.employeeId,
        },
        orderBy: { versionNumber: 'desc' },
        select: { versionNumber: true },
      })
      const nextVersionNumber = (latestVersionRow?.versionNumber ?? 0) + 1

      // Close any preceding open-ended or overlapping approved structure to 1ms before newEffectiveFrom
      await tx.salaryStructure.updateMany({
        where: {
          companyId: proposal.companyId,
          employeeId: proposal.employeeId,
          effectiveFrom: { lt: newEffectiveFrom },
          OR: [{ effectiveTo: null }, { effectiveTo: { gte: newEffectiveFrom } }],
        },
        data: {
          effectiveTo: dayBefore,
        },
      })

      // Atomically claim PENDING_APPROVAL -> APPROVED status first (prevents duplicate approval race)
      const now = new Date()
      const claim = await tx.salaryStructureProposal.updateMany({
        where: {
          id: proposal.id,
          version: body.expectedVersion,
          status: SALARY_PROPOSAL_STATUS.PENDING_APPROVAL,
        },
        data: {
          status: SALARY_PROPOSAL_STATUS.APPROVED,
          reviewedById: auth.userId,
          reviewedAt: now,
          reviewComment: body.reviewComment?.trim() || null,
          monthlyBasic: calculated.summary.monthlyBasic,
          monthlyGross: calculated.summary.monthlyGross,
          monthlyFixedDeductions: calculated.summary.monthlyFixedDeductions,
          annualizedGross: calculated.summary.annualizedGross,
          preStatutoryBalance: calculated.summary.preStatutoryBalance,
          version: { increment: 1 },
        },
      })

      if (claim.count !== 1) {
        throw new ApiError(409, 'Conflict: proposal was concurrently approved or modified.')
      }

      // Create immutable approved operational SalaryStructure
      const approvedStructure = await tx.salaryStructure.create({
        data: {
          companyId: proposal.companyId,
          employeeId: proposal.employeeId,
          effectiveFrom: newEffectiveFrom,
          effectiveTo: null,
          sourceProposalId: proposal.id,
          approvedById: auth.userId,
          approvedAt: now,
          changeReason: proposal.changeReason,
          versionNumber: nextVersionNumber,
          components: {
            create: calculated.components.map((c) => ({
              name: c.code,
              code: c.code,
              displayName: c.displayName,
              type: c.type,
              calculationType: c.calculationType,
              percentageValue: c.percentageValue,
              percentageBasis: c.percentageBasis,
              amount: c.resolvedAmount,
              isTaxable: c.isTaxable,
              isStatutory: false,
            })),
          },
        },
        include: { components: true },
      })

      const finalizedProposal = await tx.salaryStructureProposal.update({
        where: { id: proposal.id },
        data: { approvedStructureId: approvedStructure.id },
        include: {
          components: { orderBy: { sortOrder: 'asc' } },
          employee: {
            select: {
              id: true,
              employeeCode: true,
              designation: true,
              user: { select: { name: true } },
            },
          },
        },
      })

      await logAudit(
        tx,
        auth.userId,
        AUDIT_ACTIONS.SALARY_PROPOSAL_APPROVE,
        'SalaryStructureProposal',
        proposal.id,
        {
          companyId: proposal.companyId,
          employeeId: proposal.employeeId,
          proposalId: proposal.id,
          approvedStructureId: approvedStructure.id,
          versionNumber: nextVersionNumber,
          effectiveFrom: newEffectiveFrom.toISOString().slice(0, 10),
          salaryReductionConfirmed: isSalaryReduction ? true : false,
          ...(proposal.changeReason ? { reason: proposal.changeReason } : {}),
        }
      )

      return {
        proposal: finalizedProposal,
        approvedStructure,
      }
    })

    return Response.json(
      {
        ok: true,
        data: {
          proposal: serializeProposal(result.proposal),
          structure: serializeApprovedStructure(result.approvedStructure),
        },
      },
      { headers: PRIVATE_NO_STORE_HEADERS }
    )
  })
}
