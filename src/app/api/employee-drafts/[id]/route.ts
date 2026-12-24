import { Prisma } from '@prisma/client'
import { db } from '@/lib/db'
import { requireAuth, handle, ApiError } from '@/lib/api-auth'
import { logAudit } from '@/lib/audit'
import { AUDIT_ACTIONS, EMPLOYEE_DRAFT_STATUS, ROLES } from '@/lib/constants'
import { validateBody } from '@/lib/validation'
import {
  deleteMockObject,
  isMockStorageEnabled,
} from '@/lib/documents/mock-storage'
import {
  buildDisplayName,
  employeeDraftUpdateSchema,
  mergeDraftPayload,
  normalizeEmail,
  normalizeEmployeeCode,
  normalizeMobile,
} from '@/lib/employees/registration'

// GET /api/employee-drafts/[id] - SUPER_ADMIN only resume draft
export async function GET(
  _req: Request,
  context: { params: Promise<{ id: string }> }
) {
  return handle(async () => {
    await requireAuth([ROLES.SUPER_ADMIN])
    const { id } = await context.params
    if (!id) throw new ApiError(400, 'Draft id is required')

    const draft = await db.employeeRegistrationDraft.findUnique({
      where: { id },
      select: {
        id: true,
        status: true,
        currentStep: true,
        reservedCode: true,
        officialEmail: true,
        primaryMobile: true,
        displayName: true,
        payload: true,
        photoFileKey: true,
        photoMime: true,
        photoSize: true,
        version: true,
        convertedEmployeeId: true,
        submittedAt: true,
        createdAt: true,
        updatedAt: true,
        updatedBy: { select: { id: true, name: true } },
      },
    })
    if (!draft) throw new ApiError(404, 'Draft not found')

    return Response.json({
      ok: true,
      data: {
        ...draft,
        hasPhoto: Boolean(draft.photoFileKey),
        photoFileKey: undefined,
        submittedAt: draft.submittedAt ? draft.submittedAt.toISOString() : null,
        createdAt: draft.createdAt.toISOString(),
        updatedAt: draft.updatedAt.toISOString(),
      },
    })
  })
}

// PATCH /api/employee-drafts/[id] - SUPER_ADMIN only save/autosave with optimistic version guard
export async function PATCH(
  req: Request,
  context: { params: Promise<{ id: string }> }
) {
  return handle(async () => {
    const auth = await requireAuth([ROLES.SUPER_ADMIN])
    const { id } = await context.params
    if (!id) throw new ApiError(400, 'Draft id is required')

    const body = validateBody(employeeDraftUpdateSchema, await req.json())

    const existing = await db.employeeRegistrationDraft.findUnique({
      where: { id },
      select: {
        id: true,
        status: true,
        currentStep: true,
        payload: true,
        version: true,
        photoFileKey: true,
      },
    })
    if (!existing) throw new ApiError(404, 'Draft not found')
    if (existing.status !== EMPLOYEE_DRAFT_STATUS.DRAFT) {
      throw new ApiError(409, 'This draft has already been submitted and can no longer be edited')
    }
    if (body.expectedVersion !== existing.version) {
      throw new ApiError(
        409,
        'Draft was updated in another tab or session. Reload the latest version before saving.',
        { code: 'STALE_DRAFT', currentVersion: existing.version }
      )
    }

    const merged = mergeDraftPayload(existing.payload, body.data)
    const reservedCode = normalizeEmployeeCode(merged.employeeCode) || null
    const officialEmail = normalizeEmail(merged.officialEmail) || null
    const primaryMobile = normalizeMobile(merged.primaryMobile) || null
    const displayName = buildDisplayName(merged) || null
    const nextStep = body.currentStep ?? existing.currentStep

    const updated = await db.$transaction(async (tx) => {
      const res = await tx.employeeRegistrationDraft.updateMany({
        where: {
          id: existing.id,
          status: EMPLOYEE_DRAFT_STATUS.DRAFT,
          version: body.expectedVersion,
        },
        data: {
          currentStep: nextStep,
          reservedCode,
          officialEmail,
          primaryMobile,
          displayName,
          payload: merged as Prisma.InputJsonValue,
          version: { increment: 1 },
          updatedById: auth.userId,
        },
      })
      if (res.count === 0) {
        const latest = await tx.employeeRegistrationDraft.findUnique({
          where: { id: existing.id },
          select: { version: true, status: true },
        })
        throw new ApiError(
          409,
          latest?.status === EMPLOYEE_DRAFT_STATUS.CONVERTED
            ? 'This draft has already been submitted.'
            : 'Draft was updated in another tab or session. Reload the latest version before saving.',
          { code: 'STALE_DRAFT', currentVersion: latest?.version ?? existing.version }
        )
      }

      const row = await tx.employeeRegistrationDraft.findUnique({
        where: { id: existing.id },
        select: {
          id: true,
          status: true,
          currentStep: true,
          reservedCode: true,
          officialEmail: true,
          primaryMobile: true,
          displayName: true,
          payload: true,
          photoFileKey: true,
          photoMime: true,
          photoSize: true,
          version: true,
          updatedAt: true,
        },
      })

      await logAudit(tx, auth.userId, AUDIT_ACTIONS.EMPLOYEE_DRAFT_UPDATE, 'EmployeeRegistrationDraft', existing.id, {
        currentStep: nextStep,
        version: row?.version ?? existing.version + 1,
      })

      return row
    })

    if (!updated) throw new ApiError(404, 'Draft not found')

    return Response.json({
      ok: true,
      data: {
        ...updated,
        hasPhoto: Boolean(updated.photoFileKey),
        photoFileKey: undefined,
        updatedAt: updated.updatedAt.toISOString(),
      },
    })
  })
}

