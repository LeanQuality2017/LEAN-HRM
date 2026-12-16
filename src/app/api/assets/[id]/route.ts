import {
  requireAuth,
  handle,
  ApiError,
  getAdministeredCompanyIds,
} from '@/lib/api-auth'
import { HR_ROLES } from '@/lib/constants'
import { validateBody } from '@/lib/validation'
import { assetUpdateSchema, getAssetDetail, updateAsset } from '@/lib/assets'

// GET /api/assets/[id] - asset detail + full assignment history (HR_ROLES only)
export async function GET(_req: Request, context: { params: Promise<{ id: string }> }) {
  return handle(async () => {
    const auth = await requireAuth(HR_ROLES)
    const administeredIds = await getAdministeredCompanyIds(auth)
    const { id } = await context.params

    const asset = await getAssetDetail(administeredIds, id)

    return Response.json({ ok: true, data: asset })
  })
}

// PATCH /api/assets/[id] - update asset metadata, condition, or non-custody status (HR_ROLES only)
export async function PATCH(req: Request, context: { params: Promise<{ id: string }> }) {
  return handle(async () => {
    const auth = await requireAuth(HR_ROLES)
    const administeredIds = await getAdministeredCompanyIds(auth)
    const { id } = await context.params
    const raw = await req.json().catch(() => {
      throw new ApiError(400, 'Invalid JSON body')
    })
    const body = validateBody(assetUpdateSchema, raw)

    const updated = await updateAsset(auth, administeredIds, id, body)

    return Response.json({ ok: true, data: updated })
  })
}
