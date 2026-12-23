import { z } from 'zod'
import { db } from '@/lib/db'
import { ApiError, handle } from '@/lib/api-auth'
import { logAudit } from '@/lib/audit'
import {
  AUDIT_ACTIONS,
  COMPANY_MAIL_FOLDER,
  COMPANY_MAIL_MESSAGE_SYNC_STATUS,
  COMPANY_MAIL_STATUS,
} from '@/lib/constants'
import {
  ALLOWED_MIME_TYPES,
  MAX_DOCUMENT_SIZE,
  isAllowedDocumentMime,
  sanitizeDocumentFileName,
} from '@/lib/documents/constants'
import {
  assertEmployeeAssignedToCompany,
  requireActiveEmployeeId,
  requireCompanyMailActor,
} from '@/lib/company-mail/authz'
import { ensureValidZohoAccessToken } from '@/lib/company-mail/sync'
import {
  resolveZohoSentFolderId,
  sendZohoEmail,
  uploadZohoAttachment,
  type ZohoUploadedAttachmentRef,
} from '@/lib/company-mail/zoho'

const MAX_MAIL_ATTACHMENTS = 10
const MAX_TOTAL_ATTACHMENT_BYTES = MAX_DOCUMENT_SIZE * 2

const emailSchema = z.string().trim().toLowerCase().email('Invalid email address')

const sendPayloadSchema = z.object({
  mailAccountId: z.string().min(1, 'mailAccountId is required'),
  to: z.array(emailSchema).min(1, 'At least one recipient is required').max(50),
  cc: z.array(emailSchema).max(50).optional().default([]),
  subject: z.string().trim().min(1, 'Subject is required').max(500),
  content: z.string().trim().min(1, 'Message body is required').max(200_000),
  mailFormat: z.enum(['html', 'plaintext']).optional().default('html'),
})

function parseRecipientField(raw: unknown): string[] {
  if (Array.isArray(raw)) {
    return raw.map((v) => String(v).trim().toLowerCase()).filter(Boolean)
  }
  if (typeof raw === 'string') {
    return raw
      .split(',')
      .map((v) => v.trim().toLowerCase())
      .filter(Boolean)
  }
  return []
}

