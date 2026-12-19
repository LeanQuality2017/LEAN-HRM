import { requireAuth, handle, ApiError } from '@/lib/api-auth'
import { requireStudentManagementScope } from '@/lib/institute/student-policy'
import {
  MISSING_INFO_FILTER_KEYS,
  type MissingInfoFilterKey,
} from '@/lib/institute/student-completion'
import {
  queryStudentDirectory,
  studentDirectoryQuerySchema,
} from '@/lib/institute/student-directory'

// GET /api/students/directory - paginated, filtered, sorted student directory + accurate metrics
export async function GET(req: Request) {
  return handle(async () => {
    const auth = await requireAuth()
    const scopeIds = await requireStudentManagementScope(auth)

    const sp = new URL(req.url).searchParams
    const missingRaw = sp.get('missing')
    const missingList = missingRaw
      ? missingRaw
          .split(',')
          .map((s) => s.trim())
          .filter((s): s is MissingInfoFilterKey =>
            (MISSING_INFO_FILTER_KEYS as ReadonlyArray<string>).includes(s)
          )
      : undefined

    if (
      missingRaw &&
      missingRaw
        .split(',')
        .some((s) => s.trim() && !(MISSING_INFO_FILTER_KEYS as ReadonlyArray<string>).includes(s.trim()))
    ) {
      throw new ApiError(400, 'Invalid missing info filter parameter')
    }

    const parsed = studentDirectoryQuerySchema.safeParse({
      tab: sp.get('tab') || undefined,
      page: sp.get('page') || undefined,
      pageSize: sp.get('pageSize') || undefined,
      sortBy: sp.get('sortBy') || undefined,
      sortDir: sp.get('sortDir') || undefined,
      search: sp.get('search') || undefined,
      courseId: sp.get('courseId') || undefined,
      batchId: sp.get('batchId') || undefined,
      trainingStatus: sp.get('trainingStatus') || undefined,
      registrationSource: sp.get('registrationSource') || undefined,
      regDateFrom: sp.get('regDateFrom') || undefined,
      regDateTo: sp.get('regDateTo') || undefined,
      qualification: sp.get('qualification') || undefined,
      experienceType: sp.get('experienceType') || undefined,
      preferredLocation: sp.get('preferredLocation') || undefined,
      skill: sp.get('skill') || undefined,
      hasResume: sp.get('hasResume') || undefined,
      completionMin: sp.get('completionMin') || undefined,
      completionMax: sp.get('completionMax') || undefined,
      missing: missingList && missingList.length > 0 ? missingList : undefined,
      placedJoinedOnly: sp.get('placedJoinedOnly') === '1' ? true : undefined,
    })

    if (!parsed.success) {
      const msg = parsed.error.issues[0]?.message ?? 'Invalid directory query parameters'
      throw new ApiError(400, msg)
    }

    if (
      parsed.data.completionMin !== undefined &&
      parsed.data.completionMax !== undefined &&
      parsed.data.completionMin > parsed.data.completionMax
    ) {
      throw new ApiError(400, 'completionMin cannot exceed completionMax')
    }

    const data = await queryStudentDirectory(scopeIds, parsed.data)
    return Response.json(
      { ok: true, data },
      { headers: { 'Cache-Control': 'no-store' } }
    )
  })
}
