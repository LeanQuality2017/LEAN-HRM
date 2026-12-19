export const dynamic = 'force-dynamic'

import { Prisma } from '@prisma/client'
import { db } from '@/lib/db'
import { requirePageAuth } from '@/lib/page-auth'
import { Card, CardContent } from '@/components/ui/card'
import { ApplyLeaveButton } from './apply-button'
import { PageHeader } from '@/components/page-header'
import {
  LeaveBalanceTable,
  MyLeavesTable,
  type LeaveBalanceRowViewModel,
  type LeaveRequestRowViewModel,
} from './leaves-table-columns'
import { fmtDate } from '@/lib/constants'
import Link from 'next/link'
import { Button } from '@/components/ui/button'
import { PaginationControls } from '@/components/pagination-controls'
import {
  computeAvailableBalance,
  getLeaveYear,
  getLeaveYearBoundaries,
} from '@/lib/leave'

export default async function LeavesPage({ searchParams }: { searchParams?: Promise<{ page?: string }> }) {
  const auth = await requirePageAuth(['SUPER_ADMIN', 'COMPANY_ADMIN', 'HR', 'MANAGER', 'EMPLOYEE'])
  const { role, employeeId, administeredCompanyIds, employedCompanyIds } = auth
  const isSuperAdmin = role === 'SUPER_ADMIN'
  const isAdmin = ['SUPER_ADMIN', 'COMPANY_ADMIN', 'HR'].includes(role)
  const sp = searchParams ? await searchParams : {}
  const page = Math.max(1, parseInt(sp.page || '1', 10) || 1)
  const pageSize = 25
  const skip = (page - 1) * pageSize

  // Compute live balances and pending requests for the current leave year
  const currentYear = getLeaveYear(new Date())
  const { yearStart, yearEnd } = getLeaveYearBoundaries(currentYear)

  // Leave types: scoped to authorized employment scope for staff self-service;
  // delegated company scope (UserCompanyScope) for administrative views; never fetch all without explicit group-wide authority.
  const loadLeaveTypes = (): Promise<{ id: string; name: string; daysPerYear: number; companyId: string; isUnpaid: boolean }[]> => {
    if (employeeId && employedCompanyIds.length > 0) {
      return db.leaveType.findMany({
        where: { companyId: { in: employedCompanyIds } },
      })
    }
    if (!employeeId) {
      if (isSuperAdmin) {
        return db.leaveType.findMany({})
      }
      if (administeredCompanyIds && administeredCompanyIds.length > 0) {
        return db.leaveType.findMany({
          where: { companyId: { in: administeredCompanyIds } },
        })
      }
    }
    return Promise.resolve([])
  }

  const [total, myLeaves, leaveTypes, balances, pendingRequests] = await Promise.all([
    employeeId ? db.leaveRequest.count({ where: { employeeId } }) : Promise.resolve(0),
    employeeId
      ? db.leaveRequest.findMany({
          where: { employeeId },
          orderBy: { createdAt: 'desc' },
          skip,
          take: pageSize,
          include: { leaveType: { select: { name: true } }, reviewedBy: { select: { name: true } } },
        })
      : Promise.resolve([]),
    loadLeaveTypes(),
    employeeId
      ? db.leaveBalance.findMany({
          where: { employeeId, year: currentYear },
        })
      : Promise.resolve([]),
    employeeId
      ? db.leaveRequest.findMany({
          where: {
            employeeId,
            status: 'PENDING',
            startDate: { gte: yearStart, lte: yearEnd },
          },
          select: { leaveTypeId: true, days: true },
        })
      : Promise.resolve([]),
  ])

  const balanceCards = leaveTypes.map((lt) => {
    const bal = balances.find((b) => b.leaveTypeId === lt.id)
    const pendingDec = pendingRequests
      .filter((r) => r.leaveTypeId === lt.id)
      .reduce(
        (sum, r) => sum.add(new Prisma.Decimal(r.days.toString())),
        new Prisma.Decimal('0.00')
      )

    const credited = bal ? bal.credited.toNumber() : 0
    const carried = bal ? bal.carriedForward.toNumber() : 0
    const used = bal ? bal.used.toNumber() : 0

    const available = lt.isUnpaid
      ? 0
      : computeAvailableBalance({
          credited,
          carriedForward: carried,
          used,
          pending: pendingDec,
        }).available.toNumber()

    return {
      id: lt.id,
      name: lt.name,
      isUnpaid: lt.isUnpaid,
      available,
      credited,
      used,
      pending: pendingDec.toNumber(),
    }
  })

  const balanceRows: LeaveBalanceRowViewModel[] = balanceCards.map((bc) => ({
    id: bc.id,
    name: bc.name,
    isUnpaid: bc.isUnpaid,
    creditedDisplay: bc.isUnpaid ? '-' : String(bc.credited),
    usedDisplay: bc.isUnpaid ? '-' : String(bc.used),
    pendingDisplay: bc.isUnpaid ? '-' : String(bc.pending),
    availableDisplay: bc.isUnpaid ? '-' : String(bc.available),
  }))

  const leaveRows: LeaveRequestRowViewModel[] = myLeaves.map((l) => ({
    id: l.id,
    leaveTypeName: l.leaveType.name,
    startDateLabel: fmtDate(l.startDate),
    endDateLabel: fmtDate(l.endDate),
    daysDisplay: String(l.days),
    reason: l.reason,
    status: l.status,
    reviewerLabel: `${l.reviewedBy?.name ?? '-'}${l.reviewComment ? ` · ${l.reviewComment}` : ''}`,
  }))

  const hasApplyButton = Boolean(employeeId) && balanceCards.length > 0
  const hasHeaderActions = isAdmin || hasApplyButton

  return (
    <div className="space-y-4">
      <PageHeader
        title="My Leaves"
        breadcrumbs={[{ label: 'Leaves' }]}
        actions={
          hasHeaderActions ? (
            <>
              {isAdmin && <Button asChild variant="outline" className="min-h-11"><Link href="/leaves/approvals">Review Requests</Link></Button>}
              {hasApplyButton && <ApplyLeaveButton leaveTypes={balanceCards} />}
            </>
          ) : undefined
        }
      />

      {employeeId && balanceCards.length > 0 && (
        <section className="space-y-2">
          <h2 className="text-sm font-semibold text-foreground">Leave balance</h2>
          <Card>
            <CardContent className="p-0">
              <LeaveBalanceTable rows={balanceRows} />
            </CardContent>
          </Card>
        </section>
      )}

      <div className="space-y-2 min-w-0">
        <MyLeavesTable rows={leaveRows} />
        <PaginationControls
          page={page}
          pageSize={pageSize}
          total={total}
          baseUrl="/leaves"
        />
      </div>
    </div>
  )
}
