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
  LEAVE_ENCASHMENT_STATUS,
  LEAVE_STATUS,
} from '@/lib/constants'
import { isOwnerRole } from '@/lib/employees/owner-eligibility'
import { logAudit } from '@/lib/audit'
import { validateBody, leaveEncashmentCreateSchema } from '@/lib/validation'
import { parsePaginationParams } from '@/lib/pagination'
import {
  computeAvailableBalance,
  formatLeaveDays,
  getLeaveYear,
  getLeaveYearBoundaries,
  toDecimal,
} from '@/lib/leave'

// GET /api/leave/encashment - list encashment requests (employee sees own; HR/Admin sees company-scoped)
export async function GET(req: Request) {
  return handle(async () => {
    const auth = await requireAuth(['SUPER_ADMIN', 'COMPANY_ADMIN', 'HR', 'EMPLOYEE'])
    const url = new URL(req.url)
    const { page, pageSize, skip } = parsePaginationParams(url)
    const status = url.searchParams.get('status')?.trim() || undefined
    const companyId = url.searchParams.get('companyId')?.trim() || undefined

    const where: Prisma.LeaveEncashmentRequestWhereInput = {}
    if (status) where.status = status

    if (HR_ROLES.includes(auth.role)) {
      const administeredIds = await getAdministeredCompanyIds(auth)
      if (companyId) {
        assertCompanyInScope(companyId, administeredIds)
        where.companyId = companyId
      } else if (administeredIds !== null) {
        where.companyId = { in: administeredIds }
      }
    } else {
      if (!auth.employeeId) {
        return Response.json({ ok: true, data: [], page, pageSize, total: 0 })
      }
      where.employeeId = auth.employeeId
    }

    const [total, rows] = await Promise.all([
      db.leaveEncashmentRequest.count({ where }),
      db.leaveEncashmentRequest.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip,
        take: pageSize,
        include: {
          employee: {
            select: {
              id: true,
              employeeCode: true,
              user: { select: { name: true } },
            },
          },
          leaveType: { select: { id: true, name: true } },
          company: { select: { id: true, name: true, code: true } },
          reviewedBy: { select: { name: true } },
        },
      }),
    ])

    return Response.json({
      ok: true,
      data: rows.map((r) => ({
        ...r,
        days: formatLeaveDays(r.days),
      })),
      page,
      pageSize,
      total,
    })
  })
}

