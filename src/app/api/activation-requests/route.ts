import { Prisma } from '@prisma/client'
import { z } from 'zod'
import { db } from '@/lib/db'
import {
  requireAuth,
  handle,
  ApiError,
  getAdministeredCompanyIds,
  assertCompanyInScope,
} from '@/lib/api-auth'
import { AUDIT_ACTIONS, HR_ROLES, ROLES } from '@/lib/constants'
import { logAudit } from '@/lib/audit'
import { validateBody } from '@/lib/validation'
import { isLoginProvisioned } from '@/lib/account'
import {
  ACTIVATION_REQUEST_STATUS,
  ACTIVATION_REQUEST_STATUSES,
  notifySuperAdmins,
} from '@/lib/employees/activation'

const createRequestSchema = z.object({
  employeeId: z.string().trim().min(1, 'employeeId is required'),
  companyId: z.string().trim().min(1, 'companyId is required'),
  notes: z.string().trim().max(1000).optional(),
  submit: z.boolean().optional(),
})

const REQUEST_LIST_SELECT = {
  id: true,
  employeeId: true,
  companyId: true,
  status: true,
  version: true,
  notes: true,
  decisionReason: true,
  submittedAt: true,
  reviewedAt: true,
  createdAt: true,
  updatedAt: true,
  employee: {
    select: {
      id: true,
      employeeCode: true,
      designation: true,
      status: true,
      user: { select: { name: true, email: true, isActive: true, role: true } },
    },
  },
  company: { select: { id: true, code: true, name: true } },
  requestedBy: { select: { id: true, name: true, role: true } },
  reviewedBy: { select: { id: true, name: true } },
  invitations: {
    select: {
      id: true,
      status: true,
      expiresAt: true,
      sentAt: true,
      usedAt: true,
      revokedAt: true,
      deliveryError: true,
      createdAt: true,
    },
    orderBy: { createdAt: 'desc' as const },
    take: 3,
  },
} satisfies Prisma.EmployeeActivationRequestSelect

export async function GET(req: Request) {
  return handle(async () => {
    const auth = await requireAuth(HR_ROLES)
    const administeredIds = await getAdministeredCompanyIds(auth)
    const url = new URL(req.url)

    const page = Math.max(1, Number.parseInt(url.searchParams.get('page') || '1', 10) || 1)
    const pageSize = Math.min(50, Math.max(1, Number.parseInt(url.searchParams.get('pageSize') || '20', 10) || 20))
    const statusParam = url.searchParams.get('status')?.trim().toUpperCase()
    const companyIdParam = url.searchParams.get('companyId')?.trim()
    const q = url.searchParams.get('q')?.trim()

    if (companyIdParam) {
      assertCompanyInScope(companyIdParam, administeredIds)
    }

    const where: Prisma.EmployeeActivationRequestWhereInput = {}
    if (companyIdParam) {
      where.companyId = companyIdParam
    } else if (administeredIds !== null) {
      if (administeredIds.length === 0) {
        return Response.json({ ok: true, data: [], page, pageSize, total: 0 })
      }
      where.companyId = { in: administeredIds }
    }

    if (statusParam && (ACTIVATION_REQUEST_STATUSES as readonly string[]).includes(statusParam)) {
      where.status = statusParam
    }

    if (q) {
      where.OR = [
        { employee: { employeeCode: { contains: q, mode: 'insensitive' } } },
        { employee: { user: { name: { contains: q, mode: 'insensitive' } } } },
        { employee: { user: { email: { contains: q, mode: 'insensitive' } } } },
        { company: { code: { contains: q, mode: 'insensitive' } } },
      ]
    }

    const [total, items] = await Promise.all([
      db.employeeActivationRequest.count({ where }),
      db.employeeActivationRequest.findMany({
        where,
        orderBy: [{ createdAt: 'desc' }],
        skip: (page - 1) * pageSize,
        take: pageSize,
        select: REQUEST_LIST_SELECT,
      }),
    ])

    return Response.json({ ok: true, data: items, page, pageSize, total })
  })
}

export async function POST(req: Request) {
  return handle(async () => {
    const auth = await requireAuth(HR_ROLES)
    const body = validateBody(createRequestSchema, await req.json())
    const administeredIds = await getAdministeredCompanyIds(auth)
    assertCompanyInScope(body.companyId, administeredIds)

    const employee = await db.employee.findUnique({
      where: { id: body.employeeId },
      select: {
        id: true,
        userId: true,
        employeeCode: true,
        assignments: { where: { isActive: true }, select: { companyId: true } },
        user: { select: { id: true, name: true, email: true, role: true, isActive: true, passwordHash: true } },
      },
    })
    if (!employee) throw new ApiError(404, 'Employee not found')

    const assignedInCompany = employee.assignments.some((a) => a.companyId === body.companyId)
    if (!assignedInCompany) {
      throw new ApiError(400, 'Employee is not assigned to the selected company')
    }

    if (employee.user.isActive || isLoginProvisioned(employee.user.passwordHash)) {
      throw new ApiError(409, 'This employee already has an active or provisioned login account')
    }

    if (employee.user.role !== ROLES.EMPLOYEE) {
      throw new ApiError(403, 'Activation requests are only permitted for non-administrative employee accounts')
    }

    const openExisting = await db.employeeActivationRequest.findFirst({
      where: {
        employeeId: employee.id,
        status: {
          in: [
            ACTIVATION_REQUEST_STATUS.DRAFT,
            ACTIVATION_REQUEST_STATUS.PENDING,
            ACTIVATION_REQUEST_STATUS.RETURNED,
          ],
        },
      },
      select: { id: true },
    })
    if (openExisting) {
      throw new ApiError(409, 'An open activation request already exists for this employee')
    }

    const submitNow = body.submit !== false
    const status = submitNow ? ACTIVATION_REQUEST_STATUS.PENDING : ACTIVATION_REQUEST_STATUS.DRAFT
    const now = new Date()

    const created = await db.$transaction(async (tx) => {
      const reqRow = await tx.employeeActivationRequest.create({
        data: {
          employeeId: employee.id,
          companyId: body.companyId,
          requestedById: auth.userId,
          status,
          version: 1,
          notes: body.notes?.trim() || null,
          submittedAt: submitNow ? now : null,
        },
        select: REQUEST_LIST_SELECT,
      })

      await logAudit(
        tx,
        auth.userId,
        submitNow ? AUDIT_ACTIONS.ACTIVATION_REQUEST_SUBMIT : AUDIT_ACTIONS.ACTIVATION_REQUEST_CREATE,
        'EmployeeActivationRequest',
        reqRow.id,
        {
          employeeId: employee.id,
          companyId: body.companyId,
          status,
        }
      )

      return reqRow
    })

    if (submitNow) {
      await notifySuperAdmins(
        'Activation request submitted',
        `${employee.user.name} (${employee.employeeCode}) awaits login activation review.`,
        '/employees/activation-requests'
      ).catch(() => {})
    }

    return Response.json({ ok: true, data: created }, { status: 201 })
  })
}
