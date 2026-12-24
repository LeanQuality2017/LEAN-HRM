import { redirect } from 'next/navigation'
import { db } from '@/lib/db'
import { getAuth } from '@/lib/api-auth'
import { Card, CardContent } from '@/components/ui/card'
import { NewAssessmentButton, EnterResultsButton } from './actions'
import { fmtDate } from '@/lib/constants'
import { ClipboardCheck } from 'lucide-react'
import { getOptionalInstituteScope, buildInstituteCompanyFilter } from '@/lib/institute/scope'
import { formatShownOfTotal } from '@/lib/institute/summary'

const ASSESSMENT_DISPLAY_LIMIT = 100

export default async function AssessmentsPage() {
  const auth = await getAuth()
  if (!auth) redirect('/login')
  const scopeIds = await getOptionalInstituteScope(auth)
  const scopeFilter = buildInstituteCompanyFilter(scopeIds)

  const [assessments, totalAssessments, batches, batchStudents] = await Promise.all([
    db.assessment.findMany({
      where: scopeFilter,
      orderBy: { date: 'desc' },
      take: ASSESSMENT_DISPLAY_LIMIT,
      include: {
        batch: { select: { name: true, course: { select: { name: true, code: true } } } },
        results: { include: { student: { select: { name: true, code: true } } } },
      },
    }),
    db.assessment.count({ where: scopeFilter }),
    db.batch.findMany({
      where: scopeFilter,
      include: { course: { select: { name: true } } },
      orderBy: { startDate: 'desc' },
    }),
    db.studentEnrollment.findMany({
      where: { ...scopeFilter, student: { archivedAt: null } },
      include: { student: { select: { id: true, name: true, code: true } } },
    }),
  ])
  const studentsByBatch = new Map<string, { id: string; name: string; code: string }[]>()
  for (const en of batchStudents) {
    const list = studentsByBatch.get(en.batchId) ?? []
    list.push(en.student)
    studentsByBatch.set(en.batchId, list)
  }

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between flex-wrap gap-2">
        <div>
          <h1 className="text-xl font-bold">Assessments</h1>
          <p className="text-sm text-muted-foreground tabular-nums">
            {assessments.length < totalAssessments
              ? `Showing latest ${assessments.length} of ${totalAssessments} assessments across all batches`
              : `${totalAssessments} ${totalAssessments === 1 ? 'assessment' : 'assessments'} across all batches`}
          </p>
        </div>
        <NewAssessmentButton batches={batches.map((b) => ({ id: b.id, name: `${b.name} (${b.course.name})` }))} />
      </div>

      <div className="grid gap-3 md:grid-cols-2">
        {assessments.map((a) => {
          const avg = a.results.length ? Math.round(a.results.reduce((s, r) => s + r.score, 0) / a.results.length) : null
          return (
            <Card key={a.id}>
              <CardContent className="p-4">
                <div className="flex items-start justify-between gap-2 flex-wrap">
                  <div>
                    <div className="font-semibold text-sm">{a.title}</div>
                    <p className="text-xs text-muted-foreground mt-0.5 tabular-nums">
                      <span className="font-mono">{a.batch.course.code}</span> · {a.batch.name} · {fmtDate(a.date)}
                    </p>
                  </div>
                  <div className="flex items-center gap-3 text-xs tabular-nums">
                    <span className="text-muted-foreground">{a.results.length} graded</span>
                    {a.passingScore != null && <span className="text-muted-foreground">pass {a.passingScore}/{a.maxScore}</span>}
                    {avg !== null && <span className="font-medium text-foreground">avg {avg}/{a.maxScore}</span>}
                  </div>
                </div>
                <div className="mt-3 flex flex-wrap gap-1.5">
                  {a.results.slice(0, 8).map((r) => (
                    <span key={r.id} className="text-[11px] rounded-md border border-border bg-muted/40 px-2 py-0.5 tabular-nums">
                      {r.student.name.split(' ')[0]}: <b>{r.score}</b>
                    </span>
                  ))}
                  {a.results.length > 8 && <span className="text-[11px] text-muted-foreground self-center tabular-nums">+{a.results.length - 8} more</span>}
                </div>
                <div className="mt-3">
                  <EnterResultsButton assessment={{ id: a.id, title: a.title, maxScore: a.maxScore }} students={studentsByBatch.get(a.batchId) ?? []} />
                </div>
              </CardContent>
            </Card>
          )
        })}
        {!assessments.length && (
          <div className="p-10 text-center text-muted-foreground md:col-span-2"><ClipboardCheck className="h-8 w-8 mx-auto mb-2 opacity-40" />No assessments yet.</div>
        )}
      </div>
      <p className="text-xs text-muted-foreground tabular-nums">
        {formatShownOfTotal(assessments.length, totalAssessments, 'assessments')}
      </p>
    </div>
  )
}