// POST /api/leave/encashment - submit encashment request for an encashable leave type
export async function POST(req: Request) {
  return handle(async () => {
    const auth = await requireAuth(['SUPER_ADMIN', 'COMPANY_ADMIN', 'HR', 'EMPLOYEE'])
    const body = validateBody(leaveEncashmentCreateSchema, await req.json())

    let targetEmployeeId = isOwnerRole(auth.role) ? null : auth.employeeId
    if (HR_ROLES.includes(auth.role) && body.employeeId) {
      targetEmployeeId = body.employeeId
    }
    if (!targetEmployeeId) {
      throw new ApiError(
        isOwnerRole(auth.role) ? 403 : 400,
        isOwnerRole(auth.role)
          ? 'Forbidden: business owner accounts are excluded from personal leave encashment'
          : 'Not an employee account'
      )
    }

    const encashmentTarget = await db.employee.findUnique({
      where: { id: targetEmployeeId },
      select: { id: true, user: { select: { role: true } } },
    })
    if (!encashmentTarget) {
      throw new ApiError(404, 'Employee not found')
    }
    if (isOwnerRole(encashmentTarget.user.role)) {
      throw new ApiError(403, 'Forbidden: business owner accounts are excluded from leave encashment')
    }

    const requestedDays = toDecimal(body.days)
    if (requestedDays.lessThanOrEqualTo(0)) {
      throw new ApiError(400, 'Encashment days must be greater than 0')
    }

    const year = getLeaveYear(new Date())
    const { yearStart, yearEnd } = getLeaveYearBoundaries(year)

    const created = await db.$transaction(async (tx) => {
      const leaveType = await tx.leaveType.findFirst({
        where: {
          id: body.leaveTypeId,
          isActive: true,
          company: {
            assignments: { some: { employeeId: targetEmployeeId, isActive: true } },
          },
        },
      })
      if (!leaveType) {
        throw new ApiError(400, 'Invalid leave type')
      }
      if (leaveType.isUnpaid || !leaveType.isEncashable) {
        throw new ApiError(400, 'This leave type is not eligible for encashment')
      }

      if (HR_ROLES.includes(auth.role) && auth.role !== 'SUPER_ADMIN') {
        const administeredIds = await getAdministeredCompanyIds(auth)
        assertCompanyInScope(leaveType.companyId, administeredIds)
      }

      const lockKey = `leave_emp_${targetEmployeeId}_${leaveType.companyId}`
      await tx.$queryRaw`SELECT 1 FROM (SELECT pg_advisory_xact_lock(hashtext(${lockKey}))) AS _lock`
      // Recheck after waiting. Keep deactivation from racing the reservation.
      const active = await tx.$queryRaw<Array<{ id: string }>>`
        SELECT e.id FROM "Employee" e
        JOIN "EmployeeCompanyAssignment" a ON a."employeeId" = e.id
        WHERE e.id = ${targetEmployeeId} AND e.status = 'ACTIVE'
          AND a."companyId" = ${leaveType.companyId} AND a."isActive"
        FOR SHARE OF e, a
      `
      if (!active.length) throw new ApiError(400, 'Encashment requires an active employee and assignment')

      const [balance, pendingLeaves, pendingEncashments] = await Promise.all([
        tx.leaveBalance.findUnique({
          where: {
            employeeId_leaveTypeId_year: {
              employeeId: targetEmployeeId,
              leaveTypeId: leaveType.id,
              year,
            },
          },
        }),
        tx.leaveRequest.findMany({
          where: {
            employeeId: targetEmployeeId,
            leaveTypeId: leaveType.id,
            status: LEAVE_STATUS.PENDING,
            startDate: { gte: yearStart, lte: yearEnd },
          },
          select: { deductibleDays: true },
        }),
        tx.leaveEncashmentRequest.findMany({
          where: {
            employeeId: targetEmployeeId,
            leaveTypeId: leaveType.id,
            year,
            status: LEAVE_ENCASHMENT_STATUS.PENDING,
          },
          select: { days: true },
        }),
      ])

      const pendingLeaveDays = pendingLeaves.reduce(
        (sum, r) => sum.add(toDecimal(r.deductibleDays)),
        new Prisma.Decimal('0.00')
      )
      const pendingEncashDays = pendingEncashments.reduce(
        (sum, r) => sum.add(toDecimal(r.days)),
        new Prisma.Decimal('0.00')
      )

      const available = computeAvailableBalance({
        credited: balance?.credited ?? 0,
        carriedForward: balance?.carriedForward ?? 0,
        used: balance?.used ?? 0,
        encashed: balance?.encashed ?? 0,
        lapsed: balance?.lapsed ?? 0,
        pending: pendingLeaveDays.add(pendingEncashDays),
      }).available

      if (requestedDays.greaterThan(available)) {
        throw new ApiError(
          400,
          `Insufficient leave balance for encashment. Available: ${available.toFixed(2)} day(s)`
        )
      }

      const rec = await tx.leaveEncashmentRequest.create({
        data: {
          companyId: leaveType.companyId,
          employeeId: targetEmployeeId,
          leaveTypeId: leaveType.id,
          year,
          days: requestedDays,
          reason: body.reason,
          status: LEAVE_ENCASHMENT_STATUS.PENDING,
        },
      })

      await logAudit(tx, auth.userId, AUDIT_ACTIONS.LEAVE_ENCASHMENT_REQUEST, 'LeaveEncashmentRequest', rec.id, {
        companyId: leaveType.companyId,
        employeeId: targetEmployeeId,
        leaveTypeId: leaveType.id,
        days: requestedDays.toFixed(2),
      })

      return rec
    })

    return Response.json(
      { ok: true, data: { ...created, days: formatLeaveDays(created.days) } },
      { status: 201 }
    )
  })
}
