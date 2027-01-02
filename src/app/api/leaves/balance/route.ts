import { pendingEncashments } from '@/lib/leave/reservations-runner'
import { Prisma } from '@prisma/client'
import { db } from '@/lib/db'
import { requireAuth, handle, ApiError, getAdministeredCompanyIds } from '@/lib/api-auth'
import { LEAVE_STATUS } from '@/lib/constants'
import { isOwnerRole } from '@/lib/employees/owner-eligibility'
import {
  computeAvailableBalance,
  getLeaveYear,
  getLeaveYearBoundaries,
} from '@/lib/leave'

// GET /api/leaves/balance?employeeId=&year=
export async function GET(req: Request) {
  return handle(async () => {
    const auth = await requireAuth()
    const url = new URL(req.url)
    const employeeIdParam = url.searchParams.get('employeeId')

    // Determine target employee ID
    let targetEmployeeId = isOwnerRole(auth.role) ? null : auth.employeeId

    if (employeeIdParam) {
      if (auth.role === 'EMPLOYEE' && employeeIdParam !== auth.employeeId) {
        throw new ApiError(403, 'Forbidden: employees can only view their own leave balance')
      }
      targetEmployeeId = employeeIdParam
    }

    if (!targetEmployeeId) {
      throw new ApiError(400, 'Employee ID required')
    }

    // Resolve employee and verify active company assignments
    const employee = await db.employee.findUnique({
      where: { id: targetEmployeeId },
      include: {
        user: { select: { role: true } },
        assignments: { where: { isActive: true }, select: { companyId: true } },
      },
    })

    if (!employee) {
      throw new ApiError(404, 'Employee not found')
    }
    if (isOwnerRole(employee.user?.role)) {
      throw new ApiError(403, 'Forbidden: business owner accounts do not have personal leave balances')
    }

    const activeCompanyIds = employee.assignments.map((a) => a.companyId)
    let visibleCompanyIds = activeCompanyIds

    // Authorization & tenant isolation checks
    if (auth.role !== 'SUPER_ADMIN') {
      const isSelf = auth.employeeId === targetEmployeeId
      const administeredIds = await getAdministeredCompanyIds(auth)
      if (!isSelf && administeredIds) {
        const inScope = activeCompanyIds.some((cid) => administeredIds.includes(cid))
        if (!inScope) {
          throw new ApiError(403, 'Forbidden: employee out of scope')
        }
        visibleCompanyIds = activeCompanyIds.filter((cid) => administeredIds.includes(cid))
      } else if (!isSelf && !administeredIds && auth.role !== 'SUPER_ADMIN') {
        throw new ApiError(403, 'Forbidden: employee out of scope')
      }
    }

    // Resolve leave year
    const yearParam = url.searchParams.get('year')
    if (yearParam !== null && (
      url.searchParams.getAll('year').length !== 1 ||
      !/^\d{4}$/.test(yearParam) || Number(yearParam) < 2000 || Number(yearParam) > 2100
    )) {
      throw new ApiError(400, 'Provide one leave year between 2000 and 2100')
    }
    const year = yearParam === null ? getLeaveYear(new Date()) : Number(yearParam)
    const { yearStart, yearEnd } = getLeaveYearBoundaries(year)

    const [leaveTypes, balances, pendingRequests, reservations] = await Promise.all([
      db.leaveType.findMany({
        where: { companyId: { in: visibleCompanyIds }, isActive: true },
        orderBy: { name: 'asc' },
      }),
      db.leaveBalance.findMany({
        where: {
          employeeId: targetEmployeeId,
          year,
        },
      }),
      db.leaveRequest.findMany({
        where: {
          employeeId: targetEmployeeId,
          status: LEAVE_STATUS.PENDING,
          startDate: { gte: yearStart, lte: yearEnd },
        },
        select: {
          leaveTypeId: true,
          deductibleDays: true,
        },
      }),
      pendingEncashments(db, targetEmployeeId, year, { companyId: { in: visibleCompanyIds } }),
    ])

    // Compute balance details per leave type
    const data = leaveTypes.map((lt) => {
      const bal = balances.find((b) => b.leaveTypeId === lt.id)
      const pendingDec = pendingRequests
        .filter((r) => r.leaveTypeId === lt.id)
        .reduce(
          (sum, r) => sum.add(new Prisma.Decimal(r.deductibleDays.toString())),
          new Prisma.Decimal('0.00')
        )

      const credited = bal ? bal.credited : new Prisma.Decimal('0.00')
      const carriedForward = bal ? bal.carriedForward : new Prisma.Decimal('0.00')
      const used = bal ? bal.used : new Prisma.Decimal('0.00')
      const encashed = bal ? bal.encashed : new Prisma.Decimal('0.00')
      const lapsed = bal ? bal.lapsed : new Prisma.Decimal('0.00')

      const reserved = reservations.get(lt.id) ?? new Prisma.Decimal(0)
      const available = lt.isUnpaid
        ? new Prisma.Decimal('0.00')
        : computeAvailableBalance({
            credited,
            carriedForward,
            used,
            encashed,
            lapsed,
            pending: pendingDec.add(reserved),
          }).available

      return {
        leaveTypeId: lt.id,
        leaveTypeName: lt.name,
        isUnpaid: lt.isUnpaid,
        isCarryForwardEligible: lt.isCarryForwardEligible,
        isEncashable: lt.isEncashable,
        year,
        credited: credited.toFixed(2),
        carriedForward: carriedForward.toFixed(2),
        used: used.toFixed(2),
        encashed: encashed.toFixed(2),
        lapsed: lapsed.toFixed(2),
        pendingEncashment: reserved.toFixed(2),
        pending: pendingDec.toFixed(2),
        available: available.toFixed(2),
      }
    })

    return Response.json({ ok: true, data })
  })
}

