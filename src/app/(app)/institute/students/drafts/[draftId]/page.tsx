import Link from 'next/link'
import { redirect } from 'next/navigation'
import { getAuth } from '@/lib/api-auth'
import { canManageStudents } from '@/lib/institute/student-policy'
import {
  loadRegistrationOptions,
  loadScopedStudentDraft,
} from '@/lib/institute/registration-loader'
import { Button } from '@/components/ui/button'
import { StudentRegistrationWorkspace } from '@/components/institute/students/student-registration-workspace'

export default async function ResumeStudentDraftPage({
  params,
}: {
  params: Promise<{ draftId: string }>
}) {
  const auth = await getAuth()
  if (!auth) redirect('/login')

  const allowed = await canManageStudents(auth)
  if (!allowed) redirect('/dashboard')

  const { draftId } = await params
  const { scopeIds, companies, courses, batches } = await loadRegistrationOptions(auth)
  const { draft, convertedConfirmation } = await loadScopedStudentDraft(draftId, scopeIds)

  if (!draft) {
    return (
      <div className="mx-auto max-w-xl rounded-[8px] border border-border/70 bg-card px-6 py-10 space-y-4">
        <h1 className="text-[22px] font-semibold text-[#18181B] dark:text-foreground">
          Registration Draft Not Found
        </h1>
        <p className="text-[14px] text-[#52525B] dark:text-muted-foreground">
          This draft may have been discarded, or you do not have access to it.
        </p>
        <div className="flex flex-wrap gap-3 pt-2">
          <Button asChild className="h-11 rounded-[6px] bg-[#18181B] text-white hover:bg-[#18181B]/90 dark:bg-primary dark:text-primary-foreground">
            <Link href="/institute/students/new">Start New Registration</Link>
          </Button>
          <Button asChild variant="outline" className="h-11 rounded-[6px]">
            <Link href="/institute/students?view=drafts">View Saved Drafts</Link>
          </Button>
        </div>
      </div>
    )
  }

  return (
    <StudentRegistrationWorkspace
      companies={companies}
      courses={courses}
      batches={batches}
      initialDraft={draft}
      initialConvertedConfirmation={convertedConfirmation}
    />
  )
}
