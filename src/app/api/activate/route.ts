import { z } from 'zod'
import { db } from '@/lib/db'
import { handle, ApiError } from '@/lib/api-auth'
import { validateBody, passwordSchema } from '@/lib/validation'
import { hashPassword } from '@/lib/password'
import { AUDIT_ACTIONS, ROLES } from '@/lib/constants'
import { logAudit } from '@/lib/audit'
import {
  buildRateLimitKey,
  getClientIp,
  isLoginRateLimitedDb,
  recordFailedLoginDb,
  resetLoginRateLimitDb,
} from '@/lib/rate-limit'
import {
  OFFICE_NETWORK_ERROR_MESSAGE,
  evaluateOfficeNetworkAccess,
} from '@/lib/security/network-access'
import {
  ACTIVATION_INVITATION_STATUS,
  ACTIVATION_REQUEST_STATUS,
  hashInvitationToken,
  notifySuperAdmins,
} from '@/lib/employees/activation'

const activatePostSchema = z.object({
  token: z.string().trim().min(16, 'Invalid invitation link').max(256),
  newPassword: passwordSchema,
})

const INVITATION_REVALIDATION_SELECT = {
  id: true,
  employeeId: true,
  userId: true,
  companyId: true,
  requestId: true,
  email: true,
  status: true,
  expiresAt: true,
  company: {
    select: {
      id: true,
      name: true,
      isActive: true,
    },
  },
  employee: {
    select: {
      id: true,
      userId: true,
      employeeCode: true,
      designation: true,
      assignments: {
        where: { isActive: true },
        select: { companyId: true },
      },
      user: {
        select: {
          id: true,
          name: true,
          email: true,
          role: true,
          isActive: true,
          passwordHash: true,
        },
      },
    },
  },
  request: {
    select: {
      id: true,
      status: true,
      employeeId: true,
      companyId: true,
      requestedById: true,
    },
  },
} as const

type RevalidationRecord = {
  employeeId: string
  userId: string
  companyId: string
  requestId: string | null
  email: string
  company: { isActive: boolean }
  employee: {
    id: string
    userId: string
    assignments: Array<{ companyId: string }>
    user: {
      id: string
      email: string
      role: string
      isActive: boolean
      passwordHash: string
    }
  }
  request: {
    status: string
    employeeId: string
    companyId: string
  } | null
}

function isInvitationBindingValid(inv: RevalidationRecord): boolean {
  if (inv.employee.id !== inv.employeeId) return false
  if (inv.employee.userId !== inv.userId || inv.employee.user.id !== inv.userId) return false
  if (inv.employee.user.email.toLowerCase().trim() !== inv.email.toLowerCase().trim()) return false
  if (inv.employee.user.role !== ROLES.EMPLOYEE) return false
  if (inv.employee.user.isActive || inv.employee.user.passwordHash !== '') return false
  if (!inv.company.isActive) return false
  if (!inv.employee.assignments.some((a) => a.companyId === inv.companyId)) return false
  if (inv.requestId !== null) {
    if (
      !inv.request ||
      inv.request.status !== ACTIVATION_REQUEST_STATUS.APPROVED ||
      inv.request.employeeId !== inv.employeeId ||
      inv.request.companyId !== inv.companyId
    ) {
      return false
    }
  }
  return true
}

