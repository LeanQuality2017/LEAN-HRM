import {
  requireAuth,
  handle,
  ApiError,
  getAdministeredCompanyIds,
} from '@/lib/api-auth'
import { HR_ROLES } from '@/lib/constants'
import { validateBody } from '@/lib/validation'
import { assetReturnSchema, returnAsset } from '@/lib/assets'

// POST /api/assets/[id]/return - atomically close an ACTIVE assignment as RETURNED or LOST
export async function POST(req: Request, context: { params: Promise<{ id: string }> }) {
  return handle(async () => {
    const auth = await requireAuth(HR_ROLES)
    const administeredIds = await getAdministeredCompanyIds(auth)
    const { id } = await context.params
    const raw = await req.json().catch(() => {
      throw new ApiError(400, 'Invalid JSON body')
    })
    const body = validateBody(assetReturnSchema, raw)

    const updatedAssignment = await returnAsset(auth, administeredIds, id, body)

    return Response.json({ ok: true, data: updatedAssignment })
  })
}
