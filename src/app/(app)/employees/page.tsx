export const dynamic = 'force-dynamic'

import Link from 'next/link'
import { requirePageAuth } from '@/lib/page-auth'
import { PageHeader } from '@/components/page-header'
import { Button } from '@/components/ui/button'
import { AddEmployeeButton } from './actions'
import { EmployeeDirectoryClient } from './employees-directory'
import { parseEmployeeDirectorySearchParams } from '@/lib/employees/directory-policy'
import { queryEmployeeDirectory } from '@/lib/employees/directory'
import { canReadEmployeeSalary } from '@/lib/shared/salary-visibility'

export default async function EmployeesPage({
  searchParams,
}: {
  searchParams?: Promise<Record<string, string | string[] | undefined>>
}) {
  const auth = await requirePageAuth(['SUPER_ADMIN', 'COMPANY_ADMIN', 'HR'])
  const { role, administeredCompanyIds } = auth
  const isSuperAdmin = role === 'SUPER_ADMIN'
  const canExport = role === 'SUPER_ADMIN' || role === 'COMPANY_ADMIN'
  const canSeeSalaries = canReadEmployeeSalary(role, administeredCompanyIds)

  const sp = searchParams ? await searchParams : {}
  const initialQuery = parseEmployeeDirectorySearchParams(sp)
  const initialData = await queryEmployeeDirectory(auth, initialQuery, {
    includeFilterOptions: true,
  })

  return (
    <div className="space-y-4">
      <PageHeader
        title="Employees"
        description={`${initialData.total} ${initialData.total === 1 ? 'employee' : 'employees'} · shared employees work across companies`}
        breadcrumbs={[{ label: 'Employees' }]}
        actions={
          <div className="flex flex-wrap items-center gap-2">
            {isSuperAdmin && (
              <Button asChild variant="outline" className="min-h-11">
                <Link href="/employees/register" data-tour="register-employee-link">
                  Register Employee
                </Link>
              </Button>
            )}
            <Button asChild variant="outline" className="min-h-11">
              <Link href="/employees/activation-requests">Activation Requests</Link>
            </Button>
            <Button asChild variant="outline" className="min-h-11">
              <Link href="/employees/lifecycle">Lifecycle</Link>
            </Button>
            <AddEmployeeButton
              companies={initialData.filterOptions.companies}
              canManageSalary={canSeeSalaries}
              canManageRole={role === 'SUPER_ADMIN' || role === 'COMPANY_ADMIN'}
              canAssignSuperAdmin={isSuperAdmin}
            />
          </div>
        }
      />

      <EmployeeDirectoryClient
        initialData={initialData}
        initialQuery={initialQuery}
        canExport={canExport}
        canManageRole={role === 'SUPER_ADMIN' || role === 'COMPANY_ADMIN'}
        canAssignSuperAdmin={isSuperAdmin}
      />
    </div>
  )
}
