import { z } from 'zod'
import { db } from '@/lib/db'
import { ApiError, handle } from '@/lib/api-auth'
import { validateBody } from '@/lib/validation'
import { logAudit } from '@/lib/audit'
import { AUDIT_ACTIONS, COMPANY_MAIL_STATUS } from '@/lib/constants'
import { isMailboxOwnedByActor, resolveCompanyMailActor } from '@/lib/company-mail/authz'
import { decryptMailToken } from '@/lib/company-mail/crypto'
import { revokeZohoToken, type ZohoRegion } from '@/lib/company-mail/zoho'

const disconnectSchema = z.object({
  mailAccountId: z.string().min(1, 'mailAccountId is required'),
})

export async function POST(req: Request) {
  return handle(async () => {
    const actor = await resolveCompanyMailActor()
    const raw = await req.json().catch(() => {
      throw new ApiError(400, 'Invalid JSON body')
    })
    const body = validateBody(disconnectSchema, raw)

    const account = await db.companyMailAccount.findUnique({
      where: { id: body.mailAccountId },
      select: {
        id: true,
        companyId: true,
        userId: true,
        employeeId: true,
        zohoRegion: true,
        accessTokenEnc: true,
        refreshTokenEnc: true,
      },
    })

    if (!account) {
      throw new ApiError(404, 'Company Mail account not found')
    }
    if (!isMailboxOwnedByActor(actor, account)) {
      throw new ApiError(403, 'Forbidden: you can only disconnect your own mailbox')
    }

    const region = account.zohoRegion as ZohoRegion
    const tokenToRevoke = account.refreshTokenEnc
      ? decryptMailToken(account.refreshTokenEnc)
      : account.accessTokenEnc
        ? decryptMailToken(account.accessTokenEnc)
        : null

    if (tokenToRevoke) {
      await revokeZohoToken(tokenToRevoke, region)
    }

    await db.companyMailAccount.update({
      where: { id: account.id },
      data: {
        status: COMPANY_MAIL_STATUS.DISCONNECTED,
        accessTokenEnc: null,
        refreshTokenEnc: null,
        tokenExpiresAt: null,
        syncLockToken: null,
        syncLockedAt: null,
        disconnectedAt: new Date(),
        lastSyncError: null,
      },
    })

    await logAudit(db, actor.auth.userId, AUDIT_ACTIONS.COMPANY_MAIL_DISCONNECTED, 'CompanyMailAccount', account.id, {
      companyId: account.companyId,
      employeeId: actor.employeeId,
    })

    return Response.json({ ok: true, data: { disconnected: true } })
  })
}
