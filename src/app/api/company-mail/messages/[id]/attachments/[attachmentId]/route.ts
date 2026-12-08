import { db } from '@/lib/db'
import { ApiError, handle } from '@/lib/api-auth'
import { logAudit } from '@/lib/audit'
import { AUDIT_ACTIONS, COMPANY_MAIL_STATUS } from '@/lib/constants'
import { isInlineViewableMime, sanitizeDocumentFileName } from '@/lib/documents/constants'
import { canAccessMailMessage, requireCompanyMailActor } from '@/lib/company-mail/authz'
import { ensureValidZohoAccessToken } from '@/lib/company-mail/sync'
import {
  downloadZohoAttachment,
  fetchZohoAttachmentName,
  resolveZohoSentFolderId,
  sniffSafeAttachmentSignature,
} from '@/lib/company-mail/zoho'

export async function GET(
  _req: Request,
  context: { params: Promise<{ id: string; attachmentId: string }> }
) {
  return handle(async () => {
    const auth = await requireCompanyMailActor()
    const { id, attachmentId } = await context.params

    const message = await db.companyMailMessage.findUnique({
      where: { id },
      select: {
        id: true,
        mailAccountId: true,
        companyId: true,
        employeeId: true,
        zohoMessageId: true,
        zohoFolderId: true,
        fromAddress: true,
        toAddresses: true,
        ccAddresses: true,
        mailAccount: {
          select: {
            id: true,
            employeeId: true,
            mailboxEmail: true,
            status: true,
          },
        },
      },
    })

    if (!message) {
      throw new ApiError(404, 'Message not found')
    }

    const allowed = await canAccessMailMessage(auth, message)
    if (!allowed) {
      throw new ApiError(403, 'Forbidden: you do not have access to this attachment')
    }

    if (message.mailAccount.status !== COMPANY_MAIL_STATUS.CONNECTED) {
      throw new ApiError(409, 'Mailbox is disconnected; live attachments cannot be downloaded')
    }

    const { accessToken, zohoAccountId, zohoRegion } = await ensureValidZohoAccessToken(
      message.mailAccount.id
    )
    const zohoFolderId = await resolveZohoSentFolderId(
      accessToken,
      zohoAccountId,
      zohoRegion,
      message.zohoFolderId
    )

    const downloaded = await downloadZohoAttachment(
      accessToken,
      zohoAccountId,
      zohoFolderId,
      message.zohoMessageId,
      attachmentId,
      zohoRegion
    )

    let rawFileName = downloaded.fileName
    if (!downloaded.hasExplicitFileName) {
      const metaName = await fetchZohoAttachmentName(
        accessToken,
        zohoAccountId,
        zohoFolderId,
        message.zohoMessageId,
        attachmentId,
        zohoRegion
      )
      if (metaName) {
        rawFileName = metaName
      }
    }

    let safeFileName = sanitizeDocumentFileName(rawFileName)
    const baseMime = downloaded.contentType.split(';')[0].trim().toLowerCase()
    let resolvedContentType = downloaded.contentType

    if (baseMime === 'application/octet-stream') {
      const sniffed = sniffSafeAttachmentSignature(downloaded.buffer)
      if (sniffed) {
        resolvedContentType = sniffed.mimeType
        const lastDot = safeFileName.lastIndexOf('.')
        const ext = lastDot > 0 ? safeFileName.slice(lastDot).toLowerCase() : ''
        if (!sniffed.extensions.includes(ext)) {
          const stem = lastDot > 0 ? safeFileName.slice(0, lastDot) : safeFileName
          safeFileName = `${stem}${sniffed.preferredExtension}`
        }
      } else {
        resolvedContentType = 'application/octet-stream'
      }
    }

    const effectiveBaseMime = resolvedContentType.split(';')[0].trim().toLowerCase()
    const disposition = isInlineViewableMime(effectiveBaseMime) ? 'inline' : 'attachment'

    await logAudit(
      db,
      auth.userId,
      AUDIT_ACTIONS.COMPANY_MAIL_ATTACHMENT_DOWNLOAD,
      'CompanyMailMessage',
      message.id,
      {
        companyId: message.companyId,
        mailAccountId: message.mailAccountId,
        attachmentId,
      }
    )

    return new Response(downloaded.buffer, {
      status: 200,
      headers: {
        'Content-Type': resolvedContentType,
        'Content-Disposition': `${disposition}; filename="${safeFileName}"`,
        'X-Content-Type-Options': 'nosniff',
        'Cache-Control': 'no-store',
      },
    })
  })
}
