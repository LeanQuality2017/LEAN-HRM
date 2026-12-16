import {
  requireAuth,
  handle,
  ApiError,
  getAdministeredCompanyIds,
} from '@/lib/api-auth'
import { HR_ROLES } from '@/lib/constants'
import { parsePaginationParams } from '@/lib/pagination'
import { validateBody } from '@/lib/validation'
import { assetCreateSchema, createAsset, listAssets } from '@/lib/assets'

// GET /api/assets - list company-scoped assets (HR_ROLES only)
export async function GET(req: Request) {
  return handle(async () => {
    const auth = await requireAuth(HR_ROLES)
    const administeredIds = await getAdministeredCompanyIds(auth)
    const url = new URL(req.url)
    const { page, pageSize, skip } = parsePaginationParams(url)

    const result = await listAssets({
      administeredIds,
      companyId: url.searchParams.get('companyId')?.trim() || null,
      status: url.searchParams.get('status')?.trim() || null,
      category: url.searchParams.get('category')?.trim() || null,
      employeeId: url.searchParams.get('employeeId')?.trim() || null,
      q: url.searchParams.get('q')?.trim() || null,
      page,
      pageSize,
      skip,
    })

    return Response.json({ ok: true, ...result })
  })
}

// POST /api/assets - register a new asset in an administered company (HR_ROLES only)
export async function POST(req: Request) {
  return handle(async () => {
    const auth = await requireAuth(HR_ROLES)
    const raw = await req.json().catch(() => {
      throw new ApiError(400, 'Invalid JSON body')
    })
    const body = validateBody(assetCreateSchema, raw)
    const administeredIds = await getAdministeredCompanyIds(auth)

    const asset = await createAsset(auth, administeredIds, body)

    return Response.json({ ok: true, data: asset }, { status: 201 })
  })
}
