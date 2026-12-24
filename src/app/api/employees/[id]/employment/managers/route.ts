import { db } from '@/lib/db'
import {
  requireAuth,
  handle,
  ApiError,
  getAdministeredCompanyIds,
  assertCompanyInScope,
} from '@/lib/api-auth'
import { HR_ROLES } from '@/lib/constants'

// GET /api/employees/[id]/employment/managers?companyId=&q=
// Company-scoped searchable employee dropdown for single reporting manager selection.
// Never grants administrative permissions or introduces a Manager login role.
export async function GET(
  req: Request,
  context: { params: Promise<{ id: string }> }
) {
  return handle(async () => {
    const auth = await requireAuth(HR_ROLES)
    const { id } = await context.params
    const url = new URL(req.url)
    const companyId = url.searchParams.get('companyId')
    const q = (url.searchParams.get('q') ?? '').trim()

    if (!companyId) throw new ApiError(400, 'companyId is required')
    const administeredIds = await getAdministeredCompanyIds(auth)
    assertCompanyInScope(companyId, administeredIds)

    const candidates = await db.employeeCompanyAssignment.findMany({
      where: {
        companyId,
        isActive: true,
        employeeId: { not: id },
        employee: {
          status: 'ACTIVE',
          ...(q
            ? {
                OR: [
                  { employeeCode: { contains: q, mode: 'insensitive' } },
                  { designation: { contains: q, mode: 'insensitive' } },
                  { user: { name: { contains: q, mode: 'insensitive' } } },
                ],
              }
            : {}),
        },
      },
      take: 30,
      orderBy: { employee: { user: { name: 'asc' } } },
      select: {
        designation: true,
        employee: {
          select: {
            id: true,
            employeeCode: true,
            designation: true,
            user: { select: { name: true } },
          },
        },
      },
    })

    return Response.json({
      ok: true,
      data: candidates.map((c) => ({
        id: c.employee.id,
        employeeCode: c.employee.employeeCode,
        name: c.employee.user.name,
        designation: c.designation ?? c.employee.designation,
      })),
    })
  })
}
