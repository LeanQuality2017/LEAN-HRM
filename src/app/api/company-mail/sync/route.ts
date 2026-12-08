import { z } from 'zod'
import { db } from '@/lib/db'
import { ApiError, handle } from '@/lib/api-auth'
import { validateBody } from '@/lib/validation'
import { requireActiveEmployeeId, requireCompanyMailActor } from '@/lib/company-mail/authz'
import { syncCompanyMailAccount } from '@/lib/company-mail/sync'

const syncSchema = z.object({
  mailAccountId: z.string().min(1, 'mailAccountId is required'),
})

export async function POST(req: Request) {
  return handle(async () => {
    const auth = await requireCompanyMailActor()
    const employeeId = await requireActiveEmployeeId(auth)
    const raw = await req.json().catch(() => {
      throw new ApiError(400, 'Invalid JSON body')
    })
    const body = validateBody(syncSchema, raw)

    const account = await db.companyMailAccount.findUnique({
      where: { id: body.mailAccountId },
      select: { id: true, employeeId: true },
    })

    if (!account) {
      throw new ApiError(404, 'Company Mail account not found')
    }
    if (account.employeeId !== employeeId) {
      throw new ApiError(403, 'Forbidden: you can only sync your own connected mailbox')
    }

    const result = await syncCompanyMailAccount(account.id, auth.userId)
    return Response.json({ ok: true, data: result })
  })
}
