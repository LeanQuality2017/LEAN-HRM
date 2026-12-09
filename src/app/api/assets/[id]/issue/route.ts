import { db } from '@/lib/db'
import {
  requireAuth,
  handle,
  ApiError,
  getAdministeredCompanyIds,
  assertCompanyInScope,
} from '@/lib/api-auth'
import { ASSET_ASSIGNMENT_OUTCOME, ASSET_STATUS, AUDIT_ACTIONS, HR_ROLES } from '@/lib/constants'
import { logAudit } from '@/lib/audit'
import { validateBody } from '@/lib/validation'
import { assetIssueSchema } from '@/lib/assets/validation'

// POST /api/assets/[id]/issue - atomically issue an AVAILABLE asset to an active same-company employee
export async function POST(req: Request, context: { params: Promise<{ id: string }> }) {
  return handle(async () => {
    const auth = await requireAuth(HR_ROLES)
    const administeredIds = await getAdministeredCompanyIds(auth)
    const { id } = await context.params
    const raw = await req.json().catch(() => {
      throw new ApiError(400, 'Invalid JSON body')
    })
    const body = validateBody(assetIssueSchema, raw)

    const asset = await db.asset.findUnique({
      where: { id },
      select: { id: true, companyId: true, assetTag: true, status: true, condition: true },
    })
    if (!asset) {
      throw new ApiError(404, 'Asset not found')
    }
    assertCompanyInScope(asset.companyId, administeredIds)

    const employee = await db.employee.findUnique({
      where: { id: body.employeeId },
      select: {
        id: true,
        employeeCode: true,
        status: true,
        assignments: {
          where: { companyId: asset.companyId },
          select: { id: true },
        },
      },
    })
    if (!employee) {
      throw new ApiError(404, 'Employee not found')
    }
    if (employee.status !== 'ACTIVE') {
      throw new ApiError(409, 'Cannot issue asset to an inactive employee')
    }
    if (employee.assignments.length === 0) {
      throw new ApiError(403, 'Forbidden: employee is not assigned to the asset owning company')
    }

    const issueCondition = body.issueCondition ?? asset.condition

    const result = await db.$transaction(async (tx) => {
      // Atomic guard: only transitions if Asset is currently AVAILABLE
      const locked = await tx.asset.updateMany({
        where: { id: asset.id, status: ASSET_STATUS.AVAILABLE },
        data: { status: ASSET_STATUS.ISSUED, condition: issueCondition },
      })
      if (locked.count === 0) {
        throw new ApiError(409, 'Asset is not available for issue')
      }

      const assignment = await tx.assetAssignment.create({
        data: {
          assetId: asset.id,
          employeeId: employee.id,
          outcome: ASSET_ASSIGNMENT_OUTCOME.ACTIVE,
          issuedById: auth.userId,
          issueCondition,
          issueNotes: body.issueNotes ?? null,
          acknowledgementRef: body.acknowledgementRef ?? null,
        },
        include: {
          employee: {
            select: {
              id: true,
              employeeCode: true,
              user: { select: { name: true } },
            },
          },
        },
      })

      await logAudit(tx, auth.userId, AUDIT_ACTIONS.ASSET_ISSUED, 'Asset', asset.id, {
        companyId: asset.companyId,
        assetTag: asset.assetTag,
        assignmentId: assignment.id,
        employeeId: employee.id,
        employeeCode: employee.employeeCode,
        issueCondition,
        acknowledgementRef: assignment.acknowledgementRef,
      })

      return assignment
    })

    return Response.json({ ok: true, data: result }, { status: 201 })
  })
}
