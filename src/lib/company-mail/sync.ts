import crypto from 'node:crypto'
import { db } from '@/lib/db'
import { ApiError } from '@/lib/api-auth'
import { logAudit } from '@/lib/audit'
import {
  AUDIT_ACTIONS,
  COMPANY_MAIL_FOLDER,
  COMPANY_MAIL_MESSAGE_SYNC_STATUS,
  COMPANY_MAIL_STATUS,
  COMPANY_MAIL_SYNC_STATUS,
  ROLES,
} from '@/lib/constants'
import { decryptMailToken, encryptMailToken } from '@/lib/company-mail/crypto'
import { requireCompanyMailEnabled } from '@/lib/company-mail/authz'
import { assertMailboxEmailDomainAllowed } from '@/lib/company-mail/domain-policy'
import {
  fetchZohoFolderMessages,
  fetchZohoInboxAndSentFolders,
  refreshZohoAccessToken,
  sanitizeProviderError,
  type ZohoRegion,
} from '@/lib/company-mail/zoho'
import { COMPANY_MAIL_SYNC_LOCK_TTL_MS } from '@/lib/company-mail/sync-schedule'

const TOKEN_REFRESH_BUFFER_MS = 60_000

function revalidateMailboxDomainPolicy(account: {
  mailboxEmail: string
  company: { code: string; isActive: boolean }
}): void {
  if (!account.company.isActive) {
    throw new ApiError(403, 'Forbidden: company is not active or out of scope', {
      domainPolicyBlocked: true,
    })
  }
  try {
    assertMailboxEmailDomainAllowed(account.mailboxEmail, account.company.code)
  } catch (err) {
    if (err instanceof ApiError) {
      throw new ApiError(err.status, err.message, { domainPolicyBlocked: true })
    }
    throw err
  }
}

export async function ensureValidZohoAccessToken(mailAccountId: string): Promise<{
  accessToken: string
  zohoAccountId: string
  zohoRegion: ZohoRegion
  mailboxEmail: string
}> {
  requireCompanyMailEnabled()

  const account = await db.companyMailAccount.findUnique({
    where: { id: mailAccountId },
    include: {
      company: { select: { code: true, isActive: true } },
      user: { select: { isActive: true, role: true } },
      employee: { select: { status: true } },
    },
  })

  if (!account) {
    throw new ApiError(404, 'Company Mail account not found')
  }
  if (!account.user.isActive) {
    throw new ApiError(403, 'Mailbox owner account is inactive')
  }
  if (account.employeeId) {
    if (!account.employee || account.employee.status !== 'ACTIVE') {
      throw new ApiError(403, 'Mailbox owner account is inactive')
    }
  } else if (account.user.role !== ROLES.SUPER_ADMIN) {
    throw new ApiError(403, 'Mailbox owner account is inactive')
  }
  if (account.status !== COMPANY_MAIL_STATUS.CONNECTED || !account.accessTokenEnc) {
    throw new ApiError(409, 'Mailbox is disconnected or requires re-authentication')
  }

  // Revalidate official domain policy before returning cached tokens or refreshing.
  revalidateMailboxDomainPolicy(account)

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
  actorUserId: string,
  options?: { trigger?: 'manual' | 'background' }
): Promise<{ syncedCount: number; skippedHistoricCount: number }> {
  requireCompanyMailEnabled()

  const account = await db.companyMailAccount.findUnique({
    where: { id: mailAccountId },
    select: {
      id: true,
      companyId: true,
      employeeId: true,
      mailboxEmail: true,
      connectedAt: true,
      status: true,
      company: { select: { code: true, isActive: true } },
    },
  })

  if (!account) {
    throw new ApiError(404, 'Company Mail account not found')
  }
  if (account.status !== COMPANY_MAIL_STATUS.CONNECTED) {
    throw new ApiError(409, 'Mailbox is disconnected or requires re-authentication')
  }

  // Revalidate official domain policy before acquiring a sync lock or calling Zoho.
  try {
    revalidateMailboxDomainPolicy(account)
  } catch (err) {
    await db.companyMailAccount
      .update({
        where: { id: account.id },
        data: {
          lastSyncStatus: COMPANY_MAIL_SYNC_STATUS.FAILED,
          lastSyncError: 'domain_policy_rejected',
        },
      })
      .catch(() => {})
    throw err
  }

  // Atomic per-mailbox lease prevents overlapping manual/background sync jobs.
  const lockToken = crypto.randomUUID()
  const now = new Date()
  const staleBefore = new Date(now.getTime() - COMPANY_MAIL_SYNC_LOCK_TTL_MS)
  const claimed = await db.companyMailAccount.updateMany({
    where: {
      id: account.id,
      status: COMPANY_MAIL_STATUS.CONNECTED,
      OR: [
        { syncLockToken: null },
        { syncLockedAt: null },
        { syncLockedAt: { lt: staleBefore } },
      ],
    },
    data: {
      syncLockToken: lockToken,
      syncLockedAt: now,
    },
  })
  if (claimed.count !== 1) {
    throw new ApiError(409, 'Mailbox sync is already in progress')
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

      const forwardMessages = messages.filter((msg) => {
        if (msg.messageDate.getTime() < account.connectedAt.getTime()) {
          skippedHistoricCount += 1
          return false
        }
        return true
      })

      if (forwardMessages.length === 0) continue

      const existingRows = await db.companyMailMessage.findMany({
        where: {
          mailAccountId: account.id,
          zohoMessageId: { in: forwardMessages.map((m) => m.zohoMessageId) },
        },
        select: { zohoMessageId: true },
      })
      const existingIds = new Set(existingRows.map((r) => r.zohoMessageId))

      const toCreate = forwardMessages.filter((m) => !existingIds.has(m.zohoMessageId))
      const toUpdate = forwardMessages.filter((m) => existingIds.has(m.zohoMessageId))

      if (toCreate.length > 0) {
        await db.companyMailMessage.createMany({
          data: toCreate.map((msg) => ({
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
            isRead: target.folder === COMPANY_MAIL_FOLDER.SENT ? true : msg.isRead,
            messageDate: msg.messageDate,
            syncStatus: COMPANY_MAIL_MESSAGE_SYNC_STATUS.SYNCED,
          })),
          skipDuplicates: true,
        })
      }

      if (toUpdate.length > 0) {
        await db.$transaction(
          toUpdate.map((msg) =>
            db.companyMailMessage.update({
              where: {
                mailAccountId_zohoMessageId: {
                  mailAccountId: account.id,
                  zohoMessageId: msg.zohoMessageId,
                },
              },
              data: {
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
          )
        )
      }

      syncedCount += forwardMessages.length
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
      trigger: options?.trigger ?? 'manual',
    })

    return { syncedCount, skippedHistoricCount }
  } catch (err) {
    const safeError =
      err instanceof ApiError && err.details?.domainPolicyBlocked
        ? 'domain_policy_rejected'
        : sanitizeProviderError(err)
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
  } finally {
    await db.companyMailAccount
      .updateMany({
        where: { id: account.id, syncLockToken: lockToken },
        data: { syncLockToken: null, syncLockedAt: null },
      })
      .catch(() => {})
  }
}
