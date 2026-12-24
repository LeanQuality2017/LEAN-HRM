import { randomBytes, createHash } from 'crypto'
import type { PrismaClient } from '@prisma/client'
import { db } from '@/lib/db'
import { logAudit } from '@/lib/audit'
import { sendEmployeeInviteEmail } from '@/lib/mail'
import { AUDIT_ACTIONS, ROLES } from '@/lib/constants'

export const ACTIVATION_REQUEST_STATUSES = [
  'DRAFT',
  'PENDING',
  'RETURNED',
  'APPROVED',
  'REJECTED',
  'CANCELLED',
] as const
export type ActivationRequestStatus = (typeof ACTIVATION_REQUEST_STATUSES)[number]

export const ACTIVATION_REQUEST_STATUS = {
  DRAFT: 'DRAFT',
  PENDING: 'PENDING',
  RETURNED: 'RETURNED',
  APPROVED: 'APPROVED',
  REJECTED: 'REJECTED',
  CANCELLED: 'CANCELLED',
} as const

export const ACTIVATION_INVITATION_STATUSES = [
  'PENDING',
  'SENT',
  'FAILED',
  'EXPIRED',
  'USED',
  'REVOKED',
] as const
export type ActivationInvitationStatus = (typeof ACTIVATION_INVITATION_STATUSES)[number]

export const ACTIVATION_INVITATION_STATUS = {
  PENDING: 'PENDING',
  SENT: 'SENT',
  FAILED: 'FAILED',
  EXPIRED: 'EXPIRED',
  USED: 'USED',
  REVOKED: 'REVOKED',
} as const

export const INVITATION_TTL_MS = 24 * 60 * 60 * 1000 // 24 hours

export function hashInvitationToken(rawToken: string): string {
  return createHash('sha256').update(rawToken).digest('hex')
}

export function generateInvitationToken(): { rawToken: string; tokenHash: string } {
  const rawToken = randomBytes(32).toString('hex')
  return { rawToken, tokenHash: hashInvitationToken(rawToken) }
}

/**
 * Builds the employee activation URL strictly from configured NEXTAUTH_URL.
 * Never trusts client Host or Origin headers.
 */
export function buildTrustedActivationUrl(rawToken: string): string {
  const origin = process.env.NEXTAUTH_URL?.trim() || ''
  if (process.env.NODE_ENV === 'production' && !origin.startsWith('https://')) {
    throw new Error('NEXTAUTH_URL must be a canonical HTTPS URL in production.')
  }
  const base = (origin || 'http://localhost:3001').replace(/\/+$/, '')
  return `${base}/activate?token=${encodeURIComponent(rawToken)}`
}

export interface IssueInvitationInput {
  employeeId: string
  userId: string
  companyId: string
  companyName: string
  email: string
  employeeName: string
  requestId?: string | null
  createdById: string
  isResend?: boolean
}

export interface IssueInvitationResult {
  invitationId: string
  status: ActivationInvitationStatus
  expiresAt: string
  deliveryError: string | null
  stateChangedConcurrently?: boolean
}

/**
 * Atomically revokes any prior active invitation for the employee, creates a
 * new 24-hour hashed invitation, sends email via existing mail service, and
 * atomically finalizes only the same unexpired, still-PENDING invitation.
 * Never overwrites REVOKED, USED, EXPIRED, or superseded invitations.
 */
