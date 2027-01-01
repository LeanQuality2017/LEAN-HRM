import { Prisma } from '@prisma/client'
import { db } from '@/lib/db'
import { requireAuth, handle, ApiError, getScopedCompanyIds, assertCompanyInScope, parseJsonBody } from '@/lib/api-auth'
import { HR_ROLES, ATTENDANCE_STATUSES, ATTENDANCE_SOURCES, ATTENDANCE_STATUS, AUDIT_ACTIONS } from '@/lib/constants'
import { logAudit } from '@/lib/audit'
import { validateBody, attendancePatchSchema } from '@/lib/validation'
import { parsePaginationParams } from '@/lib/pagination'
import { resolveShiftForDate, classifyDay } from '@/lib/attendance'
import { utcDateKey, DEFAULT_TIMEZONE } from '@/lib/shared/timezone'
import { persistWebAttendancePunch, toClassificationPersistence } from '@/lib/attendance/punch-service'
import { getCompanyDayStatus } from '@/lib/calendar'
import { assertAttendanceNotLocked, lockPayrollRunForDate } from '@/lib/attendance/lock'

// POST /api/attendance - web check-in / check-out toggle for today
export async function POST() {
  return handle(async () => {
    const auth = await requireAuth(['COMPANY_ADMIN', 'HR', 'EMPLOYEE'])
    if (!auth.employeeId) throw new ApiError(400, 'Not an employee account')

    const result = await persistWebAttendancePunch({ employeeId: auth.employeeId })

    return Response.json({ ok: true, action: result.action, attendance: result.attendance })
  })
}

// GET /api/attendance - list (own records; HR roles see all with filters ?employeeId=&companyId=&date=)
export async function GET(req: Request) {
  return handle(async () => {
    const auth = await requireAuth()
    const url = new URL(req.url)
    const employeeId = url.searchParams.get('employeeId') || undefined
    const companyId = url.searchParams.get('companyId') || undefined
    const dateStr = url.searchParams.get('date')

    const scopedIds = await getScopedCompanyIds(auth)
    if (companyId) {
      assertCompanyInScope(companyId, scopedIds)
    }

    const where: Prisma.AttendanceWhereInput = {}
    const isHr = HR_ROLES.includes(auth.role)
    if (isHr) {
      if (employeeId) where.employeeId = employeeId
      if (companyId) {
        where.companyId = companyId
      } else if (scopedIds) {
        where.companyId = { in: scopedIds }
      }
    } else {
      if (!auth.employeeId) return Response.json({ ok: true, data: [], page: 1, pageSize: 25, total: 0 })
      where.employeeId = auth.employeeId
      if (companyId) {
        where.companyId = companyId
      } else if (scopedIds) {
        where.companyId = { in: scopedIds }
      }
    }

    if (dateStr) {
      const d = new Date(dateStr)
      if (isNaN(d.getTime())) {
        throw new ApiError(400, 'Invalid date format')
      }
      if (/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) {
        if (d.toISOString().slice(0, 10) !== dateStr) {
          throw new ApiError(400, 'Invalid date: impossible calendar date')
        }
      }
      const next = new Date(d.getTime() + 86400000)
      if (isNaN(next.getTime())) {
        throw new ApiError(400, 'Invalid date format')
      }
      where.date = { gte: d, lt: next }
    }

    const { page, pageSize, skip } = parsePaginationParams(url)

    const [total, data] = await Promise.all([
      db.attendance.count({ where }),
      db.attendance.findMany({
        where,
        orderBy: { date: 'desc' },
        skip,
        take: pageSize,
        select: {
          id: true,
          employeeId: true,
          companyId: true,
          date: true,
          checkIn: true,
          checkOut: true,
          status: true,
          source: true,
          shiftId: true,
          lateMinutes: true,
          earlyExitMinutes: true,
          otMinutes: true,
          isLop: true,
          classifiedAt: true,
          note: true,
          createdAt: true,
          employee: {
            select: {
              id: true,
              employeeCode: true,
              designation: true,
              status: true,
              user: { select: { name: true } },
            },
          },
          company: { select: { name: true, code: true } },
        },
      }),
    ])

    return Response.json({ ok: true, data, page, pageSize, total })
  })
}

