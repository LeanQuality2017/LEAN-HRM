import { redirect } from 'next/navigation'
import { db } from '@/lib/db'
import { getAuth } from '@/lib/api-auth'
import { Card, CardContent } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { Button } from '@/components/ui/button'
import { AddStudentButton, EditStudentButton } from './actions'
import { fmtMoney, HR_ROLES, ROLES, STUDENT_STATUS } from '@/lib/constants'
import { Download, GraduationCap, Search } from 'lucide-react'
import { getOptionalInstituteScope, buildInstituteCompanyFilter } from '@/lib/institute/scope'
import { netConfirmedFromRows } from '@/lib/institute/fee-ledger'
import { serializeMoney } from '@/lib/shared/money'

function statusText(s: string) {
  const map: Record<string, string> = {
    [STUDENT_STATUS.ENQUIRY]: 'text-amber-700 font-medium',
    [STUDENT_STATUS.ENROLLED]: 'text-foreground font-medium',
    [STUDENT_STATUS.IN_TRAINING]: 'text-foreground font-medium',
    [STUDENT_STATUS.TRAINED]: 'text-foreground font-medium',
    [STUDENT_STATUS.PLACED]: 'text-success font-medium',
    [STUDENT_STATUS.DROPPED]: 'text-muted-foreground',
  }
  return <span className={`text-xs ${map[s] ?? 'text-muted-foreground'}`}>{s.replaceAll('_', ' ')}</span>
}

export default async function StudentsPage({ searchParams }: { searchParams: Promise<{ q?: string }> }) {
  const auth = await getAuth()
  if (!auth) redirect('/login')
  const role = auth.role
  const canExport = HR_ROLES.includes(role)
  const scopeIds = await getOptionalInstituteScope(auth)
  const scopeFilter = buildInstituteCompanyFilter(scopeIds)

  const sp = await searchParams
  const q = sp.q?.toLowerCase() ?? ''

  const [students, batches] = await Promise.all([
    db.student.findMany({
      where: q
        ? {
            ...scopeFilter,
            OR: [
              { name: { contains: q, mode: 'insensitive' } },
              { code: { contains: q, mode: 'insensitive' } },
              { email: { contains: q, mode: 'insensitive' } },
            ],
          }
        : scopeFilter,
      orderBy: { createdAt: 'desc' },
      take: 200,
      include: {
        enrollments: { include: { batch: { include: { course: { select: { name: true } } } } } },
        payments: { select: { amount: true, kind: true, status: true } },
        placements: { select: { companyName: true, role: true } },
        user: { select: { email: true } },
      },
    }),
    db.batch.findMany({
      where: scopeFilter,
      include: { course: { select: { name: true } } },
      orderBy: { startDate: 'desc' },
    }),
  ])

  const batchOptions = batches.map((b) => ({ id: b.id, name: `${b.name} (${b.course.name})` }))

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between flex-wrap gap-2">
        <div>
          <h1 className="text-xl font-bold">Students</h1>
          <p className="text-sm text-muted-foreground">{students.length} students · Training & Placement Institute</p>
        </div>
        <div className="flex gap-2 items-center flex-wrap w-full sm:w-auto">
          <form className="relative flex-1 sm:flex-initial">
            <Search className="h-4 w-4 absolute left-2.5 top-3.5 text-muted-foreground" />
            <Input name="q" defaultValue={sp.q ?? ''} placeholder="Search name / code / email" aria-label="Search students" className="pl-8 w-full sm:w-56 min-h-11" />
          </form>
          {canExport && (
            <Button asChild variant="outline" size="sm" className="min-h-11">
              <a href="/api/export/students" download>
                <Download className="h-4 w-4 mr-1" /> Export CSV
              </a>
            </Button>
          )}
          {role === ROLES.HR && !!scopeIds?.length && <AddStudentButton batches={batchOptions} />}
        </div>
      </div>

      <Card>
        <CardContent className="p-0">
          <div className="overflow-x-auto max-h-[70vh] overflow-y-auto">
            <table className="w-full text-sm">
              <thead className="sticky top-0 bg-muted/80 backdrop-blur z-10 text-left">
                <tr>
                  <th scope="col" className="p-3 font-medium">Student</th>
                  <th scope="col" className="p-3 font-medium">Batch / Course</th>
                  <th scope="col" className="p-3 font-medium">Qualification</th>
                  <th scope="col" className="p-3 font-medium text-right">Fees Paid</th>
                  <th scope="col" className="p-3 font-medium">Status</th>
                  <th scope="col" className="p-3 font-medium">Placement</th>
                  <th scope="col" className="p-3 font-medium">Contact Email</th>
                  <th scope="col" className="p-3 font-medium text-right"><span className="sr-only">Actions</span></th>
                </tr>
              </thead>
              <tbody>
                {students.map((s) => {
                  const totalPaid = serializeMoney(netConfirmedFromRows(s.payments))
                  const enr = s.enrollments[0]
                  const plc = s.placements[0]
                  return (
                    <tr key={s.id} className="border-t border-border hover:bg-muted/40">
                      <td className="p-3">
                        <div className="font-medium">{s.name}</div>
                        <div className="text-xs text-muted-foreground"><span className="font-mono">{s.code}</span> {s.phone ? `· ${s.phone}` : ''}</div>
                      </td>
                      <td className="p-3 text-xs">{enr ? <><span className="font-medium">{enr.batch.name}</span><br /><span className="text-muted-foreground">{enr.batch.course.name}</span></> : <span className="text-muted-foreground">Not enrolled</span>}</td>
                      <td className="p-3 text-xs">{s.qualification ?? '—'}</td>
                      <td className="p-3 text-right font-medium tabular-nums">{fmtMoney(totalPaid)}</td>
                      <td className="p-3">{statusText(s.status)}</td>
                      <td className="p-3 text-xs">{plc ? `${plc.companyName} (${plc.role})` : '—'}</td>
                      <td className="p-3 text-xs">{s.email || s.user?.email ? <span>{s.email || s.user?.email}</span> : <span className="text-muted-foreground">—</span>}</td>
                      <td className="p-3 text-right"><EditStudentButton student={{ id: s.id, name: s.name, status: s.status, phone: s.phone ?? '', qualification: s.qualification ?? '', batchId: enr?.batchId ?? null }} batches={batchOptions} /></td>
                    </tr>
                  )
                })}
                {!students.length && (
                  <tr><td colSpan={8} className="p-10 text-center text-muted-foreground"><GraduationCap className="h-8 w-8 mx-auto mb-2 opacity-40" />No students found.</td></tr>
                )}
              </tbody>
            </table>
          </div>
        </CardContent>
      </Card>
      <p className="text-xs text-muted-foreground tabular-nums">
        {students.length > 0 ? `Showing 1 to ${students.length} of ${students.length} records` : 'Showing 0 of 0 records'}
      </p>
    </div>
  )
}
