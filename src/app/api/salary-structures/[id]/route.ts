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
  parseEffectiveDateKey,
  SALARY_PROPOSAL_STATUS,
  salaryStructureUpdateSchema,
  SalaryStructureValidationError,
  validateDraftComponents,
} from '@/lib/payroll/salary-structure'
import {
  PRIVATE_NO_STORE_HEADERS,
  serializeProposal,
} from '@/lib/payroll/salary-structure-api'

/**
 * GET /api/salary-structures/[id]
 * Retrieve a single salary structure proposal.
 * Strictly SUPER_ADMIN and scoped COMPANY_ADMIN only. HR and EMPLOYEE are denied (403).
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

    if (!proposal) {
      throw new ApiError(404, 'Salary structure proposal not found')
    }

    const administeredIds = await getAdministeredCompanyIds(auth)
    assertCompanyInScope(proposal.companyId, administeredIds)

    return Response.json(
      { ok: true, data: serializeProposal(proposal) },
      { headers: PRIVATE_NO_STORE_HEADERS }
    )
  })
}

/**
 * PATCH /api/salary-structures/[id]
 * Updates a DRAFT or REJECTED proposal with optimistic concurrency (expectedVersion).
 * Pending approval and approved proposals cannot be modified.
 */
export async function PATCH(req: Request, { params }: { params: Promise<{ id: string }> }) {
  return handle(async () => {
    const auth = await requireAuth(ADMIN_ROLES)
    const { id } = await params
    if (!id) throw new ApiError(400, 'id is required')

    const raw = await req.json().catch(() => null)
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
      throw new ApiError(400, 'Invalid JSON body')
    }

    const body = validateBody(salaryStructureUpdateSchema, raw)
    const administeredIds = await getAdministeredCompanyIds(auth)

    // Layer A: Draft structural validation (always enforced; allows incomplete fields)
    let draftComponents: ReturnType<typeof validateDraftComponents>
    try {
      draftComponents = validateDraftComponents(body.components)
    } catch (err) {
      if (err instanceof SalaryStructureValidationError) {
        throw new ApiError(400, err.message, { code: err.code, field: err.field })
      }
      throw err
    }

    const updated = await db.$transaction(async (tx) => {
      const existing = await tx.salaryStructureProposal.findUnique({
        where: { id },
        select: {
          id: true,
          companyId: true,
          employeeId: true,
          status: true,
          version: true,
          effectiveFrom: true,
          isInitialSetup: true,
          changeReason: true,
        },
      })

      if (!existing) {
        throw new ApiError(404, 'Salary structure proposal not found')
      }

      assertCompanyInScope(existing.companyId, administeredIds)

      if (
        existing.status !== SALARY_PROPOSAL_STATUS.DRAFT &&
        existing.status !== SALARY_PROPOSAL_STATUS.REJECTED
      ) {
        throw new ApiError(
          409,
          `Proposal in status ${existing.status} cannot be modified. Only DRAFT or REJECTED proposals are editable.`
        )
      }

      if (existing.version !== body.expectedVersion) {
        throw new ApiError(
          409,
          'Conflict: proposal was modified by another request. Reload and retry with the latest version.'
        )
      }

      let nextEffectiveFrom: Date | null = existing.effectiveFrom
      if (body.effectiveFrom !== undefined) {
        const trimmedEff = body.effectiveFrom?.trim() ? body.effectiveFrom.trim() : null
        if (!trimmedEff) {
          nextEffectiveFrom = null
        } else {
          try {
            nextEffectiveFrom = parseEffectiveDateKey(trimmedEff)
          } catch (err) {
            if (err instanceof SalaryStructureValidationError) {
              throw new ApiError(400, err.message, { code: err.code, field: err.field })
            }
            throw err
          }
          if (!existing.isInitialSetup) {
            if (!isMonthStartDateKey(trimmedEff)) {
              throw new ApiError(
                400,
                'Salary revisions must be effective on the first day of a payroll month (YYYY-MM-01)',
                { field: 'effectiveFrom' }
              )
            }
            if (!isFuturePayrollMonthStart(trimmedEff)) {
              throw new ApiError(
                400,
                'Salary revisions must be effective on the first day of a future payroll month. Retroactive revisions are not supported.',
                { field: 'effectiveFrom' }
              )
            }
          }
        }
      }

      let calculated: ReturnType<typeof calculateSalaryStructure> | null = null
      if (nextEffectiveFrom && draftComponents.length > 0) {
        try {
          calculated = calculateSalaryStructure(
            draftComponents.map((c) => ({
              code: c.code,
              displayName: c.displayName,
              type: c.type,
              calculationType: c.calculationType,
              fixedAmount: c.fixedAmount,
              percentageValue: c.percentageValue,
              percentageBasis: c.percentageBasis,
              isTaxable: c.isTaxable,
              isStatutory: c.isStatutory,
              sortOrder: c.sortOrder,
            }))
          )
        } catch {
          calculated = null
        }
      }

      const isDraftComplete = Boolean(nextEffectiveFrom && calculated)

      // Atomic optimistic concurrency update on status + version
      const updateCount = await tx.salaryStructureProposal.updateMany({
        where: {
          id: existing.id,
          version: body.expectedVersion,
          status: { in: [SALARY_PROPOSAL_STATUS.DRAFT, SALARY_PROPOSAL_STATUS.REJECTED] },
        },
        data: {
          status: SALARY_PROPOSAL_STATUS.DRAFT,
          effectiveFrom: nextEffectiveFrom,
          isDraftComplete,
          draftPayloadJson: isDraftComplete ? null : JSON.stringify(draftComponents),
          changeReason:
            body.changeReason === undefined
              ? existing.changeReason
              : body.changeReason?.trim() || null,
          monthlyBasic: calculated ? calculated.summary.monthlyBasic : null,
          monthlyGross: calculated ? calculated.summary.monthlyGross : null,
          monthlyFixedDeductions: calculated ? calculated.summary.monthlyFixedDeductions : null,
          annualizedGross: calculated ? calculated.summary.annualizedGross : null,
          preStatutoryBalance: calculated ? calculated.summary.preStatutoryBalance : null,
          version: { increment: 1 },
        },
      })

      if (updateCount.count !== 1) {
        throw new ApiError(
          409,
          'Conflict: proposal was concurrently updated or submitted. Reload and retry.'
        )
      }

      await tx.salaryProposalComponent.deleteMany({
        where: { proposalId: existing.id },
      })

      if (calculated) {
        await tx.salaryProposalComponent.createMany({
          data: calculated.components.map((c) => ({
            proposalId: existing.id,
            code: c.code,
            displayName: c.displayName,
            type: c.type,
            calculationType: c.calculationType,
            fixedAmount: c.fixedAmount,
            percentageValue: c.percentageValue,
            percentageBasis: c.percentageBasis,
            resolvedAmount: c.resolvedAmount,
            isTaxable: c.isTaxable,
            isStatutory: false,
            sortOrder: c.sortOrder,
          })),
        })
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
        AUDIT_ACTIONS.SALARY_DRAFT_UPDATE,
        'SalaryStructureProposal',
        existing.id,
        {
          companyId: existing.companyId,
          employeeId: existing.employeeId,
          proposalId: existing.id,
          previousStatus: existing.status,
          version: refreshed.version,
          isDraftComplete,
          effectiveFrom: refreshed.effectiveFrom ? refreshed.effectiveFrom.toISOString().slice(0, 10) : null,
          ...(refreshed.changeReason ? { reason: refreshed.changeReason } : {}),
        }
      )

      return refreshed
    })

    return Response.json(
      { ok: true, data: serializeProposal(updated) },
      { headers: PRIVATE_NO_STORE_HEADERS }
    )
  })
}
