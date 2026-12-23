export const dynamic = 'force-dynamic'

import { redirect } from 'next/navigation'
import { db } from '@/lib/db'
import { getAuth } from '@/lib/api-auth'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { NewCourseButton, NewBatchButton, BatchStatusSelect, BatchAttendanceButton } from './actions'
import { fmtDate, fmtMoney } from '@/lib/constants'
import { BookOpen } from 'lucide-react'
import { getOptionalInstituteScope, buildInstituteCompanyFilter } from '@/lib/institute/scope'
import { serializeMoney } from '@/lib/shared/money'

export default async function CoursesPage() {
  const auth = await getAuth()
  if (!auth) redirect('/login')
  const scopeIds = await getOptionalInstituteScope(auth)
  const scopeFilter = buildInstituteCompanyFilter(scopeIds)

  const [courses, batches] = await Promise.all([
    db.course.findMany({ where: scopeFilter, orderBy: { name: 'asc' } }),
    db.batch.findMany({
      where: scopeFilter,
      orderBy: { startDate: 'desc' },
      include: { course: { select: { name: true, code: true } }, _count: { select: { enrollments: { where: { status: 'ACTIVE' } } } } },
    }),
  ])

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between flex-wrap gap-2">
        <div>
          <h1 className="text-xl font-bold">Courses & Batches</h1>
          <p className="text-sm text-muted-foreground">{courses.length} courses · {batches.length} batches</p>
        </div>
        <div className="flex gap-2 flex-wrap">
          <NewBatchButton courses={courses.map((c) => ({ id: c.id, name: `${c.code} · ${c.name}` }))} />
          <NewCourseButton />
        </div>
      </div>

      <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
        {courses.map((c) => (
          <Card key={c.id}>
            <CardHeader className="pb-2">
              <CardTitle className="text-sm">{c.name}</CardTitle>
              <p className="text-xs text-muted-foreground tabular-nums">
                <span className="font-mono">{c.code}</span> · {c.durationWeeks} weeks · <span className="font-semibold text-foreground">{fmtMoney(serializeMoney(c.fee))}</span>
              </p>
            </CardHeader>
            <CardContent>
              <p className="text-xs text-muted-foreground line-clamp-2">{c.description ?? '—'}</p>
            </CardContent>
          </Card>
        ))}
      </div>

      <Card>
        <CardHeader className="pb-2"><CardTitle className="text-sm">All Batches</CardTitle></CardHeader>
        <CardContent className="p-0">
          <div className="overflow-x-auto max-h-[50vh] overflow-y-auto">
            <table className="w-full text-sm">
              <thead className="sticky top-0 bg-muted/80 backdrop-blur z-10 text-left">
                <tr>
                  <th scope="col" className="p-3 font-medium">Batch</th>
                  <th scope="col" className="p-3 font-medium">Course</th>
                  <th scope="col" className="p-3 font-medium text-right">Dates</th>
                  <th scope="col" className="p-3 font-medium text-right">Enrolled / Capacity</th>
                  <th scope="col" className="p-3 font-medium">Status</th>
                  <th scope="col" className="p-3 font-medium text-right">Actions</th>
                </tr>
              </thead>
              <tbody>
                {batches.map((b) => (
                  <tr key={b.id} className="border-t border-border hover:bg-muted/40">
                    <td className="p-3 font-medium">{b.name}</td>
                    <td className="p-3"><span className="font-mono text-xs text-muted-foreground mr-1.5">{b.course.code}</span>{b.course.name}</td>
                    <td className="p-3 text-right whitespace-nowrap text-xs tabular-nums">{fmtDate(b.startDate)} → {b.endDate ? fmtDate(b.endDate) : '—'}</td>
                    <td className="p-3 text-right tabular-nums">{b._count.enrollments} / {b.capacity}</td>
                    <td className="p-3"><BatchStatusSelect id={b.id} status={b.status} /></td>
                    <td className="p-3 text-right"><BatchAttendanceButton batchId={b.id} batchName={b.name} /></td>
                  </tr>
                ))}
                {!batches.length && (
                  <tr><td colSpan={6} className="p-10 text-center text-muted-foreground"><BookOpen className="h-8 w-8 mx-auto mb-2 opacity-40" />No batches yet.</td></tr>
                )}
              </tbody>
            </table>
          </div>
        </CardContent>
      </Card>
      <p className="text-xs text-muted-foreground tabular-nums">
        {batches.length > 0 ? `Showing 1 to ${batches.length} of ${batches.length} records` : 'Showing 0 of 0 records'}
      </p>
    </div>
  )
}