// GET /api/activate?token=...
// Strictly READ-ONLY so email security scanners cannot consume or activate the link.
export async function GET(req: Request) {
  return handle(async () => {
    const networkDecision = evaluateOfficeNetworkAccess(req)
    if (!networkDecision.allowed) {
      throw new ApiError(403, OFFICE_NETWORK_ERROR_MESSAGE, { code: 'OFFICE_NETWORK_REQUIRED' })
    }
    const ip = getClientIp(req)
    const rateKey = buildRateLimitKey('activate_get', ip)
    if (await isLoginRateLimitedDb(rateKey)) {
      throw new ApiError(429, 'Too many requests, try again later')
    }

    const url = new URL(req.url)
    const rawToken = url.searchParams.get('token')?.trim() ?? ''
    if (!rawToken || rawToken.length < 16) {
      await recordFailedLoginDb(rateKey)
      return Response.json({ ok: true, data: { state: 'INVALID' } })
    }

    const tokenHash = hashInvitationToken(rawToken)
    const invitation = await db.employeeActivationInvitation.findUnique({
      where: { tokenHash },
      select: INVITATION_REVALIDATION_SELECT,
    })

    if (!invitation) {
      await recordFailedLoginDb(rateKey)
      return Response.json({ ok: true, data: { state: 'INVALID' } })
    }

    if (invitation.status === ACTIVATION_INVITATION_STATUS.USED) {
      return Response.json({ ok: true, data: { state: 'USED' } })
    }
    if (invitation.status === ACTIVATION_INVITATION_STATUS.REVOKED) {
      return Response.json({ ok: true, data: { state: 'REVOKED' } })
    }
    if (invitation.expiresAt <= new Date() || invitation.status === ACTIVATION_INVITATION_STATUS.EXPIRED) {
      return Response.json({ ok: true, data: { state: 'EXPIRED' } })
    }
    if (
      invitation.status !== ACTIVATION_INVITATION_STATUS.PENDING &&
      invitation.status !== ACTIVATION_INVITATION_STATUS.SENT
    ) {
      return Response.json({ ok: true, data: { state: 'INVALID' } })
    }

    if (!isInvitationBindingValid(invitation)) {
      return Response.json({ ok: true, data: { state: 'INVALID' } })
    }

    return Response.json({
      ok: true,
      data: {
        state: 'VALID',
        name: invitation.employee.user.name,
        email: invitation.email,
        employeeCode: invitation.employee.employeeCode,
        designation: invitation.employee.designation,
        companyName: invitation.company.name,
        expiresAt: invitation.expiresAt.toISOString(),
      },
    })
  })
}

