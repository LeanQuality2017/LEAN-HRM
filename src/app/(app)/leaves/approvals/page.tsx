export const dynamic = 'force-dynamic'

import { db } from '@/lib/db'
import { requirePageAuth } from '@/lib/page-auth'
import { PageHeader } from '@/components/page-header'
import {
  LeaveApprovalsTable,
  type LeaveApprovalRowViewModel,
} from './approvals-table-columns'
import { fmtDate } from '@/lib/constants'
import { PaginationControls } from '@/components/pagination-controls'

export default async function LeaveApprovalsPage({ searchParams }: { searchParams?: Promise<{ page?: string }> }) {
  const auth = await requirePageAuth(['SUPER_ADMIN', 'COMPANY_ADMIN', 'HR'])
  const { role, administeredCompanyIds } = auth
  const isSuperAdmin = role === 'SUPER_ADMIN'
  const isCompanyAdminOrHr = role === 'COMPANY_ADMIN' || role === 'HR'
  const sp = searchParams ? await searchParams : {}
  const page = Math.max(1, parseInt(sp.page || '1', 10) || 1)
  const pageSize = 25
  const skip = (page - 1) * pageSize

  let where: Record<string, unknown> = { status: 'PENDING' }

  if (isSuperAdmin) {
    where = {
      status: 'PENDING',
      employee: {
        user: { role: { in: ['HR', 'COMPANY_ADMIN'] } },
      },
    }
  } else if (isCompanyAdminOrHr) {
    if (!administeredCompanyIds || administeredCompanyIds.length === 0) {
      where = { id: '__none__' }
    } else {
      where = {
        status: 'PENDING',
        employee: {
          user: { role: { in: ['EMPLOYEE', 'MANAGER'] } },
          assignments: {
            some: {
              companyId: { in: administeredCompanyIds },
            },
          },
        },
      }
    }
  } else {
    where = { id: '__none__' }
  }

  const [total, requests] = await Promise.all([
    db.leaveRequest.count({ where }),
    db.leaveRequest.findMany({
      where,
      orderBy: { createdAt: 'asc' },
      skip,
      take: pageSize,
      include: {
        employee: { select: { employeeCode: true, user: { select: { name: true } } } },
        leaveType: { select: { name: true } },
      },
    }),
  ])

  const rows: LeaveApprovalRowViewModel[] = requests.map((l) => ({
    id: l.id,
    employeeName: l.employee.user.name,
    employeeCode: l.employee.employeeCode,
    leaveTypeName: l.leaveType.name,
    datesLabel: `${fmtDate(l.startDate)} to ${fmtDate(l.endDate)}`,
    daysDisplay: String(l.days),
    reason: l.reason,
    appliedLabel: fmtDate(l.createdAt),
  }))

  return (
    <div className="space-y-4">
      <PageHeader
        title="Leave Approvals"
        description={role === 'MANAGER' ? 'Pending requests from your direct reports' : 'All pending leave requests'}
        breadcrumbs={[{ label: 'Leaves', href: '/leaves' }, { label: 'Approvals' }]}
      />

      <div className="space-y-2 min-w-0">
        <LeaveApprovalsTable rows={rows} />
        <PaginationControls
          page={page}
          pageSize={pageSize}
          total={total}
          baseUrl="/leaves/approvals"
        />
      </div>
    </div>
  )
}
