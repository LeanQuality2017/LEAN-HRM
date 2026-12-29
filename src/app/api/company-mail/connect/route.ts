import { z } from 'zod'
import { db } from '@/lib/db'
import { ApiError, handle } from '@/lib/api-auth'
import { validateBody } from '@/lib/validation'
import { logAudit } from '@/lib/audit'
import { AUDIT_ACTIONS } from '@/lib/constants'
import {
  assertCompanyMailCompanyAuthorized,
  resolveCompanyMailActor,
} from '@/lib/company-mail/authz'
import { generateOAuthStateToken, hashOAuthState } from '@/lib/company-mail/crypto'
import { buildZohoAuthUrl, getZohoRegion } from '@/lib/company-mail/zoho'

const connectSchema = z.object({
  companyId: z.string().min(1, 'companyId is required'),
  disclosureAccepted: z.literal(true, {
    error: 'You must acknowledge the work-only & SUPER_ADMIN access disclosure before connecting',
  }),
})

const OAUTH_STATE_TTL_MS = 10 * 60 * 1000

export async function POST(req: Request) {
  return handle(async () => {
    const actor = await resolveCompanyMailActor()
    const raw = await req.json().catch(() => {
      throw new ApiError(400, 'Invalid JSON body')
    })
    const body = validateBody(connectSchema, raw)

    await assertCompanyMailCompanyAuthorized(actor, body.companyId)

    const region = getZohoRegion()
    const rawState = generateOAuthStateToken()
    const stateHash = hashOAuthState(rawState)
    // Validate OAuth client configuration BEFORE persisting an OAuth state row
    const authUrl = buildZohoAuthUrl(rawState, region)
    const now = new Date()
    const expiresAt = new Date(now.getTime() + OAUTH_STATE_TTL_MS)

    await db.companyMailOAuthState.create({
      data: {
        stateHash,
        userId: actor.auth.userId,
        employeeId: actor.employeeId,
        companyId: body.companyId,
        zohoRegion: region,
        disclosureAcceptedAt: now,
        expiresAt,
      },
    })

    await logAudit(
      db,
      actor.auth.userId,
      AUDIT_ACTIONS.COMPANY_MAIL_CONNECT_INITIATED,
      'CompanyMailAccount',
      null,
      {
        companyId: body.companyId,
        employeeId: actor.employeeId,
        mailboxOwnerType: actor.employeeId ? 'EMPLOYEE' : 'INDEPENDENT_SUPER_ADMIN',
        zohoRegion: region,
      }
    )

    return Response.json({ ok: true, data: { authUrl } })
  })
}
