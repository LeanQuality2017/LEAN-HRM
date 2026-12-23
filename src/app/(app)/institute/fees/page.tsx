import { redirect } from 'next/navigation'
import { db } from '@/lib/db'
import { getAuth } from '@/lib/api-auth'
import { ADMIN_ROLES, ROLES } from '@/lib/constants'
import { queryFeeDashboard } from '@/lib/institute/fee-dashboard'
import { buildInstituteCompanyFilter, getOptionalInstituteScope } from '@/lib/institute/scope'
import { serializeMoney } from '@/lib/shared/money'
import { FeesDashboardClient } from './fees-dashboard-client'

export default async function FeesPage() {
  const auth = await getAuth()
  if (!auth) redirect('/login')
  const role = auth.role
  const canRecord = ADMIN_ROLES.includes(role)
  const canExport = ADMIN_ROLES.includes(role)
  const canVoid = role === ROLES.SUPER_ADMIN
  const scopeIds = await getOptionalInstituteScope(auth)
  const scopeFilter = buildInstituteCompanyFilter(scopeIds)

  const now = new Date()
  const defaultExportFrom = new Date(now.getTime() - 365 * 86400000).toISOString().slice(0, 10)
  const defaultExportTo = now.toISOString().slice(0, 10)

  const [initialData, courses, batches, students] = await Promise.all([
    queryFeeDashboard(scopeIds, { page: 1, pageSize: 25 }),
    db.course.findMany({
      where: scopeFilter,
      orderBy: { name: 'asc' },
      select: { id: true, name: true, code: true, fee: true },
    }),
    db.batch.findMany({
      where: scopeFilter,
      orderBy: { startDate: 'desc' },
      select: { id: true, name: true, courseId: true },
    }),
    canRecord
      ? db.student.findMany({
          where: { ...scopeFilter, archivedAt: null },
          orderBy: { name: 'asc' },
          select: { id: true, name: true, code: true },
        })
      : Promise.resolve([]),
  ])

  return (
    <FeesDashboardClient
      initialData={initialData}
      courses={courses.map((c) => ({ ...c, fee: serializeMoney(c.fee) }))}
      batches={batches}
      students={students}
      canRecord={canRecord}
      canVoid={canVoid}
      canExport={canExport}
      defaultExportFrom={defaultExportFrom}
      defaultExportTo={defaultExportTo}
    />
  )
}
