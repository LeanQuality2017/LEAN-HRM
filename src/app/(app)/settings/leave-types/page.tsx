export const dynamic = 'force-dynamic'

import { db } from '@/lib/db'
import { requirePageAuth } from '@/lib/page-auth'
import { PageHeader } from '@/components/page-header'
import { LeaveTypesClient } from './leave-types-client'

export default async function LeaveTypesSettingsPage() {
  await requirePageAuth(['SUPER_ADMIN'])

  const [companies, leaveTypes] = await Promise.all([
    db.company.findMany({
      where: { isActive: true },
      orderBy: { createdAt: 'asc' },
      select: {
        id: true,
        code: true,
        name: true,
        mixedLeaveSandwichPolicy: true,
      },
    }),
    db.leaveType.findMany({
      orderBy: [{ companyId: 'asc' }, { name: 'asc' }],
      select: {
        id: true,
        companyId: true,
        name: true,
        daysPerYear: true,
        isUnpaid: true,
        isActive: true,
        isCarryForwardEligible: true,
        isEncashable: true,
        _count: { select: { requests: true } },
      },
    }),
  ])

  return (
    <div className="space-y-6">
      <PageHeader
        title="Leave Types & Sandwich Policy"
        description="Configure company leave types, activation status, and mixed-type sandwich rules."
        breadcrumbs={[
          { label: 'Settings' },
          { label: 'Leave Types' },
        ]}
      />

      <LeaveTypesClient
        initialCompanies={companies}
        initialLeaveTypes={leaveTypes.map((lt) => ({
          id: lt.id,
          companyId: lt.companyId,
          name: lt.name,
          daysPerYear: lt.daysPerYear,
          isUnpaid: lt.isUnpaid,
          isActive: lt.isActive,
          isCarryForwardEligible: lt.isCarryForwardEligible,
          isEncashable: lt.isEncashable,
          requestCount: lt._count.requests,
        }))}
      />
    </div>
  )
}
