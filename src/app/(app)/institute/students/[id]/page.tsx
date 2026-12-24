import Link from 'next/link'
import { redirect } from 'next/navigation'
import { ROLES } from '@/lib/constants'
import { db } from '@/lib/db'
import { getAuth } from '@/lib/api-auth'
import { getOptionalInstituteScope } from '@/lib/institute/scope'
import {
  canManageStudents,
  canViewStudentAssessments,
  canViewStudentFees,
  canViewStudentHistory,
} from '@/lib/institute/student-policy'
import { listOwnedDocumentsMetadata } from '@/lib/institute/student-documents'
import {
  serializeStudentProfile,
  STUDENT_PROFILE_OVERVIEW_INCLUDE,
} from '@/lib/institute/student-service'
import {
  resolveSafeStudentsReturnHref,
  resolveStudentProfileTab,
  type StudentProfileDetail,
} from '@/lib/institute/student-profile-view'
import { Button } from '@/components/ui/button'
import { StudentProfileOverviewClient } from '@/components/institute/students/student-profile-overview-client'

export default async function StudentProfilePage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>
  searchParams: Promise<Record<string, string | string[] | undefined>>
}) {
  const auth = await getAuth()
  if (!auth) redirect('/login')

  const allowed = await canManageStudents(auth)
  if (!allowed) redirect('/dashboard')

  const scopeIds = await getOptionalInstituteScope(auth)
  const [{ id }, sp] = await Promise.all([params, searchParams])
  const backHref = resolveSafeStudentsReturnHref(sp.returnTo)
  const requestedTab = resolveStudentProfileTab(sp.tab)

  const [student, canViewFees, canViewAssessments, canViewHistory] = await Promise.all([
    db.student.findUnique({
      where: { id },
      include: STUDENT_PROFILE_OVERVIEW_INCLUDE,
    }),
    canViewStudentFees(auth),
    canViewStudentAssessments(auth),
    canViewStudentHistory(auth),
  ])

  const initialTab =
    (requestedTab === 'fees' && !canViewFees) ||
    (requestedTab === 'assessments' && !canViewAssessments) ||
    (requestedTab === 'history' && !canViewHistory)
      ? 'overview'
      : requestedTab

  if (!student || (scopeIds !== null && !scopeIds.includes(student.companyId))) {
    return (
      <div className="mx-auto max-w-xl rounded-[8px] border border-[#E4E4E7] dark:border-border bg-card px-6 py-10 space-y-4">
        <h1 className="text-[22px] font-semibold text-[#09090B] dark:text-foreground">
          Student Record Not Found
        </h1>
        <p className="text-[14px] text-[#64615D] dark:text-muted-foreground">
          This student record does not exist or is outside your institute scope.
        </p>
        <div className="pt-2">
          <Button asChild variant="outline" className="h-11 rounded-[6px]">
            <Link href={backHref}>Back to Students</Link>
          </Button>
        </div>
      </div>
    )
  }

  const [docs, courses, batches] = await Promise.all([
    listOwnedDocumentsMetadata('STUDENT', id, db),
    db.course.findMany({
      where: { companyId: student.companyId },
      orderBy: { name: 'asc' },
      select: { id: true, code: true, name: true, durationWeeks: true, fee: true },
    }),
    db.batch.findMany({
      where: { companyId: student.companyId },
      orderBy: { startDate: 'desc' },
      select: {
        id: true,
        name: true,
        startDate: true,
        endDate: true,
        capacity: true,
        status: true,
        course: { select: { id: true, code: true, name: true } },
      },
    }),
  ])

  const serialized = serializeStudentProfile(student, docs) as unknown as StudentProfileDetail

  const serializedCourses = courses.map((c) => ({
    ...c,
    fee: c.fee.toFixed(2),
  }))

  return (
    <StudentProfileOverviewClient
      initialStudent={serialized}
      courses={serializedCourses}
      batches={batches}
      canCorrectStudentId={auth.role === ROLES.SUPER_ADMIN}
      canViewFees={canViewFees}
      canManageFees={auth.role === ROLES.SUPER_ADMIN || auth.role === ROLES.COMPANY_ADMIN}
      canSettleFees={auth.role === ROLES.SUPER_ADMIN}
      instituteName={student.company?.name ?? 'Ybroworlld Placement Institute'}
      canViewAssessments={canViewAssessments}
      canViewHistory={canViewHistory}
      backHref={backHref}
      initialTab={initialTab}
    />
  )
}
