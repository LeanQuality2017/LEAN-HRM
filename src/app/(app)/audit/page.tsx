export const dynamic = 'force-dynamic'

import { Prisma } from '@prisma/client'
import { db } from '@/lib/db'
import { requirePageAuth } from '@/lib/page-auth'
import { AUDIT_ACTIONS } from '@/lib/constants'
import { AuditView } from './audit-view'
import {
  canReadEmployeeSalary,
  HIDDEN_SALARY_AUDIT_ENTITIES,
} from '@/lib/shared/salary-visibility'
import { redactAuditMetaForReader } from '@/lib/audit'

export default async function AuditPage() {
  const auth = await requirePageAuth(['SUPER_ADMIN', 'COMPANY_ADMIN', 'HR'])
  const { role, userId, administeredCompanyIds } = auth
  const isSuperAdmin = role === 'SUPER_ADMIN'

  const andConditions: Prisma.AuditLogWhereInput[] = [{ archivedAt: null }]

  if (!isSuperAdmin) {
    if (administeredCompanyIds && administeredCompanyIds.length > 0) {
      andConditions.push({
        OR: [
          { companyId: { in: administeredCompanyIds } },
          {
            AND: [
              { companyId: null },
              {
                OR: [
                  { userId },
                  {
                    user: {
                      employee: {
                        assignments: { some: { companyId: { in: administeredCompanyIds } } },
                      },
                    },
                  },
                  {
                    user: {
                      companyScopes: { some: { companyId: { in: administeredCompanyIds } } },
                    },
                  },
                ],
              },
            ],
          },
        ],
      })
    } else {
      andConditions.push({
        AND: [{ companyId: null }, { userId }],
      })
    }
  }

  const canSeeSalaryAudit = canReadEmployeeSalary(role, administeredCompanyIds)
  if (!canSeeSalaryAudit) {
    andConditions.push(
      { action: { not: { startsWith: 'PAYROLL_' } } },
      { action: { not: { startsWith: 'SALARY_' } } },
      { action: { not: { startsWith: 'EMPLOYEE_SALARY_' } } },
      { action: { not: { startsWith: 'FULL_AND_FINAL_' } } },
      { entity: { notIn: [...HIDDEN_SALARY_AUDIT_ENTITIES] } }
    )
  }

  const where: Prisma.AuditLogWhereInput =
    andConditions.length > 0 ? { AND: andConditions } : {}

  const usersWhere: Prisma.UserWhereInput = isSuperAdmin
    ? {}
    : administeredCompanyIds && administeredCompanyIds.length > 0
      ? {
          OR: [
            { id: userId },
            {
              employee: {
                assignments: { some: { companyId: { in: administeredCompanyIds } } },
              },
            },
            {
              companyScopes: { some: { companyId: { in: administeredCompanyIds } } },
            },
          ],
        }
      : { id: userId }

  const companiesWhere: Prisma.CompanyWhereInput = isSuperAdmin
    ? {}
    : administeredCompanyIds && administeredCompanyIds.length > 0
      ? { id: { in: administeredCompanyIds } }
      : { id: '__NONE__' }

  const [total, initialLogs, users, companies] = await Promise.all([
    db.auditLog.count({ where }),
    db.auditLog.findMany({
      where,
      orderBy: { createdAt: 'desc' },
      take: 25,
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
    db.user.findMany({
      where: usersWhere,
      select: { id: true, name: true, email: true },
      orderBy: { name: 'asc' },
    }),
    db.company.findMany({
      where: companiesWhere,
      select: { id: true, name: true, code: true },
      orderBy: { name: 'asc' },
    }),
  ])

  const serializedLogs = initialLogs.map((log) => ({
    ...log,
    meta: redactAuditMetaForReader(log.meta, {
      action: log.action,
      entity: log.entity,
      canSeeSalary: canSeeSalaryAudit,
    }) as string | null,
    createdAt: log.createdAt.toISOString(),
    archivedAt: log.archivedAt ? log.archivedAt.toISOString() : null,
  }))

  const actions = Object.values(AUDIT_ACTIONS)

  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-xl font-bold">Audit Log</h1>
        <p className="text-sm text-muted-foreground">
          Company-scoped activity history, outcomes, and non-destructive archival records
        </p>
      </div>

      <AuditView
        initialLogs={serializedLogs}
        initialTotal={total}
        users={users}
        companies={companies}
        actions={actions}
        canArchive={isSuperAdmin}
      />
    </div>
  )
}
