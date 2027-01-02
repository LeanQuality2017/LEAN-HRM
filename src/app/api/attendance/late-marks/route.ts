import { db } from '@/lib/db'
import {
  requireAuth,
  handle,
  ApiError,
  getAdministeredCompanyIds,
  assertCompanyInScope,
} from '@/lib/api-auth'
import { HR_ROLES, ROLES } from '@/lib/constants'
import { computeMonthlyLateMarkSummary, resolveAttendanceCompanyId } from '@/lib/attendance'
import { businessDateKey, DEFAULT_TIMEZONE, toZonedParts } from '@/lib/shared/timezone'
import { isOwnerRole } from '@/lib/employees/owner-eligibility'

// GET /api/attendance/late-marks?companyId=&year=&month=&employeeId=
export async function GET(req: Request) {
  return handle(async () => {
    const auth = await requireAuth(['SUPER_ADMIN', 'COMPANY_ADMIN', 'HR', 'EMPLOYEE'])
    const url = new URL(req.url)
    const isHr = HR_ROLES.includes(auth.role)

    const explicitEmployeeId = url.searchParams.get('employeeId')?.trim() || ''
    let targetEmployeeId = isOwnerRole(auth.role) ? null : auth.employeeId
    if (isHr && explicitEmployeeId) {
      targetEmployeeId = explicitEmployeeId
    }
    if (!targetEmployeeId) {
      return Response.json({
        ok: true,
        data: {
          eligibleLateCount: 0,
          halfDayDeductionsCount: 0,
          lateMarkLopDays: '0.00',
          remainingToNextDeduction: 3,
          eligibleDates: [],
        },
      })
    }

    let companyId = url.searchParams.get('companyId')?.trim() || ''
    if (!companyId) {
      if (targetEmployeeId === auth.employeeId) {
        companyId = await resolveAttendanceCompanyId(targetEmployeeId).catch(() => '')
      } else {
        const assignment = await db.employeeCompanyAssignment.findFirst({
          where: { employeeId: targetEmployeeId, isActive: true },
          orderBy: [{ isPrimary: 'desc' }],
          select: { companyId: true },
        })
        companyId = assignment?.companyId ?? ''
      }
    }

    if (!companyId) {
      throw new ApiError(400, 'companyId could not be resolved')
    }

    if (isHr) {
      const administeredIds = await getAdministeredCompanyIds(auth)
      assertCompanyInScope(companyId, administeredIds)
    } else if (auth.role === ROLES.EMPLOYEE) {
      if (targetEmployeeId !== auth.employeeId) {
        throw new ApiError(403, 'Forbidden')
      }
      const activeAssignment = await db.employeeCompanyAssignment.findFirst({
        where: { employeeId: targetEmployeeId, companyId, isActive: true },
        select: { id: true },
      })
      if (!activeAssignment) {
        throw new ApiError(403, 'Forbidden: company is not in your active employment')
      }
    }

    const company = await db.company.findUnique({
      where: { id: companyId },
      select: { timezone: true },
    })
    const tz = company?.timezone || DEFAULT_TIMEZONE
    const nowParts = toZonedParts(new Date().toISOString(), tz)

    const yearParam = url.searchParams.get('year')
    const monthParam = url.searchParams.get('month')
    const year = yearParam ? Number(yearParam) : nowParts.year
    const month = monthParam ? Number(monthParam) : nowParts.month

    if (!Number.isInteger(year) || year < 2000 || year > 2100) {
      throw new ApiError(400, 'Invalid year')
    }
    if (!Number.isInteger(month) || month < 1 || month > 12) {
      throw new ApiError(400, 'Invalid month')
    }

    const monthStart = new Date(Date.UTC(year, month - 1, 1, 0, 0, 0, 0))
    const monthEnd = new Date(Date.UTC(year, month, 0, 23, 59, 59, 999))
    const paddedStart = new Date(monthStart.getTime() - 86400000)
    const paddedEnd = new Date(monthEnd.getTime() + 86400000)

    const rows = await db.attendance.findMany({
      where: {
        employeeId: targetEmployeeId,
        companyId,
        date: { gte: paddedStart, lte: paddedEnd },
      },
      select: {
        date: true,
        status: true,
        lateMinutes: true,
        isLop: true,
      },
      orderBy: { date: 'asc' },
    })

    const monthPrefix = `${year}-${String(month).padStart(2, '0')}-`
    const inMonthRows = rows.filter((r) => {
      const dk = businessDateKey(r.date, tz)
      return dk.startsWith(monthPrefix)
    })

    const summary = computeMonthlyLateMarkSummary(inMonthRows, tz)

    return Response.json({
      ok: true,
      year,
      month,
      companyId,
      employeeId: targetEmployeeId,
      data: {
        eligibleLateCount: summary.eligibleLateCount,
        halfDayDeductionsCount: summary.halfDayDeductionsCount,
        lateMarkLopDays: summary.lateMarkLopDays.toFixed(2),
        remainingToNextDeduction: summary.remainingToNextDeduction,
        eligibleDates: summary.eligibleDates,
      },
    })
  })
}
