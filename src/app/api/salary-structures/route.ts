import { Prisma } from '@prisma/client'
import { db } from '@/lib/db'
import {
  requireAuth,
  handle,
  ApiError,
  getAdministeredCompanyIds,
  assertCompanyInScope,
} from '@/lib/api-auth'
import { ADMIN_ROLES, AUDIT_ACTIONS, ROLES } from '@/lib/constants'
import { logAudit } from '@/lib/audit'
import { validateBody } from '@/lib/validation'
import { parsePaginationParams } from '@/lib/pagination'
import {
  calculateSalaryStructure,
  isFuturePayrollMonthStart,
  isMonthStartDateKey,
  parseEffectiveDateKey,
  SALARY_PROPOSAL_STATUS,
  SALARY_PROPOSAL_STATUSES,
  salaryStructureCreateSchema,
  SalaryStructureValidationError,
  validateDraftComponents,
} from '@/lib/payroll/salary-structure'
import {
  PRIVATE_NO_STORE_HEADERS,
  serializeApprovedStructure,
  serializeProposal,
} from '@/lib/payroll/salary-structure-api'
import { serializeEmployeeSafeStructure } from '@/lib/payroll/salary-zone'

/**
 * GET /api/salary-structures
 * - HR: strictly denied (403).
 * - EMPLOYEE: ONLY own approved & currently effective salary structure(s). No drafts/pending/rejected.
 * - COMPANY_ADMIN: administered companies only.
 * - SUPER_ADMIN: authorized companies (optional companyId filter).
 */
export async function GET(req: Request) {
  return handle(async () => {
    const auth = await requireAuth([ROLES.SUPER_ADMIN, ROLES.COMPANY_ADMIN, ROLES.EMPLOYEE])
    const url = new URL(req.url)
    const companyId = url.searchParams.get('companyId')?.trim() || null
    const employeeId = url.searchParams.get('employeeId')?.trim() || null
    const status = url.searchParams.get('status')?.trim().toUpperCase() || null
    const view = url.searchParams.get('view')?.trim().toLowerCase() || 'proposals'
    const { page, pageSize, skip } = parsePaginationParams(url)

    // EMPLOYEE self-service view: approved and currently effective ONLY
    if (auth.role === ROLES.EMPLOYEE) {
      if (!auth.employeeId) {
        return Response.json(
          { ok: true, data: [], page, pageSize, total: 0 },
          { headers: PRIVATE_NO_STORE_HEADERS }
        )
      }
      if (employeeId && employeeId !== auth.employeeId) {
        throw new ApiError(403, 'Forbidden: employees may only view their own approved salary structure')
      }

      const now = new Date()
      const whereSelf: Prisma.SalaryStructureWhereInput = {
        employeeId: auth.employeeId,
        effectiveFrom: { lte: now },
        OR: [{ effectiveTo: null }, { effectiveTo: { gte: now } }],
        ...(companyId ? { companyId } : {}),
      }

      const [total, structures] = await Promise.all([
        db.salaryStructure.count({ where: whereSelf }),
        db.salaryStructure.findMany({
          where: whereSelf,
          skip,
          take: pageSize,
          orderBy: [{ effectiveFrom: 'desc' }, { versionNumber: 'desc' }],
          include: { components: true },
        }),
      ])

      return Response.json(
        {
          ok: true,
          data: structures.map((s) => serializeEmployeeSafeStructure(s)),
          page,
          pageSize,
          total,
        },
        { headers: PRIVATE_NO_STORE_HEADERS }
      )
    }

    // Admin roles: SUPER_ADMIN or COMPANY_ADMIN
    const administeredIds = await getAdministeredCompanyIds(auth)
    if (companyId) {
      assertCompanyInScope(companyId, administeredIds)
    } else if (administeredIds !== null && administeredIds.length === 0) {
      return Response.json(
        { ok: true, data: [], page, pageSize, total: 0 },
        { headers: PRIVATE_NO_STORE_HEADERS }
      )
    }

    const companyScopeFilter = companyId
      ? companyId
      : administeredIds !== null
        ? { in: administeredIds }
        : undefined

    if (view === 'approved') {
      const now = new Date()
      const whereApproved: Prisma.SalaryStructureWhereInput = {
        ...(companyScopeFilter !== undefined ? { companyId: companyScopeFilter } : {}),
        ...(employeeId ? { employeeId } : {}),
      }
      const [total, structures] = await Promise.all([
        db.salaryStructure.count({ where: whereApproved }),
        db.salaryStructure.findMany({
          where: whereApproved,
          skip,
          take: pageSize,
          orderBy: [{ effectiveFrom: 'desc' }, { versionNumber: 'desc' }],
          include: { components: true },
        }),
      ])
      return Response.json(
        {
          ok: true,
          data: structures.map((s) => serializeEmployeeSafeStructure(s)),
          page,
          pageSize,
          total,
        },
        { headers: PRIVATE_NO_STORE_HEADERS }
      )
    }

    if (status && !SALARY_PROPOSAL_STATUSES.includes(status as (typeof SALARY_PROPOSAL_STATUSES)[number])) {
      throw new ApiError(400, `Invalid status filter. Allowed: ${SALARY_PROPOSAL_STATUSES.join(', ')}`)
    }

    const whereProposal: Prisma.SalaryStructureProposalWhereInput = {
      ...(companyScopeFilter !== undefined ? { companyId: companyScopeFilter } : {}),
      ...(employeeId ? { employeeId } : {}),
      ...(status ? { status } : {}),
    }

    const [total, proposals] = await Promise.all([
      db.salaryStructureProposal.count({ where: whereProposal }),
      db.salaryStructureProposal.findMany({
        where: whereProposal,
        skip,
        take: pageSize,
        orderBy: { updatedAt: 'desc' },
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
      }),
    ])

    return Response.json(
      {
        ok: true,
        data: proposals.map(serializeProposal),
        page,
        pageSize,
        total,
      },
      { headers: PRIVATE_NO_STORE_HEADERS }
    )
  })
}

