import { db } from '@/lib/db'
import { requireAuth, handle, ApiError } from '@/lib/api-auth'
import { AUDIT_ACTIONS, ROLES } from '@/lib/constants'
import { logAudit } from '@/lib/audit'
import { ACTIVATION_INVITATION_STATUS } from '@/lib/employees/activation'

// POST /api/activation-invitations/[id]/revoke - SUPER_ADMIN only
export async function POST(
  _req: Request,
  context: { params: Promise<{ id: string }> }
) {
  return handle(async () => {
    const auth = await requireAuth([ROLES.SUPER_ADMIN])
    const { id } = await context.params

    const invitation = await db.employeeActivationInvitation.findUnique({
      where: { id },
      select: { id: true, status: true, employeeId: true, companyId: true },
    })
    if (!invitation) throw new ApiError(404, 'Invitation not found')

    if (
      invitation.status !== ACTIVATION_INVITATION_STATUS.PENDING &&
      invitation.status !== ACTIVATION_INVITATION_STATUS.SENT &&
      invitation.status !== ACTIVATION_INVITATION_STATUS.FAILED
    ) {
      throw new ApiError(409, 'Only active or failed invitations can be revoked')
    }

    await db.$transaction(async (tx) => {
      const updated = await tx.employeeActivationInvitation.updateMany({
        where: { id: invitation.id, status: invitation.status },
        data: {
          status: ACTIVATION_INVITATION_STATUS.REVOKED,
          revokedAt: new Date(),
          revokedById: auth.userId,
        },
      })
      if (updated.count === 0) {
        throw new ApiError(409, 'Invitation state changed concurrently. Refresh and try again.')
      }

      await logAudit(
        tx,
        auth.userId,
        AUDIT_ACTIONS.ACTIVATION_INVITATION_REVOKE,
        'EmployeeActivationInvitation',
        invitation.id,
        {
          employeeId: invitation.employeeId,
          companyId: invitation.companyId,
        }
      )
    })

    return Response.json({ ok: true, data: { id: invitation.id, status: ACTIVATION_INVITATION_STATUS.REVOKED } })
  })
}
