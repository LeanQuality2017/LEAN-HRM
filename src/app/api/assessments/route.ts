import { db } from '@/lib/db'
import { requireAuth, handle, ApiError } from '@/lib/api-auth'
import { isInstituteEnabled } from '@/lib/feature-gates'
import { ROLES, AUDIT_ACTIONS } from '@/lib/constants'
import { logAudit } from '@/lib/audit'
import { validateBody, assessmentCreateSchema, assessmentPatchSchema } from '@/lib/validation'
import {
  getInstituteScope,
  buildInstituteCompanyFilter,
  assertRecordInInstituteScope,
  resolveCreateCompanyId,
  assertSameInstituteCompany,
} from '@/lib/institute/scope'
import { assertStudentActive } from '@/lib/institute/student-policy'
import { parseDiscretePaginationParams } from '@/lib/pagination'

// GET /api/assessments - paginated assessments or fetch single assessment (?id=)
export async function GET(req: Request) {
  return handle(async () => {
    const auth = await requireAuth([ROLES.SUPER_ADMIN, ROLES.COMPANY_ADMIN, ROLES.HR])
    if (!isInstituteEnabled()) {
      throw new ApiError(403, 'Institute module is disabled outside approved demo environments')
    }
    const scopeIds = await getInstituteScope(auth)
    const url = new URL(req.url)
    const id = url.searchParams.get('id')

    if (id) {
      const assessment = await db.assessment.findUnique({
        where: { id },
        include: {
          batch: { select: { name: true, course: { select: { name: true, code: true } } } },
          results: { include: { student: { select: { name: true, code: true } } } },
        },
      })
      assertRecordInInstituteScope(assessment, scopeIds, 'Assessment')
      return Response.json({ ok: true, data: assessment })
    }

    const { page, pageSize, skip } = parseDiscretePaginationParams(url)
    const where = buildInstituteCompanyFilter(scopeIds)

    const [totalCount, assessments] = await Promise.all([
      typeof db.assessment?.count === 'function'
        ? db.assessment.count({ where })
        : Promise.resolve<number | undefined>(undefined),
      db.assessment.findMany({
        where,
        orderBy: [{ date: 'desc' }, { id: 'asc' }],
        skip,
        take: pageSize,
        include: {
          batch: { select: { name: true, course: { select: { name: true, code: true } } } },
          results: { include: { student: { select: { name: true, code: true } } } },
        },
      }),
    ])
    const total = typeof totalCount === 'number' ? totalCount : assessments.length
    return Response.json({ ok: true, data: assessments, page, pageSize, total })
  })
}

// POST /api/assessments - create assessment + optional results [{studentId, score, remarks}]
export async function POST(req: Request) {
  return handle(async () => {
    const auth = await requireAuth([ROLES.SUPER_ADMIN, ROLES.COMPANY_ADMIN, ROLES.HR])
    if (!isInstituteEnabled()) {
      throw new ApiError(403, 'Institute module is disabled outside approved demo environments')
    }
    const scopeIds = await getInstituteScope(auth)

    const body = validateBody(assessmentCreateSchema, await req.json())
    const assessmentDate = new Date(body.date)
    if (!Number.isFinite(assessmentDate.getTime())) {
      throw new ApiError(400, 'Invalid assessment date')
    }
    const maxScore = Number(body.maxScore) || 100
    if (maxScore <= 0) throw new ApiError(400, 'maxScore must be greater than 0')
    const passingScore = body.passingScore != null ? Number(body.passingScore) : null
    if (passingScore !== null && (Number.isNaN(passingScore) || passingScore < 0 || passingScore > maxScore)) {
      throw new ApiError(400, `passingScore must be between 0 and maxScore (${maxScore})`)
    }

    const batch = await db.batch.findUnique({ where: { id: body.batchId } })
    if (!batch) throw new ApiError(404, 'Batch not found')

    const companyId = await resolveCreateCompanyId(scopeIds, {
      requestedCompanyId: body.companyId,
      parentCompanyId: batch.companyId,
      parentLabel: 'Batch',
    })

    if (Array.isArray(body.results) && body.results.length) {
      const studentIds = body.results.map((r) => r.studentId).filter(Boolean)
      if (studentIds.length) {
        const students = await db.student.findMany({
          where: { id: { in: studentIds } },
          select: { id: true, companyId: true, archivedAt: true },
        })
        if (students.length !== new Set(studentIds).size) {
          throw new ApiError(400, 'One or more result studentId values were not found')
        }
        for (const s of students) {
          assertSameInstituteCompany(s.companyId, companyId, 'Student and Assessment')
          assertStudentActive(s)
        }
      }
      for (const r of body.results) {
        if (r.score != null) {
          const s = Number(r.score)
          if (isNaN(s) || s < 0 || s > maxScore) {
            throw new ApiError(400, `Score (${s}) must be between 0 and maxScore (${maxScore})`)
          }
        }
      }
    }

    const assessment = await db.$transaction(async (tx) => {
      const created = await tx.assessment.create({
        data: {
          companyId,
          batchId: body.batchId,
          title: body.title,
          date: assessmentDate,
          maxScore,
          passingScore,
        },
      })
      if (Array.isArray(body.results) && body.results.length) {
        await tx.assessmentResult.createMany({
          data: body.results
            .filter((r) => r.studentId && r.score != null)
            .map((r) => ({
              companyId,
              assessmentId: created.id,
              studentId: r.studentId,
              score: Number(r.score),
              remarks: r.remarks ?? null,
            })),
        })
      }

      await logAudit(tx, auth.userId, AUDIT_ACTIONS.ASSESSMENT_CREATE, 'Assessment', created.id, {
        companyId,
        batchId: body.batchId,
        title: body.title,
        maxScore,
      })

      return created
    })

    return Response.json({ ok: true, data: assessment }, { status: 201 })
  })
}

