import { redirect } from 'next/navigation'
import { getAuth } from '@/lib/api-auth'
import { canManageStudents } from '@/lib/institute/student-policy'
import { todayISO } from '@/lib/constants'
import { loadRegistrationOptions } from '@/lib/institute/registration-loader'
import { StudentRegistrationWorkspace } from '@/components/institute/students/student-registration-workspace'

export default async function NewStudentRegistrationPage() {
  const auth = await getAuth()
  if (!auth) redirect('/login')

  const allowed = await canManageStudents(auth)
  if (!allowed) redirect('/dashboard')

  const { companies, courses, batches } = await loadRegistrationOptions(auth)

  return (
    <StudentRegistrationWorkspace
      companies={companies}
      courses={courses}
      batches={batches}
      defaultRegistrationDate={todayISO()}
      initialDraft={null}
    />
  )
}
