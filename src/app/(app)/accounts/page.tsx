export const dynamic = 'force-dynamic'

import { db } from '@/lib/db'
import { requirePageAuth } from '@/lib/page-auth'
import { isLoginProvisioned, loginStateLabel } from '@/lib/account'
import { ROLE_LABELS, ROLES, STAFF_ROLES } from '@/lib/constants'
import { PageHeader } from '@/components/page-header'
import { AccountsTable, type AccountRowViewModel } from './accounts-table-columns'
import { CreateSuperAdminButton } from './actions'

export default async function AccountsPage() {
  const auth = await requirePageAuth([ROLES.SUPER_ADMIN])

  const [users, companies] = await Promise.all([
    db.user.findMany({
      where: { role: { in: [...STAFF_ROLES] } },
      select: {
        id: true,
        name: true,
        email: true,
        role: true,
        isActive: true,
        passwordHash: true,
        employee: {
          select: {
            id: true,
            employeeCode: true,
            designation: true,
            status: true,
            assignments: {
              select: {
                isPrimary: true,
                company: { select: { id: true, code: true } },
              },
              orderBy: { isPrimary: 'desc' },
            },
          },
        },
        companyScopes: {
          select: {
            company: { select: { id: true, code: true } },
          },
        },
      },
      orderBy: [{ createdAt: 'desc' }],
    }),
    db.company.findMany({
      select: { id: true, code: true, name: true },
      orderBy: { createdAt: 'asc' },
    }),
  ])

  const rows: AccountRowViewModel[] = users.map((u) => ({
    id: u.id,
    name: u.name,
    email: u.email,
    role: u.role,
    roleLabel: ROLE_LABELS[u.role] ?? u.role,
    isActive: u.isActive,
    loginProvisioned: isLoginProvisioned(u.passwordHash),
    loginLabel: loginStateLabel(u.passwordHash, u.isActive),
    isSelf: u.id === auth.userId,
    employee: u.employee
      ? {
          id: u.employee.id,
          employeeCode: u.employee.employeeCode,
          designation: u.employee.designation,
          status: u.employee.status,
          companies: u.employee.assignments.map((a) => ({
            id: a.company.id,
            code: a.company.code,
            isPrimary: a.isPrimary,
          })),
        }
      : null,
    administeredCompanyCodes: u.companyScopes.map((s) => s.company.code),
  }))

  const provisionedCount = rows.filter((r) => r.loginProvisioned).length
  const pendingCount = rows.length - provisionedCount
  const independentOwnerCount = rows.filter((r) => r.role === ROLES.SUPER_ADMIN && !r.employee).length

  return (
    <div className="space-y-4">
      <PageHeader
        title="Accounts"
        description={`${provisionedCount} provisioned · ${pendingCount} pending login · ${independentOwnerCount} independent owner${independentOwnerCount === 1 ? '' : 's'} · Super Admin only`}
        actions={<CreateSuperAdminButton />}
      />

      <AccountsTable
        rows={rows}
        companies={companies}
        emptyMessage="No staff accounts yet."
      />
    </div>
  )
}
