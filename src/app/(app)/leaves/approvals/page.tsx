export const dynamic = 'force-dynamic'

import { db } from '@/lib/db'
import { requirePageAuth } from '@/lib/page-auth'
import { Card, CardContent } from '@/components/ui/card'
import { ReviewButtons } from './review-buttons'
import { fmtDate } from '@/lib/constants'
import { CalendarX } from 'lucide-react'
import { PaginationControls } from '@/components/pagination-controls'

export default async function LeaveApprovalsPage({ searchParams }: { searchParams?: Promise<{ page?: string }> }) {
  const auth = await requirePageAuth(['SUPER_ADMIN', 'COMPANY_ADMIN', 'HR', 'MANAGER'])
  const { role, employeeId, administeredCompanyIds } = auth
  const isSuperAdmin = role === 'SUPER_ADMIN'
  const isCompanyAdminOrHr = role === 'COMPANY_ADMIN' || role === 'HR'
  const sp = searchParams ? await searchParams : {}
  const page = Math.max(1, parseInt(sp.page || '1', 10) || 1)
  const pageSize = 25
  const skip = (page - 1) * pageSize

  let where: Record<string, unknown> = { status: 'PENDING' }

  if (isSuperAdmin) {
    where = { status: 'PENDING' }
  } else if (isCompanyAdminOrHr) {
    if (!administeredCompanyIds || administeredCompanyIds.length === 0) {
      where = { id: '__none__' }
    } else {
      where = {
        status: 'PENDING',
        employee: {
          assignments: {
            some: {
              companyId: { in: administeredCompanyIds },
            },
          },
        },
      }
    }
  } else if (role === 'MANAGER') {
    if (employeeId) {
      where = {
        status: 'PENDING',
        employee: { managerId: employeeId },
      }
    } else {
      where = { id: '__none__' }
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

  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-xl font-bold">Leave Approvals</h1>
        <p className="text-sm text-muted-foreground">
          {role === 'MANAGER' ? 'Pending requests from your direct reports' : 'All pending leave requests'}
        </p>
      </div>

      <Card>
        <CardContent className="p-0">
          <div className="overflow-x-auto max-h-[70vh] overflow-y-auto">
            <table className="w-full text-sm">
              <thead className="sticky top-0 bg-muted/80 backdrop-blur z-10 text-left">
                <tr>
                  <th scope="col" className="p-3 font-medium">Employee</th>
                  <th scope="col" className="p-3 font-medium">Type</th>
                  <th scope="col" className="p-3 font-medium">Dates</th>
                  <th scope="col" className="p-3 text-right font-medium">Days</th>
                  <th scope="col" className="p-3 font-medium">Reason</th>
                  <th scope="col" className="p-3 font-medium">Applied</th>
                  <th scope="col" className="p-3 text-right font-medium">Action</th>
                </tr>
              </thead>
              <tbody>
                {requests.map((l) => (
                  <tr key={l.id} className="border-t hover:bg-muted/40">
                    <td className="p-3">
                      <div className="font-medium">{l.employee.user.name}</div>
                      <div className="text-xs font-mono text-muted-foreground">{l.employee.employeeCode}</div>
                    </td>
                    <td className="p-3">{l.leaveType.name}</td>
                    <td className="p-3 whitespace-nowrap tabular-nums">{fmtDate(l.startDate)} to {fmtDate(l.endDate)}</td>
                    <td className="p-3 text-right tabular-nums font-medium">{l.days}</td>
                    <td className="p-3 max-w-[220px] truncate" title={l.reason}>{l.reason}</td>
                    <td className="p-3 whitespace-nowrap text-xs text-muted-foreground tabular-nums">{fmtDate(l.createdAt)}</td>
                    <td className="p-3 text-right"><ReviewButtons id={l.id} /></td>
                  </tr>
                ))}
                {!requests.length && (
                  <tr><td colSpan={7} className="p-8 text-center text-muted-foreground"><CalendarX className="h-8 w-8 mx-auto mb-2 opacity-40" />No pending leave requests.</td></tr>
                )}
              </tbody>
            </table>
          </div>
          <PaginationControls
            page={page}
            pageSize={pageSize}
            total={total}
            baseUrl="/leaves/approvals"
          />
        </CardContent>
      </Card>
    </div>
  )
}
