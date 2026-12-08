import { db } from '@/lib/db'
import { ApiError } from '@/lib/api-auth'
import { logAudit } from '@/lib/audit'
import {
  AUDIT_ACTIONS,
  COMPANY_MAIL_FOLDER,
  COMPANY_MAIL_MESSAGE_SYNC_STATUS,
  COMPANY_MAIL_STATUS,
  COMPANY_MAIL_SYNC_STATUS,
} from '@/lib/constants'
import { decryptMailToken, encryptMailToken } from '@/lib/company-mail/crypto'
import {
  fetchZohoFolderMessages,
  fetchZohoInboxAndSentFolders,
  refreshZohoAccessToken,
  sanitizeProviderError,
  type ZohoRegion,
} from '@/lib/company-mail/zoho'

const TOKEN_REFRESH_BUFFER_MS = 60_000

export async function ensureValidZohoAccessToken(mailAccountId: string): Promise<{
  accessToken: string
  zohoAccountId: string
  zohoRegion: ZohoRegion
  mailboxEmail: string
}> {
  const account = await db.companyMailAccount.findUnique({
    where: { id: mailAccountId },
    include: {
      user: { select: { isActive: true } },
      employee: { select: { status: true } },
    },
  })

  if (!account) {
    throw new ApiError(404, 'Company Mail account not found')
  }
  if (!account.user.isActive || account.employee.status !== 'ACTIVE') {
    throw new ApiError(403, 'Mailbox owner account is inactive')
  }
  if (account.status !== COMPANY_MAIL_STATUS.CONNECTED || !account.accessTokenEnc) {
    throw new ApiError(409, 'Mailbox is disconnected or requires re-authentication')
  }

  const region = account.zohoRegion as ZohoRegion
  const expiresAtMs = account.tokenExpiresAt ? account.tokenExpiresAt.getTime() : 0
  const needsRefresh = !expiresAtMs || expiresAtMs - Date.now() <= TOKEN_REFRESH_BUFFER_MS

  if (!needsRefresh) {
    return {
      accessToken: decryptMailToken(account.accessTokenEnc),
      zohoAccountId: account.zohoAccountId,
      zohoRegion: region,
      mailboxEmail: account.mailboxEmail,
    }
  }

  if (!account.refreshTokenEnc) {
    await db.companyMailAccount.update({
      where: { id: account.id },
      data: {
        status: COMPANY_MAIL_STATUS.REAUTH_REQUIRED,
        accessTokenEnc: null,
        tokenExpiresAt: null,
      },
    })
    throw new ApiError(401, 'Zoho Mail session expired; please reconnect your mailbox')
  }

  const refreshToken = decryptMailToken(account.refreshTokenEnc)
  try {
    const refreshed = await refreshZohoAccessToken(refreshToken, region)
    const nextExpiry = new Date(Date.now() + refreshed.expiresInSec * 1000)

    await db.companyMailAccount.update({
      where: { id: account.id },
      data: {
        accessTokenEnc: encryptMailToken(refreshed.accessToken),
        tokenExpiresAt: nextExpiry,
      },
    })

    return {
      accessToken: refreshed.accessToken,
      zohoAccountId: account.zohoAccountId,
      zohoRegion: region,
      mailboxEmail: account.mailboxEmail,
    }
  } catch (err) {
    if (err instanceof ApiError && err.details?.reauthRequired) {
      await db.companyMailAccount.update({
        where: { id: account.id },
        data: {
          status: COMPANY_MAIL_STATUS.REAUTH_REQUIRED,
          accessTokenEnc: null,
          refreshTokenEnc: null,
          tokenExpiresAt: null,
          lastSyncError: 'reauth_required',
        },
      })
    }
    throw err
  }
}

export async function syncCompanyMailAccount(
  mailAccountId: string,
  actorUserId: string
): Promise<{ syncedCount: number; skippedHistoricCount: number }> {
  const account = await db.companyMailAccount.findUnique({
    where: { id: mailAccountId },
    select: {
      id: true,
      companyId: true,
      employeeId: true,
      connectedAt: true,
      status: true,
    },
  })

  if (!account) {
    throw new ApiError(404, 'Company Mail account not found')
  }

  try {
    const { accessToken, zohoAccountId, zohoRegion } = await ensureValidZohoAccessToken(mailAccountId)
    const { inboxFolderId, sentFolderId } = await fetchZohoInboxAndSentFolders(
      accessToken,
      zohoAccountId,
      zohoRegion
    )

    const folderTargets: Array<{ folder: 'INBOX' | 'SENT'; folderId: string }> = []
    if (inboxFolderId) folderTargets.push({ folder: COMPANY_MAIL_FOLDER.INBOX, folderId: inboxFolderId })
    if (sentFolderId) folderTargets.push({ folder: COMPANY_MAIL_FOLDER.SENT, folderId: sentFolderId })

    let syncedCount = 0
    let skippedHistoricCount = 0

    for (const target of folderTargets) {
      const messages = await fetchZohoFolderMessages(
        accessToken,
        zohoAccountId,
        target.folderId,
        zohoRegion,
        { limit: 50, start: 1 }
      )

      for (const msg of messages) {
        // Strict forward-only sync: no historic backfill before connectedAt
        if (msg.messageDate.getTime() < account.connectedAt.getTime()) {
          skippedHistoricCount += 1
          continue
        }

        await db.companyMailMessage.upsert({
          where: {
            mailAccountId_zohoMessageId: {
              mailAccountId: account.id,
              zohoMessageId: msg.zohoMessageId,
            },
          },
          create: {
            mailAccountId: account.id,
            companyId: account.companyId,
            employeeId: account.employeeId,
            zohoMessageId: msg.zohoMessageId,
            zohoFolderId: msg.zohoFolderId,
            folder: target.folder,
            fromAddress: msg.fromAddress,
            toAddresses: msg.toAddresses,
            ccAddresses: msg.ccAddresses,
            subject: msg.subject,
            hasAttachments: msg.hasAttachments,
            messageDate: msg.messageDate,
            syncStatus: COMPANY_MAIL_MESSAGE_SYNC_STATUS.SYNCED,
          },
          update: {
            zohoFolderId: msg.zohoFolderId,
            folder: target.folder,
            fromAddress: msg.fromAddress,
            toAddresses: msg.toAddresses,
            ccAddresses: msg.ccAddresses,
            subject: msg.subject,
            hasAttachments: msg.hasAttachments,
            messageDate: msg.messageDate,
          },
        })
        syncedCount += 1
      }
    }

    await db.companyMailAccount.update({
      where: { id: account.id },
      data: {
        lastSyncedAt: new Date(),
        lastSyncStatus: COMPANY_MAIL_SYNC_STATUS.SUCCESS,
        lastSyncError: null,
      },
    })

    await logAudit(db, actorUserId, AUDIT_ACTIONS.COMPANY_MAIL_SYNC, 'CompanyMailAccount', account.id, {
      companyId: account.companyId,
      syncedCount,
      skippedHistoricCount,
    })

    return { syncedCount, skippedHistoricCount }
  } catch (err) {
    const safeError = sanitizeProviderError(err)
    await db.companyMailAccount
      .update({
        where: { id: account.id },
        data: {
          lastSyncStatus: COMPANY_MAIL_SYNC_STATUS.FAILED,
          lastSyncError: safeError,
        },
      })
      .catch(() => {})
    throw err
  }
}
