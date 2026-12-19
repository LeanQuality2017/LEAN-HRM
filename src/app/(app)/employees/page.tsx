export const dynamic = 'force-dynamic'

import { Prisma } from '@prisma/client'
import { db } from '@/lib/db'
import { requirePageAuth } from '@/lib/page-auth'
import { AddEmployeeButton, EmployeesTable, type EmployeeRowViewModel } from './actions'
import { PageHeader } from '@/components/page-header'
import { fmtDate, fmtMoney, ROLE_LABELS } from '@/lib/constants'
import { canReadEmployeeSalary } from '@/lib/shared/salary-visibility'
import { serializeMoney } from '@/lib/shared/money'
import { isLoginProvisioned, loginStateLabel } from '@/lib/account'

export default async function EmployeesPage({ searchParams }: { searchParams?: Promise<{ q?: string }> }) {
  const auth = await requirePageAuth(['SUPER_ADMIN', 'COMPANY_ADMIN', 'HR'])
  const { role, administeredCompanyIds } = auth
  const isSuperAdmin = role === 'SUPER_ADMIN'
  const canSeeSalaries = canReadEmployeeSalary(role, administeredCompanyIds)
  const sp = searchParams ? await searchParams : {}
  const q = sp.q?.trim()

  const searchFilter = q
    ? {
        OR: [
          { employeeCode: { contains: q, mode: 'insensitive' } },
          { designation: { contains: q, mode: 'insensitive' } },
          { user: { name: { contains: q, mode: 'insensitive' } } },
          { user: { email: { contains: q, mode: 'insensitive' } } },
        ],
      }
    : null

  let where: Record<string, unknown> = {}
  if (isSuperAdmin) {
    where = searchFilter ?? {}
  } else if (!administeredCompanyIds || administeredCompanyIds.length === 0) {
    where = { id: '__none__' }
  } else {
    const tenantFilter = { assignments: { some: { companyId: { in: administeredCompanyIds } } } }
    where = searchFilter ? { AND: [tenantFilter, searchFilter] } : tenantFilter
  }

  const employeeSelect = {
    id: true,
    employeeCode: true,
    designation: true,
    joinedAt: true,
    status: true,
    user: { select: { name: true, email: true, phone: true, role: true, isActive: true, passwordHash: true } },
    assignments: {
      select: { id: true, companyId: true, isPrimary: true, company: { select: { code: true } } },
      orderBy: { isPrimary: 'desc' as const },
    },
    manager: { select: { employeeCode: true, user: { select: { name: true } } } },
    _count: { select: { directReports: true } },
  }

  const [companies, employees] = await Promise.all([
    isSuperAdmin
      ? db.company.findMany({ select: { id: true, name: true, code: true }, orderBy: { createdAt: 'asc' } })
      : administeredCompanyIds && administeredCompanyIds.length > 0
        ? db.company.findMany({
            where: { id: { in: administeredCompanyIds } },
            select: { id: true, name: true, code: true },
            orderBy: { createdAt: 'asc' },
          })
        : Promise.resolve([]),
    canSeeSalaries
      ? db.employee.findMany({
          where,
          orderBy: { employeeCode: 'asc' },
          select: { ...employeeSelect, baseSalary: true },
        })
      : db.employee.findMany({
          where,
          orderBy: { employeeCode: 'asc' },
          select: employeeSelect,
        }),
  ])

  const managers = employees
    .filter((e) => ['MANAGER', 'COMPANY_ADMIN', 'SUPER_ADMIN'].includes(e.user.role))
    .map((e) => ({ id: e.id, name: e.user.name, code: e.employeeCode }))

  const rows: EmployeeRowViewModel[] = employees.map((e) => {
    const empCompanyIds = e.assignments.map((a) => a.companyId)
    const rowSalaryAllowed =
      canSeeSalaries &&
      'baseSalary' in e &&
      canReadEmployeeSalary(role, administeredCompanyIds, empCompanyIds)
    const salaryDisplay =
      rowSalaryAllowed &&
      'baseSalary' in e &&
      (e.baseSalary === null ||
        typeof e.baseSalary === 'string' ||
        typeof e.baseSalary === 'number' ||
        e.baseSalary instanceof Prisma.Decimal)
        ? fmtMoney(serializeMoney(e.baseSalary))
        : '-'
    const provisioned = isLoginProvisioned(e.user.passwordHash)
    const loginTone: EmployeeRowViewModel['loginTone'] = !provisioned
      ? 'warning'
      : e.user.isActive
        ? 'success'
        : 'destructive'

    return {
      id: e.id,
      name: e.user.name,
      employeeCode: e.employeeCode,
      email: e.user.email,
      phone: e.user.phone,
      role: e.user.role,
      roleLabel: ROLE_LABELS[e.user.role] ?? e.user.role,
      assignments: e.assignments.map((a) => ({
        id: a.id,
        code: a.company.code,
        isPrimary: a.isPrimary,
      })),
      companyIds: empCompanyIds,
      designation: e.designation,
      salaryDisplay,
      ...(rowSalaryAllowed && 'baseSalary' in e ? { baseSalary: Number(e.baseSalary) } : {}),
      rowSalaryAllowed,
      managerName: e.manager ? e.manager.user.name : '-',
      joinedAtLabel: fmtDate(e.joinedAt),
      loginLabel: loginStateLabel(e.user.passwordHash, e.user.isActive),
      loginTone,
      status: e.status,
    }
  })

  return (
    <div className="space-y-4">
      <PageHeader
        title="Employees"
        description={`${employees.length} employees · shared employees work across companies`}
        breadcrumbs={[{ label: 'Employees' }]}
        actions={
          <AddEmployeeButton
            companies={companies}
            managers={managers}
            canManageSalary={canSeeSalaries}
            canManageRole={role === 'SUPER_ADMIN' || role === 'COMPANY_ADMIN'}
            canAssignSuperAdmin={isSuperAdmin}
          />
        }
      />

      <EmployeesTable
        rows={rows}
        companies={companies}
        canSeeSalaries={canSeeSalaries}
        canManageRole={role === 'SUPER_ADMIN' || role === 'COMPANY_ADMIN'}
        canAssignSuperAdmin={isSuperAdmin}
      />
    </div>
  )
}
