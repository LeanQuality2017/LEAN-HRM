export const dynamic = 'force-dynamic'

import Link from 'next/link'
import { notFound } from 'next/navigation'
import { ArrowLeft } from 'lucide-react'
import { db } from '@/lib/db'
import { requirePageAuth } from '@/lib/page-auth'
import { PageHeader } from '@/components/page-header'
import { Button } from '@/components/ui/button'
import { EmployeeProfileWorkspace } from '@/components/employees/profile/employee-profile-workspace'
import {
  EMPLOYEE_PROFILE_SELECT,
  serializeEmployeeProfile,
} from '@/lib/employees/profile-policy'
import { calculateEmployeeProfileCompletion } from '@/lib/employees/profile-completion'
import { sanitizeEmployeeReturnTo } from '@/lib/employees/directory-policy'
import { PROFILE_CHANGE_REQUEST_STATUS, ROLES } from '@/lib/constants'

export default async function EmployeeDetailPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>
  searchParams?: Promise<{ returnTo?: string }>
}) {
  const auth = await requirePageAuth(['SUPER_ADMIN', 'COMPANY_ADMIN', 'HR'])
  const { administeredCompanyIds } = auth

  if (administeredCompanyIds !== null && administeredCompanyIds.length === 0) {
    notFound()
  }

  const { id } = await params
  const sp = searchParams ? await searchParams : {}
  const backHref = sanitizeEmployeeReturnTo(sp.returnTo)
  const [employee, pendingCount] = await Promise.all([
    db.employee.findUnique({
      where: { id },
      select: EMPLOYEE_PROFILE_SELECT,
    }),
    db.employeeProfileChangeRequest.count({
      where: {
        employeeId: id,
        status: PROFILE_CHANGE_REQUEST_STATUS.PENDING,
      },
    }),
  ])

  if (!employee) {
    notFound()
  }

  const isSelf = auth.userId === employee.userId || auth.employeeId === employee.id
  const profile = serializeEmployeeProfile(employee, administeredCompanyIds, { isSelf })
  if (!profile) {
    notFound()
  }

  const empCompanyIds = employee.assignments.map((a) => a.companyId)
  const coversAllCompanies =
    administeredCompanyIds === null ||
    empCompanyIds.every((cid) => administeredCompanyIds.includes(cid))

  const completion = calculateEmployeeProfileCompletion({
    employeeCode: profile.employeeCode,
    firstName: profile.firstName,
    lastName: profile.lastName,
    dateOfBirth: profile.dateOfBirth,
    gender: profile.gender,
    officialEmail: profile.officialEmail,
    primaryMobile: profile.primaryMobile,
    permanentAddress: profile.permanentAddress,
    currentAddress: profile.currentAddress,
    sameAsPermanent: profile.sameAsPermanent,
    emergencyContacts: profile.emergencyContacts,
  })

  const canReviewRequests =
    !isSelf &&
    (auth.role === ROLES.SUPER_ADMIN || coversAllCompanies)

  return (
    <div className="space-y-6">
      <PageHeader
        title={profile.displayName}
        description={`${profile.employeeCode} · ${profile.designation}`}
        breadcrumbs={[
          { label: 'Employees', href: backHref },
          { label: profile.employeeCode },
        ]}
        actions={
          <Button asChild variant="outline" className="min-h-11">
            <Link href={backHref}>
              <ArrowLeft className="h-4 w-4 mr-2" aria-hidden="true" />
              Back to Employees
            </Link>
          </Button>
        }
      />

      <EmployeeProfileWorkspace
        initialProfile={profile}
        initialCompletion={completion}
        initialPendingCount={pendingCount}
        currentUserId={auth.userId}
        isSelf={isSelf}
        canViewHistory={true}
        canEditSelfFields={isSelf || coversAllCompanies}
        canRequestChanges={isSelf || coversAllCompanies}
        canReviewRequests={canReviewRequests}
        canDirectCorrect={auth.role === ROLES.SUPER_ADMIN && !isSelf}
        documentsReadOnly={true}
      />
    </div>
  )
}
