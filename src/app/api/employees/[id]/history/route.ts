import { db } from '@/lib/db'
import {
  requireAuth,
  handle,
  ApiError,
  getAdministeredCompanyIds,
} from '@/lib/api-auth'
import { HR_ROLES, ROLES } from '@/lib/constants'
import { canAdminFullyScopeEmployee } from '@/lib/employees/profile-policy'

const ALLOWED_HISTORY_ENTITIES = [
  'Employee',
  'EmployeeProfileChangeRequest',
  'EmployeeActivationRequest',
]

// GET /api/employees/[id]/history - authorized access only (HR_ROLES within scope)
// Returns sanitized audit metadata without raw sensitive personal values or salary figures.
export async function GET(
  _req: Request,
  context: { params: Promise<{ id: string }> }
) {
  return handle(async () => {
    const auth = await requireAuth(HR_ROLES)
    const { id } = await context.params

    const employee = await db.employee.findUnique({
      where: { id },
      select: {
        id: true,
        assignments: { where: { isActive: true }, select: { companyId: true } },
        profileChangeRequests: { select: { id: true } },
        activationRequests: { select: { id: true } },
      },
    })
    if (!employee) throw new ApiError(404, 'Employee not found')

    let canReadCorrectionReasons = auth.role === ROLES.SUPER_ADMIN
    if (auth.role !== ROLES.SUPER_ADMIN) {
      const administeredIds = await getAdministeredCompanyIds(auth)
      const empCompanyIds = employee.assignments.map((a) => a.companyId)
      const inScope =
        administeredIds !== null && empCompanyIds.some((cid) => administeredIds.includes(cid))
      if (!inScope) {
        throw new ApiError(403, 'Forbidden: employee outside administered companies')
      }
      canReadCorrectionReasons = canAdminFullyScopeEmployee(administeredIds, empCompanyIds)
    }

    const changeRequestIds = employee.profileChangeRequests.map((r) => r.id)
    const activationIds = employee.activationRequests.map((r) => r.id)

    const logs = await db.auditLog.findMany({
      where: {
        OR: [
          { entity: 'Employee', entityId: employee.id },
          ...(changeRequestIds.length > 0
            ? [{ entity: 'EmployeeProfileChangeRequest', entityId: { in: changeRequestIds } }]
            : []),
          ...(activationIds.length > 0
            ? [{ entity: 'EmployeeActivationRequest', entityId: { in: activationIds } }]
            : []),
        ],
        entity: { in: ALLOWED_HISTORY_ENTITIES },
        action: { not: 'EMPLOYEE_SALARY_UPDATE' },
      },
      orderBy: { createdAt: 'desc' },
      take: 50,
      select: {
        id: true,
        action: true,
        entity: true,
        meta: true,
        createdAt: true,
        user: { select: { name: true, role: true } },
      },
    })

    // Strictly sanitize meta to expose only safe structural fields (no raw personal values)
    const sanitized = logs.map((log) => {
      let safeMeta: Record<string, unknown> = {}
      if (log.meta) {
        try {
          const parsed = JSON.parse(log.meta) as Record<string, unknown>
          if (typeof parsed.section === 'string') safeMeta.section = parsed.section
          if (typeof parsed.source === 'string') safeMeta.source = parsed.source
          if (Array.isArray(parsed.changedFields)) {
            safeMeta.changedFields = parsed.changedFields.filter((f): f is string => typeof f === 'string')
          }
          if (typeof parsed.status === 'string') safeMeta.status = parsed.status
        } catch {
          safeMeta = {}
        }
      }
      return {
        id: log.id,
        action: log.action,
        entity: log.entity,
        createdAt: log.createdAt.toISOString(),
        actorName: log.user?.name ?? 'System',
        actorRole: log.user?.role ?? null,
        meta: safeMeta,
      }
    })

    const corrections = canReadCorrectionReasons
      ? await db.employeeProfileCorrection.findMany({
          where: { employeeId: employee.id },
          orderBy: { createdAt: 'desc' },
          take: 50,
          select: {
            id: true,
            section: true,
            changedFields: true,
            reason: true,
            createdAt: true,
            actor: { select: { name: true, role: true } },
          },
        })
      : []

    return Response.json({
      ok: true,
      data: sanitized,
      corrections: corrections.map((c) => ({
        id: c.id,
        section: c.section,
        changedFields: c.changedFields,
        reason: c.reason,
        createdAt: c.createdAt.toISOString(),
        actorName: c.actor.name,
        actorRole: c.actor.role,
      })),
    })
  })
}
