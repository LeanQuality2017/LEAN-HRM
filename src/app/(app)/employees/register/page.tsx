export const dynamic = 'force-dynamic'

import Link from 'next/link'
import { ArrowLeft } from 'lucide-react'
import { db } from '@/lib/db'
import { requirePageAuth } from '@/lib/page-auth'
import { PageHeader } from '@/components/page-header'
import { Button } from '@/components/ui/button'
import { EMPLOYEE_DRAFT_STATUS } from '@/lib/constants'
import { RegisterEmployeeWizard, type OpenDraftSummary, type ResumeDraftData } from './register-wizard'
import type { EmployeeRegistrationPayload } from '@/lib/employees/registration'

export default async function RegisterEmployeePage({
  searchParams,
}: {
  searchParams?: Promise<{ draftId?: string }>
}) {
  await requirePageAuth(['SUPER_ADMIN'])
  const sp = searchParams ? await searchParams : {}
  const requestedDraftId = sp.draftId?.trim() || null

  const [companies, openDrafts, initialDraftRow] = await Promise.all([
    db.company.findMany({
      where: { isActive: true },
      select: { id: true, code: true, name: true },
      orderBy: { createdAt: 'asc' },
    }),
    db.employeeRegistrationDraft.findMany({
      where: { status: EMPLOYEE_DRAFT_STATUS.DRAFT },
      orderBy: { updatedAt: 'desc' },
      take: 20,
      select: {
        id: true,
        currentStep: true,
        reservedCode: true,
        displayName: true,
        officialEmail: true,
        version: true,
        updatedAt: true,
      },
    }),
    requestedDraftId
      ? db.employeeRegistrationDraft.findFirst({
          where: { id: requestedDraftId, status: EMPLOYEE_DRAFT_STATUS.DRAFT },
          select: {
            id: true,
            currentStep: true,
            payload: true,
            version: true,
            photoFileKey: true,
            updatedAt: true,
          },
        })
      : Promise.resolve(null),
  ])

  const drafts: OpenDraftSummary[] = openDrafts.map((d) => ({
    id: d.id,
    currentStep: d.currentStep,
    reservedCode: d.reservedCode,
    displayName: d.displayName,
    officialEmail: d.officialEmail,
    version: d.version,
    updatedAt: d.updatedAt.toISOString(),
  }))

  const initialDraft: ResumeDraftData | null = initialDraftRow
    ? {
        id: initialDraftRow.id,
        currentStep: initialDraftRow.currentStep,
        payload:
          initialDraftRow.payload && typeof initialDraftRow.payload === 'object' && !Array.isArray(initialDraftRow.payload)
            ? (initialDraftRow.payload as EmployeeRegistrationPayload)
            : {},
        version: initialDraftRow.version,
        hasPhoto: Boolean(initialDraftRow.photoFileKey),
        updatedAt: initialDraftRow.updatedAt.toISOString(),
      }
    : null

  return (
    <div className="space-y-4">
      <PageHeader
        title="Register Employee"
        description="Super Admin 5-step registration · saves drafts automatically · login stays inactive until approved activation"
        breadcrumbs={[
          { label: 'Employees', href: '/employees' },
          { label: 'Register' },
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

      <RegisterEmployeeWizard
        companies={companies}
        openDrafts={drafts}
        initialDraft={initialDraft}
      />
    </div>
  )
}
