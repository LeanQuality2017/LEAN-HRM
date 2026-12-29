import { Prisma } from '@prisma/client'
import { db } from '@/lib/db'
import { requireAuth, handle, getScopedCompanyIds, ApiError } from '@/lib/api-auth'
import { HR_ROLES, ROLES, AUDIT_OUTCOMES } from '@/lib/constants'
import { parsePaginationParams } from '@/lib/pagination'
import {
  canReadEmployeeSalary,
  HIDDEN_SALARY_AUDIT_ENTITIES,
  isHiddenSalaryAuditAction,
} from '@/lib/shared/salary-visibility'
import { redactAuditMetaForReader } from '@/lib/audit'
import { parseAuditDateBoundary } from '@/lib/shared/audit-outcome'
import { DEFAULT_TIMEZONE } from '@/lib/shared/timezone'

// GET /api/audit - list audit log events (HR_ROLES only: SUPER_ADMIN, COMPANY_ADMIN, HR)
export async function GET(req: Request) {
  return handle(async () => {
    const auth = await requireAuth(HR_ROLES)
    const url = new URL(req.url)
    const userId = url.searchParams.get('userId')
    const action = url.searchParams.get('action')
    const companyIdParam = url.searchParams.get('companyId')?.trim() || ''
    const outcomeParam = url.searchParams.get('outcome')?.trim().toUpperCase() || ''
    const archiveParam = url.searchParams.get('archive')?.trim().toLowerCase() || 'active'
    const fromParam = url.searchParams.get('from')?.trim() || ''
    const toParam = url.searchParams.get('to')?.trim() || ''

    const andConditions: Prisma.AuditLogWhereInput[] = []

    const scopedIds = await getScopedCompanyIds(auth)
    const isScopedAdmin = auth.role === ROLES.COMPANY_ADMIN || auth.role === ROLES.HR

    if (isScopedAdmin) {
      if (scopedIds && scopedIds.length > 0) {
        // Legacy rows (companyId=null) have no proven company attribution.
        // Do NOT infer visibility from shared/inactive assignments or current user scopes;
        // scoped admins only retain visibility into their own actor rows.
        andConditions.push({
          OR: [
            { companyId: { in: scopedIds } },
            { AND: [{ companyId: null }, { userId: auth.userId }] },
          ],
        })
      } else {
        andConditions.push({
          AND: [{ companyId: null }, { userId: auth.userId }],
        })
      }
    }

    let filterTimeZone = 'UTC'
    if (companyIdParam && companyIdParam !== 'all') {
      if (companyIdParam === 'legacy') {
        andConditions.push({ companyId: null })
      } else {
        if (isScopedAdmin && (!scopedIds || !scopedIds.includes(companyIdParam))) {
          throw new ApiError(403, 'Forbidden: company out of scope')
        }
        andConditions.push({ companyId: companyIdParam })
        if (fromParam || toParam) {
          const company = await db.company.findUnique({
            where: { id: companyIdParam },
            select: { timezone: true },
          })
          filterTimeZone = company?.timezone?.trim() || DEFAULT_TIMEZONE
        }
      }
    }

    if (outcomeParam && outcomeParam !== 'ALL') {
      if (outcomeParam === 'UNKNOWN') {
        andConditions.push({ outcome: null })
      } else if ((AUDIT_OUTCOMES as readonly string[]).includes(outcomeParam)) {
        andConditions.push({ outcome: outcomeParam })
      } else {
        throw new ApiError(400, 'Invalid outcome filter')
      }
    }

    if (archiveParam === 'active') {
      andConditions.push({ archivedAt: null })
    } else if (archiveParam === 'archived') {
      andConditions.push({ archivedAt: { not: null } })
    } else if (archiveParam !== 'all') {
      throw new ApiError(400, 'Invalid archive filter')
    }

    if (fromParam || toParam) {
      const createdAtFilter: Prisma.DateTimeFilter = {}
      if (fromParam) {
        const startDate = parseAuditDateBoundary(fromParam, 'start', filterTimeZone)
        if (!startDate) throw new ApiError(400, 'Invalid from date (expected YYYY-MM-DD)')
        createdAtFilter.gte = startDate
      }
      if (toParam) {
        const endDate = parseAuditDateBoundary(toParam, 'end', filterTimeZone)
        if (!endDate) throw new ApiError(400, 'Invalid to date (expected YYYY-MM-DD)')
        createdAtFilter.lte = endDate
      }
      if (createdAtFilter.gte && createdAtFilter.lte && createdAtFilter.gte > createdAtFilter.lte) {
        throw new ApiError(400, 'Invalid date range: from date must be on or before to date')
      }
      andConditions.push({ createdAt: createdAtFilter })
    }

    if (userId) {
      andConditions.push({ userId })
    }

    const canSeeSalaryAudit = canReadEmployeeSalary(auth.role, scopedIds)
    if (!canSeeSalaryAudit) {
      if (action) {
        andConditions.push({ action: isHiddenSalaryAuditAction(action) ? '__BLOCKED__' : action })
      } else {
        andConditions.push(
          { action: { not: { startsWith: 'PAYROLL_' } } },
          { action: { not: { startsWith: 'SALARY_' } } },
          { action: { not: { startsWith: 'EMPLOYEE_SALARY_' } } },
          { action: { not: { startsWith: 'FULL_AND_FINAL_' } } }
        )
      }
      andConditions.push({ entity: { notIn: [...HIDDEN_SALARY_AUDIT_ENTITIES] } })
    } else if (action) {
      andConditions.push({ action })
    }

    const where: Prisma.AuditLogWhereInput =
      andConditions.length > 0 ? { AND: andConditions } : {}

    const { page, pageSize, skip } = parsePaginationParams(url)

    const [total, data] = await Promise.all([
      db.auditLog.count({ where }),
      db.auditLog.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip,
        take: pageSize,
        include: {
          user: {
            select: {
              id: true,
              name: true,
              email: true,
              role: true,
            },
          },
          company: {
            select: {
              id: true,
              name: true,
              code: true,
            },
          },
        },
      }),
    ])

    const sanitizedData = data.map((item) => ({
      ...item,
      meta: redactAuditMetaForReader(item.meta, {
        action: item.action,
        entity: item.entity,
        canSeeSalary: canSeeSalaryAudit,
      }) as string | null,
    }))

    return Response.json(
      { ok: true, data: sanitizedData, page, pageSize, total },
      { headers: { 'Cache-Control': 'private, no-store' } }
    )
  })
}
