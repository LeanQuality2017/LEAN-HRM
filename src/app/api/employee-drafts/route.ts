import { Prisma } from '@prisma/client'
import { db } from '@/lib/db'
import { requireAuth, handle } from '@/lib/api-auth'
import { logAudit } from '@/lib/audit'
import { AUDIT_ACTIONS, EMPLOYEE_DRAFT_STATUS, ROLES } from '@/lib/constants'
import { validateBody } from '@/lib/validation'
import {
  buildDisplayName,
  employeeDraftCreateSchema,
  normalizeEmail,
  normalizeEmployeeCode,
  normalizeMobile,
} from '@/lib/employees/registration'

// GET /api/employee-drafts - SUPER_ADMIN only list of open registration drafts
export async function GET() {
  return handle(async () => {
    await requireAuth([ROLES.SUPER_ADMIN])

    const drafts = await db.employeeRegistrationDraft.findMany({
      where: { status: EMPLOYEE_DRAFT_STATUS.DRAFT },
      orderBy: { updatedAt: 'desc' },
      take: 50,
      select: {
        id: true,
        status: true,
        currentStep: true,
        reservedCode: true,
        officialEmail: true,
        primaryMobile: true,
        displayName: true,
        version: true,
        updatedAt: true,
        createdAt: true,
        updatedBy: { select: { id: true, name: true } },
      },
    })

    return Response.json({
      ok: true,
      data: drafts.map((d) => ({
        ...d,
        createdAt: d.createdAt.toISOString(),
        updatedAt: d.updatedAt.toISOString(),
      })),
    })
  })
}

// POST /api/employee-drafts - SUPER_ADMIN only create a new draft (never creates User/Employee/Invite)
export async function POST(req: Request) {
  return handle(async () => {
    const auth = await requireAuth([ROLES.SUPER_ADMIN])
    const raw = await req.json().catch(() => ({}))
    const body = validateBody(employeeDraftCreateSchema, raw)
    const data = body.data ?? {}

    const reservedCode = normalizeEmployeeCode(data.employeeCode) || null
    const officialEmail = normalizeEmail(data.officialEmail) || null
    const primaryMobile = normalizeMobile(data.primaryMobile) || null
    const displayName = buildDisplayName(data) || null

    const draft = await db.$transaction(async (tx) => {
      const created = await tx.employeeRegistrationDraft.create({
        data: {
          status: EMPLOYEE_DRAFT_STATUS.DRAFT,
          currentStep: body.currentStep ?? 1,
          reservedCode,
          officialEmail,
          primaryMobile,
          displayName,
          payload: data as Prisma.InputJsonValue,
          version: 1,
          createdById: auth.userId,
          updatedById: auth.userId,
        },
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
          createdAt: true,
          updatedAt: true,
        },
      })

      await logAudit(tx, auth.userId, AUDIT_ACTIONS.EMPLOYEE_DRAFT_CREATE, 'EmployeeRegistrationDraft', created.id, {
        currentStep: created.currentStep,
        hasCode: Boolean(reservedCode),
      })

      return created
    })

    return Response.json(
      {
        ok: true,
        data: {
          ...draft,
          hasPhoto: Boolean(draft.photoFileKey),
          photoFileKey: undefined,
          createdAt: draft.createdAt.toISOString(),
          updatedAt: draft.updatedAt.toISOString(),
        },
      },
      { status: 201 }
    )
  })
}
