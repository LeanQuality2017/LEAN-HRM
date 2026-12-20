import { db } from '@/lib/db'
import {
  requireAuth,
  handle,
  ApiError,
  getAdministeredCompanyIds,
  assertCompanyInScope,
} from '@/lib/api-auth'
import { ADMIN_ROLES, AUDIT_ACTIONS } from '@/lib/constants'
import { logAudit } from '@/lib/audit'
import { validateBody } from '@/lib/validation'
import {
  calculateSalaryStructure,
  isFuturePayrollMonthStart,
  isMonthStartDateKey,
  SALARY_PROPOSAL_STATUS,
  salaryStructureSubmitSchema,
  SalaryStructureValidationError,
} from '@/lib/payroll/salary-structure'
import {
  PRIVATE_NO_STORE_HEADERS,
  serializeProposal,
} from '@/lib/payroll/salary-structure-api'

/**
 * POST /api/salary-structures/[id]/submit
 * Submits a DRAFT or REJECTED salary structure proposal for SUPER_ADMIN approval.
 * Uses PostgreSQL advisory lock to prevent conflicting concurrent submissions for
 * the same company/employee/effective period.
 */
export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  return handle(async () => {
    const auth = await requireAuth(ADMIN_ROLES)
    const { id } = await params
    if (!id) throw new ApiError(400, 'id is required')

    const raw = await req.json().catch(() => null)
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
      throw new ApiError(400, 'Invalid JSON body')
    }

    const body = validateBody(salaryStructureSubmitSchema, raw)
    const administeredIds = await getAdministeredCompanyIds(auth)

    const submitted = await db.$transaction(async (tx) => {
      const existing = await tx.salaryStructureProposal.findUnique({
        where: { id },
        include: { components: { orderBy: { sortOrder: 'asc' } } },
      })

      if (!existing) {
        throw new ApiError(404, 'Salary structure proposal not found')
      }

      assertCompanyInScope(existing.companyId, administeredIds)

      // Serialize concurrent submissions for the same employee and company
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`salary_proposal:${existing.companyId}:${existing.employeeId}`}))`

      if (
        existing.status !== SALARY_PROPOSAL_STATUS.DRAFT &&
        existing.status !== SALARY_PROPOSAL_STATUS.REJECTED
      ) {
        throw new ApiError(
          409,
          `Proposal in status ${existing.status} cannot be submitted for approval.`
        )
      }

      if (existing.version !== body.expectedVersion) {
        throw new ApiError(
          409,
          'Conflict: proposal was modified by another request. Reload and retry.'
        )
      }

      if (!existing.effectiveFrom) {
        throw new ApiError(
          400,
          'Effective date is required before submitting for approval.',
          { code: 'MISSING_EFFECTIVE_DATE', field: 'effectiveFrom' }
        )
      }

      if (!existing.isDraftComplete || existing.components.length === 0) {
        throw new ApiError(
          400,
          'Complete all mandatory salary fields (including a positive manual Basic Salary and valid components) before submitting for approval.',
          { code: 'INCOMPLETE_DRAFT', field: 'components' }
        )
      }

      const effectiveDateKey = existing.effectiveFrom.toISOString().slice(0, 10)
      if (!existing.isInitialSetup) {
        if (!isMonthStartDateKey(effectiveDateKey) || !isFuturePayrollMonthStart(effectiveDateKey)) {
          throw new ApiError(
            400,
            'Salary revisions must be effective on the first day of a future payroll month.'
          )
        }
      }

      // Re-validate calculation authoritatively before submission
      let calculated: ReturnType<typeof calculateSalaryStructure>
      try {
        calculated = calculateSalaryStructure(
          existing.components.map((c) => ({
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

      // Reject conflicting pending proposal for the same company, employee, and effectiveFrom
      const conflictingPending = await tx.salaryStructureProposal.findFirst({
        where: {
          id: { not: existing.id },
          companyId: existing.companyId,
          employeeId: existing.employeeId,
          status: SALARY_PROPOSAL_STATUS.PENDING_APPROVAL,
          effectiveFrom: existing.effectiveFrom,
        },
        select: { id: true },
      })
      if (conflictingPending) {
        throw new ApiError(
          409,
          `Another pending proposal already exists for effective date ${effectiveDateKey}.`
        )
      }

      // Reject conflicting approved structure starting on the exact same effective date
      const conflictingApproved = await tx.salaryStructure.findFirst({
        where: {
          companyId: existing.companyId,
          employeeId: existing.employeeId,
          effectiveFrom: existing.effectiveFrom,
        },
        select: { id: true },
      })
      if (conflictingApproved) {
        throw new ApiError(
          409,
          `An approved salary structure already exists starting on ${effectiveDateKey}.`
        )
      }

      const updateCount = await tx.salaryStructureProposal.updateMany({
        where: {
          id: existing.id,
          version: body.expectedVersion,
          status: { in: [SALARY_PROPOSAL_STATUS.DRAFT, SALARY_PROPOSAL_STATUS.REJECTED] },
        },
        data: {
          status: SALARY_PROPOSAL_STATUS.PENDING_APPROVAL,
          submittedById: auth.userId,
          submittedAt: new Date(),
          monthlyBasic: calculated.summary.monthlyBasic,
          monthlyGross: calculated.summary.monthlyGross,
          monthlyFixedDeductions: calculated.summary.monthlyFixedDeductions,
          annualizedGross: calculated.summary.annualizedGross,
          preStatutoryBalance: calculated.summary.preStatutoryBalance,
          version: { increment: 1 },
        },
      })

      if (updateCount.count !== 1) {
        throw new ApiError(409, 'Conflict: proposal was concurrently updated or submitted.')
      }

      const refreshed = await tx.salaryStructureProposal.findUniqueOrThrow({
        where: { id: existing.id },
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
        AUDIT_ACTIONS.SALARY_PROPOSAL_SUBMIT,
        'SalaryStructureProposal',
        existing.id,
        {
          companyId: existing.companyId,
          employeeId: existing.employeeId,
          proposalId: existing.id,
          version: refreshed.version,
          effectiveFrom: effectiveDateKey,
          ...(refreshed.changeReason ? { reason: refreshed.changeReason } : {}),
        }
      )

      return refreshed
    })

    return Response.json(
      { ok: true, data: serializeProposal(submitted) },
      { headers: PRIVATE_NO_STORE_HEADERS }
    )
  })
}
