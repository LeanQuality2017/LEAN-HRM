import { Prisma } from '@prisma/client'
import { db } from '@/lib/db'
import {
  requireAuth,
  handle,
  ApiError,
  getAdministeredCompanyIds,
  assertCompanyInScope,
} from '@/lib/api-auth'
import {
  AUDIT_ACTIONS,
  HR_ROLES,
  TRAINING_CATEGORIES,
  TRAINING_STATUS,
  TRAINING_STATUSES,
} from '@/lib/constants'
import { logAudit } from '@/lib/audit'
import { parsePaginationParams } from '@/lib/pagination'
import { validateBody } from '@/lib/validation'
import { trainingCreateSchema } from '@/lib/training/validation'
import { deriveTrainingComplianceState } from '@/lib/training/status'

// GET /api/training - list company-scoped employee training records (HR_ROLES only)
export async function GET(req: Request) {
  return handle(async () => {
    const auth = await requireAuth(HR_ROLES)
    const administeredIds = await getAdministeredCompanyIds(auth)
    const url = new URL(req.url)
    const { page, pageSize, skip } = parsePaginationParams(url)

    const companyId = url.searchParams.get('companyId')?.trim() || null
    const status = url.searchParams.get('status')?.trim() || null
    const category = url.searchParams.get('category')?.trim() || null
    const mandatory = url.searchParams.get('mandatory')?.trim() || null
    const complianceState = url.searchParams.get('complianceState')?.trim() || null
    const employeeId = url.searchParams.get('employeeId')?.trim() || null
    const q = url.searchParams.get('q')?.trim() || null

    if (companyId) {
      assertCompanyInScope(companyId, administeredIds)
    }
    if (status && !(TRAINING_STATUSES as readonly string[]).includes(status)) {
      throw new ApiError(400, 'Unknown training status filter')
    }
    if (category && !(TRAINING_CATEGORIES as readonly string[]).includes(category)) {
      throw new ApiError(400, 'Unknown training category filter')
    }

    if (administeredIds !== null && administeredIds.length === 0) {
      return Response.json({ ok: true, data: [], page, pageSize, total: 0 })
    }

    const now = new Date()
    const expiringHorizon = new Date(now.getTime() + 30 * 24 * 60 * 60 * 1000)

    const where: Prisma.EmployeeTrainingWhereInput = {}
    if (companyId) {
      where.companyId = companyId
    } else if (administeredIds !== null) {
      where.companyId = { in: administeredIds }
    }

    if (status) where.status = status
    if (category) where.category = category
    if (mandatory === 'true') where.isMandatory = true
    if (mandatory === 'false') where.isMandatory = false
    if (employeeId) where.employeeId = employeeId

    if (complianceState === 'OVERDUE') {
      where.status = { in: [TRAINING_STATUS.ASSIGNED, TRAINING_STATUS.IN_PROGRESS] }
      where.dueDate = { lt: now }
    } else if (complianceState === 'EXPIRED') {
      where.status = TRAINING_STATUS.COMPLETED
      where.expiresAt = { lt: now }
    } else if (complianceState === 'EXPIRING_SOON') {
      where.status = TRAINING_STATUS.COMPLETED
      where.expiresAt = { gte: now, lte: expiringHorizon }
    }

    if (q) {
      where.OR = [
        { courseName: { contains: q, mode: 'insensitive' } },
        { provider: { contains: q, mode: 'insensitive' } },
        { certificateRef: { contains: q, mode: 'insensitive' } },
        { employee: { employeeCode: { contains: q, mode: 'insensitive' } } },
        { employee: { user: { name: { contains: q, mode: 'insensitive' } } } },
      ]
    }

    const [total, rows] = await Promise.all([
      db.employeeTraining.count({ where }),
      db.employeeTraining.findMany({
        where,
        skip,
        take: pageSize,
        orderBy: [{ createdAt: 'desc' }],
        include: {
          company: { select: { id: true, code: true, name: true } },
          employee: {
            select: {
              id: true,
              employeeCode: true,
              status: true,
              user: { select: { name: true } },
            },
          },
        },
      }),
    ])

    const enriched = rows.map((row) => ({
      ...row,
      complianceState: deriveTrainingComplianceState(row, now),
    }))

    return Response.json({ ok: true, data: enriched, page, pageSize, total })
  })
}

// POST /api/training - assign or record training for an active same-company employee (HR_ROLES only)
export async function POST(req: Request) {
  return handle(async () => {
    const auth = await requireAuth(HR_ROLES)
    const raw = await req.json().catch(() => {
      throw new ApiError(400, 'Invalid JSON body')
    })
    const body = validateBody(trainingCreateSchema, raw)

    const administeredIds = await getAdministeredCompanyIds(auth)
    assertCompanyInScope(body.companyId, administeredIds)

    const [company, employee] = await Promise.all([
      db.company.findUnique({
        where: { id: body.companyId },
        select: { id: true, isActive: true },
      }),
      db.employee.findUnique({
        where: { id: body.employeeId },
        select: {
          id: true,
          employeeCode: true,
          status: true,
          assignments: {
            where: { companyId: body.companyId },
            select: { id: true },
          },
        },
      }),
    ])

    if (!company || !company.isActive) {
      throw new ApiError(404, 'Active company not found')
    }
    if (!employee) {
      throw new ApiError(404, 'Employee not found')
    }
    if (employee.status !== 'ACTIVE') {
      throw new ApiError(409, 'Cannot assign training to an inactive employee')
    }
    if (employee.assignments.length === 0) {
      throw new ApiError(403, 'Forbidden: employee is not assigned to this company')
    }

    const completedAt =
      body.status === TRAINING_STATUS.COMPLETED
        ? (body.completedAt ?? new Date())
        : null

    if (
      completedAt &&
      body.expiresAt &&
      body.expiresAt.getTime() < completedAt.getTime()
    ) {
      throw new ApiError(400, 'expiresAt must be on or after completedAt')
    }

    const created = await db.$transaction(async (tx) => {
      const record = await tx.employeeTraining.create({
        data: {
          companyId: body.companyId,
          employeeId: employee.id,
          courseName: body.courseName,
          category: body.category,
          isMandatory: body.isMandatory,
          status: body.status,
          dueDate: body.dueDate ?? null,
          completedAt,
          expiresAt: body.expiresAt ?? null,
          provider: body.provider ?? null,
          certificateRef: body.certificateRef ?? null,
          createdById: auth.userId,
        },
        include: {
          company: { select: { id: true, code: true, name: true } },
          employee: {
            select: {
              id: true,
              employeeCode: true,
              status: true,
              user: { select: { name: true } },
            },
          },
        },
      })

      const auditAction =
        record.status === TRAINING_STATUS.COMPLETED
          ? AUDIT_ACTIONS.TRAINING_COMPLETED
          : record.status === TRAINING_STATUS.WAIVED
            ? AUDIT_ACTIONS.TRAINING_WAIVED
            : AUDIT_ACTIONS.TRAINING_ASSIGNED

      await logAudit(tx, auth.userId, auditAction, 'EmployeeTraining', record.id, {
        companyId: record.companyId,
        employeeId: record.employeeId,
        employeeCode: employee.employeeCode,
        courseName: record.courseName,
        category: record.category,
        status: record.status,
        isMandatory: record.isMandatory,
      })

      return record
    })

    return Response.json(
      {
        ok: true,
        data: {
          ...created,
          complianceState: deriveTrainingComplianceState(created),
        },
      },
      { status: 201 }
    )
  })
}
