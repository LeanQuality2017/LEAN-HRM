'use client'

import { DataTable, type DataTableColumn } from '@/components/data-table'
import { StatusBadge } from '@/components/status-badge'
import { ProvisionLoginButton, ResetPasswordButton, ToggleAccountStatusButton } from './actions'
import { ROLES } from '@/lib/constants'

export interface AccountCompanyOption {
  id: string
  code: string
  name: string
}

export interface AccountRowViewModel {
  id: string
  name: string
  email: string
  role: string
  roleLabel: string
  isActive: boolean
  loginProvisioned: boolean
  loginLabel: string
  isSelf: boolean
  employee: {
    id: string
    employeeCode: string
    designation: string | null
    status: string
    companies: {
      id: string
      code: string
      isPrimary: boolean
    }[]
  } | null
  administeredCompanyCodes: string[]
}

export function AccountsTable({
  rows,
  companies,
  emptyMessage,
}: {
  rows: AccountRowViewModel[]
  companies: AccountCompanyOption[]
  emptyMessage: string
}) {
  const columns: DataTableColumn<AccountRowViewModel>[] = [
    {
      id: 'user',
      header: 'User',
      cell: (row) => (
        <>
          <div className="font-medium">{row.name}</div>
          <div className="text-xs text-muted-foreground">
            {row.employee ? (
              <>
                <span className="font-mono">{row.employee.employeeCode}</span> ·{' '}
              </>
            ) : row.role === ROLES.SUPER_ADMIN ? (
              <>Owner (no employee record) · </>
            ) : null}
            {row.email}
          </div>
        </>
      ),
    },
    {
      id: 'role',
      header: 'Role',
      className: 'text-xs font-medium',
      cell: (row) => row.roleLabel,
    },
    {
      id: 'companies',
      header: 'Companies',
      className: 'font-mono text-xs',
      cell: (row) =>
        row.employee && row.employee.companies.length > 0 ? (
          row.employee.companies.map((c, idx) => (
            <span key={c.id}>
              {idx > 0 && <span className="text-muted-foreground">, </span>}
              <span className={c.isPrimary ? 'text-primary font-medium' : 'text-foreground'}>
                {c.code}
              </span>
            </span>
          ))
        ) : row.administeredCompanyCodes.length > 0 ? (
          row.administeredCompanyCodes.join(', ')
        ) : row.role === ROLES.SUPER_ADMIN ? (
          <span className="font-sans text-muted-foreground">Global</span>
        ) : (
          <span className="text-muted-foreground">-</span>
        ),
    },
    {
      id: 'loginStatus',
      header: 'Login Status',
      cell: (row) => <StatusBadge value={row.loginLabel} />,
    },
    {
      id: 'action',
      header: 'Action',
      align: 'right',
      cell: (row) =>
        !row.loginProvisioned && row.employee ? (
          <ProvisionLoginButton
            employee={{
              id: row.employee.id,
              name: row.name,
              email: row.email,
              employeeCode: row.employee.employeeCode,
              role: row.role,
              assignedCompanyIds: row.employee.companies.map((c) => c.id),
            }}
            companies={companies}
          />
        ) : row.loginProvisioned ? (
          <div className="flex flex-wrap items-center justify-end gap-2">
            <ResetPasswordButton
              user={{
                id: row.id,
                name: row.name,
                email: row.email,
                isSelf: row.isSelf,
              }}
            />
            {!row.isSelf && (
              <ToggleAccountStatusButton
                user={{
                  id: row.id,
                  name: row.name,
                  email: row.email,
                  isActive: row.isActive,
                }}
              />
            )}
          </div>
        ) : (
          <span className="text-xs text-muted-foreground">No employee profile</span>
        ),
    },
  ]

  return (
    <DataTable
      data={rows}
      columns={columns}
      getRowKey={(row) => row.id}
      emptyMessage={emptyMessage}
    />
  )
}
