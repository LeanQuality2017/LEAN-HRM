export const dynamic = 'force-dynamic'

import { db } from '@/lib/db'
import { requirePageAuth } from '@/lib/page-auth'
import { Card, CardContent } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import Link from 'next/link'
import { SubmitReportButton } from './submit-button'
import { ReviewReportButton } from './review-button'
import { fmtDate } from '@/lib/constants'
import { FileText } from 'lucide-react'
import { PaginationControls } from '@/components/pagination-controls'

function reportStatusText(status: string) {
  const cls =
    status === 'REVIEWED'
      ? 'text-emerald-700 font-medium'
      : status === 'SUBMITTED'
        ? 'text-amber-700 font-medium'
        : 'text-muted-foreground'
  return <span className={`text-xs ${cls}`}>{status}</span>
}

export default async function WorkReportsPage({ searchParams }: { searchParams: Promise<{ scope?: string; companyId?: string; page?: string }> }) {
  const auth = await requirePageAuth(['SUPER_ADMIN', 'COMPANY_ADMIN', 'HR', 'MANAGER', 'EMPLOYEE'])
  const { role, employeeId, administeredCompanyIds } = auth
  const isSuperAdmin = role === 'SUPER_ADMIN'
  const isCompanyAdminOrHr = role === 'COMPANY_ADMIN' || role === 'HR'
  const sp = await searchParams
  const canReview = ['SUPER_ADMIN', 'COMPANY_ADMIN', 'HR', 'MANAGER'].includes(role)
  const scope = sp.scope ?? (canReview ? 'team' : 'mine')
  const page = Math.max(1, parseInt(sp.page || '1', 10) || 1)
  const pageSize = 25
  const skip = (page - 1) * pageSize

  const where: Record<string, unknown> = {}
  if (scope === 'mine') {
    if (employeeId) {
      where.employeeId = employeeId
    } else {
      where.id = '__none__'
    }
  } else {
    if (isSuperAdmin) {
      if (sp.companyId) where.companyId = sp.companyId
    } else if (isCompanyAdminOrHr) {
      if (!administeredCompanyIds || administeredCompanyIds.length === 0) {
        where.id = '__none__'
      } else {
        if (sp.companyId && administeredCompanyIds.includes(sp.companyId)) {
          where.companyId = sp.companyId
        } else {
          where.companyId = { in: administeredCompanyIds }
        }
      }
    } else if (role === 'MANAGER') {
      if (employeeId) {
        where.employee = { managerId: employeeId }
      } else {
        where.id = '__none__'
      }
    } else {
      where.id = '__none__'
    }
  }

  const [total, unreviewed, reports] = await Promise.all([
    db.dailyWorkReport.count({ where }),
    db.dailyWorkReport.count({ where: { ...where, status: 'SUBMITTED' } }),
    db.dailyWorkReport.findMany({
      where,
      orderBy: [{ date: 'desc' }, { createdAt: 'desc' }],
      skip,
      take: pageSize,
      include: {
        employee: { select: { employeeCode: true, user: { select: { name: true } } } },
        company: { select: { code: true } },
        comments: { orderBy: { createdAt: 'asc' }, include: { user: { select: { name: true } } } },
      },
    }),
  ])

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between flex-wrap gap-2">
        <div>
          <h1 className="text-xl font-bold">Work Reports</h1>
          <p className="text-sm text-muted-foreground">
            {scope === 'team' ? `${total} reports · ${unreviewed} awaiting review` : `Your daily EOD submissions (${total} total)`}
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          {canReview && (
            <>
              <Button asChild variant={scope === 'mine' ? 'outline' : 'default'} size="sm" className="min-h-11"><Link href="?scope=team">Team Reports</Link></Button>
              {employeeId && <Button asChild variant={scope === 'mine' ? 'default' : 'outline'} size="sm" className="min-h-11"><Link href="?scope=mine">My Reports</Link></Button>}
            </>
          )}
          {employeeId && <SubmitReportButton />}
        </div>
      </div>

      <Card>
        <CardContent className="p-0">
          <div className="divide-y divide-border max-h-[72vh] overflow-y-auto">
            {reports.map((r) => (
              <div key={r.id} className="p-3.5 hover:bg-muted/30">
                <div className="flex items-start justify-between gap-3 flex-wrap">
                  <div className="min-w-0">
                    <div className="flex items-center gap-2 flex-wrap">
                      {scope === 'team' && <span className="font-semibold text-sm">{r.employee.user.name}</span>}
                      {scope === 'team' && <span className="font-mono text-xs text-muted-foreground">{r.company.code}</span>}
                      <span className="text-sm font-medium tabular-nums">{fmtDate(r.date)}</span>
                      <span className="text-xs text-muted-foreground tabular-nums">· {r.hoursWorked}h</span>
                      {reportStatusText(r.status)}
                    </div>
                    <p className="text-sm mt-1.5 whitespace-pre-line">{r.tasks}</p>
                    {r.blockers && <p className="text-xs text-destructive mt-1">Blocker: {r.blockers}</p>}
                    {r.comments.map((c) => (
                      <p key={c.id} className="text-xs text-foreground/90 mt-1.5 border-l-2 border-teal-700/40 pl-2 py-0.5"><span className="font-medium">{c.user.name}</span>: {c.comment}</p>
                    ))}
                  </div>
                  {canReview && scope === 'team' && (
                    <div className="shrink-0">
                      <ReviewReportButton id={r.id} existing={r.comments[r.comments.length - 1]?.comment} />
                    </div>
                  )}
                </div>
              </div>
            ))}
            {!reports.length && (
              <div className="p-10 text-center text-muted-foreground space-y-2">
                <FileText className="h-8 w-8 mx-auto opacity-40" />
                <p className="text-sm font-medium text-foreground">No work reports found</p>
                <p className="text-xs">Submitted daily EOD reports will appear here.</p>
              </div>
            )}
          </div>
          <PaginationControls
            page={page}
            pageSize={pageSize}
            total={total}
            baseUrl="/work-reports"
            searchParams={{ scope, companyId: sp.companyId }}
          />
        </CardContent>
      </Card>
    </div>
  )
}
