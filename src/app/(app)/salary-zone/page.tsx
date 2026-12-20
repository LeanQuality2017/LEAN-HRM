export const dynamic = 'force-dynamic'

import { requirePageAuth } from '@/lib/page-auth'
import { STAFF_ROLES } from '@/lib/constants'
import {
  getCurrentFinancialYearStartYear,
  resolveSalaryZoneContext,
} from '@/lib/payroll/salary-zone'
import { SalaryZoneClient } from './salary-zone-client'

export default async function SalaryZonePage() {
  const auth = await requirePageAuth([...STAFF_ROLES])
  const context = await resolveSalaryZoneContext({ userId: auth.userId })
  const currentFyStartYear = getCurrentFinancialYearStartYear(
    new Date(),
    context.selectedCompany?.timezone
  )

  return (
    <SalaryZoneClient
      key={auth.userId}
      hasEmployeeProfile={context.hasEmployeeProfile}
      companies={context.companies.map((c) => ({
        id: c.id,
        name: c.name,
        code: c.code,
        designation: c.designation,
        isPrimary: c.isPrimary,
      }))}
      initialCompanyId={context.selectedCompany?.id ?? null}
      currentFyStartYear={currentFyStartYear}
    />
  )
}