// DELETE /api/employee-drafts/[id]?expectedVersion=... - SUPER_ADMIN only discard an unsubmitted draft
export async function DELETE(
  req: Request,
  context: { params: Promise<{ id: string }> }
) {
  return handle(async () => {
    const auth = await requireAuth([ROLES.SUPER_ADMIN])
    const { id } = await context.params
    if (!id) throw new ApiError(400, 'Draft id is required')

    const url = new URL(req.url)
    const rawVersion = url.searchParams.get('expectedVersion')
    const expectedVersion = rawVersion ? Number.parseInt(rawVersion.trim(), 10) : Number.NaN
    if (!Number.isInteger(expectedVersion) || expectedVersion < 1) {
      throw new ApiError(400, 'expectedVersion query parameter is required')
    }

    const existing = await db.employeeRegistrationDraft.findUnique({
      where: { id },
      select: { id: true, status: true, version: true, photoFileKey: true },
    })
    if (!existing) throw new ApiError(404, 'Draft not found')
    if (existing.status !== EMPLOYEE_DRAFT_STATUS.DRAFT) {
      throw new ApiError(409, 'Converted drafts cannot be deleted')
    }
    if (existing.version !== expectedVersion) {
      throw new ApiError(
        409,
        'Draft was updated in another tab or session. Reload latest before discarding.',
        { code: 'STALE_DRAFT', currentVersion: existing.version }
      )
    }

    await db.$transaction(async (tx) => {
      const deleted = await tx.employeeRegistrationDraft.deleteMany({
        where: {
          id: existing.id,
          status: EMPLOYEE_DRAFT_STATUS.DRAFT,
          version: expectedVersion,
        },
      })
      if (deleted.count === 0) {
        throw new ApiError(409, 'Draft state changed concurrently', { code: 'STALE_DRAFT' })
      }
      await logAudit(tx, auth.userId, AUDIT_ACTIONS.EMPLOYEE_DRAFT_DELETE, 'EmployeeRegistrationDraft', existing.id, {})
    })

    if (existing.photoFileKey && isMockStorageEnabled()) {
      try {
        deleteMockObject(existing.photoFileKey)
      } catch {
        // Non-fatal cleanup error
      }
    }

    return Response.json({ ok: true })
  })
}
