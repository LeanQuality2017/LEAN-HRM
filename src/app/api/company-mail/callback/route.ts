import { NextResponse } from 'next/server'
import { db } from '@/lib/db'
import { ApiError, handle } from '@/lib/api-auth'
import { logAudit } from '@/lib/audit'
import { AUDIT_ACTIONS, COMPANY_MAIL_STATUS, COMPANY_MAIL_SYNC_STATUS } from '@/lib/constants'
import {
  assertCompanyMailCompanyAuthorized,
  resolveCompanyMailActor,
} from '@/lib/company-mail/authz'
import { assertMailboxEmailDomainAllowed } from '@/lib/company-mail/domain-policy'
import { encryptMailToken, hashOAuthState } from '@/lib/company-mail/crypto'
import {
  exchangeZohoCode,
  fetchZohoAccountProfile,
  type ZohoRegion,
} from '@/lib/company-mail/zoho'

export async function GET(req: Request) {
  return handle(async () => {
    const actor = await resolveCompanyMailActor()
    const auth = actor.auth

    const url = new URL(req.url)
    const oauthError = url.searchParams.get('error')
    if (oauthError) {
      return NextResponse.redirect(new URL('/company-mail?error=oauth_denied', process.env.NEXTAUTH_URL || req.url))
    }

    const code = url.searchParams.get('code')?.trim()
    const rawState = url.searchParams.get('state')?.trim()
    if (!code || !rawState) {
      throw new ApiError(400, 'Missing OAuth code or state')
    }

    const stateHash = hashOAuthState(rawState)
    const now = new Date()

    const oauthState = await db.$transaction(async (tx) => {
      const record = await tx.companyMailOAuthState.findUnique({
        where: { stateHash },
      })

      if (
        !record ||
        record.consumedAt !== null ||
        record.expiresAt.getTime() <= now.getTime() ||
        record.userId !== auth.userId ||
        record.employeeId !== actor.employeeId
      ) {
        throw new ApiError(400, 'Invalid or expired OAuth state')
      }

      const updated = await tx.companyMailOAuthState.updateMany({
        where: {
          id: record.id,
          consumedAt: null,
        },
        data: {
          consumedAt: now,
        },
      })

      if (updated.count !== 1) {
        throw new ApiError(400, 'OAuth state has already been consumed')
      }

      return record
    })

    await assertCompanyMailCompanyAuthorized(actor, oauthState.companyId)

    const region = oauthState.zohoRegion as ZohoRegion
    const tokens = await exchangeZohoCode(code, region)
    const profile = await fetchZohoAccountProfile(tokens.accessToken, region)

    const targetCompany = await db.company.findUnique({
      where: { id: oauthState.companyId },
      select: { code: true, isActive: true },
    })
    if (!targetCompany || !targetCompany.isActive) {
      throw new ApiError(403, 'Forbidden: company is not active or out of scope')
    }

    // Enforce company-specific approved official mail domains BEFORE persisting tokens.
    assertMailboxEmailDomainAllowed(profile.mailboxEmail, targetCompany.code)

    // Prevent shared Zoho mailboxes across different mailbox owners. The same
    // owner may keep the same mailbox connected for multiple scoped companies.
    const connectedSameMailbox = await db.companyMailAccount.findMany({
      where: {
        zohoAccountId: profile.zohoAccountId,
        status: COMPANY_MAIL_STATUS.CONNECTED,
      },
      select: { id: true, userId: true, employeeId: true },
    })
    const hasOwnerConflict = connectedSameMailbox.some((account) => {
      if (actor.employeeId) {
        return account.employeeId !== actor.employeeId
      }
      return !(account.employeeId === null && account.userId === auth.userId)
    })
    if (hasOwnerConflict) {
      throw new ApiError(409, 'This Zoho mailbox is already connected by another employee')
    }

    const accessTokenEnc = encryptMailToken(tokens.accessToken)
    const refreshTokenEnc = tokens.refreshToken ? encryptMailToken(tokens.refreshToken) : null
    const tokenExpiresAt = new Date(Date.now() + tokens.expiresInSec * 1000)

    const existing = actor.employeeId
      ? await db.companyMailAccount.findUnique({
          where: {
            employeeId_companyId: {
              employeeId: actor.employeeId,
              companyId: oauthState.companyId,
            },
          },
          select: { id: true, refreshTokenEnc: true },
        })
      : await db.companyMailAccount.findUnique({
          where: {
            userId_companyId: {
              userId: auth.userId,
              companyId: oauthState.companyId,
            },
          },
          select: { id: true, refreshTokenEnc: true },
        })

    const accountUpsertArgs = {
      create: {
        companyId: oauthState.companyId,
        employeeId: actor.employeeId,
        userId: auth.userId,
        zohoAccountId: profile.zohoAccountId,
        zohoRegion: region,
        mailboxEmail: profile.mailboxEmail,
        status: COMPANY_MAIL_STATUS.CONNECTED,
        accessTokenEnc,
        refreshTokenEnc,
        tokenExpiresAt,
        scopes: tokens.scope,
        disclosureAcceptedAt: oauthState.disclosureAcceptedAt,
        connectedAt: now,
        lastSyncStatus: COMPANY_MAIL_SYNC_STATUS.IDLE,
      },
      update: {
        userId: auth.userId,
        zohoAccountId: profile.zohoAccountId,
        zohoRegion: region,
        mailboxEmail: profile.mailboxEmail,
        status: COMPANY_MAIL_STATUS.CONNECTED,
        accessTokenEnc,
        refreshTokenEnc: refreshTokenEnc ?? existing?.refreshTokenEnc ?? null,
        tokenExpiresAt,
        scopes: tokens.scope,
        disclosureAcceptedAt: oauthState.disclosureAcceptedAt,
        connectedAt: now,
        disconnectedAt: null,
        lastSyncError: null,
      },
      select: {
        id: true,
        companyId: true,
      },
    }

    const account = actor.employeeId
      ? await db.companyMailAccount.upsert({
          where: {
            employeeId_companyId: {
              employeeId: actor.employeeId,
              companyId: oauthState.companyId,
            },
          },
          ...accountUpsertArgs,
        })
      : await db.companyMailAccount.upsert({
          where: {
            userId_companyId: {
              userId: auth.userId,
              companyId: oauthState.companyId,
            },
          },
          ...accountUpsertArgs,
        })

    await logAudit(db, auth.userId, AUDIT_ACTIONS.COMPANY_MAIL_CONNECTED, 'CompanyMailAccount', account.id, {
      companyId: account.companyId,
      employeeId: actor.employeeId,
      mailboxOwnerType: actor.employeeId ? 'EMPLOYEE' : 'INDEPENDENT_SUPER_ADMIN',
      zohoRegion: region,
    })

    return NextResponse.redirect(new URL('/company-mail?connected=1', process.env.NEXTAUTH_URL || req.url))
  })
}
