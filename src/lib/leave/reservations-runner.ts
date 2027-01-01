import { Prisma } from '@prisma/client'
import { LEAVE_ENCASHMENT_STATUS } from '@/lib/constants'

// Count every reservation, independently of the paginated encashment history.
// An approved request is already reflected in LeaveBalance.encashed.
export async function pendingEncashments(
  client: Pick<Prisma.TransactionClient, 'leaveEncashmentRequest'>,
  employeeId: string,
  year: number,
  scope: { companyId: string | { in: string[] }; leaveTypeId?: string; excludeId?: string }
) {
  const totals = await client.leaveEncashmentRequest.groupBy({
    by: ['leaveTypeId'],
    where: {
      employeeId, year, companyId: scope.companyId,
      leaveTypeId: scope.leaveTypeId,
      status: LEAVE_ENCASHMENT_STATUS.PENDING,
      ...(scope.excludeId ? { id: { not: scope.excludeId } } : {}),
    },
    _sum: { days: true },
  })
  return new Map(totals.map(row => [row.leaveTypeId, row._sum.days ?? new Prisma.Decimal(0)]))
}
