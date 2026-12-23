import { z } from 'zod'
import { db } from '@/lib/db'
import {
  requireAuth,
  handle,
  ApiError,
  getAdministeredCompanyIds,
  assertCompanyInScope,
} from '@/lib/api-auth'
import { AUDIT_ACTIONS, HR_ROLES, ROLES } from '@/lib/constants'
import { logAudit } from '@/lib/audit'
import { validateBody } from '@/lib/validation'
import { isLoginProvisioned } from '@/lib/account'
import {
  ACTIVATION_REQUEST_STATUS,
  issueAndSendEmployeeInvitation,
  notifySuperAdmins,
} from '@/lib/employees/activation'

const patchRequestSchema = z.object({
  action: z.enum(['EDIT', 'SUBMIT', 'CANCEL', 'APPROVE', 'REJECT', 'RETURN']),
  version: z.number().int().min(1, 'version is required'),
  notes: z.string().trim().max(1000).optional(),
  decisionReason: z.string().trim().max(1000).optional(),
})

export async function PATCH(
  req: Request,
  context: { params: Promise<{ id: string }> }
) {
  return handle(async () => {
    const auth = await requireAuth(HR_ROLES)
    const body = validateBody(patchRequestSchema, await req.json())
    const { id } = await context.params

    const administeredIds = await getAdministeredCompanyIds(auth)
    const existing = await db.employeeActivationRequest.findUnique({
      where: { id },
      include: {
        employee: {
          select: {
            id: true,
            userId: true,
            employeeCode: true,
            user: { select: { name: true, email: true, role: true, isActive: true, passwordHash: true } },
          },
        },
        company: { select: { id: true, name: true, code: true } },
      },
    })
    if (!existing) throw new ApiError(404, 'Activation request not found')
    assertCompanyInScope(existing.companyId, administeredIds)

    if (body.version !== existing.version) {
      throw new ApiError(409, 'This request was modified concurrently. Refresh and try again.')
    }

    const isSuperAdmin = auth.role === ROLES.SUPER_ADMIN
    const now = new Date()

    if (body.action === 'EDIT' || body.action === 'SUBMIT') {
      if (
        existing.status !== ACTIVATION_REQUEST_STATUS.DRAFT &&
        existing.status !== ACTIVATION_REQUEST_STATUS.RETURNED
      ) {
        throw new ApiError(409, 'Only draft or returned requests can be edited or resubmitted')
      }
      if (existing.employee.user.isActive || isLoginProvisioned(existing.employee.user.passwordHash)) {
        throw new ApiError(409, 'This employee already has an active or provisioned login account')
      }

      const nextStatus =
        body.action === 'SUBMIT' ? ACTIVATION_REQUEST_STATUS.PENDING : existing.status

      const updated = await db.$transaction(async (tx) => {
        const res = await tx.employeeActivationRequest.updateMany({
          where: { id: existing.id, version: body.version, status: existing.status },
          data: {
            notes: body.notes !== undefined ? body.notes || null : existing.notes,
            status: nextStatus,
            submittedAt: body.action === 'SUBMIT' ? now : existing.submittedAt,
            version: { increment: 1 },
          },
        })
        if (res.count === 0) {
          throw new ApiError(409, 'This request was modified concurrently. Refresh and try again.')
        }

        await logAudit(
          tx,
          auth.userId,
          body.action === 'SUBMIT'
            ? AUDIT_ACTIONS.ACTIVATION_REQUEST_SUBMIT
            : AUDIT_ACTIONS.ACTIVATION_REQUEST_UPDATE,
          'EmployeeActivationRequest',
          existing.id,
          {
            employeeId: existing.employeeId,
            companyId: existing.companyId,
            status: nextStatus,
          }
        )

        return tx.employeeActivationRequest.findUnique({ where: { id: existing.id } })
      })

      if (body.action === 'SUBMIT') {
        await notifySuperAdmins(
          'Activation request resubmitted',
          `${existing.employee.user.name} (${existing.employee.employeeCode}) awaits review.`,
          '/employees/activation-requests'
        ).catch(() => {})
      }

      return Response.json({ ok: true, data: updated })
    }

    if (body.action === 'CANCEL') {
      if (!isSuperAdmin && existing.requestedById !== auth.userId) {
        throw new ApiError(403, 'Forbidden: only the requester or Super Admin can cancel this request')
      }
      if (
        existing.status !== ACTIVATION_REQUEST_STATUS.DRAFT &&
        existing.status !== ACTIVATION_REQUEST_STATUS.PENDING &&
        existing.status !== ACTIVATION_REQUEST_STATUS.RETURNED
      ) {
        throw new ApiError(409, 'Only open requests can be cancelled')
      }

      const updated = await db.$transaction(async (tx) => {
        const res = await tx.employeeActivationRequest.updateMany({
          where: { id: existing.id, version: body.version, status: existing.status },
          data: {
            status: ACTIVATION_REQUEST_STATUS.CANCELLED,
            decisionReason: body.decisionReason?.trim() || null,
            version: { increment: 1 },
          },
        })
        if (res.count === 0) {
          throw new ApiError(409, 'This request was modified concurrently. Refresh and try again.')
        }

        await logAudit(
          tx,
          auth.userId,
          AUDIT_ACTIONS.ACTIVATION_REQUEST_CANCEL,
          'EmployeeActivationRequest',
          existing.id,
          { employeeId: existing.employeeId, companyId: existing.companyId }
        )

        return tx.employeeActivationRequest.findUnique({ where: { id: existing.id } })
      })

      return Response.json({ ok: true, data: updated })
    }

    // Review actions are strictly SUPER_ADMIN only
    if (!isSuperAdmin) {
      throw new ApiError(403, 'Forbidden: only Super Admin can review activation requests')
    }

    if (existing.status !== ACTIVATION_REQUEST_STATUS.PENDING) {
      throw new ApiError(409, 'Only pending requests can be reviewed')
    }

    if (body.action === 'REJECT' || body.action === 'RETURN') {
      const reason = body.decisionReason?.trim() ?? ''
      if (!reason) {
        throw new ApiError(400, `A reason is required to ${body.action === 'REJECT' ? 'reject' : 'return'} a request`)
      }
      const nextStatus =
        body.action === 'REJECT'
          ? ACTIVATION_REQUEST_STATUS.REJECTED
          : ACTIVATION_REQUEST_STATUS.RETURNED

      const updated = await db.$transaction(async (tx) => {
        const res = await tx.employeeActivationRequest.updateMany({
          where: { id: existing.id, version: body.version, status: ACTIVATION_REQUEST_STATUS.PENDING },
          data: {
            status: nextStatus,
            decisionReason: reason,
            reviewedById: auth.userId,
            reviewedAt: now,
            version: { increment: 1 },
          },
        })
        if (res.count === 0) {
          throw new ApiError(409, 'This request was modified concurrently. Refresh and try again.')
        }

        await logAudit(
          tx,
          auth.userId,
          body.action === 'REJECT'
            ? AUDIT_ACTIONS.ACTIVATION_REQUEST_REJECT
            : AUDIT_ACTIONS.ACTIVATION_REQUEST_RETURN,
          'EmployeeActivationRequest',
          existing.id,
          {
            employeeId: existing.employeeId,
            companyId: existing.companyId,
            decisionReason: reason,
          }
        )

        return tx.employeeActivationRequest.findUnique({ where: { id: existing.id } })
      })

      await db.notification
        .create({
          data: {
            userId: existing.requestedById,
            title: body.action === 'REJECT' ? 'Activation request rejected' : 'Activation request returned',
            message: `${existing.employee.user.name} (${existing.employee.employeeCode}): ${reason}`,
            link: '/employees/activation-requests',
          },
        })
        .catch(() => {})

      return Response.json({ ok: true, data: updated })
    }

    // APPROVE
    if (existing.employee.user.isActive || isLoginProvisioned(existing.employee.user.passwordHash)) {
      throw new ApiError(409, 'This employee already has an active or provisioned login account')
    }
    if (existing.employee.user.role !== ROLES.EMPLOYEE) {
      throw new ApiError(403, 'Activation requests cannot grant administrative roles')
    }

    await db.$transaction(async (tx) => {
      const res = await tx.employeeActivationRequest.updateMany({
        where: { id: existing.id, version: body.version, status: ACTIVATION_REQUEST_STATUS.PENDING },
        data: {
          status: ACTIVATION_REQUEST_STATUS.APPROVED,
          decisionReason: body.decisionReason?.trim() || null,
          reviewedById: auth.userId,
          reviewedAt: now,
          version: { increment: 1 },
        },
      })
      if (res.count === 0) {
        throw new ApiError(409, 'This request was modified concurrently. Refresh and try again.')
      }

      await logAudit(
        tx,
        auth.userId,
        AUDIT_ACTIONS.ACTIVATION_REQUEST_APPROVE,
        'EmployeeActivationRequest',
        existing.id,
        {
          employeeId: existing.employeeId,
          companyId: existing.companyId,
        }
      )
    })

    // Issue and deliver invitation outside approval transaction so delivery failure never rolls back approval history
    const invitation = await issueAndSendEmployeeInvitation({
      employeeId: existing.employee.id,
      userId: existing.employee.userId,
      companyId: existing.companyId,
      companyName: existing.company.name,
      email: existing.employee.user.email,
      employeeName: existing.employee.user.name,
      requestId: existing.id,
      createdById: auth.userId,
    })

    await db.notification
      .create({
        data: {
          userId: existing.requestedById,
          title: 'Activation request approved',
          message:
            invitation.status === 'SENT'
              ? `Invitation sent for ${existing.employee.user.name} (${existing.employee.employeeCode}).`
              : `Approved for ${existing.employee.user.name}, but email delivery failed and needs retry.`,
          link: '/employees/activation-requests',
        },
      })
      .catch(() => {})

    return Response.json({
      ok: true,
      data: {
        id: existing.id,
        status: ACTIVATION_REQUEST_STATUS.APPROVED,
        invitation: {
          id: invitation.invitationId,
          status: invitation.status,
          expiresAt: invitation.expiresAt,
          deliveryError: invitation.deliveryError,
        },
      },
    })
  })
}
