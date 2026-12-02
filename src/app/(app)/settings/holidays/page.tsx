export const dynamic = 'force-dynamic'

import Link from 'next/link'
import { db } from '@/lib/db'
import { requirePageAuth } from '@/lib/page-auth'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { CalendarDays } from 'lucide-react'
import { YearSelector, NewHolidayButton, EditHolidayButton, DeleteHolidayButton } from './actions'
import { formatHolidayDate, formatHolidayDay, toHolidayDateInput } from '@/lib/holidays/format'

export default async function HolidaysPage({
  searchParams,
}: {
  searchParams?: Promise<{ year?: string }>
}) {
  const auth = await requirePageAuth(['SUPER_ADMIN', 'COMPANY_ADMIN', 'HR'])
  const isSuperAdmin = auth.role === 'SUPER_ADMIN'
  const { administeredCompanyIds } = auth

  const currentYear = new Date().getFullYear()
  const sp = searchParams ? await searchParams : {}
  const parsedYear = sp.year ? parseInt(sp.year, 10) : NaN
  const year = !isNaN(parsedYear) && parsedYear >= 1900 && parsedYear <= 2200 ? parsedYear : currentYear

  const yearOptions = Array.from(
    new Set([currentYear - 2, currentYear - 1, currentYear, currentYear + 1, currentYear + 2, year])
  ).sort((a, b) => a - b)

  const companies = isSuperAdmin
    ? await db.company.findMany({ select: { id: true, name: true, code: true }, orderBy: { createdAt: 'asc' } })
    : administeredCompanyIds && administeredCompanyIds.length > 0
      ? await db.company.findMany({
          where: { id: { in: administeredCompanyIds } },
          select: { id: true, name: true, code: true },
          orderBy: { createdAt: 'asc' },
        })
      : []

  const companyIds = companies.map((c) => c.id)
  const startOfYear = new Date(Date.UTC(year, 0, 1, 0, 0, 0))
  const endOfYear = new Date(Date.UTC(year, 11, 31, 23, 59, 59, 999))

  const holidays = await db.holiday.findMany({
    where: companies.length
      ? { companyId: { in: companyIds }, date: { gte: startOfYear, lte: endOfYear } }
      : { id: '__none__' },
    orderBy: [{ date: 'asc' }],
    include: { company: { select: { code: true, name: true } } },
  })

  const holidaysByCompany = new Map<string, typeof holidays>()
  for (const holiday of holidays) {
    const existing = holidaysByCompany.get(holiday.companyId) ?? []
    existing.push(holiday)
    holidaysByCompany.set(holiday.companyId, existing)
  }

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between flex-wrap gap-2">
        <div>
          <h1 className="text-xl font-bold">Holidays</h1>
          <p className="text-sm text-muted-foreground">
            {holidays.length} holidays in {year}
          </p>
        </div>
        <div className="flex items-center gap-2 flex-wrap">
          <Button asChild variant="outline" className="min-h-11">
            <Link href="/settings/shifts">Shifts</Link>
          </Button>
          <Button asChild variant="outline" className="min-h-11">
            <Link href="/settings/week-off">Week-off policy</Link>
          </Button>
          <YearSelector year={year} years={yearOptions} />
          {isSuperAdmin && <NewHolidayButton companies={companies} />}
        </div>
      </div>

      {holidays.length === 0 ? (
        <Card>
          <CardContent className="p-10 text-center text-muted-foreground space-y-3">
            <CalendarDays className="h-8 w-8 mx-auto opacity-40" />
            <p>
              {isSuperAdmin
                ? `No holidays recorded for ${year}. Add the first one.`
                : `No holidays recorded for ${year}.`}
            </p>
            {isSuperAdmin && (
              <div>
                <NewHolidayButton companies={companies} />
              </div>
            )}
          </CardContent>
        </Card>
      ) : (
        <div className="space-y-4">
          {companies.map((company) => {
            const companyHolidays = holidaysByCompany.get(company.id) ?? []
            const companyLabel = `${company.code} · ${company.name}`

            return (
              <Card key={company.id}>
                <CardHeader className="pb-2">
                  <CardTitle className="text-sm">
                    <span className="font-mono">{company.code}</span> · {company.name}
                  </CardTitle>
                </CardHeader>
                <CardContent className="p-0">
                  <div className="overflow-x-auto max-h-[70vh] overflow-y-auto">
                    <table className="w-full text-sm">
                      <thead className="sticky top-0 bg-muted/80 backdrop-blur z-10 text-left">
                        <tr>
                          <th scope="col" className="p-3 font-medium">Date</th>
                          <th scope="col" className="p-3 font-medium">Day</th>
                          <th scope="col" className="p-3 font-medium">Holiday</th>
                          <th scope="col" className="p-3 font-medium">Optional</th>
                          {isSuperAdmin && <th scope="col" className="p-3 font-medium">Actions</th>}
                        </tr>
                      </thead>
                      <tbody>
                        {companyHolidays.map((holiday) => {
                          const dateText = formatHolidayDate(holiday.date)
                          const dayText = formatHolidayDay(holiday.date)
                          const dateInput = toHolidayDateInput(holiday.date)

                          return (
                            <tr key={holiday.id} className="border-t hover:bg-muted/40">
                              <td className="p-3 whitespace-nowrap tabular-nums">{dateText}</td>
                              <td className="p-3 whitespace-nowrap text-muted-foreground">{dayText}</td>
                              <td className="p-3 font-medium">{holiday.name}</td>
                              <td className="p-3">
                                {holiday.isOptional ? (
                                  <span className="text-xs font-medium text-muted-foreground">
                                    Optional
                                  </span>
                                ) : (
                                  <span className="text-muted-foreground">-</span>
                                )}
                              </td>
                              {isSuperAdmin && (
                                <td className="p-3">
                                  <div className="flex items-center gap-1">
                                    <EditHolidayButton
                                      isSuperAdmin={isSuperAdmin}
                                      companyLabel={companyLabel}
                                      holiday={{
                                        id: holiday.id,
                                        name: holiday.name,
                                        dateInput,
                                        isOptional: holiday.isOptional,
                                      }}
                                    />
                                    <DeleteHolidayButton
                                      isSuperAdmin={isSuperAdmin}
                                      holiday={{
                                        id: holiday.id,
                                        name: holiday.name,
                                      }}
                                    />
                                  </div>
                                </td>
                              )}
                            </tr>
                          )
                        })}
                        {companyHolidays.length === 0 && (
                          <tr className="border-t">
                            <td colSpan={isSuperAdmin ? 5 : 4} className="p-6 text-center text-muted-foreground">
                              No holidays recorded for {year}.
                            </td>
                          </tr>
                        )}
                      </tbody>
                    </table>
                  </div>
                </CardContent>
              </Card>
            )
          })}
        </div>
      )}
    </div>
  )
}