// PATCH /api/assessments?id= - save results [{studentId, score, remarks}] (upsert)
export async function PATCH(req: Request) {
  return handle(async () => {
    const auth = await requireAuth([ROLES.SUPER_ADMIN, ROLES.COMPANY_ADMIN, ROLES.HR])
    if (!isInstituteEnabled()) {
      throw new ApiError(403, 'Institute module is disabled outside approved demo environments')
    }
    const scopeIds = await getInstituteScope(auth)

    const id = new URL(req.url).searchParams.get('id')
    if (!id) throw new ApiError(400, 'id required')
    const body = validateBody(assessmentPatchSchema, await req.json())

    const assessment = await db.assessment.findUnique({ where: { id } })
    assertRecordInInstituteScope(assessment, scopeIds, 'Assessment')

    const studentIds = body.results.map((r) => r.studentId).filter(Boolean)
    if (studentIds.length) {
      const students = await db.student.findMany({
        where: { id: { in: studentIds } },
        select: { id: true, companyId: true, archivedAt: true },
      })
      if (students.length !== new Set(studentIds).size) {
        throw new ApiError(400, 'One or more studentId values were not found')
      }
      for (const s of students) {
        assertSameInstituteCompany(s.companyId, assessment.companyId, 'Student and Assessment')
        assertStudentActive(s)
      }
    }

    for (const r of body.results) {
      if (!r.studentId || r.score == null) continue
      const s = Number(r.score)
      if (isNaN(s) || s < 0 || s > assessment.maxScore) {
        throw new ApiError(400, `Score (${s}) must be between 0 and assessment maxScore (${assessment.maxScore})`)
      }
    }

    await db.$transaction(async (tx) => {
      for (const r of body.results) {
        if (!r.studentId || r.score == null) continue
        await tx.assessmentResult.upsert({
          where: { assessmentId_studentId: { assessmentId: id, studentId: r.studentId } },
          update: { score: Number(r.score), remarks: r.remarks ?? null },
          create: {
            companyId: assessment.companyId,
            assessmentId: id,
            studentId: r.studentId,
            score: Number(r.score),
            remarks: r.remarks ?? null,
          },
        })
      }
    })

    return Response.json({ ok: true })
  })
}

// DELETE /api/assessments?id= - delete assessment
export async function DELETE(req: Request) {
  return handle(async () => {
    const auth = await requireAuth([ROLES.SUPER_ADMIN, ROLES.COMPANY_ADMIN, ROLES.HR])
    if (!isInstituteEnabled()) {
      throw new ApiError(403, 'Institute module is disabled outside approved demo environments')
    }
    const scopeIds = await getInstituteScope(auth)

    const id = new URL(req.url).searchParams.get('id')
    if (!id) throw new ApiError(400, 'id required')

    const existing = await db.assessment.findUnique({ where: { id } })
    assertRecordInInstituteScope(existing, scopeIds, 'Assessment')

    const resultCount = await db.assessmentResult.count({ where: { assessmentId: id } })
    if (resultCount > 0) {
      throw new ApiError(
        409,
        'Cannot delete assessment with recorded student results'
      )
    }

    await db.assessment.delete({ where: { id } })
    return Response.json({ ok: true })
  })
}
