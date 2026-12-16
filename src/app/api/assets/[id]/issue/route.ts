import {
  requireAuth,
  handle,
  ApiError,
  getAdministeredCompanyIds,
} from '@/lib/api-auth'
import { HR_ROLES } from '@/lib/constants'
import { validateBody } from '@/lib/validation'
import { assetIssueSchema, issueAsset } from '@/lib/assets'

// POST /api/assets/[id]/issue - atomically issue an AVAILABLE asset to an active same-company employee
export async function POST(req: Request, context: { params: Promise<{ id: string }> }) {
  return handle(async () => {
    const auth = await requireAuth(HR_ROLES)
    const administeredIds = await getAdministeredCompanyIds(auth)
    const { id } = await context.params
    const raw = await req.json().catch(() => {
      throw new ApiError(400, 'Invalid JSON body')
    })
    const body = validateBody(assetIssueSchema, raw)

    const result = await issueAsset(auth, administeredIds, id, body)

    return Response.json({ ok: true, data: result }, { status: 201 })
  })
}
