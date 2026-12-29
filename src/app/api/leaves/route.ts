import { isOwnerRole } from '@/lib/employees/owner-eligibility'
import { Prisma } from '@prisma/client'
import { db } from '@/lib/db'
import {
  requireAuth,
  handle,
  ApiError,
  getAdministeredCompanyIds,
  assertCompanyInScope,
} from '@/lib/api-auth'
import { ADMIN_ROLES, HR_ROLES, LEAVE_STATUS, ROLES } from '@/lib/constants'
import { validateBody, leaveCreateSchema } from '@/lib/validation'
import { parsePaginationParams } from '@/lib/pagination'
import {
  computeLeavePreview,
  formatLeaveDays,
  LeaveBalanceError,
  assertCanApply,
  serializeDeductionPayload,
} from '@/lib/leave'
import {
  dateKeyToUtcDate,
  DEFAULT_TIMEZONE,
  normalizeDateKey,
  zonedDateKey,
} from '@/lib/shared/timezone'

// POST /api/leaves - apply for leave (employee or HR on behalf)
export async function POST(req: Request) {
  return handle(async () => {
    const auth = await requireAuth(['SUPER_ADMIN', 'COMPANY_ADMIN', 'HR', 'EMPLOYEE'])
    const body = validateBody(leaveCreateSchema, await req.json())

    let targetEmployeeId = isOwnerRole(auth.role) ? null : auth.employeeId
    if (HR_ROLES.includes(auth.role) && body.employeeId) {
      targetEmployeeId = body.employeeId
    }
    if (!targetEmployeeId) {
      throw new ApiError(
        isOwnerRole(auth.role) ? 403 : 400,
        isOwnerRole(auth.role)
          ? 'Emergency on-behalf leave submission requires an explicit employee selection.'
          : 'Not an employee account'
      )
    }

    if (!body.leaveTypeId || !body.startDate || !body.endDate || !body.reason) {
      throw new ApiError(400, 'leaveTypeId, startDate, endDate, reason are required')
    }

    // Wrap eligibility, timezone date validation, advisory lock, balance check, overlap, and create in one transaction
    const leave = await db.$transaction(async (tx) => {
      const targetEmployee = await tx.employee.findUnique({
        where: { id: targetEmployeeId },
        select: { id: true, status: true, user: { select: { role: true } } },
      })
      if (!targetEmployee) {
        throw new ApiError(404, 'Employee not found')
      }
      if (isOwnerRole(targetEmployee.user.role)) {
        throw new ApiError(403, 'Forbidden: business owner accounts are excluded from personal leave applications')
      }

      // Validate leaveTypeId exists, is active, and belongs to a company with an ACTIVE assignment
      const leaveType = await tx.leaveType.findFirst({
        where: {
          id: body.leaveTypeId,
          isActive: true,
          company: {
            assignments: {
              some: { employeeId: targetEmployeeId, isActive: true },
            },
          },
        },
        include: {
          company: { select: { timezone: true } },
        },
      })
      if (!leaveType) {
        throw new ApiError(400, 'Invalid leave type')
      }

      const isOnBehalfSubmission =
        HR_ROLES.includes(auth.role) &&
        Boolean(body.employeeId) &&
        body.employeeId !== auth.employeeId
      if (isOnBehalfSubmission && auth.role !== 'SUPER_ADMIN') {
        const administeredIds = await getAdministeredCompanyIds(auth)
        assertCompanyInScope(leaveType.companyId, administeredIds)
      }

      const tz = leaveType.company?.timezone || DEFAULT_TIMEZONE
      const startKey = normalizeDateKey(body.startDate, tz)
      const endKey = normalizeDateKey(body.endDate, tz)
      const start = dateKeyToUtcDate(startKey)
      const end = dateKeyToUtcDate(endKey)

      if (end < start) throw new ApiError(400, 'End date must be after start date')
      const calendarDays = Math.round((end.getTime() - start.getTime()) / 86400000) + 1
      if (calendarDays <= 0) throw new ApiError(400, 'Leave days must be greater than 0')

      // Past-date leave policy evaluated in company timezone:
      // HR_ROLES may backdate up to 7 days; non-HR applications require startDate >= today.
      const todayKey = zonedDateKey(new Date(), tz)
      const today = dateKeyToUtcDate(todayKey)
      if (HR_ROLES.includes(auth.role)) {
        const minDate = new Date(today.getTime() - 7 * 86400000)
        if (start < minDate) {
          throw new ApiError(400, 'Leave backdating cannot exceed 7 days')
        }
      } else {
        if (start < today) {
          throw new ApiError(400, 'Leave start date cannot be in the past')
        }
      }

      // Serialize concurrent leave applications/reviews per employee & company
      const lockKey = `leave_emp_${targetEmployeeId}_${leaveType.companyId}`
      await tx.$queryRaw`SELECT 1 FROM (SELECT pg_advisory_xact_lock(hashtext(${lockKey}))) AS _lock`

      // L01 / L01.1: shared calendar-aware calculation (identical engine as preview and approval).
      const preview = await computeLeavePreview({
        employeeId: targetEmployeeId,
        leaveTypeId: body.leaveTypeId,
        startKey,
        endKey,
        mode: 'PREVIEW',
        tx,
      })

      if (!preview.hasWorkingDay) {
        throw new ApiError(
          400,
          'The selected range contains no working days for this company calendar.'
        )
      }

      if (preview.mixedPolicyBlocked) {
        throw new ApiError(
          400,
          preview.mixedPolicyBlockReason ??
            'Mixed leave type sandwich policy is not configured for this company.'
        )
      }

      const requestedDays = new Prisma.Decimal(preview.totalDeductibleDays)

      try {
        assertCanApply({
          available: new Prisma.Decimal(preview.availableBalance),
          requestedDays,
          isUnpaid: leaveType.isUnpaid === true,
        })
      } catch (err) {
        if (err instanceof LeaveBalanceError) {
          throw new ApiError(400, err.message)
        }
        throw err
      }

      // Overlap check: reject 409 when request overlaps existing PENDING or APPROVED leave
      const overlapping = await tx.leaveRequest.findFirst({
        where: {
          employeeId: targetEmployeeId,
          status: { in: [LEAVE_STATUS.PENDING, LEAVE_STATUS.APPROVED] },
          startDate: { lte: end },
          endDate: { gte: start },
        },
      })
      if (overlapping) {
        throw new ApiError(409, 'An overlapping pending or approved leave request already exists')
      }

      return tx.leaveRequest.create({
        data: {
          employeeId: targetEmployeeId,
          leaveTypeId: body.leaveTypeId,
          startDate: start,
          endDate: end,
          deductibleDays: requestedDays,
          sandwichDays: new Prisma.Decimal(preview.sandwichDays),
          lopSandwichDays: new Prisma.Decimal(preview.lopSandwichDays),
          deductionBreakdown: serializeDeductionPayload(
            preview.breakdown,
            preview.externalDeductions
          ) as unknown as Prisma.InputJsonValue,
          mixedPolicySnapshot: preview.mixedTypeInvolved
            ? preview.mixedLeaveSandwichPolicy
            : null,
          sandwichAttributedDates: preview.attributedDates,
          reason: body.reason,
        },
      })
    })

    return Response.json({ ok: true, data: serializeLeave(leave) }, { status: 201 })
  })
}

