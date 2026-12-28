export const dynamic = 'force-dynamic'

import Link from 'next/link'
import { redirect } from 'next/navigation'
import { db } from '@/lib/db'
import { requirePageAuth } from '@/lib/page-auth'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { ToggleCompanyButton } from './actions'
import { fmtDate } from '@/lib/constants'
import { Building2, Users, CalendarCheck, GraduationCap, ArrowRight } from 'lucide-react'

export default async function CompaniesPage() {
  const auth = await requirePageAuth(['SUPER_ADMIN', 'COMPANY_ADMIN', 'HR'])
  const isSuperAdmin = auth.role === 'SUPER_ADMIN'
  const scopedIds = isSuperAdmin ? null : auth.administeredCompanyIds

  if (!isSuperAdmin && (!scopedIds || scopedIds.length === 0)) {
    redirect('/dashboard')
  }

  const where = scopedIds ? { id: { in: scopedIds } } : {}
  const companies = await db.company.findMany({
    where,
    orderBy: { createdAt: 'asc' },
    select: {
      id: true,
      name: true,
      code: true,
      type: true,
      address: true,
      isActive: true,
      createdAt: true,
      _count: { select: { assignments: true, attendance: true } },
    },
  })

  const instituteCompanyIds = companies.filter((c) => c.type === 'INSTITUTE').map((c) => c.id)
  const studentCounts = instituteCompanyIds.length > 0
    ? await db.student.groupBy({
        by: ['companyId'],
        where: { companyId: { in: instituteCompanyIds }, archivedAt: null },
        _count: { _all: true },
      })
    : []
  const studentCountByCompany = Object.fromEntries(
    studentCounts.map((row) => [row.companyId, row._count._all])
  )
  const statMap = Object.fromEntries(
    companies.map((c) => [
      c.id,
      {
        employees: c._count.assignments,
        students: c.type === 'INSTITUTE' ? (studentCountByCompany[c.id] ?? 0) : 0,
      },
    ])
  )

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between flex-wrap gap-2">
        <div>
          <h1 className="text-xl font-bold">Group Companies</h1>
          <p className="text-sm text-muted-foreground">
            {isSuperAdmin ? `Super admin · ${companies.length} companies in the group` : 'Your assigned companies'}
          </p>
        </div>
      </div>

      <div data-tour="companies-grid" className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
        {companies.map((c) => (
          <Card key={c.id} className={c.isActive ? '' : 'opacity-60'}>
            <CardHeader className="pb-2 flex-row items-start justify-between space-y-0">
              <div>
                <CardTitle className="text-sm flex items-center gap-2">
                  <Building2 className="h-4 w-4 text-foreground" /> {c.name}
                </CardTitle>
                <p className="text-xs text-muted-foreground mt-0.5 tabular-nums"><span className="font-mono">{c.code}</span> · joined {fmtDate(c.createdAt)}</p>
              </div>
              <div className="flex flex-col items-end gap-0.5 text-right">
                <span className={`text-xs font-medium ${c.type === 'INSTITUTE' ? 'text-foreground' : 'text-muted-foreground'}`}>
                  {c.type === 'INSTITUTE' ? 'Training & Placement' : 'Company'}
                </span>
                {!c.isActive && <span className="text-xs font-medium text-destructive">DISABLED</span>}
              </div>
            </CardHeader>
            <CardContent>
              <div className="grid grid-cols-2 gap-2 text-sm">
                <div className="rounded-md bg-muted/60 p-2 flex items-center gap-2">
                  <Users className="h-4 w-4 text-muted-foreground" />
                  <div>
                    <div className="font-semibold tabular-nums">{statMap[c.id]?.employees ?? 0}</div>
                    <div className="text-[10px] text-muted-foreground">employees</div>
                  </div>
                </div>
                <div className="rounded-md bg-muted/60 p-2 flex items-center gap-2">
                  <CalendarCheck className="h-4 w-4 text-muted-foreground" />
                  <div>
                    <div className="font-semibold tabular-nums">{c._count.attendance}</div>
                    <div className="text-[10px] text-muted-foreground">attendance logs</div>
                  </div>
                </div>
                {c.type === 'INSTITUTE' && (
                  <div className="rounded-md bg-muted/60 p-2 flex items-center gap-2 col-span-2">
                    <GraduationCap className="h-4 w-4 text-muted-foreground" />
                    <div>
                      <div className="font-semibold tabular-nums">{statMap[c.id]?.students ?? 0}</div>
                      <div className="text-[10px] text-muted-foreground">students</div>
                    </div>
                  </div>
                )}
              </div>
              {c.address && <p className="text-xs text-muted-foreground mt-2">{c.address}</p>}
              <div className="mt-3 flex items-center justify-between gap-2 pt-2 border-t border-border">
                <Button asChild size="sm" variant="outline" className="min-h-11 text-xs">
                  <Link href={`/companies/${c.id}`}>
                    Manage & Drill Down <ArrowRight className="h-3 w-3 ml-1" />
                  </Link>
                </Button>
                {isSuperAdmin && (
                  <div className="flex items-center gap-1.5">
                    <ToggleCompanyButton id={c.id} isActive={c.isActive} />
                  </div>
                )}
              </div>
            </CardContent>
          </Card>
        ))}
      </div>
    </div>
  )
}
