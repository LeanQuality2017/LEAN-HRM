export const dynamic = 'force-dynamic'

import Link from 'next/link'
import { Prisma } from '@prisma/client'
import { db } from '@/lib/db'
import { requirePageAuth } from '@/lib/page-auth'
import { toZonedParts } from '@/lib/shared/timezone'
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { CalendarCheck } from 'lucide-react'
import { RunCarryForwardButton, RunLeaveAccrualButton } from './actions'

export default async function LeaveAccrualPage() {
  const auth = await requirePageAuth(['SUPER_ADMIN', 'COMPANY_ADMIN', 'HR'])
  const { role, administeredCompanyIds } = auth
  const isSuperAdmin = role === 'SUPER_ADMIN'

  const companies = isSuperAdmin
    ? await db.company.findMany({
        select: { id: true, code: true, name: true, timezone: true, isActive: true },
        orderBy: [{ createdAt: 'asc' }, { code: 'asc' }],
      })
    : administeredCompanyIds && administeredCompanyIds.length > 0
      ? await db.company.findMany({
          where: { id: { in: administeredCompanyIds } },
          select: { id: true, code: true, name: true, timezone: true, isActive: true },
          orderBy: [{ createdAt: 'asc' }, { code: 'asc' }],
        })
      : []

  const companyIds = companies.map((c) => c.id)
  const currentYear = toZonedParts(new Date().toISOString(), 'Asia/Kolkata').year

  const summaryByCompany = new Map<string, { rowCount: number; creditedSum: Prisma.Decimal }>()
  if (companyIds.length > 0) {
    const [leaveTypes, grouped] = await Promise.all([
      db.leaveType.findMany({
        where: { companyId: { in: companyIds } },
        select: { id: true, companyId: true },
      }),
      db.leaveBalance.groupBy({
        by: ['leaveTypeId'],
        where: {
          year: currentYear,
          leaveType: { companyId: { in: companyIds } },
        },
        _count: { _all: true },
        _sum: { credited: true },
      }),
    ])

    const ltToCompany = new Map(leaveTypes.map((lt) => [lt.id, lt.companyId]))
    for (const row of grouped) {
      const cid = ltToCompany.get(row.leaveTypeId)
      if (!cid) continue
      const prev = summaryByCompany.get(cid) ?? {
        rowCount: 0,
        creditedSum: new Prisma.Decimal('0.00'),
      }
      summaryByCompany.set(cid, {
        rowCount: prev.rowCount + row._count._all,
        creditedSum: prev.creditedSum.add(row._sum.credited ?? new Prisma.Decimal('0.00')),
      })
    }
  }

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between flex-wrap gap-2">
        <div>
          <h1 className="text-xl font-bold">Leave Accrual</h1>
          <p className="text-sm text-muted-foreground">
            Manually run idempotent monthly leave accrual for active employees in your scoped companies.
          </p>
        </div>
        <div className="flex items-center gap-2 flex-wrap">
          <Button asChild variant="outline" className="min-h-11">
            <Link href="/settings/shifts">Shifts</Link>
          </Button>
          <Button asChild variant="outline" className="min-h-11">
            <Link href="/settings/week-off">Week-Off Policy</Link>
          </Button>
        </div>
      </div>

      {companies.length === 0 ? (
        <Card>
          <CardContent className="p-10 text-center text-muted-foreground space-y-3">
            <CalendarCheck className="h-8 w-8 mx-auto opacity-40" />
            <p>No companies in your scope.</p>
          </CardContent>
        </Card>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          {companies.map((company) => {
            const tz = company.timezone || 'Asia/Kolkata'
            const zonedNow = toZonedParts(new Date().toISOString(), tz)
            const summary = summaryByCompany.get(company.id) ?? {
              rowCount: 0,
              creditedSum: new Prisma.Decimal('0.00'),
            }

            return (
              <Card key={company.id} className="min-w-0">
                <CardHeader className="pb-3 min-w-0 grid-cols-1">
                  <div className="flex items-start justify-between gap-2 min-w-0">
                    <div className="min-w-0">
                      <CardTitle className="text-base truncate">
                        <span className="font-mono">{company.code}</span> · {company.name}
                      </CardTitle>
                      <CardDescription className="truncate">{tz}</CardDescription>
                    </div>
                    {!company.isActive && (
                      <span className="text-xs font-medium text-muted-foreground shrink-0">
                        INACTIVE
                      </span>
                    )}
                  </div>
                </CardHeader>
                <CardContent className="space-y-4 min-w-0">
                  <div className="grid grid-cols-2 gap-3 rounded-md border p-3 text-sm">
                    <div className="min-w-0">
                      <p className="text-xs text-muted-foreground">{currentYear} Balance Rows</p>
                      <p className="font-semibold tabular-nums">{summary.rowCount}</p>
                    </div>
                    <div className="min-w-0">
                      <p className="text-xs text-muted-foreground">Total Credited</p>
                      <p className="font-semibold tabular-nums">{summary.creditedSum.toFixed(2)}</p>
                    </div>
                  </div>
                  {company.isActive && (
                    <>
                      <RunLeaveAccrualButton
                        company={{
                          id: company.id,
                          code: company.code,
                          name: company.name,
                          timezone: tz,
                        }}
                        defaultYear={zonedNow.year}
                        defaultMonth={zonedNow.month}
                      />
                      <RunCarryForwardButton
                        company={{
                          id: company.id,
                          code: company.code,
                          name: company.name,
                          timezone: tz,
                        }}
                        defaultYear={zonedNow.year}
                        defaultMonth={zonedNow.month}
                      />
                    </>
                  )}
                </CardContent>
              </Card>
            )
          })}
        </div>
      )}
    </div>
  )
}
