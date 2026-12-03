export const dynamic = 'force-dynamic'

import { db } from '@/lib/db'
import { requirePageAuth } from '@/lib/page-auth'
import { isLoginProvisioned, loginStateLabel } from '@/lib/account'
import { ROLE_LABELS, ROLES } from '@/lib/constants'
import { Card, CardContent } from '@/components/ui/card'
import { ProvisionLoginButton, ResetPasswordButton } from './actions'
import { KeyRound } from 'lucide-react'

export default async function AccountsPage() {
  const auth = await requirePageAuth([ROLES.SUPER_ADMIN])

  const [users, companies] = await Promise.all([
    db.user.findMany({
      where: { role: { not: ROLES.STUDENT } },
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

  const rows = users.map((u) => ({
    id: u.id,
    name: u.name,
    email: u.email,
    role: u.role,
    isActive: u.isActive,
    loginProvisioned: isLoginProvisioned(u.passwordHash),
    loginLabel: loginStateLabel(u.passwordHash, u.isActive),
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

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between flex-wrap gap-2">
        <div>
          <h1 className="text-xl font-bold">Accounts</h1>
          <p className="text-sm text-muted-foreground">
            {provisionedCount} provisioned · {pendingCount} pending login · Super Admin only
          </p>
        </div>
      </div>

      <Card>
        <CardContent className="p-0">
          <div className="overflow-x-auto max-h-[70vh] overflow-y-auto">
            <table className="w-full text-sm">
              <thead className="sticky top-0 bg-muted/80 backdrop-blur text-left">
                <tr>
                  <th scope="col" className="p-3 font-medium">User</th>
                  <th scope="col" className="p-3 font-medium">Role</th>
                  <th scope="col" className="p-3 font-medium">Companies</th>
                  <th scope="col" className="p-3 font-medium">Login Status</th>
                  <th scope="col" className="p-3 font-medium text-right">Action</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((u) => (
                  <tr key={u.id} className="border-t hover:bg-muted/40">
                    <td className="p-3">
                      <div className="font-medium">{u.name}</div>
                      <div className="text-xs text-muted-foreground">
                        {u.employee && (
                          <>
                            <span className="font-mono">{u.employee.employeeCode}</span> ·{' '}
                          </>
                        )}
                        {u.email}
                      </div>
                    </td>
                    <td className="p-3 text-xs font-medium">{ROLE_LABELS[u.role] ?? u.role}</td>
                    <td className="p-3 font-mono text-xs">
                      {u.employee && u.employee.companies.length > 0 ? (
                        u.employee.companies.map((c, idx) => (
                          <span key={c.id}>
                            {idx > 0 && <span className="text-muted-foreground">, </span>}
                            <span className={c.isPrimary ? 'text-teal-700 font-medium' : 'text-foreground'}>
                              {c.code}
                            </span>
                          </span>
                        ))
                      ) : u.administeredCompanyCodes.length > 0 ? (
                        u.administeredCompanyCodes.join(', ')
                      ) : (
                        <span className="text-muted-foreground">-</span>
                      )}
                    </td>
                    <td className="p-3">
                      <span
                        className={`text-xs font-medium ${
                          !u.loginProvisioned
                            ? 'text-amber-700'
                            : u.isActive
                              ? 'text-emerald-700'
                              : 'text-destructive'
                        }`}
                      >
                        {u.loginLabel}
                      </span>
                    </td>
                    <td className="p-3 text-right">
                      {!u.loginProvisioned && u.employee ? (
                        <ProvisionLoginButton
                          employee={{
                            id: u.employee.id,
                            name: u.name,
                            email: u.email,
                            employeeCode: u.employee.employeeCode,
                            role: u.role,
                            assignedCompanyIds: u.employee.companies.map((c) => c.id),
                          }}
                          companies={companies}
                        />
                      ) : u.loginProvisioned ? (
                        <ResetPasswordButton
                          user={{
                            id: u.id,
                            name: u.name,
                            email: u.email,
                            isSelf: u.id === auth.userId,
                          }}
                        />
                      ) : (
                        <span className="text-xs text-muted-foreground">No employee profile</span>
                      )}
                    </td>
                  </tr>
                ))}
                {!rows.length && (
                  <tr>
                    <td colSpan={5} className="p-10 text-center text-muted-foreground">
                      <KeyRound className="h-8 w-8 mx-auto mb-2 opacity-40" />
                      No staff accounts yet.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </CardContent>
      </Card>
    </div>
  )
}