// PATCH /api/attendance?id= - manual correction (HR only)
export async function PATCH(req: Request) {
  return handle(async () => {
    const auth = await requireAuth(HR_ROLES)
    const url = new URL(req.url)
    const id = url.searchParams.get('id')
    if (!id) throw new ApiError(400, 'id required')

    const existing = await db.attendance.findUnique({ where: { id } })
    if (!existing) throw new ApiError(404, 'Attendance record not found')

    const scopedIds = await getScopedCompanyIds(auth)
    assertCompanyInScope(existing.companyId, scopedIds)

    const body = validateBody(attendancePatchSchema, await parseJsonBody(req))

    if (body.status !== undefined) {
      if (!ATTENDANCE_STATUSES.includes(body.status as (typeof ATTENDANCE_STATUSES)[number])) {
        throw new ApiError(400, `Invalid attendance status: ${body.status}`)
      }
    }

    if (body.source !== undefined) {
      if (!ATTENDANCE_SOURCES.includes(body.source as (typeof ATTENDANCE_SOURCES)[number])) {
        throw new ApiError(400, `Invalid attendance source: ${body.source}`)
      }
    }

    const rec = await db.$transaction(async (tx) => {
      const company = await tx.company.findUnique({
        where: { id: existing.companyId },
        select: { timezone: true },
      })
      const tz = company?.timezone || DEFAULT_TIMEZONE
      await lockPayrollRunForDate(tx, existing.companyId, existing.date, tz)
      await assertAttendanceNotLocked(existing.companyId, existing.date, tx, tz)

      const nextCheckIn = body.checkIn !== undefined ? (body.checkIn ? new Date(body.checkIn) : null) : existing.checkIn
      const nextCheckOut = body.checkOut !== undefined ? (body.checkOut ? new Date(body.checkOut) : null) : existing.checkOut
      const nextSource = body.source ?? existing.source

      let nextStatus = body.status ?? existing.status
      let nextLateMinutes = existing.lateMinutes
      let nextEarlyExitMinutes = existing.earlyExitMinutes
      let nextOtMinutes = existing.otMinutes
      let nextIsLop = existing.isLop

      if (body.status !== undefined) {
        if (
          body.status === ATTENDANCE_STATUS.PRESENT ||
          body.status === ATTENDANCE_STATUS.WFH ||
          body.status === ATTENDANCE_STATUS.HOLIDAY ||
          body.status === ATTENDANCE_STATUS.WEEK_OFF ||
          body.status === ATTENDANCE_STATUS.LEAVE
        ) {
          nextLateMinutes = 0
          nextEarlyExitMinutes = 0
          nextIsLop = false
          if (
            body.status === ATTENDANCE_STATUS.HOLIDAY ||
            body.status === ATTENDANCE_STATUS.WEEK_OFF ||
            body.status === ATTENDANCE_STATUS.LEAVE
          ) {
            nextOtMinutes = 0
          }
        } else if (body.status === ATTENDANCE_STATUS.LATE) {
          nextIsLop = false
        } else if (body.status === ATTENDANCE_STATUS.HALF_DAY || body.status === ATTENDANCE_STATUS.ABSENT || body.status === ATTENDANCE_STATUS.LOP) {
          nextIsLop = true
          if (body.status === ATTENDANCE_STATUS.HALF_DAY) {
            nextLateMinutes = 0
          } else {
            nextOtMinutes = 0
          }
        }
      } else if (body.checkIn !== undefined || body.checkOut !== undefined) {
        // Recompute classification when punch times are corrected without an explicit status override
        const dateKey = utcDateKey(existing.date)
        const dayStatus = await getCompanyDayStatus(existing.companyId, existing.date, tx)
        const resolved = await resolveShiftForDate(existing.employeeId, existing.companyId, existing.date, tx).catch(() => null)
        if (resolved?.shift) {
          const classified = classifyDay({
            dateKey,
            isHoliday: dayStatus === 'HOLIDAY',
            isWeekoff: dayStatus === 'WEEK_OFF',
            punches: nextCheckIn
              ? {
                  checkInUtc: nextCheckIn.toISOString(),
                  checkOutUtc: nextCheckOut ? nextCheckOut.toISOString() : null,
                  source: nextSource,
                }
              : null,
            shift: resolved.shift,
            timeZone: tz,
          })
          const mapped = toClassificationPersistence(classified, resolved.shift.id)
          nextStatus = mapped.status
          nextLateMinutes = mapped.lateMinutes
          nextEarlyExitMinutes = mapped.earlyExitMinutes
          nextOtMinutes = mapped.otMinutes
          nextIsLop = mapped.isLop
        }
      }

      const updated = await tx.attendance.update({
        where: { id },
        data: {
          status: nextStatus,
          checkIn: nextCheckIn,
          checkOut: nextCheckOut,
          source: nextSource,
          note: body.note ?? undefined,
          lateMinutes: nextLateMinutes,
          earlyExitMinutes: nextEarlyExitMinutes,
          otMinutes: nextOtMinutes,
          isLop: nextIsLop,
          classifiedAt: new Date(),
        },
      })

      await logAudit(tx, auth.userId, AUDIT_ACTIONS.REGULARISATION_APPROVE, 'Attendance', id, {
        companyId: existing.companyId,
        employeeId: existing.employeeId,
        previousStatus: existing.status,
        newStatus: nextStatus,
        manualCorrection: true,
      })

      return updated
    })
    return Response.json({ ok: true, data: rec })
  })
}
