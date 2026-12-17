import {
  requireAuth,
  handle,
  ApiError,
  getAdministeredCompanyIds,
} from '@/lib/api-auth'
import { HR_ROLES } from '@/lib/constants'
import { validateBody } from '@/lib/validation'
import { trainingUpdateSchema, updateTrainingRecord } from '@/lib/training'

// PATCH /api/training/[id] - update, complete, or waive an active training record (HR_ROLES only)
export async function PATCH(req: Request, context: { params: Promise<{ id: string }> }) {
  return handle(async () => {
    const auth = await requireAuth(HR_ROLES)
    const administeredIds = await getAdministeredCompanyIds(auth)
    const { id } = await context.params
    const raw = await req.json().catch(() => {
      throw new ApiError(400, 'Invalid JSON body')
    })
    const body = validateBody(trainingUpdateSchema, raw)

    const data = await updateTrainingRecord(auth, administeredIds, id, body)

    return Response.json({ ok: true, data })
  })
}