// POST /api/activate - atomic single-use invitation consumption + full transactional revalidation
export async function POST(req: Request) {
  return handle(async () => {
    const networkDecision = evaluateOfficeNetworkAccess(req)
    if (!networkDecision.allowed) {
      throw new ApiError(403, OFFICE_NETWORK_ERROR_MESSAGE, { code: 'OFFICE_NETWORK_REQUIRED' })
    }
    const ip = getClientIp(req)
    const rateKey = buildRateLimitKey('activate_post', ip)
    if (await isLoginRateLimitedDb(rateKey)) {
      throw new ApiError(429, 'Too many requests, try again later')
    }

    const body = validateBody(activatePostSchema, await req.json().catch(() => ({})))
    const tokenHash = hashInvitationToken(body.token)
    const now = new Date()
    const passwordHash = hashPassword(body.newPassword)

    const activatedInfo = await db.$transaction(async (tx) => {
      const invitation = await tx.employeeActivationInvitation.findUnique({
        where: { tokenHash },
        select: {
          id: true,
          userId: true,
          employeeId: true,
          companyId: true,
          requestId: true,
          status: true,
          expiresAt: true,
        },
      })

      if (
        !invitation ||
        (invitation.status !== ACTIVATION_INVITATION_STATUS.PENDING &&
          invitation.status !== ACTIVATION_INVITATION_STATUS.SENT) ||
        invitation.expiresAt <= now
      ) {
        return { error: 'INVALID_OR_EXPIRED' as const }
      }

      // Lock all bound rows in deterministic order to prevent concurrent unlink,
      // company deactivation, assignment removal, email/role change, or request reversal.
      await tx.$queryRaw<Array<{ id: string }>>`
        SELECT id FROM "User" WHERE id = ${invitation.userId} FOR UPDATE
      `
      await tx.$queryRaw<Array<{ id: string }>>`
        SELECT id FROM "Employee" WHERE id = ${invitation.employeeId} FOR UPDATE
      `
      await tx.$queryRaw<Array<{ id: string }>>`
        SELECT id FROM "Company" WHERE id = ${invitation.companyId} FOR SHARE
      `
      await tx.$queryRaw<Array<{ id: string }>>`
        SELECT id FROM "EmployeeCompanyAssignment"
        WHERE "employeeId" = ${invitation.employeeId} AND "companyId" = ${invitation.companyId} AND "isActive" = true
        FOR SHARE
      `
      if (invitation.requestId) {
        await tx.$queryRaw<Array<{ id: string }>>`
          SELECT id FROM "EmployeeActivationRequest" WHERE id = ${invitation.requestId} FOR UPDATE
        `
      }

      // Recompute fresh timestamp AFTER acquiring all locks
      const nowAfterLocks = new Date()

      const locked = await tx.employeeActivationInvitation.findUnique({
        where: { id: invitation.id },
        select: INVITATION_REVALIDATION_SELECT,
      })

      if (
        !locked ||
        (locked.status !== ACTIVATION_INVITATION_STATUS.PENDING &&
          locked.status !== ACTIVATION_INVITATION_STATUS.SENT) ||
        locked.expiresAt <= nowAfterLocks ||
        !isInvitationBindingValid(locked)
      ) {
        return { error: 'INVALID_OR_EXPIRED' as const }
      }

      // Atomic single-use token claim: exactly one concurrent request may succeed
      const claimed = await tx.employeeActivationInvitation.updateMany({
        where: {
          id: locked.id,
          status: { in: [ACTIVATION_INVITATION_STATUS.PENDING, ACTIVATION_INVITATION_STATUS.SENT] },
          expiresAt: { gt: nowAfterLocks },
        },
        data: {
          status: ACTIVATION_INVITATION_STATUS.USED,
          usedAt: nowAfterLocks,
        },
      })
      if (claimed.count === 0) {
        return { error: 'INVALID_OR_EXPIRED' as const }
      }

      // Only activate the exact unprovisioned, inactive non-admin account with matching official email
      const userUpdated = await tx.user.updateMany({
        where: {
          id: locked.userId,
          email: locked.employee.user.email,
          role: ROLES.EMPLOYEE,
          isActive: false,
          passwordHash: '',
        },
        data: {
          passwordHash,
          isActive: true,
          mustChangePassword: false,
          tokenVersion: { increment: 1 },
        },
      })
      if (userUpdated.count === 0) {
        throw new ApiError(409, 'This account is already active or cannot be activated with this link.')
      }

      await logAudit(
        tx,
        locked.userId,
        AUDIT_ACTIONS.ACTIVATION_INVITATION_USED,
        'EmployeeActivationInvitation',
        locked.id,
        {
          employeeId: locked.employeeId,
          companyId: locked.companyId,
          requestId: locked.requestId,
        }
      )

      return {
        error: null,
        employeeId: locked.employeeId,
        employeeName: locked.employee.user.name,
        employeeCode: locked.employee.employeeCode,
        requestedById: locked.request?.requestedById ?? null,
      }
    })

    if (activatedInfo.error) {
      await recordFailedLoginDb(rateKey)
      throw new ApiError(400, 'This activation link is invalid, expired, or has already been used.')
    }

    await resetLoginRateLimitDb(rateKey)

    await notifySuperAdmins(
      'Employee account activated',
      `${activatedInfo.employeeName} (${activatedInfo.employeeCode}) has set their password and activated their account.`,
      `/employees/${activatedInfo.employeeId}`
    ).catch(() => {})

    if (activatedInfo.requestedById) {
      await db.notification
        .create({
          data: {
            userId: activatedInfo.requestedById,
            title: 'Employee account activated',
            message: `${activatedInfo.employeeName} (${activatedInfo.employeeCode}) is now active.`,
            link: `/employees/${activatedInfo.employeeId}`,
          },
        })
        .catch(() => {})
    }

    return Response.json({
      ok: true,
      message: 'Your account is now active. Please sign in with your email and new password.',
    })
  })
}
