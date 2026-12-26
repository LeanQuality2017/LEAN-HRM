export const dynamic = 'force-dynamic'

import Link from 'next/link'
import { EXCLUDE_OWNER_EMPLOYEE_WHERE } from '@/lib/employees/owner-eligibility'
import { db } from '@/lib/db'
import { requirePageAuth } from '@/lib/page-auth'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Clock } from 'lucide-react'
import { NewShiftButton, EditShiftButton, DeleteShiftButton, AssignShiftButton } from './actions'
import { isOvernightShift, formatMultiplier } from '@/lib/shifts/format'

export default async function ShiftsPage() {
  const auth = await requirePageAuth(['SUPER_ADMIN', 'COMPANY_ADMIN', 'HR'])
  const { role, administeredCompanyIds } = auth
  const isSuperAdmin = role === 'SUPER_ADMIN'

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

  const [shifts, rawEmployees] = await Promise.all([
    db.shift.findMany({
      where: companies.length ? { companyId: { in: companyIds } } : { id: '__none__' },
      orderBy: [{ company: { code: 'asc' } }, { isDefault: 'desc' }, { name: 'asc' }],
      include: {
        company: { select: { id: true, code: true, name: true } },
        _count: { select: { assignments: true } },
      },
    }),
    db.employee.findMany({
      where: companies.length
        ? {
            assignments: { some: { companyId: { in: companyIds } } },
            status: 'ACTIVE',
            ...EXCLUDE_OWNER_EMPLOYEE_WHERE,
          }
        : { id: '__none__' },
      select: {
        id: true,
        employeeCode: true,
        user: { select: { name: true } },
        assignments: {
          select: { companyId: true, isPrimary: true, company: { select: { code: true } } },
          orderBy: { isPrimary: 'desc' },
        },
      },
      orderBy: { employeeCode: 'asc' },
    }),
  ])

  const employees = rawEmployees.map((emp) => ({
    id: emp.id,
    name: emp.user.name,
    code: emp.employeeCode,
    companyCode: emp.assignments[0]?.company.code ?? '-',
  }))

  const shiftsByCompany = new Map<string, typeof shifts>()
  for (const shift of shifts) {
    const existing = shiftsByCompany.get(shift.companyId) ?? []
    existing.push(shift)
    shiftsByCompany.set(shift.companyId, existing)
  }

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between flex-wrap gap-2">
        <div>
          <h1 className="text-xl font-bold">Shifts</h1>
          <p className="text-sm text-muted-foreground">
            {shifts.length} shifts across {companies.length} companies
          </p>
        </div>
        <div className="flex items-center gap-2 flex-wrap">
          <Button asChild variant="outline" className="min-h-11">
            <Link href="/settings/holidays">Manage holidays</Link>
          </Button>
          <Button asChild variant="outline" className="min-h-11">
            <Link href="/settings/week-off">Week-off policy</Link>
          </Button>
          <NewShiftButton companies={companies} />
        </div>
      </div>

      {shifts.length === 0 ? (
        <Card>
          <CardContent className="p-10 text-center text-muted-foreground space-y-3">
            <Clock className="h-8 w-8 mx-auto opacity-40" />
            <p>No shifts yet. Create the first shift for a company.</p>
            <div>
              <NewShiftButton companies={companies} />
            </div>
          </CardContent>
        </Card>
      ) : (
        <div className="space-y-4">
          {companies.map((company) => {
            const companyShifts = shiftsByCompany.get(company.id) ?? []
            const companyLabel = `${company.code} · ${company.name}`

            return (
              <Card key={company.id}>
                <CardHeader className="pb-2">
                  <CardTitle className="text-sm font-mono">{companyLabel}</CardTitle>
                </CardHeader>
                <CardContent className="p-0">
                  <div className="overflow-x-auto max-h-[70vh] overflow-y-auto">
                    <table className="w-full text-sm">
                      <thead className="sticky top-0 bg-muted/80 backdrop-blur z-10 text-left">
                        <tr>
                          <th scope="col" className="p-3 font-medium">Name</th>
                          <th scope="col" className="p-3 font-medium">Timings</th>
                          <th scope="col" className="p-3 font-medium">Break</th>
                          <th scope="col" className="p-3 font-medium">Grace</th>
                          <th scope="col" className="p-3 font-medium">Week-off pay</th>
                          <th scope="col" className="p-3 font-medium">Employees</th>
                          <th scope="col" className="p-3 font-medium">Default</th>
                          <th scope="col" className="p-3 font-medium">Actions</th>
                        </tr>
                      </thead>
                      <tbody>
                        {companyShifts.map((shift) => {
                          const overnight = isOvernightShift(shift.startTime, shift.endTime)
                          return (
                            <tr key={shift.id} className="border-t hover:bg-muted/40">
                              <td className="p-3 font-medium">{shift.name}</td>
                              <td className="p-3 whitespace-nowrap tabular-nums">
                                <span>{shift.startTime} - {shift.endTime}</span>
                                {overnight && (
                                  <span className="ml-2 text-xs font-medium text-muted-foreground">
                                    overnight
                                  </span>
                                )}
                              </td>
                              <td className="p-3 whitespace-nowrap tabular-nums">{shift.breakMinutes} min</td>
                              <td className="p-3 whitespace-nowrap tabular-nums">{shift.graceMinutes} min</td>
                              <td className="p-3 whitespace-nowrap tabular-nums">
                                {formatMultiplier(shift.weekoffMultiplier.toString())}
                              </td>
                              <td className="p-3 whitespace-nowrap tabular-nums">
                                {shift._count.assignments === 0 ? (
                                  <span className="text-muted-foreground">Not assigned yet</span>
                                ) : (
                                  shift._count.assignments
                                )}
                              </td>
                              <td className="p-3">
                                {shift.isDefault ? (
                                  <span className="text-xs font-medium text-foreground">
                                    Default
                                  </span>
                                ) : (
                                  <span className="text-muted-foreground">-</span>
                                )}
                              </td>
                              <td className="p-3">
                                <div className="flex items-center gap-1">
                                  <AssignShiftButton
                                    shift={{ id: shift.id, name: shift.name }}
                                    employees={employees}
                                  />
                                  <EditShiftButton
                                    companyLabel={companyLabel}
                                    shift={{
                                      id: shift.id,
                                      name: shift.name,
                                      startTime: shift.startTime,
                                      endTime: shift.endTime,
                                      breakMinutes: shift.breakMinutes,
                                      graceMinutes: shift.graceMinutes,
                                      isDefault: shift.isDefault,
                                      weekoffMultiplier: shift.weekoffMultiplier.toString(),
                                    }}
                                  />
                                  <DeleteShiftButton
                                    shift={{
                                      id: shift.id,
                                      name: shift.name,
                                      _count: { assignments: shift._count.assignments },
                                    }}
                                  />
                                </div>
                              </td>
                            </tr>
                          )
                        })}
                        {companyShifts.length === 0 && (
                          <tr className="border-t">
                            <td colSpan={8} className="p-6 text-center text-muted-foreground">
                              No shifts yet for this company.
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