export async function POST(req: Request) {
  return handle(async () => {
    const auth = await requireCompanyMailActor()
    const employeeId = await requireActiveEmployeeId(auth)

    const contentType = req.headers.get('content-type') || ''
    let rawPayload: unknown
    const files: File[] = []

    if (contentType.includes('multipart/form-data')) {
      const form = await req.formData()
      rawPayload = {
        mailAccountId: String(form.get('mailAccountId') ?? ''),
        to: parseRecipientField(form.get('to')),
        cc: parseRecipientField(form.get('cc')),
        subject: String(form.get('subject') ?? ''),
        content: String(form.get('content') ?? ''),
        mailFormat: (String(form.get('mailFormat') || 'html') as 'html' | 'plaintext'),
      }
      for (const entry of form.getAll('attachments')) {
        if (entry instanceof File && entry.size > 0) {
          files.push(entry)
        }
      }
    } else {
      rawPayload = await req.json().catch(() => {
        throw new ApiError(400, 'Invalid JSON body')
      })
    }

    const parsed = sendPayloadSchema.parse(rawPayload)

    if (files.length > MAX_MAIL_ATTACHMENTS) {
      throw new ApiError(400, `Too many attachments; maximum allowed is ${MAX_MAIL_ATTACHMENTS}`)
    }

    let totalAttachmentBytes = 0
    for (const file of files) {
      if (file.size > MAX_DOCUMENT_SIZE) {
        throw new ApiError(
          400,
          `Attachment exceeds maximum allowed size of ${MAX_DOCUMENT_SIZE / (1024 * 1024)} MB`
        )
      }
      totalAttachmentBytes += file.size
      if (totalAttachmentBytes > MAX_TOTAL_ATTACHMENT_BYTES) {
        throw new ApiError(
          400,
          `Total attachment size exceeds maximum allowed limit of ${MAX_TOTAL_ATTACHMENT_BYTES / (1024 * 1024)} MB`
        )
      }
      if (!isAllowedDocumentMime(file.type)) {
        throw new ApiError(
          400,
          `Attachment MIME type '${file.type}' is not allowed. Allowed: ${ALLOWED_MIME_TYPES.join(', ')}`
        )
      }
    }

    const account = await db.companyMailAccount.findUnique({
      where: { id: parsed.mailAccountId },
      select: {
        id: true,
        companyId: true,
        employeeId: true,
        mailboxEmail: true,
        status: true,
      },
    })

    if (!account) {
      throw new ApiError(404, 'Company Mail account not found')
    }
    if (account.employeeId !== employeeId) {
      throw new ApiError(403, 'Forbidden: you can only send mail through your own connected mailbox')
    }
    if (account.status !== COMPANY_MAIL_STATUS.CONNECTED) {
      throw new ApiError(409, 'Mailbox is disconnected or requires re-authentication')
    }
    await assertEmployeeAssignedToCompany(employeeId, account.companyId)

    const { accessToken, zohoAccountId, zohoRegion } = await ensureValidZohoAccessToken(account.id)

    const uploadedRefs: ZohoUploadedAttachmentRef[] = []
    for (const file of files) {
      const bytes = new Uint8Array(await file.arrayBuffer())
      const ref = await uploadZohoAttachment(accessToken, zohoAccountId, zohoRegion, {
        name: sanitizeDocumentFileName(file.name),
        contentType: file.type,
        data: bytes,
      })
      uploadedRefs.push(ref)
    }

    const sent = await sendZohoEmail(accessToken, zohoAccountId, zohoRegion, {
      fromAddress: account.mailboxEmail,
      toAddresses: parsed.to,
      ccAddresses: parsed.cc,
      subject: parsed.subject,
      content: parsed.content,
      mailFormat: parsed.mailFormat,
      attachments: uploadedRefs,
    })

    const resolvedFolderId = await resolveZohoSentFolderId(
      accessToken,
      zohoAccountId,
      zohoRegion,
      sent.zohoFolderId
    )

    const now = new Date()
    const messageRecord = await db.companyMailMessage.upsert({
      where: {
        mailAccountId_zohoMessageId: {
          mailAccountId: account.id,
          zohoMessageId: sent.zohoMessageId,
        },
      },
      create: {
        mailAccountId: account.id,
        companyId: account.companyId,
        employeeId: account.employeeId,
        zohoMessageId: sent.zohoMessageId,
        zohoFolderId: resolvedFolderId,
        folder: COMPANY_MAIL_FOLDER.SENT,
        fromAddress: account.mailboxEmail.toLowerCase(),
        toAddresses: parsed.to,
        ccAddresses: parsed.cc,
        subject: parsed.subject,
        hasAttachments: uploadedRefs.length > 0,
        messageDate: now,
        syncStatus: COMPANY_MAIL_MESSAGE_SYNC_STATUS.SENT_VIA_HRMS,
      },
      update: {
        zohoFolderId: resolvedFolderId,
        hasAttachments: uploadedRefs.length > 0,
        syncStatus: COMPANY_MAIL_MESSAGE_SYNC_STATUS.SENT_VIA_HRMS,
      },
      select: {
        id: true,
        zohoMessageId: true,
        folder: true,
        fromAddress: true,
        toAddresses: true,
        ccAddresses: true,
        subject: true,
        hasAttachments: true,
        messageDate: true,
      },
    })

    // Audit metadata only — never log body, attachments, or tokens
    await logAudit(db, auth.userId, AUDIT_ACTIONS.COMPANY_MAIL_SEND, 'CompanyMailMessage', messageRecord.id, {
      companyId: account.companyId,
      mailAccountId: account.id,
      recipientCount: parsed.to.length + parsed.cc.length,
      hasAttachments: uploadedRefs.length > 0,
    })

    return Response.json({ ok: true, data: messageRecord })
  })
}
