import { Prisma } from '@prisma/client'
import { db } from '@/lib/db'
import { requireAuth, handle, ApiError } from '@/lib/api-auth'
import { buildInstituteCompanyFilter } from '@/lib/institute/scope'
import { requireStudentManagementScope } from '@/lib/institute/student-policy'
import { getStudentResumeCountsMap } from '@/lib/institute/student-documents'

// GET /api/students/lookup?q=&view=active&includeResumeStatus=1&take=30
// Lightweight, searchable student picker endpoint independent of the paginated directory.
export async function GET(req: Request) {
  return handle(async () => {
    const auth = await requireAuth()
    const scopeIds = await requireStudentManagementScope(auth)

    const url = new URL(req.url)
    const viewParam = url.searchParams.get('view')?.trim() || 'active'
    if (viewParam !== 'active' && viewParam !== 'archived' && viewParam !== 'all') {
      throw new ApiError(400, 'Invalid view parameter; expected active, archived, or all')
    }

    const q = url.searchParams.get('q')?.trim() ?? ''
    const includeResumeStatus = url.searchParams.get('includeResumeStatus') === '1'
    const takeRaw = url.searchParams.get('take')
    let take = 30
    if (takeRaw !== null && takeRaw.trim() !== '') {
      if (!/^\d+$/.test(takeRaw.trim())) {
        throw new ApiError(400, 'Invalid take parameter; expected integer 1..50')
      }
      const parsedTake = Number(takeRaw.trim())
      if (!Number.isSafeInteger(parsedTake) || parsedTake < 1 || parsedTake > 50) {
        throw new ApiError(400, 'Invalid take parameter; expected integer 1..50')
      }
      take = parsedTake
    }

    const where: Prisma.StudentWhereInput = {
      ...buildInstituteCompanyFilter(scopeIds),
      ...(viewParam === 'active'
        ? { archivedAt: null }
        : viewParam === 'archived'
          ? { archivedAt: { not: null } }
          : {}),
      ...(q
        ? {
            OR: [
              { code: { contains: q, mode: 'insensitive' } },
              { name: { contains: q, mode: 'insensitive' } },
              { phone: { contains: q, mode: 'insensitive' } },
              { email: { contains: q, mode: 'insensitive' } },
            ],
          }
        : {}),
    }

    const students = await db.student.findMany({
      where,
      take,
      orderBy: [{ name: 'asc' }, { code: 'asc' }, { id: 'asc' }],
      select: {
        id: true,
        code: true,
        name: true,
        status: true,
      },
    })

    if (!includeResumeStatus || students.length === 0) {
      return Response.json(
        { ok: true, data: students },
        { headers: { 'Cache-Control': 'private, no-store' } }
      )
    }

    const resumeCounts = await getStudentResumeCountsMap(
      students.map((s) => s.id),
      db
    )

    return Response.json(
      {
        ok: true,
        data: students.map((s) => ({
          ...s,
          hasResume: (resumeCounts.get(s.id) ?? 0) > 0,
        })),
      },
      { headers: { 'Cache-Control': 'private, no-store' } }
    )
  })
}
