import { Prisma } from '@prisma/client'
import { EXCLUDE_OWNER_EMPLOYEE_WHERE } from '@/lib/employees/owner-eligibility'
import { db } from '@/lib/db'
import {
  requireAuth,
  handle,
  getAdministeredCompanyIds,
  assertCompanyInScope,
} from '@/lib/api-auth'
import { HR_ROLES } from '@/lib/constants'

// GET /api/employees/managers?companyId=&q=&excludeEmployeeId=
// Scoped, searchable server-side reporting manager lookup independent of the directory page.
export async function GET(req: Request) {
  return handle(async () => {
    const auth = await requireAuth(HR_ROLES)
    const url = new URL(req.url)
    const companyId = url.searchParams.get('companyId')?.trim() || undefined
    const q = (url.searchParams.get('q') ?? '').trim()
    const excludeEmployeeId = url.searchParams.get('excludeEmployeeId')?.trim() || undefined

    const administeredIds = await getAdministeredCompanyIds(auth)
    if (administeredIds !== null && administeredIds.length === 0) {
      return Response.json(
        { ok: true, data: [] },
        { headers: { 'Cache-Control': 'private, no-store' } }
      )
    }

    if (companyId) {
      assertCompanyInScope(companyId, administeredIds)
    }

    const assignmentScope: Prisma.EmployeeCompanyAssignmentWhereInput = {
      isActive: true,
      ...(companyId
        ? { companyId }
        : administeredIds !== null
          ? { companyId: { in: administeredIds } }
          : {}),
    }

    const candidates = await db.employee.findMany({
      where: {
        status: 'ACTIVE',
        ...EXCLUDE_OWNER_EMPLOYEE_WHERE,
        ...(excludeEmployeeId ? { id: { not: excludeEmployeeId } } : {}),
        assignments: { some: assignmentScope },
        ...(q
          ? {
              OR: [
                { employeeCode: { contains: q, mode: 'insensitive' } },
                { designation: { contains: q, mode: 'insensitive' } },
                { user: { name: { contains: q, mode: 'insensitive' } } },
                {
                  assignments: {
                    some: {
                      ...assignmentScope,
                      OR: [
                        { designation: { contains: q, mode: 'insensitive' } },
                        { designationMaster: { name: { contains: q, mode: 'insensitive' } } },
                      ],
                    },
                  },
                },
              ],
            }
          : {}),
      },
      take: 30,
      orderBy: [{ user: { name: 'asc' } }, { id: 'asc' }],
      select: {
        id: true,
        employeeCode: true,
        designation: true,
        user: { select: { name: true } },
        assignments: {
          where: assignmentScope,
          orderBy: [{ isPrimary: 'desc' }, { createdAt: 'asc' }],
          select: {
            designation: true,
            designationMaster: { select: { name: true } },
            company: { select: { code: true } },
          },
        },
      },
    })

    return Response.json(
      {
        ok: true,
        data: candidates.map((c) => ({
          id: c.id,
          employeeCode: c.employeeCode,
          name: c.user.name,
          designation:
            c.assignments[0]?.designationMaster?.name ??
            c.assignments[0]?.designation ??
            c.designation,
          companyCodes: c.assignments.map((a) => a.company.code),
        })),
      },
      { headers: { 'Cache-Control': 'private, no-store' } }
    )
  })
}