/**
 * POST /api/salary-structures
 * Creates a DRAFT salary structure proposal isolated from operational SalaryStructure rows.
 * Only COMPANY_ADMIN (within administered companies) and SUPER_ADMIN may prepare proposals.
 * HR and EMPLOYEE are denied (403).
 */
export async function POST(req: Request) {
  return handle(async () => {
    const auth = await requireAuth(ADMIN_ROLES)
    const raw = await req.json().catch(() => null)
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
      throw new ApiError(400, 'Invalid JSON body')
    }

    const body = validateBody(salaryStructureCreateSchema, raw)
    const administeredIds = await getAdministeredCompanyIds(auth)
    assertCompanyInScope(body.companyId, administeredIds)

    // Verify employee is assigned to this company (multi-company isolation)
    const assignment = await db.employeeCompanyAssignment.findUnique({
      where: {
        employeeId_companyId: {
          employeeId: body.employeeId,
          companyId: body.companyId,
        },
      },
      select: {
        employeeId: true,
        companyId: true,
        employee: { select: { id: true, status: true, joinedAt: true } },
      },
    })
    if (!assignment) {
      throw new ApiError(403, 'Forbidden: employee is not assigned to this company')
    }

    // Effective date validation (nullable allowed for incomplete drafts; never fabricated)
    const rawEffectiveFrom = body.effectiveFrom?.trim() ? body.effectiveFrom.trim() : null
    let effectiveDate: Date | null = null
    if (rawEffectiveFrom) {
      try {
        effectiveDate = parseEffectiveDateKey(rawEffectiveFrom)
      } catch (err) {
        if (err instanceof SalaryStructureValidationError) {
          throw new ApiError(400, err.message, { code: err.code, field: err.field })
        }
        throw err
      }
      if (!body.isInitialSetup) {
        if (!isMonthStartDateKey(rawEffectiveFrom)) {
          throw new ApiError(
            400,
            'Salary revisions must be effective on the first day of a payroll month (YYYY-MM-01)',
            { field: 'effectiveFrom' }
          )
        }
        if (!isFuturePayrollMonthStart(rawEffectiveFrom)) {
          throw new ApiError(
            400,
            'Salary revisions must be effective on the first day of a future payroll month. Retroactive revisions are not supported.',
            { field: 'effectiveFrom' }
          )
        }
      }
    }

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

    // Attempt full authoritative calculation; if incomplete, store as incomplete draft with null totals
    let calculated: ReturnType<typeof calculateSalaryStructure> | null = null
    if (effectiveDate && draftComponents.length > 0) {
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
        // Incomplete draft: preserve entered values verbatim without fabricating zero totals
        calculated = null
      }
    }

    const isDraftComplete = Boolean(effectiveDate && calculated)
    const changeReason = body.changeReason?.trim() ? body.changeReason.trim() : null

    const created = await db.$transaction(async (tx) => {
      const previousStructure = effectiveDate
        ? await tx.salaryStructure.findFirst({
            where: {
              companyId: body.companyId,
              employeeId: body.employeeId,
              effectiveFrom: { lte: effectiveDate },
            },
            orderBy: [{ effectiveFrom: 'desc' }, { versionNumber: 'desc' }],
            select: { id: true },
          })
        : null

      const proposal = await tx.salaryStructureProposal.create({
        data: {
          companyId: body.companyId,
          employeeId: body.employeeId,
          status: SALARY_PROPOSAL_STATUS.DRAFT,
          effectiveFrom: effectiveDate,
          isInitialSetup: body.isInitialSetup,
          isDraftComplete,
          draftPayloadJson: isDraftComplete ? null : JSON.stringify(draftComponents),
          changeReason,
          previousStructureId: previousStructure?.id ?? null,
          createdById: auth.userId,
          version: 1,
          monthlyBasic: calculated ? calculated.summary.monthlyBasic : null,
          monthlyGross: calculated ? calculated.summary.monthlyGross : null,
          monthlyFixedDeductions: calculated ? calculated.summary.monthlyFixedDeductions : null,
          annualizedGross: calculated ? calculated.summary.annualizedGross : null,
          preStatutoryBalance: calculated ? calculated.summary.preStatutoryBalance : null,
          ...(calculated
            ? {
                components: {
                  create: calculated.components.map((c) => ({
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
                },
              }
            : {}),
        },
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

      const auditAction = previousStructure
        ? AUDIT_ACTIONS.SALARY_REVISION_CREATE
        : AUDIT_ACTIONS.SALARY_DRAFT_CREATE

      await logAudit(tx, auth.userId, auditAction, 'SalaryStructureProposal', proposal.id, {
        companyId: body.companyId,
        employeeId: body.employeeId,
        proposalId: proposal.id,
        version: proposal.version,
        isDraftComplete,
        effectiveFrom: rawEffectiveFrom,
        isInitialSetup: body.isInitialSetup,
        ...(changeReason ? { reason: changeReason } : {}),
      })

      return proposal
    })

    return Response.json(
      { ok: true, data: serializeProposal(created) },
      { status: 201, headers: PRIVATE_NO_STORE_HEADERS }
    )
  })
}
