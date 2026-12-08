export const dynamic = 'force-dynamic'

import { Prisma } from '@prisma/client'
import { db } from '@/lib/db'
import { requirePageAuth } from '@/lib/page-auth'
import { TRAINING_STATUS, TRAINING_STATUSES } from '@/lib/constants'
import { deriveTrainingComplianceState } from '@/lib/training/status'
import {
  AssignTrainingButton,
  TrainingFilterBar,
  TrainingTableClient,
  type TrainingRow,
} from './training-client'

export default async function TrainingPage({
  searchParams,
}: {
  searchParams?: Promise<{
    companyId?: string
    status?: string
    complianceState?: string
    q?: string
  }>
}) {
  const auth = await requirePageAuth(['SUPER_ADMIN', 'COMPANY_ADMIN', 'HR'])
  const { role, administeredCompanyIds } = auth
  const isSuperAdmin = role === 'SUPER_ADMIN'
  const sp = searchParams ? await searchParams : {}

  const companyIdFilter = sp.companyId?.trim() || ''
  const statusFilter =
    sp.status && (TRAINING_STATUSES as readonly string[]).includes(sp.status) ? sp.status : ''
  const complianceFilter =
    sp.complianceState && ['OVERDUE', 'EXPIRED', 'EXPIRING_SOON'].includes(sp.complianceState)
      ? sp.complianceState
      : ''
  const q = sp.q?.trim() || ''

  const companies = isSuperAdmin
    ? await db.company.findMany({
        where: { isActive: true },
        select: { id: true, code: true, name: true },
        orderBy: { createdAt: 'asc' },
      })
    : administeredCompanyIds && administeredCompanyIds.length > 0
      ? await db.company.findMany({
          where: { id: { in: administeredCompanyIds }, isActive: true },
          select: { id: true, code: true, name: true },
          orderBy: { createdAt: 'asc' },
        })
      : []

  const allowedCompanyIds = companies.map((c) => c.id)
  const now = new Date()
  const expiringHorizon = new Date(now.getTime() + 30 * 24 * 60 * 60 * 1000)

  const where: Prisma.EmployeeTrainingWhereInput = {}
  if (!isSuperAdmin) {
    if (!administeredCompanyIds || administeredCompanyIds.length === 0) {
      where.id = '__none__'
    } else if (companyIdFilter && administeredCompanyIds.includes(companyIdFilter)) {
      where.companyId = companyIdFilter
    } else {
      where.companyId = { in: administeredCompanyIds }
    }
  } else if (companyIdFilter) {
    where.companyId = companyIdFilter
  }

  if (statusFilter) where.status = statusFilter
  if (complianceFilter === 'OVERDUE') {
    where.status = { in: [TRAINING_STATUS.ASSIGNED, TRAINING_STATUS.IN_PROGRESS] }
    where.dueDate = { lt: now }
  } else if (complianceFilter === 'EXPIRED') {
    where.status = TRAINING_STATUS.COMPLETED
    where.expiresAt = { lt: now }
  } else if (complianceFilter === 'EXPIRING_SOON') {
    where.status = TRAINING_STATUS.COMPLETED
    where.expiresAt = { gte: now, lte: expiringHorizon }
  }

  if (q) {
    where.OR = [
      { courseName: { contains: q, mode: 'insensitive' } },
      { provider: { contains: q, mode: 'insensitive' } },
      { certificateRef: { contains: q, mode: 'insensitive' } },
      { employee: { employeeCode: { contains: q, mode: 'insensitive' } } },
      { employee: { user: { name: { contains: q, mode: 'insensitive' } } } },
    ]
  }

  const [rawRows, rawEmployees] = await Promise.all([
    db.employeeTraining.findMany({
      where,
      orderBy: [{ createdAt: 'desc' }],
      take: 100,
      include: {
        company: { select: { id: true, code: true, name: true } },
        employee: {
          select: {
            id: true,
            employeeCode: true,
            status: true,
            user: { select: { name: true } },
          },
        },
      },
    }),
    allowedCompanyIds.length > 0
      ? db.employee.findMany({
          where: {
            status: 'ACTIVE',
            assignments: { some: { companyId: { in: allowedCompanyIds } } },
          },
          orderBy: { employeeCode: 'asc' },
          select: {
            id: true,
            employeeCode: true,
            user: { select: { name: true } },
            assignments: { select: { companyId: true } },
          },
        })
      : Promise.resolve([]),
  ])

  const rows: TrainingRow[] = rawRows.map((r) => ({
    id: r.id,
    companyId: r.companyId,
    employeeId: r.employeeId,
    courseName: r.courseName,
    category: r.category,
    isMandatory: r.isMandatory,
    status: r.status,
    complianceState: deriveTrainingComplianceState(r, now),
    dueDate: r.dueDate ? r.dueDate.toISOString() : null,
    completedAt: r.completedAt ? r.completedAt.toISOString() : null,
    expiresAt: r.expiresAt ? r.expiresAt.toISOString() : null,
    provider: r.provider,
    certificateRef: r.certificateRef,
    company: r.company,
    employee: r.employee,
  }))

  const employees = rawEmployees.map((e) => ({
    id: e.id,
    employeeCode: e.employeeCode,
    name: e.user.name,
    companyIds: e.assignments.map((a) => a.companyId),
  }))

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between flex-wrap gap-2">
        <div>
          <h1 className="text-xl font-bold">Employee Training & Compliance</h1>
          <p className="text-sm text-muted-foreground">
            {rows.length} records · internal company-scoped training and renewal history
          </p>
        </div>
        <AssignTrainingButton companies={companies} employees={employees} />
      </div>

      <TrainingFilterBar
        companies={companies}
        selectedCompanyId={companyIdFilter}
        selectedStatus={statusFilter}
        selectedCompliance={complianceFilter}
        searchQuery={q}
      />

      <TrainingTableClient rows={rows} companies={companies} employees={employees} />
    </div>
  )
}