// GET /api/leaves - own leaves (?scope=mine) or team leaves for reviewers (?scope=all&status=PENDING&companyId=)
export async function GET(req: Request) {
  return handle(async () => {
    const auth = await requireAuth()
    const url = new URL(req.url)
    const scope = url.searchParams.get('scope') || 'mine'
    const status = url.searchParams.get('status') || undefined
    const companyId = url.searchParams.get('companyId') || undefined

    const administeredIds = await getAdministeredCompanyIds(auth)
    if (companyId) {
      assertCompanyInScope(companyId, administeredIds)
    }

    const where: Prisma.LeaveRequestWhereInput = {}
    if (scope === 'mine') {
      if (!auth.employeeId) return Response.json({ ok: true, data: [], page: 1, pageSize: 25, total: 0 })
      where.employeeId = auth.employeeId
    } else if (ADMIN_ROLES.includes(auth.role)) {
      const empFilter: Prisma.EmployeeWhereInput = {}
      if (auth.role === ROLES.SUPER_ADMIN) {
        empFilter.user = { role: { in: [ROLES.EMPLOYEE, ROLES.HR, ROLES.COMPANY_ADMIN] } }
      } else {
        empFilter.user = { role: { in: [ROLES.EMPLOYEE, ROLES.HR] } }
      }
      if (companyId) {
        where.leaveType = { companyId }
        empFilter.assignments = { some: { companyId, isActive: true } }
      } else if (administeredIds !== null) {
        where.leaveType = { companyId: { in: administeredIds } }
        empFilter.assignments = { some: { companyId: { in: administeredIds }, isActive: true } }
      }
      where.employee = empFilter
    } else {
      throw new ApiError(403, 'Forbidden: insufficient permissions')
    }
    if (status) where.status = status

    const { page, pageSize, skip } = parsePaginationParams(url)

    const [total, data] = await Promise.all([
      db.leaveRequest.count({ where }),
      db.leaveRequest.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip,
        take: pageSize,
        include: {
          employee: { select: { employeeCode: true, user: { select: { name: true } } } },
          leaveType: { select: { name: true, companyId: true } },
          reviewedBy: { select: { name: true } },
        },
      }),
    ])

    return Response.json({ ok: true, data: data.map(serializeLeave), page, pageSize, total })
  })
}

function serializeLeave<T extends { deductibleDays: Prisma.Decimal; sandwichDays?: Prisma.Decimal; lopSandwichDays?: Prisma.Decimal }>(leave: T) {
  return {
    ...leave,
    deductibleDays: formatLeaveDays(leave.deductibleDays),
    ...(leave.sandwichDays !== undefined ? { sandwichDays: formatLeaveDays(leave.sandwichDays) } : {}),
    ...(leave.lopSandwichDays !== undefined ? { lopSandwichDays: formatLeaveDays(leave.lopSandwichDays) } : {}),
  }
}
