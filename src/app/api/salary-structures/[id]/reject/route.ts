import { db } from '@/lib/db'
import { requireAuth, handle, ApiError } from '@/lib/api-auth'
import { AUDIT_ACTIONS, ROLES } from '@/lib/constants'
import { logAudit } from '@/lib/audit'
import { validateBody } from '@/lib/validation'
import {
  SALARY_PROPOSAL_STATUS,
  salaryStructureRejectSchema,
} from '@/lib/payroll/salary-structure'
import {
  assertNotSelfApproval,
  PRIVATE_NO_STORE_HEADERS,
  serializeProposal,
} from '@/lib/payroll/salary-structure-api'

/**
 * POST /api/salary-structures/[id]/reject
 * SUPER_ADMIN ONLY.
 * Rejects a PENDING_APPROVAL salary proposal so the preparer may revise and resubmit.
 * Prevents self-review and enforces optimistic concurrency.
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

    const body = validateBody(salaryStructureRejectSchema, raw)

    const rejected = await db.$transaction(async (tx) => {
      const proposal = await tx.salaryStructureProposal.findUnique({
        where: { id },
        include: { employee: { select: { id: true, userId: true } } },
      })

      if (!proposal) {
        throw new ApiError(404, 'Salary structure proposal not found')
      }

      assertNotSelfApproval(auth, proposal)

      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`salary_proposal:${proposal.companyId}:${proposal.employeeId}`}))`

      if (proposal.status !== SALARY_PROPOSAL_STATUS.PENDING_APPROVAL) {
        throw new ApiError(
          409,
          `Proposal in status ${proposal.status} cannot be rejected. Only PENDING_APPROVAL proposals may be rejected.`
        )
      }

      if (proposal.version !== body.expectedVersion) {
        throw new ApiError(
          409,
          'Conflict: proposal was modified or already reviewed. Reload and retry.'
        )
      }

      const updateCount = await tx.salaryStructureProposal.updateMany({
        where: {
          id: proposal.id,
          version: body.expectedVersion,
          status: SALARY_PROPOSAL_STATUS.PENDING_APPROVAL,
        },
        data: {
          status: SALARY_PROPOSAL_STATUS.REJECTED,
          reviewedById: auth.userId,
          reviewedAt: new Date(),
          reviewComment: body.reviewComment?.trim() || null,
          version: { increment: 1 },
        },
      })

      if (updateCount.count !== 1) {
        throw new ApiError(409, 'Conflict: proposal was concurrently updated or reviewed.')
      }

      const refreshed = await tx.salaryStructureProposal.findUniqueOrThrow({
        where: { id: proposal.id },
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
        AUDIT_ACTIONS.SALARY_PROPOSAL_REJECT,
        'SalaryStructureProposal',
        proposal.id,
        {
          companyId: proposal.companyId,
          employeeId: proposal.employeeId,
          proposalId: proposal.id,
          version: refreshed.version,
          ...(body.reviewComment?.trim() ? { reason: body.reviewComment.trim() } : {}),
        }
      )

      return refreshed
    })

    return Response.json(
      { ok: true, data: serializeProposal(rejected) },
      { headers: PRIVATE_NO_STORE_HEADERS }
    )
  })
}
