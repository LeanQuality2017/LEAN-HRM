import type { ReactNode } from 'react'
import { redirect } from 'next/navigation'
import { db } from '@/lib/db'
import { getAuth } from '@/lib/api-auth'
import { Card, CardContent } from '@/components/ui/card'
import { StatCard } from '@/components/stat-card'
import { RecordPlacementButton } from './actions'
import { PlacementWorkspace } from './placement-workspace'
import { ADMIN_ROLES, fmtDate, fmtMoney } from '@/lib/constants'
import { Handshake, TrendingUp, IndianRupee } from 'lucide-react'
import { getOptionalInstituteScope, buildInstituteCompanyFilter } from '@/lib/institute/scope'
import { computeAverageFromSumCount, formatShownOfTotal } from '@/lib/institute/summary'
import { serializeMoney } from '@/lib/shared/money'

const PLACEMENT_DISPLAY_LIMIT = 200

function placementStatusText(status: string) {
  const map: Record<string, string> = {
    JOINED: 'text-success font-medium',
    PLACED: 'text-success font-medium',
    WITHDRAWN: 'text-destructive font-medium',
  }
  return <span className={`text-xs ${map[status] ?? 'text-muted-foreground'}`}>{status}</span>
}

// Next's generated PageProps check rejects optional props (`| undefined`).
// Keep a no-arg overload for direct page tests and the props overload for Next.
export default async function PlacementsPage(): Promise<ReactNode>
export default async function PlacementsPage({
  searchParams,
}: {
  searchParams?: Promise<{ tab?: string; referral?: string }>
}): Promise<ReactNode>
export default async function PlacementsPage({
  searchParams,
}: {
  searchParams?: Promise<{ tab?: string; referral?: string }>
} = {}) {
  const query = await searchParams
  const auth = await getAuth()
  if (!auth) redirect('/login')
  const scopeIds = await getOptionalInstituteScope(auth)
  const scopeFilter = { ...buildInstituteCompanyFilter(scopeIds), archivedAt: null }

  const [placements, totalPlacements, salaryAgg, students, placedCount, allStudents] =
    await Promise.all([
      db.placement.findMany({
        where: scopeFilter,
        orderBy: { placedAt: 'desc' },
        take: PLACEMENT_DISPLAY_LIMIT,
        include: { student: { select: { name: true, code: true, qualification: true } } },
      }),
      db.placement.count({ where: scopeFilter }),
      db.placement.aggregate({
        where: { ...scopeFilter, status: 'JOINED', salary: { not: null } },
        _sum: { salary: true },
        _count: { salary: true },
      }),
      db.student.findMany({
        where: { ...scopeFilter, archivedAt: null, status: { in: ['TRAINED', 'IN_TRAINING', 'ENROLLED'] } },
        orderBy: { name: 'asc' },
        select: { id: true, name: true, code: true },
      }),
      db.student.count({ where: { ...scopeFilter, archivedAt: null, OR: [
        { placements: { some: { status: 'JOINED', archivedAt: null } } },
        { placementReferrals: { some: { status: 'JOINED', actualJoiningDate: { not: null }, confirmedBy: { not: null } } } },
      ] } }),
      db.student.count({ where: { ...scopeFilter, archivedAt: null } }),
    ])

  const avgSalary = computeAverageFromSumCount(salaryAgg._sum.salary, salaryAgg._count.salary)

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between flex-wrap gap-2">
        <div>
          <h1 className="text-xl font-bold">Placements</h1>
          <p className="text-sm text-muted-foreground">Placement cell track record</p>
        </div>
        <RecordPlacementButton students={students} />
      </div>

      <PlacementWorkspace initialTab={query?.tab === 'followups' || query?.referral ? 'followups' : 'overview'} canExport={ADMIN_ROLES.includes(auth.role)} />
      <h2 className="font-semibold">Legacy records and overall student placement rate</h2>
      <div className="grid gap-3 sm:grid-cols-3">
        <StatCard title="Placement Rate" value={allStudents ? `${Math.round((placedCount / allStudents) * 100)}%` : '—'} sub={`${placedCount} of ${allStudents} students`} icon={TrendingUp} tone="good" />
        <StatCard title="Legacy records" value={totalPlacements} icon={Handshake} />
        <StatCard title="Avg CTC (legacy joined)" value={avgSalary !== null ? fmtMoney(avgSalary) : '—'} icon={IndianRupee} />
      </div>

      <Card>
        <CardContent className="p-0">
          <div className="overflow-x-auto max-h-[60vh] overflow-y-auto">
            <table className="w-full text-sm">
              <thead className="sticky top-0 bg-muted/80 backdrop-blur z-10 text-left">
                <tr>
                  <th scope="col" className="p-3 font-medium">Student</th>
                  <th scope="col" className="p-3 font-medium">Company</th>
                  <th scope="col" className="p-3 font-medium">Role</th>
                  <th scope="col" className="p-3 font-medium text-right">CTC</th>
                  <th scope="col" className="p-3 font-medium text-right">Placed On</th>
                  <th scope="col" className="p-3 font-medium">Status</th>
                </tr>
              </thead>
              <tbody>
                {placements.map((p) => (
                  <tr key={p.id} className="border-t border-border hover:bg-muted/40">
                    <td className="p-3">
                      <div className="font-medium">{p.student.name}</div>
                      <div className="text-xs text-muted-foreground"><span className="font-mono">{p.student.code}</span> · {p.student.qualification ?? '—'}</div>
                    </td>
                    <td className="p-3 font-medium">{p.companyName}</td>
                    <td className="p-3">{p.role}</td>
                    <td className="p-3 text-right font-semibold tabular-nums">{p.salary != null ? fmtMoney(serializeMoney(p.salary)) : '—'}</td>
                    <td className="p-3 text-right whitespace-nowrap text-xs tabular-nums">{fmtDate(p.placedAt)}</td>
                    <td className="p-3">{placementStatusText(p.status)}</td>
                  </tr>
                ))}
                {!placements.length && (
                  <tr><td colSpan={6} className="p-10 text-center text-muted-foreground"><Handshake className="h-8 w-8 mx-auto mb-2 opacity-40" />No placements recorded yet.</td></tr>
                )}
              </tbody>
            </table>
          </div>
        </CardContent>
      </Card>
      <p className="text-xs text-muted-foreground tabular-nums">
        {formatShownOfTotal(placements.length, totalPlacements, 'records')}
      </p>


    </div>
  )
}