export async function issueAndSendEmployeeInvitation(
  input: IssueInvitationInput,
  prisma: PrismaClient = db
): Promise<IssueInvitationResult> {
  const { rawToken, tokenHash } = generateInvitationToken()
  const now = new Date()
  const expiresAt = new Date(now.getTime() + INVITATION_TTL_MS)

  const invitation = await prisma.$transaction(async (tx) => {
    await tx.employeeActivationInvitation.updateMany({
      where: {
        employeeId: input.employeeId,
        status: { in: [ACTIVATION_INVITATION_STATUS.PENDING, ACTIVATION_INVITATION_STATUS.SENT] },
      },
      data: {
        status: ACTIVATION_INVITATION_STATUS.REVOKED,
        revokedAt: now,
        revokedById: input.createdById,
      },
    })

    const created = await tx.employeeActivationInvitation.create({
      data: {
        employeeId: input.employeeId,
        userId: input.userId,
        companyId: input.companyId,
        requestId: input.requestId ?? null,
        email: input.email.toLowerCase().trim(),
        tokenHash,
        status: ACTIVATION_INVITATION_STATUS.PENDING,
        createdById: input.createdById,
        expiresAt,
      },
      select: { id: true },
    })

    await logAudit(
      tx,
      input.createdById,
      input.isResend ? AUDIT_ACTIONS.ACTIVATION_INVITATION_RESEND : AUDIT_ACTIONS.ACTIVATION_INVITATION_CREATE,
      'EmployeeActivationInvitation',
      created.id,
      {
        employeeId: input.employeeId,
        companyId: input.companyId,
        requestId: input.requestId ?? null,
        expiresAt: expiresAt.toISOString(),
      }
    )

    return created
  })

  let deliveryError: string | null = null
  let finalStatus: 'SENT' | 'FAILED' = ACTIVATION_INVITATION_STATUS.SENT

  try {
    const inviteUrl = buildTrustedActivationUrl(rawToken)
    const mailResult = await sendEmployeeInviteEmail(input.email, {
      name: input.employeeName,
      companyName: input.companyName,
      loginUrl: inviteUrl,
    })

    if (!mailResult.ok) {
      finalStatus = ACTIVATION_INVITATION_STATUS.FAILED
      deliveryError = 'Email delivery failed. Please verify mail configuration and retry.'
    }
  } catch {
    finalStatus = ACTIVATION_INVITATION_STATUS.FAILED
    deliveryError = 'Email delivery failed. Please verify mail configuration and retry.'
  }

  const nowFinalize = new Date()
  const finalized = await prisma.$transaction(async (tx) => {
    const updated = await tx.employeeActivationInvitation.updateMany({
      where: {
        id: invitation.id,
        status: ACTIVATION_INVITATION_STATUS.PENDING,
        expiresAt: { gt: nowFinalize },
      },
      data:
        finalStatus === ACTIVATION_INVITATION_STATUS.SENT
          ? { status: ACTIVATION_INVITATION_STATUS.SENT, sentAt: nowFinalize, deliveryError: null }
          : { status: ACTIVATION_INVITATION_STATUS.FAILED, deliveryError },
    })

    if (updated.count === 0) {
      const current = await tx.employeeActivationInvitation.findUnique({
        where: { id: invitation.id },
        select: { status: true, expiresAt: true, deliveryError: true },
      })
      return { updated: false as const, current }
    }

    await logAudit(
      tx,
      input.createdById,
      finalStatus === ACTIVATION_INVITATION_STATUS.SENT
        ? AUDIT_ACTIONS.ACTIVATION_INVITATION_SENT
        : AUDIT_ACTIONS.ACTIVATION_INVITATION_FAILED,
      'EmployeeActivationInvitation',
      invitation.id,
      {
        employeeId: input.employeeId,
        companyId: input.companyId,
        requestId: input.requestId ?? null,
      }
    )

    return { updated: true as const, current: null }
  })

  if (!finalized.updated) {
    const observedStatus: ActivationInvitationStatus =
      finalized.current &&
      finalized.current.status === ACTIVATION_INVITATION_STATUS.PENDING &&
      finalized.current.expiresAt <= nowFinalize
        ? ACTIVATION_INVITATION_STATUS.EXPIRED
        : ((finalized.current?.status as ActivationInvitationStatus | undefined) ??
          ACTIVATION_INVITATION_STATUS.REVOKED)

    return {
      invitationId: invitation.id,
      status: observedStatus,
      expiresAt: (finalized.current?.expiresAt ?? expiresAt).toISOString(),
      deliveryError: finalized.current?.deliveryError ?? null,
      stateChangedConcurrently: true,
    }
  }

  return {
    invitationId: invitation.id,
    status: finalStatus,
    expiresAt: expiresAt.toISOString(),
    deliveryError,
  }
}

export async function notifySuperAdmins(
  title: string,
  message: string,
  link: string,
  prisma: PrismaClient = db
): Promise<void> {
  const admins = await prisma.user.findMany({
    where: { role: ROLES.SUPER_ADMIN, isActive: true },
    select: { id: true },
  })
  if (admins.length === 0) return
  await prisma.notification.createMany({
    data: admins.map((a) => ({
      userId: a.id,
      title,
      message,
      link,
    })),
  })
}
