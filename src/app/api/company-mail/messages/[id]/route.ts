import { db } from '@/lib/db'
import { ApiError, handle } from '@/lib/api-auth'
import { logAudit } from '@/lib/audit'
import { AUDIT_ACTIONS, COMPANY_MAIL_STATUS, ROLES } from '@/lib/constants'
import {
  isMailboxOwnedByAuth,
  canAccessMailMessage,
  requireCompanyMailActor,
} from '@/lib/company-mail/authz'
import { ensureValidZohoAccessToken } from '@/lib/company-mail/sync'
import { fetchZohoMessageContent, resolveZohoSentFolderId } from '@/lib/company-mail/zoho'

export async function GET(
  _req: Request,
  context: { params: Promise<{ id: string }> }
) {
  return handle(async () => {
    const auth = await requireCompanyMailActor()
    const { id } = await context.params

    const message = await db.companyMailMessage.findUnique({
      where: { id },
      select: {
        id: true,
        mailAccountId: true,
        companyId: true,
        employeeId: true,
        zohoMessageId: true,
        zohoFolderId: true,
        folder: true,
        fromAddress: true,
        toAddresses: true,
        ccAddresses: true,
        subject: true,
        hasAttachments: true,
        isRead: true,
        messageDate: true,
        syncStatus: true,
        company: { select: { id: true, code: true, name: true } },
        mailAccount: {
          select: {
            id: true,
            userId: true,
            employeeId: true,
            mailboxEmail: true,
            status: true,
            zohoAccountId: true,
            zohoRegion: true,
          },
        },
      },
    })

    if (!message) {
      throw new ApiError(404, 'Message not found')
    }

    const allowed = await canAccessMailMessage(auth, message)
    if (!allowed) {
      throw new ApiError(403, 'Forbidden: you do not have access to this message')
    }

    if (auth.role !== ROLES.SUPER_ADMIN && message.mailAccount.status !== COMPANY_MAIL_STATUS.CONNECTED) {
      throw new ApiError(403, 'Forbidden: mailbox is disconnected')
    }

    let isRead = message.isRead
    if (!isRead && isMailboxOwnedByAuth(auth, message.mailAccount)) {
      // Only the mailbox owner opening the message clears the unread badge.
      // SUPER_ADMIN monitoring an employee mailbox must not alter that state.
      await db.companyMailMessage.update({
        where: { id: message.id },
        data: { isRead: true },
      })
      isRead = true
    }

    let liveContent: Awaited<ReturnType<typeof fetchZohoMessageContent>> | null = null
    let liveBodyAvailable = false

    if (message.mailAccount.status === COMPANY_MAIL_STATUS.CONNECTED) {
      const { accessToken, zohoAccountId, zohoRegion } = await ensureValidZohoAccessToken(
        message.mailAccount.id
      )
      const zohoFolderId = await resolveZohoSentFolderId(
        accessToken,
        zohoAccountId,
        zohoRegion,
        message.zohoFolderId
      )
      liveContent = await fetchZohoMessageContent(
        accessToken,
        zohoAccountId,
        zohoFolderId,
        message.zohoMessageId,
        zohoRegion
      )
      liveBodyAvailable = true
    }

    await logAudit(db, auth.userId, AUDIT_ACTIONS.COMPANY_MAIL_READ, 'CompanyMailMessage', message.id, {
      companyId: message.companyId,
      mailAccountId: message.mailAccountId,
      liveBodyAvailable,
    })

    return Response.json({
      ok: true,
      data: {
        message: {
          id: message.id,
          mailAccountId: message.mailAccountId,
          companyId: message.companyId,
          employeeId: message.employeeId,
          zohoMessageId: message.zohoMessageId,
          zohoFolderId: message.zohoFolderId,
          folder: message.folder,
          fromAddress: message.fromAddress,
          toAddresses: message.toAddresses,
          ccAddresses: message.ccAddresses,
          subject: message.subject,
          hasAttachments: message.hasAttachments,
          isRead,
          messageDate: message.messageDate,
          syncStatus: message.syncStatus,
          company: message.company,
          mailboxEmail: message.mailAccount.mailboxEmail,
          accountStatus: message.mailAccount.status,
        },
        liveBodyAvailable,
        liveContent,
      },
    })
  })
}
