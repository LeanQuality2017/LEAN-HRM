export const dynamic = 'force-dynamic'

import { Prisma } from '@prisma/client'
import { db } from '@/lib/db'
import { requirePageAuth } from '@/lib/page-auth'
import { ASSET_ASSIGNMENT_OUTCOME, ASSET_STATUSES } from '@/lib/constants'
import {
  AssetsFilterBar,
  AssetsTableClient,
  RegisterAssetButton,
  type AssetRow,
} from './assets-client'

export default async function AssetsPage({
  searchParams,
}: {
  searchParams?: Promise<{ companyId?: string; status?: string; q?: string }>
}) {
  const auth = await requirePageAuth(['SUPER_ADMIN', 'COMPANY_ADMIN', 'HR'])
  const { role, administeredCompanyIds } = auth
  const isSuperAdmin = role === 'SUPER_ADMIN'
  const sp = searchParams ? await searchParams : {}
  const companyIdFilter = sp.companyId?.trim() || ''
  const statusFilter =
    sp.status && (ASSET_STATUSES as readonly string[]).includes(sp.status) ? sp.status : ''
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

  const where: Prisma.AssetWhereInput = {}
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

  if (statusFilter) {
    where.status = statusFilter
  }
  if (q) {
    where.OR = [
      { assetTag: { contains: q, mode: 'insensitive' } },
      { make: { contains: q, mode: 'insensitive' } },
      { model: { contains: q, mode: 'insensitive' } },
      { serialNumber: { contains: q, mode: 'insensitive' } },
    ]
  }

  const [rawAssets, rawEmployees] = await Promise.all([
    db.asset.findMany({
      where,
      orderBy: [{ createdAt: 'desc' }, { assetTag: 'asc' }],
      take: 100,
      include: {
        company: { select: { id: true, code: true, name: true } },
        assignments: {
          where: { outcome: ASSET_ASSIGNMENT_OUTCOME.ACTIVE },
          take: 1,
          select: {
            id: true,
            employeeId: true,
            issuedAt: true,
            issueCondition: true,
            acknowledgementRef: true,
            employee: {
              select: {
                id: true,
                employeeCode: true,
                status: true,
                user: { select: { name: true } },
              },
            },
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

  const assets: AssetRow[] = rawAssets.map((a) => ({
    ...a,
    assignments: a.assignments.map((asg) => ({
      ...asg,
      issuedAt: asg.issuedAt.toISOString(),
    })),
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
          <h1 className="text-xl font-bold">Asset Register</h1>
          <p className="text-sm text-muted-foreground">
            {assets.length} assets · company-owned hardware and custody history
          </p>
        </div>
        <RegisterAssetButton companies={companies} />
      </div>

      <AssetsFilterBar
        companies={companies}
        selectedCompanyId={companyIdFilter}
        selectedStatus={statusFilter}
        searchQuery={q}
      />

      <AssetsTableClient assets={assets} employees={employees} />
    </div>
  )
}
