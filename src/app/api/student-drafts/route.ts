import { Prisma } from '@prisma/client'
import { db } from '@/lib/db'
import { requireAuth, handle, ApiError } from '@/lib/api-auth'
import { logAudit } from '@/lib/audit'
import { AUDIT_ACTIONS } from '@/lib/constants'
import { parsePaginationParams } from '@/lib/pagination'
import {
  buildInstituteCompanyFilter,
  resolveCreateCompanyId,
} from '@/lib/institute/scope'
import { requireStudentManagementScope } from '@/lib/institute/student-policy'
import {
  studentDraftCreateSchema,
  validateStudentBody,
} from '@/lib/institute/student-validation'
import {
  assertStudentCodeAvailable,
  isUniqueConstraintError,
} from '@/lib/institute/student-service'

// GET /api/student-drafts - list registration drafts in caller's institute scope
export async function GET(req: Request) {
  return handle(async () => {
    const auth = await requireAuth()
    const scopeIds = await requireStudentManagementScope(auth)

    const url = new URL(req.url)
    const { page, pageSize, skip } = parsePaginationParams(url)
    const statusParam = (url.searchParams.get('status') ?? 'DRAFT').toUpperCase()
    if (statusParam !== 'DRAFT' && statusParam !== 'CONVERTED' && statusParam !== 'ALL') {
      throw new ApiError(400, 'Invalid status parameter; expected DRAFT, CONVERTED, or ALL')
    }

    const q = url.searchParams.get('q')?.trim() ?? ''
    const where: Prisma.StudentDraftWhereInput = {
      ...buildInstituteCompanyFilter(scopeIds),
      ...(statusParam !== 'ALL' ? { status: statusParam } : {}),
      ...(q
        ? {
            OR: [
              { fullName: { contains: q, mode: 'insensitive' } },
              { reservedCode: { contains: q, mode: 'insensitive' } },
              { primaryMobile: { contains: q, mode: 'insensitive' } },
              { email: { contains: q, mode: 'insensitive' } },
            ],
          }
        : {}),
    }

    const [total, drafts] = await Promise.all([
      db.studentDraft.count({ where }),
      db.studentDraft.findMany({
        where,
        orderBy: { updatedAt: 'desc' },
        skip,
        take: pageSize,
        include: {
          company: { select: { id: true, code: true, name: true } },
          createdBy: { select: { id: true, name: true, email: true } },
          updatedBy: { select: { id: true, name: true, email: true } },
        },
      }),
    ])

    return Response.json({
      ok: true,
      data: drafts,
      page,
      pageSize,
      total,
    })
  })
}

// POST /api/student-drafts - create a new server-persisted student registration draft
export async function POST(req: Request) {
  return handle(async () => {
    const auth = await requireAuth()
    const scopeIds = await requireStudentManagementScope(auth)
    const body = validateStudentBody(studentDraftCreateSchema, await req.json())

    const data = body.data ?? {}
    const companyId = await resolveCreateCompanyId(scopeIds, {
      requestedCompanyId: body.companyId,
    })

    if (data.code) {
      await assertStudentCodeAvailable(db, data.code)
    }

    try {
      const draft = await db.$transaction(async (tx) => {
        if (data.code) {
          await assertStudentCodeAvailable(tx, data.code)
        }

        const created = await tx.studentDraft.create({
          data: {
            companyId,
            status: 'DRAFT',
            currentStep: body.currentStep ?? 'PERSONAL',
            reservedCode: data.code ?? null,
            fullName: data.name ?? null,
            primaryMobile: data.phone ?? null,
            email: data.email ?? null,
            payload: data as Prisma.InputJsonValue,
            version: 1,
            createdById: auth.userId,
            updatedById: auth.userId,
          },
          include: {
            company: { select: { id: true, code: true, name: true } },
            createdBy: { select: { id: true, name: true, email: true } },
            updatedBy: { select: { id: true, name: true, email: true } },
          },
        })

        await logAudit(
          tx,
          auth.userId,
          AUDIT_ACTIONS.STUDENT_DRAFT_CREATE,
          'StudentDraft',
          created.id,
          {
            companyId,
            reservedCode: created.reservedCode,
            currentStep: created.currentStep,
          }
        )

        return created
      })

      return Response.json({ ok: true, data: draft }, { status: 201 })
    } catch (err) {
      if (isUniqueConstraintError(err) && data.code) {
        throw new ApiError(
          409,
          'Student ID is already taken or reserved by another registration draft',
          { field: 'code' }
        )
      }
      throw err
    }
  })
}
