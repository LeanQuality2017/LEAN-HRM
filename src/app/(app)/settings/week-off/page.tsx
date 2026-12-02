export const dynamic = 'force-dynamic'

import Link from 'next/link'
import { db } from '@/lib/db'
import { requirePageAuth } from '@/lib/page-auth'
import { Card, CardContent } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { CalendarOff } from 'lucide-react'
import { formatWeeklyOffDays, workingDaysPerWeek } from '@/lib/calendar/week-off'
import { EditWeekOffButton } from './actions'

export default async function WeekOffPage() {
  const auth = await requirePageAuth(['SUPER_ADMIN', 'COMPANY_ADMIN', 'HR'])
  const { role, administeredCompanyIds } = auth
  const isSuperAdmin = role === 'SUPER_ADMIN'
  const canEdit = role === 'SUPER_ADMIN' || role === 'COMPANY_ADMIN'

  const companies = isSuperAdmin
    ? await db.company.findMany({
        select: { id: true, code: true, name: true, timezone: true, isActive: true, weeklyOffDays: true },
        orderBy: [{ createdAt: 'asc' }, { code: 'asc' }],
      })
    : administeredCompanyIds && administeredCompanyIds.length > 0
      ? await db.company.findMany({
          where: { id: { in: administeredCompanyIds } },
          select: { id: true, code: true, name: true, timezone: true, isActive: true, weeklyOffDays: true },
          orderBy: [{ createdAt: 'asc' }, { code: 'asc' }],
        })
      : []

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between flex-wrap gap-2">
        <div>
          <h1 className="text-xl font-bold">Week-Off Policy</h1>
          <p className="text-sm text-muted-foreground">
            Weekly off days per company.{' '}
            {canEdit
              ? 'Changes apply to attendance and payroll calendars.'
              : 'Read-only view for your assigned companies.'}
          </p>
        </div>
        <div className="flex items-center gap-2 flex-wrap">
          <Button asChild variant="outline" className="min-h-11">
            <Link href="/settings/shifts">Shifts</Link>
          </Button>
          <Button asChild variant="outline" className="min-h-11">
            <Link href="/settings/holidays">Holidays</Link>
          </Button>
        </div>
      </div>

      {companies.length === 0 ? (
        <Card>
          <CardContent className="p-10 text-center text-muted-foreground space-y-3">
            <CalendarOff className="h-8 w-8 mx-auto opacity-40" />
            <p>No companies in your scope.</p>
          </CardContent>
        </Card>
      ) : (
        <Card>
          <CardContent className="p-0">
            <div className="overflow-x-auto max-h-[70vh] overflow-y-auto">
              <table className="w-full text-sm">
                <thead className="sticky top-0 bg-muted/80 backdrop-blur z-10 text-left">
                  <tr>
                    <th scope="col" className="p-3 font-medium">Company</th>
                    <th scope="col" className="p-3 font-medium">Timezone</th>
                    <th scope="col" className="p-3 font-medium">Weekly Off Days</th>
                    <th scope="col" className="p-3 font-medium text-right">Working Week</th>
                    {canEdit && (
                      <th scope="col" className="p-3 font-medium text-right">Actions</th>
                    )}
                  </tr>
                </thead>
                <tbody>
                  {companies.map((company) => (
                    <tr key={company.id} className="border-t hover:bg-muted/40">
                      <td className="p-3 font-medium">
                        <div className="flex items-center gap-2">
                          <span>
                            <span className="font-mono">{company.code}</span> · {company.name}
                          </span>
                          {!company.isActive && (
                            <span className="text-xs font-medium text-muted-foreground">INACTIVE</span>
                          )}
                        </div>
                      </td>
                      <td className="p-3 text-muted-foreground">
                        {company.timezone}
                      </td>
                      <td className="p-3">
                        <span className="tabular-nums">
                          {formatWeeklyOffDays(company.weeklyOffDays)}
                        </span>
                      </td>
                      <td className="p-3 text-right tabular-nums">
                        {workingDaysPerWeek(company.weeklyOffDays)} days / week
                      </td>
                      {canEdit && (
                        <td className="p-3 text-right">
                          <EditWeekOffButton
                            company={{
                              id: company.id,
                              code: company.code,
                              name: company.name,
                              weeklyOffDays: company.weeklyOffDays,
                            }}
                          />
                        </td>
                      )}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </CardContent>
        </Card>
      )}
    </div>
  )
}
