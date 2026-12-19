import { redirect } from 'next/navigation'
import { db } from '@/lib/db'
import { getAuth } from '@/lib/api-auth'
import { buildInstituteCompanyFilter, getOptionalInstituteScope } from '@/lib/institute/scope'
import { canManageStudents } from '@/lib/institute/student-policy'
import {
  parseDirectorySearchParams,
  queryStudentDirectory,
} from '@/lib/institute/student-directory'
import { StudentDirectoryClient } from '@/components/institute/students/student-directory-client'

export default async function StudentsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>
}) {
  const auth = await getAuth()
  if (!auth) redirect('/login')

  const allowed = await canManageStudents(auth)
  if (!allowed) redirect('/dashboard')

  const scopeIds = await getOptionalInstituteScope(auth)
  const sp = await searchParams

  // Preserve compatibility with legacy ?view=drafts|archived and ?q=... deep links
  const first = (k: string) => (Array.isArray(sp[k]) ? sp[k][0] : sp[k])
  const normalizedParams: Record<string, string | string[] | undefined> = {
    ...sp,
    tab: first('tab') ?? first('view'),
    search: first('search') ?? first('q'),
  }

  const initialQuery = parseDirectorySearchParams(normalizedParams)
  const initialData = await queryStudentDirectory(scopeIds, initialQuery)

  const detailId = (first('detail') ?? first('studentId') ?? '').trim()
  let initialDetailStudent: { id: string; code: string; name: string } | null = null
  if (detailId) {
    const found = await db.student.findFirst({
      where: {
        id: detailId,
        ...buildInstituteCompanyFilter(scopeIds),
      },
      select: { id: true, code: true, name: true },
    })
    if (found) initialDetailStudent = found
  }

  return (
    <StudentDirectoryClient
      initialData={initialData}
      initialQuery={initialQuery}
      initialDetailStudent={initialDetailStudent}
    />
  )
}
