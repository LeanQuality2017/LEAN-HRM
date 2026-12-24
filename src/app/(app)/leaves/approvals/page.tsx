export const dynamic = 'force-dynamic'

import { db } from '@/lib/db'
import { requirePageAuth } from '@/lib/page-auth'
import { PageHeader } from '@/components/page-header'
import {
  LeaveApprovalsTable,
  LeaveCancellationApprovalsTable,
  LeaveEncashmentApprovalsTable,
  type LeaveApprovalRowViewModel,
  type LeaveCancellationApprovalRowViewModel,
  type LeaveEncashmentApprovalRowViewModel,
} from './approvals-table-columns'
import {
  fmtDate,
  LEAVE_CANCELLATION_STATUS,
  LEAVE_ENCASHMENT_STATUS,
  LEAVE_STATUS,
} from '@/lib/constants'
import { formatLeaveDays } from '@/lib/leave'
import { PaginationControls } from '@/components/pagination-controls'

export default async function LeaveApprovalsPage({ searchParams }: { searchParams?: Promise<{ page?: string }> }) {
  const auth = await requirePageAuth(['SUPER_ADMIN', 'COMPANY_ADMIN'])
  const { role, administeredCompanyIds } = auth
  const isSuperAdmin = role === 'SUPER_ADMIN'
  const isCompanyAdmin = role === 'COMPANY_ADMIN'
  const sp = searchParams ? await searchParams : {}
  const page = Math.max(1, parseInt(sp.page || '1', 10) || 1)
  const pageSize = 25
  const skip = (page - 1) * pageSize

  let where: Record<string, unknown> = { status: 'PENDING' }

  if (isSuperAdmin) {
    where = {
      status: 'PENDING',
      employee: {
        userId: { not: auth.userId },
        user: { role: { in: ['EMPLOYEE', 'HR', 'COMPANY_ADMIN'] } },
      },
    }
  } else if (isCompanyAdmin) {
    if (!administeredCompanyIds || administeredCompanyIds.length === 0) {
      where = { id: '__none__' }
    } else {
      where = {
        status: 'PENDING',
        leaveType: { companyId: { in: administeredCompanyIds } },
        employee: {
          userId: { not: auth.userId },
          user: { role: { in: ['EMPLOYEE', 'HR'] } },
          assignments: {
            some: {
              companyId: { in: administeredCompanyIds },
              isActive: true,
            },
          },
        },
      }
    }
  } else {
    where = { id: '__none__' }
  }

  const cancelWhere = {
    ...where,
    status: LEAVE_STATUS.APPROVED,
    cancellationStatus: LEAVE_CANCELLATION_STATUS.PENDING_CANCEL,
  }

  const encashWhere: Record<string, unknown> = isSuperAdmin
    ? {
        status: LEAVE_ENCASHMENT_STATUS.PENDING,
        employee: {
          userId: { not: auth.userId },
          user: { role: { in: ['EMPLOYEE', 'HR', 'COMPANY_ADMIN'] } },
        },
      }
    : isCompanyAdmin && administeredCompanyIds && administeredCompanyIds.length > 0
      ? {
          status: LEAVE_ENCASHMENT_STATUS.PENDING,
          companyId: { in: administeredCompanyIds },
          employee: {
            userId: { not: auth.userId },
            user: { role: { in: ['EMPLOYEE', 'HR'] } },
          },
        }
      : { id: '__none__' }

  const [total, requests, cancelRequests, encashRequests] = await Promise.all([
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
    db.leaveRequest.findMany({
      where: cancelWhere,
      orderBy: { cancellationRequestedAt: 'asc' },
      take: 50,
      include: {
        employee: { select: { employeeCode: true, user: { select: { name: true } } } },
        leaveType: { select: { name: true } },
      },
    }),
    db.leaveEncashmentRequest.findMany({
      where: encashWhere,
      orderBy: { createdAt: 'asc' },
      take: 50,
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
    daysDisplay: formatLeaveDays(l.deductibleDays),
    reason: l.reason,
    appliedLabel: fmtDate(l.createdAt),
  }))

  const cancelRows: LeaveCancellationApprovalRowViewModel[] = cancelRequests.map((l) => ({
    id: l.id,
    employeeName: l.employee.user.name,
    employeeCode: l.employee.employeeCode,
    leaveTypeName: l.leaveType.name,
    datesLabel: `${fmtDate(l.startDate)} to ${fmtDate(l.endDate)}`,
    daysDisplay: formatLeaveDays(l.deductibleDays),
    cancellationReason: l.cancellationReason ?? '-',
    requestedLabel: fmtDate(l.cancellationRequestedAt ?? l.createdAt),
  }))

  const encashRows: LeaveEncashmentApprovalRowViewModel[] = encashRequests.map((e) => ({
    id: e.id,
    employeeName: e.employee.user.name,
    employeeCode: e.employee.employeeCode,
    leaveTypeName: e.leaveType.name,
    daysDisplay: formatLeaveDays(e.days),
    reason: e.reason,
    requestedLabel: fmtDate(e.createdAt),
  }))

  return (
    <div className="space-y-6">
      <PageHeader
        title="Leave Approvals"
        description={'All pending leave, cancellation, and encashment requests'}
        breadcrumbs={[{ label: 'Leaves', href: '/leaves' }, { label: 'Approvals' }]}
      />

      <section className="space-y-2 min-w-0">
        <h2 className="text-sm font-semibold text-foreground">Pending Leave Applications</h2>
        <LeaveApprovalsTable rows={rows} />
        <PaginationControls
          page={page}
          pageSize={pageSize}
          total={total}
          baseUrl="/leaves/approvals"
        />
      </section>

      <section className="space-y-2 min-w-0">
        <h2 className="text-sm font-semibold text-foreground">Pending Leave Cancellations</h2>
        <LeaveCancellationApprovalsTable rows={cancelRows} />
      </section>

      <section className="space-y-2 min-w-0">
        <h2 className="text-sm font-semibold text-foreground">Pending Leave Encashments</h2>
        <LeaveEncashmentApprovalsTable rows={encashRows} />
      </section>
    </div>
  )
}
