import {
  requireAuth,
  handle,
  ApiError,
  getAdministeredCompanyIds,
} from '@/lib/api-auth'
import { HR_ROLES } from '@/lib/constants'
import { parsePaginationParams } from '@/lib/pagination'
import { validateBody } from '@/lib/validation'
import {
  createTrainingRecord,
  listTrainingRecords,
  trainingCreateSchema,
} from '@/lib/training'

// GET /api/training - list company-scoped employee training records (HR_ROLES only)
export async function GET(req: Request) {
  return handle(async () => {
    const auth = await requireAuth(HR_ROLES)
    const administeredIds = await getAdministeredCompanyIds(auth)
    const url = new URL(req.url)
    const { page, pageSize, skip } = parsePaginationParams(url)

    const result = await listTrainingRecords({
      administeredIds,
      companyId: url.searchParams.get('companyId')?.trim() || null,
      status: url.searchParams.get('status')?.trim() || null,
      category: url.searchParams.get('category')?.trim() || null,
      mandatory: url.searchParams.get('mandatory')?.trim() || null,
      complianceState: url.searchParams.get('complianceState')?.trim() || null,
      employeeId: url.searchParams.get('employeeId')?.trim() || null,
      q: url.searchParams.get('q')?.trim() || null,
      page,
      pageSize,
      skip,
    })

    return Response.json({ ok: true, ...result })
  })
}

// POST /api/training - assign or record training for an active same-company employee (HR_ROLES only)
export async function POST(req: Request) {
  return handle(async () => {
    const auth = await requireAuth(HR_ROLES)
    const raw = await req.json().catch(() => {
      throw new ApiError(400, 'Invalid JSON body')
    })
    const body = validateBody(trainingCreateSchema, raw)
    const administeredIds = await getAdministeredCompanyIds(auth)

    const data = await createTrainingRecord(auth, administeredIds, body)

    return Response.json({ ok: true, data }, { status: 201 })
  })
}
