import { Prisma } from '@prisma/client'
import { db } from '@/lib/db'
import { requireAuth, handle, getScopedCompanyIds } from '@/lib/api-auth'
import { HR_ROLES, ROLES } from '@/lib/constants'
import { parsePaginationParams } from '@/lib/pagination'
import {
  canReadEmployeeSalary,
  HIDDEN_SALARY_AUDIT_ENTITIES,
  isHiddenSalaryAuditAction,
} from '@/lib/payroll/salary-visibility'
import { redactAuditMetaForReader } from '@/lib/audit'

// GET /api/audit - list latest audit log events (HR_ROLES only: SUPER_ADMIN, COMPANY_ADMIN, HR)
export async function GET(req: Request) {
  return handle(async () => {
    const auth = await requireAuth(HR_ROLES)
    const url = new URL(req.url)
    const userId = url.searchParams.get('userId')
    const action = url.searchParams.get('action')

    const where: Prisma.AuditLogWhereInput = {}

    const scopedIds = await getScopedCompanyIds(auth)
    if (auth.role === ROLES.COMPANY_ADMIN || auth.role === ROLES.HR) {
      if (scopedIds && scopedIds.length) {
        where.OR = [
          { userId: auth.userId },
          { user: { employee: { assignments: { some: { companyId: { in: scopedIds } } } } } },
          { user: { companyScopes: { some: { companyId: { in: scopedIds } } } } },
        ]
      } else {
        where.userId = auth.userId
      }
    }

    if (userId) {
      where.userId = userId
    }

    const canSeeSalaryAudit = canReadEmployeeSalary(auth.role, scopedIds)
    if (!canSeeSalaryAudit) {
      if (action) {
        where.action = isHiddenSalaryAuditAction(action) ? '__BLOCKED__' : action
      } else {
        where.action = { not: { startsWith: 'PAYROLL_' } }
        where.AND = [
          { action: { not: { startsWith: 'SALARY_' } } },
          { action: { not: { startsWith: 'EMPLOYEE_SALARY_' } } },
          { action: { not: { startsWith: 'FULL_AND_FINAL_' } } },
        ]
      }
      where.entity = { notIn: [...HIDDEN_SALARY_AUDIT_ENTITIES] }
    } else if (action) {
      where.action = action
    }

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

    return Response.json({ ok: true, data: sanitizedData, page, pageSize, total })
  })
}

