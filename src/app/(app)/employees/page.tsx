export const dynamic = 'force-dynamic'

import { Prisma } from '@prisma/client'
import { db } from '@/lib/db'
import { requirePageAuth } from '@/lib/page-auth'
import { Card, CardContent } from '@/components/ui/card'
import { AddEmployeeButton, EditEmployeeButton, EmployeeDocumentsButton } from './actions'
import { EmployeeQuickProfileButton } from '@/components/employee-quick-profile-dialog'
import { fmtDate, fmtMoney, ROLE_LABELS } from '@/lib/constants'
import { canReadEmployeeSalary } from '@/lib/payroll/salary-visibility'
import { serializeMoney } from '@/lib/payroll/money'
import { isLoginProvisioned, loginStateLabel } from '@/lib/account'
import { Users } from 'lucide-react'

export default async function EmployeesPage({ searchParams }: { searchParams?: Promise<{ q?: string }> }) {
  const auth = await requirePageAuth(['SUPER_ADMIN', 'COMPANY_ADMIN', 'HR'])
  const { role, administeredCompanyIds } = auth
  const isSuperAdmin = role === 'SUPER_ADMIN'
  const canSeeSalaries = canReadEmployeeSalary(role, administeredCompanyIds)
  const sp = searchParams ? await searchParams : {}
  const q = sp.q?.trim()

  const companies = isSuperAdmin
    ? await db.company.findMany({ select: { id: true, name: true, code: true }, orderBy: { createdAt: 'asc' } })
    : administeredCompanyIds && administeredCompanyIds.length > 0
      ? await db.company.findMany({
          where: { id: { in: administeredCompanyIds } },
          select: { id: true, name: true, code: true },
          orderBy: { createdAt: 'asc' },
        })
      : []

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

  const employees = canSeeSalaries
    ? await db.employee.findMany({
        where,
        orderBy: { employeeCode: 'asc' },
        select: { ...employeeSelect, baseSalary: true },
      })
    : await db.employee.findMany({
        where,
        orderBy: { employeeCode: 'asc' },
        select: employeeSelect,
      })

  const managers = employees
    .filter((e) => ['MANAGER', 'COMPANY_ADMIN', 'SUPER_ADMIN'].includes(e.user.role))
    .map((e) => ({ id: e.id, name: e.user.name, code: e.employeeCode }))

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between flex-wrap gap-2">
        <div>
          <h1 className="text-xl font-bold">Employees</h1>
          <p className="text-sm text-muted-foreground">{employees.length} employees · shared employees work across companies</p>
        </div>
        <AddEmployeeButton
          companies={companies}
          managers={managers}
          canManageSalary={canSeeSalaries}
          canManageRole={role === 'SUPER_ADMIN' || role === 'COMPANY_ADMIN'}
          canAssignSuperAdmin={isSuperAdmin}
        />
      </div>

      <Card>
        <CardContent className="p-0">
          <div className="overflow-x-auto max-h-[70vh] overflow-y-auto">
            <table className="w-full text-sm">
              <thead className="sticky top-0 bg-muted/80 backdrop-blur text-left">
                <tr>
                  <th scope="col" className="p-3 font-medium">Employee</th>
                  <th scope="col" className="p-3 font-medium">Role</th>
                  <th scope="col" className="p-3 font-medium">Companies</th>
                  <th scope="col" className="p-3 font-medium">Designation</th>
                  {canSeeSalaries && <th scope="col" className="p-3 font-medium text-right">Salary</th>}
                  <th scope="col" className="p-3 font-medium">Manager</th>
                  <th scope="col" className="p-3 font-medium">Joined</th>
                  <th scope="col" className="p-3 font-medium">Login</th>
                  <th scope="col" className="p-3 font-medium">Status</th>
                  <th scope="col" className="p-3 font-medium"></th>
                </tr>
              </thead>
              <tbody>
                {employees.map((e) => {
                  const empCompanyIds = e.assignments.map((a) => a.companyId)
                  const rowSalaryAllowed =
                    canSeeSalaries &&
                    'baseSalary' in e &&
                    canReadEmployeeSalary(role, administeredCompanyIds, empCompanyIds)
                  return (
                    <tr key={e.id} className="border-t hover:bg-muted/40">
                      <td className="p-3">
                        <div className="font-medium">{e.user.name}</div>
                        <div className="text-xs text-muted-foreground">
                          <span className="font-mono">{e.employeeCode}</span> · {e.user.email}
                        </div>
                      </td>
                      <td className="p-3 text-xs font-medium">{ROLE_LABELS[e.user.role] ?? e.user.role}</td>
                      <td className="p-3 font-mono text-xs">
                        {e.assignments.map((a, idx) => (
                          <span key={a.id}>
                            {idx > 0 && <span className="text-muted-foreground">, </span>}
                            <span className={a.isPrimary ? 'text-teal-700 font-medium' : 'text-foreground'}>
                              {a.company.code}
                            </span>
                          </span>
                        ))}
                      </td>
                      <td className="p-3">{e.designation}</td>
                      {canSeeSalaries && (
                        <td className="p-3 text-right tabular-nums">
                          {rowSalaryAllowed &&
                          'baseSalary' in e &&
                          (e.baseSalary === null ||
                            typeof e.baseSalary === 'string' ||
                            typeof e.baseSalary === 'number' ||
                            e.baseSalary instanceof Prisma.Decimal)
                            ? fmtMoney(serializeMoney(e.baseSalary))
                            : '-'}
                        </td>
                      )}
                      <td className="p-3 text-xs">{e.manager ? e.manager.user.name : '-'}</td>
                      <td className="p-3 whitespace-nowrap text-xs text-muted-foreground tabular-nums">{fmtDate(e.joinedAt)}</td>
                      <td className="p-3">
                        <span
                          className={`text-xs font-medium ${
                            !isLoginProvisioned(e.user.passwordHash)
                              ? 'text-amber-700'
                              : e.user.isActive
                                ? 'text-emerald-700'
                                : 'text-destructive'
                          }`}
                        >
                          {loginStateLabel(e.user.passwordHash, e.user.isActive)}
                        </span>
                      </td>
                      <td className="p-3">
                        <span
                          className={`text-xs font-medium ${
                            e.status === 'ACTIVE' ? 'text-emerald-700' : 'text-muted-foreground'
                          }`}
                        >
                          {e.status}
                        </span>
                      </td>
                      <td className="p-3">
                        <div className="flex items-center justify-end gap-1">
                          <EmployeeQuickProfileButton
                            employee={{
                              id: e.id,
                              name: e.user.name,
                              employeeCode: e.employeeCode,
                            }}
                          />
                          <EmployeeDocumentsButton
                            employee={{
                              id: e.id,
                              name: e.user.name,
                              employeeCode: e.employeeCode,
                            }}
                          />
                          <EditEmployeeButton
                            companies={companies}
                            canManageSalary={rowSalaryAllowed}
                            canManageRole={role === 'SUPER_ADMIN' || role === 'COMPANY_ADMIN'}
                            canAssignSuperAdmin={isSuperAdmin}
                            employee={{
                              id: e.id,
                              name: e.user.name,
                              phone: e.user.phone,
                              role: e.user.role,
                              designation: e.designation,
                              ...(rowSalaryAllowed ? { baseSalary: Number(e.baseSalary) } : {}),
                              status: e.status,
                              companyIds: empCompanyIds,
                            }}
                          />
                        </div>
                      </td>
                    </tr>
                  )
                })}
                {!employees.length && (
                  <tr><td colSpan={canSeeSalaries ? 10 : 9} className="p-10 text-center text-muted-foreground"><Users className="h-8 w-8 mx-auto mb-2 opacity-40" />No employees yet.</td></tr>
                )}
              </tbody>
            </table>
          </div>
        </CardContent>
      </Card>
    </div>
  )
}
