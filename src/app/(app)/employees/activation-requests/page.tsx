export const dynamic = 'force-dynamic'

import Link from 'next/link'
import { ArrowLeft } from 'lucide-react'
import { Prisma } from '@prisma/client'
import { db } from '@/lib/db'
import { requirePageAuth } from '@/lib/page-auth'
import { PageHeader } from '@/components/page-header'
import { Button } from '@/components/ui/button'
import { ROLES } from '@/lib/constants'
import { ACTIVATION_REQUEST_STATUSES } from '@/lib/employees/activation'
import {
  ActivationRequestsClient,
  type ActivationRequestRow,
  type EligibleEmployeeOpt,
} from './activation-requests-client'

const PAGE_SIZE = 20

export default async function ActivationRequestsPage({
  searchParams,
}: {
  searchParams?: Promise<{ page?: string; status?: string; q?: string }>
}) {
  const auth = await requirePageAuth(['SUPER_ADMIN', 'COMPANY_ADMIN', 'HR'])
  const { role, administeredCompanyIds } = auth
  const isSuperAdmin = role === ROLES.SUPER_ADMIN
  const sp = searchParams ? await searchParams : {}

  const page = Math.max(1, Number.parseInt(sp.page || '1', 10) || 1)
  const statusFilter =
    sp.status && (ACTIVATION_REQUEST_STATUSES as readonly string[]).includes(sp.status.toUpperCase())
      ? sp.status.toUpperCase()
      : ''
  const q = sp.q?.trim() ?? ''

  const where: Prisma.EmployeeActivationRequestWhereInput = {}
  if (!isSuperAdmin) {
    if (!administeredCompanyIds || administeredCompanyIds.length === 0) {
      where.id = '__none__'
    } else {
      where.companyId = { in: administeredCompanyIds }
    }
  }
  if (statusFilter) where.status = statusFilter
  if (q) {
    where.OR = [
      { employee: { employeeCode: { contains: q, mode: 'insensitive' } } },
      { employee: { user: { name: { contains: q, mode: 'insensitive' } } } },
      { employee: { user: { email: { contains: q, mode: 'insensitive' } } } },
    ]
  }

  const eligibleWhere: Prisma.EmployeeWhereInput = {
    user: { role: ROLES.EMPLOYEE, isActive: false, passwordHash: '' },
    ...(isSuperAdmin
      ? {}
      : administeredCompanyIds && administeredCompanyIds.length > 0
        ? { assignments: { some: { companyId: { in: administeredCompanyIds }, isActive: true } } }
        : { id: '__none__' }),
  }

  const [total, items, eligibleEmployees] = await Promise.all([
    db.employeeActivationRequest.count({ where }),
    db.employeeActivationRequest.findMany({
      where,
      orderBy: [{ createdAt: 'desc' }],
      skip: (page - 1) * PAGE_SIZE,
      take: PAGE_SIZE,
      select: {
        id: true,
        employeeId: true,
        companyId: true,
        status: true,
        version: true,
        notes: true,
        decisionReason: true,
        submittedAt: true,
        reviewedAt: true,
        createdAt: true,
        employee: {
          select: {
            employeeCode: true,
            designation: true,
            user: { select: { name: true, email: true } },
          },
        },
        company: { select: { code: true, name: true } },
        requestedBy: { select: { id: true, name: true } },
        reviewedBy: { select: { name: true } },
        invitations: {
          select: {
            id: true,
            status: true,
            expiresAt: true,
            sentAt: true,
            usedAt: true,
            revokedAt: true,
            deliveryError: true,
          },
          orderBy: { createdAt: 'desc' },
          take: 1,
        },
      },
    }),
    db.employee.findMany({
      where: eligibleWhere,
      orderBy: { employeeCode: 'asc' },
      select: {
        id: true,
        employeeCode: true,
        user: { select: { name: true, email: true } },
        assignments: {
          where: { isActive: true },
          select: { companyId: true, company: { select: { code: true, name: true } } },
          orderBy: { isPrimary: 'desc' },
        },
      },
    }),
  ])

  const rows: ActivationRequestRow[] = items.map((r) => ({
    id: r.id,
    employeeId: r.employeeId,
    companyId: r.companyId,
    employeeName: r.employee.user.name,
    employeeCode: r.employee.employeeCode,
    employeeEmail: r.employee.user.email,
    designation: r.employee.designation,
    companyCode: r.company.code,
    companyName: r.company.name,
    status: r.status,
    version: r.version,
    notes: r.notes,
    decisionReason: r.decisionReason,
    requestedById: r.requestedBy.id,
    requestedByName: r.requestedBy.name,
    reviewedByName: r.reviewedBy?.name ?? null,
    submittedAt: r.submittedAt ? r.submittedAt.toISOString() : null,
    reviewedAt: r.reviewedAt ? r.reviewedAt.toISOString() : null,
    createdAt: r.createdAt.toISOString(),
    latestInvitation: r.invitations[0]
      ? {
          id: r.invitations[0].id,
          status: r.invitations[0].status,
          expiresAt: r.invitations[0].expiresAt.toISOString(),
          deliveryError: r.invitations[0].deliveryError,
        }
      : null,
  }))

  const eligible: EligibleEmployeeOpt[] = eligibleEmployees.map((e) => ({
    id: e.id,
    code: e.employeeCode,
    name: e.user.name,
    email: e.user.email,
    companies: e.assignments
      .filter((a) => isSuperAdmin || (administeredCompanyIds?.includes(a.companyId) ?? false))
      .map((a) => ({ id: a.companyId, code: a.company.code, name: a.company.name })),
  }))

  return (
    <div className="space-y-4">
      <PageHeader
        title="Activation Requests"
        description={`${total} request${total === 1 ? '' : 's'} · ${isSuperAdmin ? 'Review requests or send direct invitations' : 'Request login activation for employees in your scope'}`}
        breadcrumbs={[
          { label: 'Employees', href: '/employees' },
          { label: 'Activation Requests' },
        ]}
        actions={
          <Button asChild variant="outline" className="min-h-11">
            <Link href="/employees">
              <ArrowLeft className="h-4 w-4 mr-2" aria-hidden="true" />
              Back to Employees
            </Link>
          </Button>
        }
      />

      <ActivationRequestsClient
        rows={rows}
        eligibleEmployees={eligible}
        isSuperAdmin={isSuperAdmin}
        currentUserId={auth.userId}
        page={page}
        pageSize={PAGE_SIZE}
        total={total}
        initialStatus={statusFilter}
        initialQuery={q}
      />
    </div>
  )
}
