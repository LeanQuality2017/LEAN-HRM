import { db } from '@/lib/db'
import {
  requireAuth,
  handle,
  getAdministeredCompanyIds,
} from '@/lib/api-auth'
import { ROLES } from '@/lib/constants'
import { parseDiscretePaginationParams } from '@/lib/pagination'
import type { Prisma } from '@prisma/client'

/**
 * GET /api/documents/expiring?days=30&includeExpired=false&page=1&pageSize=25
 * Returns documents approaching expiration (or already expired) within a specified window.
 * Strictly tenant-scoped based on the authenticated user's role and assignments.
 */
export async function GET(req: Request) {
  return handle(async () => {
    const auth = await requireAuth()
    const url = new URL(req.url)
    const { page, pageSize, skip } = parseDiscretePaginationParams(url)
    const rawDays = parseInt(url.searchParams.get('days') || '30', 10)
    const days = Math.min(365, Math.max(1, isNaN(rawDays) ? 30 : rawDays))
    const includeExpired = url.searchParams.get('includeExpired') === 'true'

    const now = new Date()
    const horizon = new Date(now.getTime() + days * 24 * 60 * 60 * 1000)

    const expiryFilter: Prisma.DateTimeFilter = includeExpired
      ? { lte: horizon }
      : { gte: now, lte: horizon }

    const where: Prisma.DocumentWhereInput = {
      expiryDate: expiryFilter,
      deletedAt: null,
    }

    if (auth.role === ROLES.SUPER_ADMIN) {
      // Global visibility: no additional tenant filter
    } else if (auth.role === ROLES.COMPANY_ADMIN || auth.role === ROLES.HR) {
      const administeredIds = await getAdministeredCompanyIds(auth)
      if (!administeredIds || administeredIds.length === 0) {
        if (!auth.employeeId) {
          return Response.json({ ok: true, data: [], count: 0, total: 0, page, pageSize, windowDays: days })
        }
        where.ownerType = 'EMPLOYEE'
        where.ownerId = auth.employeeId
      } else {
        // Collect all employees actively assigned to administered companies plus self
        const scopedEmployeeIds = (
          await db.employeeCompanyAssignment.findMany({
            where: { companyId: { in: administeredIds }, isActive: true },
            select: { employeeId: true },
          })
        ).map((a) => a.employeeId)
        const employeeIds = auth.employeeId
          ? Array.from(new Set([...scopedEmployeeIds, auth.employeeId]))
          : scopedEmployeeIds

        where.OR = [
          { ownerType: 'COMPANY', ownerId: { in: administeredIds } },
          { ownerType: 'EMPLOYEE', ownerId: { in: employeeIds } },
        ]
      }
    } else if (auth.role === ROLES.EMPLOYEE) {
      if (!auth.employeeId) {
        return Response.json({ ok: true, data: [], count: 0, total: 0, page, pageSize, windowDays: days })
      }
      where.ownerType = 'EMPLOYEE'
      where.ownerId = auth.employeeId
    } else {
      return Response.json({ ok: true, data: [], count: 0, total: 0, page, pageSize, windowDays: days })
    }

    const [total, documents] = await Promise.all([
      db.document.count({ where }),
      db.document.findMany({
        where,
        orderBy: [{ expiryDate: 'asc' }, { id: 'asc' }],
        skip,
        take: pageSize,
        include: {
          uploader: {
            select: {
              id: true,
              name: true,
              email: true,
              role: true,
            },
          },
        },
      }),
    ])

    return Response.json({
      ok: true,
      data: documents,
      count: documents.length,
      total,
      page,
      pageSize,
      windowDays: days,
    })
  })
}
