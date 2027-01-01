export const dynamic = 'force-dynamic'

import { pendingEncashments } from '@/lib/leave/reservations-runner'
import { Prisma } from '@prisma/client'
import { db } from '@/lib/db'
import { requirePageAuth } from '@/lib/page-auth'
import { Card, CardContent } from '@/components/ui/card'
import { ApplyLeaveButton } from './apply-button'
import { PageHeader } from '@/components/page-header'
import {
  LeaveBalanceTable,
  LeaveEncashmentSection,
  MyLeavesTable,
  type LeaveBalanceRowViewModel,
  type LeaveEncashmentRowViewModel,
  type LeaveRequestRowViewModel,
} from './leaves-table-columns'
import { fmtDate } from '@/lib/constants'
import Link from 'next/link'
import { Button } from '@/components/ui/button'
import { PaginationControls } from '@/components/pagination-controls'
import {
  computeAvailableBalance,
  formatLeaveDays,
  getLeaveYear,
  getLeaveYearBoundaries,
} from '@/lib/leave'

export default async function LeavesPage({ searchParams }: { searchParams?: Promise<{ page?: string }> }) {
  const auth = await requirePageAuth(['SUPER_ADMIN', 'COMPANY_ADMIN', 'HR', 'EMPLOYEE'])
  const { role, employeeId, administeredCompanyIds, employedCompanyIds } = auth
  const isSuperAdmin = role === 'SUPER_ADMIN'
  const isAdmin = ['SUPER_ADMIN', 'COMPANY_ADMIN'].includes(role)
  const sp = searchParams ? await searchParams : {}
  const page = Math.max(1, parseInt(sp.page || '1', 10) || 1)
  const pageSize = 25
  const skip = (page - 1) * pageSize

  // Compute live balances and pending requests for the current leave year
  const currentYear = getLeaveYear(new Date())
  const { yearStart, yearEnd } = getLeaveYearBoundaries(currentYear)

  // Leave types: scoped to authorized employment scope for staff self-service;
  // delegated company scope (UserCompanyScope) for administrative views; never fetch all without explicit group-wide authority.
  const loadLeaveTypes = (): Promise<{ id: string; name: string; daysPerYear: number; companyId: string; isUnpaid: boolean; isEncashable: boolean }[]> => {
    if (employeeId && employedCompanyIds.length > 0) {
      return db.leaveType.findMany({
        where: { companyId: { in: employedCompanyIds }, isActive: true },
        select: { id: true, name: true, daysPerYear: true, companyId: true, isUnpaid: true, isEncashable: true },
      })
    }
    if (!employeeId) {
      if (isSuperAdmin) {
        return db.leaveType.findMany({
          where: { isActive: true },
          select: { id: true, name: true, daysPerYear: true, companyId: true, isUnpaid: true, isEncashable: true },
        })
      }
      if (administeredCompanyIds && administeredCompanyIds.length > 0) {
        return db.leaveType.findMany({
          where: { companyId: { in: administeredCompanyIds }, isActive: true },
          select: { id: true, name: true, daysPerYear: true, companyId: true, isUnpaid: true, isEncashable: true },
        })
      }
    }
    return Promise.resolve([])
  }

  const [total, myLeaves, leaveTypes, balances, pendingRequests, reservations, myEncashments] = await Promise.all([
    employeeId ? db.leaveRequest.count({ where: { employeeId } }) : Promise.resolve(0),
    employeeId
      ? db.leaveRequest.findMany({
          where: { employeeId },
          orderBy: { createdAt: 'desc' },
          skip,
          take: pageSize,
          include: {
            leaveType: { select: { name: true } },
            reviewedBy: { select: { name: true } },
            cancellationReviewedBy: { select: { name: true } },
          },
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
          select: { leaveTypeId: true, deductibleDays: true },
        })
      : Promise.resolve([]),
    employeeId
      ? pendingEncashments(db, employeeId, currentYear, { companyId: { in: employedCompanyIds } })
      : new Map<string, Prisma.Decimal>(),
    employeeId
      ? db.leaveEncashmentRequest.findMany({
          where: { employeeId, year: currentYear },
          orderBy: { createdAt: 'desc' },
          take: 25,
          include: {
            leaveType: { select: { name: true } },
            reviewedBy: { select: { name: true } },
          },
        })
      : Promise.resolve([]),
  ])

  const balanceCards = leaveTypes.map((lt) => {
    const bal = balances.find((b) => b.leaveTypeId === lt.id)
    const pendingDec = pendingRequests
      .filter((r) => r.leaveTypeId === lt.id)
      .reduce(
        (sum, r) => sum.add(new Prisma.Decimal(r.deductibleDays.toString())),
        reservations.get(lt.id) ?? new Prisma.Decimal(0)
      )

    const credited = bal?.credited ?? 0
    const carried = bal?.carriedForward ?? 0
    const used = bal?.used ?? 0
    const encashed = bal?.encashed ?? 0
    const lapsed = bal?.lapsed ?? 0

    const available = lt.isUnpaid
      ? new Prisma.Decimal(0)
      : computeAvailableBalance({
          credited,
          carriedForward: carried,
          used,
          encashed,
          lapsed,
          pending: pendingDec,
        }).available

    return {
      id: lt.id,
      name: lt.name,
      isUnpaid: lt.isUnpaid,
      isEncashable: lt.isEncashable,
      available: formatLeaveDays(available),
      credited: formatLeaveDays(credited),
      carried: formatLeaveDays(carried),
      used: formatLeaveDays(used),
      encashed: formatLeaveDays(encashed),
      lapsed: formatLeaveDays(lapsed),
      pending: formatLeaveDays(pendingDec),
    }
  })

  const balanceRows: LeaveBalanceRowViewModel[] = balanceCards.map((bc) => ({
    id: bc.id,
    name: bc.name,
    isUnpaid: bc.isUnpaid,
    isEncashable: bc.isEncashable,
    creditedDisplay: bc.isUnpaid ? '-' : bc.credited,
    carriedForwardDisplay: bc.isUnpaid ? '-' : bc.carried,
    usedDisplay: bc.isUnpaid ? '-' : bc.used,
    encashedDisplay: bc.isUnpaid ? '-' : bc.encashed,
    lapsedDisplay: bc.isUnpaid ? '-' : bc.lapsed,
    pendingDisplay: bc.isUnpaid ? '-' : bc.pending,
    availableDisplay: bc.isUnpaid ? '-' : bc.available,
  }))

  const leaveRows: LeaveRequestRowViewModel[] = myLeaves.map((l) => ({
    id: l.id,
    leaveTypeName: l.leaveType.name,
    startDateLabel: fmtDate(l.startDate),
    endDateLabel: fmtDate(l.endDate),
    daysDisplay: formatLeaveDays(l.deductibleDays),
    reason: l.reason,
    status: l.status,
    cancellationStatus: l.cancellationStatus,
    cancellationReason: l.cancellationReason,
    cancellationReviewComment: l.cancellationReviewComment,
    canCancel:
      l.status === 'PENDING' ||
      (l.status === 'APPROVED' && l.cancellationStatus !== 'PENDING_CANCEL'),
    reviewerLabel: `${l.cancellationReviewedBy?.name ?? l.reviewedBy?.name ?? '-'}${
      l.cancellationReviewComment ?? l.reviewComment
        ? ` · ${l.cancellationReviewComment ?? l.reviewComment}`
        : ''
    }`,
  }))

  const encashableTypes = balanceCards
    .filter((bc) => !bc.isUnpaid && bc.isEncashable && bc.available !== '0.00')
    .map((bc) => ({ id: bc.id, name: bc.name, available: bc.available }))

  const encashmentRows: LeaveEncashmentRowViewModel[] = myEncashments.map((e) => ({
    id: e.id,
    leaveTypeName: e.leaveType.name,
    daysDisplay: formatLeaveDays(e.days),
    reason: e.reason,
    status: e.status,
    reviewLabel: `${e.reviewedBy?.name ?? '-'}${e.reviewComment ? ` · ${e.reviewComment}` : ''}`,
    createdLabel: fmtDate(e.createdAt),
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
          {reservations.size > 0 && (
            <p className="text-xs text-muted-foreground">Pending includes leave and encashment requests.</p>
          )}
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

      {employeeId && (encashableTypes.length > 0 || encashmentRows.length > 0) && (
        <LeaveEncashmentSection
          encashableTypes={encashableTypes}
          rows={encashmentRows}
        />
      )}
    </div>
  )
}
