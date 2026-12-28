import { Prisma } from '@prisma/client'
import { db } from '@/lib/db'
import { ApiError } from '@/lib/api-auth'
import {
  resolveAttendanceCompanyId,
  resolveShiftForDate,
  classifyDay,
  ShiftResolutionError,
  type ClassifyDayResult,
  type ResolvedShift,
} from '@/lib/attendance'
import { zonedDateKey, startOfZonedDay } from '@/lib/shared/timezone'
import { getCompanyDayStatus, type DayStatus } from '@/lib/calendar'
import { normalizeWeeklyOffDays } from '@/lib/calendar/week-off'
import { assertAttendanceNotLocked, isAttendanceLocked, lockPayrollRunForDate } from '@/lib/attendance/lock'
import { isOwnerRole } from '@/lib/employees/owner-eligibility'
import { redactErrorForLog } from '@/lib/log-safe'

export interface ClassificationPersistenceData {
  status: string
  lateMinutes: number
  earlyExitMinutes: number
  otMinutes: number
  isLop: boolean
  shiftId: string
  classifiedAt: Date
}

/**
 * Maps pure `classifyDay()` output into Prisma `Attendance` column values.
 * Single source of truth shared across web punches, biometric sync, and manual recomputation.
 */
export function toClassificationPersistence(
  classification: ClassifyDayResult,
  shiftId: string,
  classifiedAt: Date = new Date()
): ClassificationPersistenceData {
  return {
    status: classification.status,
    lateMinutes: classification.lateMinutes.toNumber(),
    earlyExitMinutes: classification.earlyExitMinutes.toNumber(),
    otMinutes: Math.round(classification.otHours.mul(60).toNumber()),
    isLop: classification.isLop,
    shiftId,
    classifiedAt,
  }
}

export interface WebPunchResult {
  action: 'CHECK_IN' | 'CHECK_OUT'
  attendance: Awaited<ReturnType<typeof db.attendance.create>>
}

/**
 * Persists a self-service web check-in / check-out toggle for `employeeId`.
 * Preserves payroll lock checks (pre-tx and in-tx), company timezone resolution,
 * shift/calendar classification, and duplicate-punch rejection (`400`).
 */
export async function persistWebAttendancePunch(params: {
  employeeId: string
  now?: Date
}): Promise<WebPunchResult> {
  const { employeeId, now = new Date() } = params

  let companyId: string
  try {
    companyId = await resolveAttendanceCompanyId(employeeId)
  } catch (err) {
    console.error('[attendance-scope]', redactErrorForLog(err))
    throw new ApiError(400, 'No company assignment found')
  }

  const company = await db.company.findUnique({
    where: { id: companyId },
    select: { timezone: true },
  })
  const tz = company?.timezone || 'Asia/Kolkata'
  const today = startOfZonedDay(now, tz)

  await assertAttendanceNotLocked(companyId, today, db, tz)

  const [resolvedResult, dayStatus, payRule] = await Promise.all([
    resolveShiftForDate(employeeId, companyId, today, db).catch((err) => {
      console.error('[attendance-shift]', redactErrorForLog(err))
      throw new ApiError(400, err instanceof Error ? err.message : 'No shift configured')
    }),
    getCompanyDayStatus(companyId, today, db),
    db.companyPayRule.findUnique({ where: { companyId }, select: { timezone: true } }),
  ])

  const shift: ResolvedShift = resolvedResult.shift
  const isHoliday = dayStatus === 'HOLIDAY'
  const isWeekoff = dayStatus === 'WEEK_OFF'
  const timeZone = payRule?.timezone || 'Asia/Kolkata'
  const dateKey = zonedDateKey(now.toISOString(), timeZone)

  return db.$transaction(async (tx) => {
    await lockPayrollRunForDate(tx, companyId, today, tz)
    await assertAttendanceNotLocked(companyId, today, tx, tz)

    const existing = await tx.attendance.findUnique({
      where: {
        employeeId_companyId_date: {
          employeeId,
          companyId,
          date: today,
        },
      },
    })

    if (!existing || !existing.checkIn) {
      const classification = classifyDay({
        dateKey,
        isHoliday,
        isWeekoff,
        punches: {
          checkInUtc: now.toISOString(),
          checkOutUtc: null,
          source: 'WEB',
        },
        shift,
        timeZone,
      })

      const classificationData = toClassificationPersistence(classification, shift.id, now)

      const rec = existing
        ? await tx.attendance.update({
            where: {
              employeeId_companyId_date: {
                employeeId,
                companyId,
                date: today,
              },
            },
            data: {
              checkIn: now,
              source: 'WEB',
              ...classificationData,
            },
          })
        : await tx.attendance.create({
            data: {
              employeeId,
              companyId,
              date: today,
              checkIn: now,
              source: 'WEB',
              ...classificationData,
            },
          })
      return { action: 'CHECK_IN', attendance: rec }
    }

    if (!existing.checkOut) {
      const checkInUtc = existing.checkIn ? existing.checkIn.toISOString() : now.toISOString()
      const checkOutUtc = now.toISOString()

      const classification = classifyDay({
        dateKey,
        isHoliday,
        isWeekoff,
        punches: {
          checkInUtc,
          checkOutUtc,
          source: existing.source ?? 'WEB',
        },
        shift,
        timeZone,
      })

      const classificationData = toClassificationPersistence(classification, shift.id, now)

      const rec = await tx.attendance.update({
        where: {
          employeeId_companyId_date: {
            employeeId,
            companyId,
            date: today,
          },
        },
        data: {
          checkOut: now,
          ...classificationData,
        },
      })
      return { action: 'CHECK_OUT', attendance: rec }
    }

    throw new ApiError(400, 'Already checked in and out for today')
  })
}

export interface BiometricPunchInput {
  employeeCode: string
  date: string
  checkIn?: string | null
  checkOut?: string | null
  companyId?: string | null
}

export interface BiometricPunchResult {
  outcome: 'created' | 'updated' | 'skipped' | 'queued'
  errorReason?: string
}

export interface BiometricBatchPreload {
  employeesByCode: Map<
    string,
    {
      id: string
      employeeCode: string
      userRole: string | null
      assignments: Array<{ companyId: string; isPrimary: boolean }>
    }
  >
  payRuleTzByCompany: Map<string, string>
  weeklyOffByCompany: Map<string, number[]>
  defaultShiftByCompany: Map<string, ResolvedShift>
  shiftAssignmentsByEmployee: Map<string, Array<{ effectiveFrom: Date; effectiveTo: Date | null; shift: ResolvedShift }>>
  overridesByCompanyDate: Map<string, DayStatus>
  holidaysByCompanyDate: Set<string>
}

function resolveCompanyFromAssignments(
  assignments: ReadonlyArray<{ companyId: string; isPrimary: boolean }>,
  requestedCompanyId?: string | null
): string | null {
  if (!assignments.length) return null
  if (requestedCompanyId) {
    const match = assignments.find((a) => a.companyId === requestedCompanyId)
    if (match) return match.companyId
  }
  const primary = assignments.find((a) => a.isPrimary) ?? assignments[0]
  return primary.companyId
}

/**
 * Batch preloads employee, pay-rule, shift, calendar override, and holiday lookups
 * for a biometric sync batch to eliminate per-punch N+1 read round-trips.
 */
export async function preloadBiometricBatchContext(
  punches: ReadonlyArray<BiometricPunchInput>
): Promise<BiometricBatchPreload | null> {
  if (
    punches.length === 0 ||
    typeof db.employee?.findMany !== 'function' ||
    typeof db.companyPayRule?.findMany !== 'function' ||
    typeof db.company?.findMany !== 'function' ||
    typeof db.shift?.findMany !== 'function' ||
    typeof db.employeeShiftAssignment?.findMany !== 'function' ||
    typeof db.calendarOverride?.findMany !== 'function' ||
    typeof db.holiday?.findMany !== 'function'
  ) {
    return null
  }

  const uniqueCodes = Array.from(new Set(punches.map((p) => p.employeeCode).filter(Boolean)))
  if (uniqueCodes.length === 0) return null

  const employees = await db.employee.findMany({
    where: { employeeCode: { in: uniqueCodes } },
    select: {
      id: true,
      employeeCode: true,
      user: { select: { role: true } },
      assignments: {
        where: { isActive: true },
        orderBy: [{ isPrimary: 'desc' }, { id: 'asc' }],
        select: { companyId: true, isPrimary: true },
      },
    },
  })

  const employeesByCode = new Map<
    string,
    {
      id: string
      employeeCode: string
      userRole: string | null
      assignments: Array<{ companyId: string; isPrimary: boolean }>
    }
  >()
  const employeeIds: string[] = []
  const companyIdSet = new Set<string>()

  for (const emp of employees) {
    employeesByCode.set(emp.employeeCode, {
      id: emp.id,
      employeeCode: emp.employeeCode,
      userRole: emp.user?.role ?? null,
      assignments: emp.assignments,
    })
    employeeIds.push(emp.id)
    for (const a of emp.assignments) {
      companyIdSet.add(a.companyId)
    }
  }

  for (const p of punches) {
    if (p.companyId) companyIdSet.add(p.companyId)
  }

  const companyIds = Array.from(companyIdSet)
  if (companyIds.length === 0 || employeeIds.length === 0) {
    return {
      employeesByCode,
      payRuleTzByCompany: new Map(),
      weeklyOffByCompany: new Map(),
      defaultShiftByCompany: new Map(),
      shiftAssignmentsByEmployee: new Map(),
      overridesByCompanyDate: new Map(),
      holidaysByCompanyDate: new Set(),
    }
  }

  // Date window covers +/- 2 days around all punch dates for timezone-safe calendar lookup
  let minMs = Infinity
  let maxMs = -Infinity
  for (const p of punches) {
    const rawDate = p.checkIn ?? p.checkOut ?? `${p.date}T00:00:00.000Z`
    const t = Date.parse(rawDate)
    if (Number.isFinite(t)) {
      if (t < minMs) minMs = t
      if (t > maxMs) maxMs = t
    }
    const d = Date.parse(`${p.date}T00:00:00.000Z`)
    if (Number.isFinite(d)) {
      if (d < minMs) minMs = d
      if (d > maxMs) maxMs = d
    }
  }
  const minDate = Number.isFinite(minMs) ? new Date(minMs - 2 * 86400000) : new Date(0)
  const maxDate = Number.isFinite(maxMs) ? new Date(maxMs + 2 * 86400000) : new Date()

  const [payRules, companies, defaultShifts, shiftAssignments, overrides, holidays] =
    await Promise.all([
      db.companyPayRule.findMany({
        where: { companyId: { in: companyIds } },
        select: { companyId: true, timezone: true },
      }),
      db.company.findMany({
        where: { id: { in: companyIds } },
        select: { id: true, weeklyOffDays: true },
      }),
      db.shift.findMany({
        where: { companyId: { in: companyIds }, isDefault: true },
      }),
      db.employeeShiftAssignment.findMany({
        where: { employeeId: { in: employeeIds } },
        orderBy: { effectiveFrom: 'desc' },
        include: { shift: true },
      }),
      db.calendarOverride.findMany({
        where: { companyId: { in: companyIds }, date: { gte: minDate, lte: maxDate } },
        select: { companyId: true, date: true, type: true },
      }),
      db.holiday.findMany({
        where: { companyId: { in: companyIds }, date: { gte: minDate, lte: maxDate } },
        select: { companyId: true, date: true },
      }),
    ])

  const payRuleTzByCompany = new Map(payRules.map((r) => [r.companyId, r.timezone || 'Asia/Kolkata']))
  const weeklyOffByCompany = new Map(
    companies.map((c) => [c.id, normalizeWeeklyOffDays(c.weeklyOffDays)])
  )
  const defaultShiftByCompany = new Map(defaultShifts.map((s) => [s.companyId, s]))

  const shiftAssignmentsByEmployee = new Map<
    string,
    Array<{ effectiveFrom: Date; effectiveTo: Date | null; shift: ResolvedShift }>
  >()
  for (const sa of shiftAssignments) {
    if (!sa.shift) continue
    const list = shiftAssignmentsByEmployee.get(sa.employeeId) ?? []
    list.push({
      effectiveFrom: sa.effectiveFrom,
      effectiveTo: sa.effectiveTo,
      shift: sa.shift,
    })
    shiftAssignmentsByEmployee.set(sa.employeeId, list)
  }

  const overridesByCompanyDate = new Map<string, DayStatus>()
  for (const ov of overrides) {
    const key = `${ov.companyId}:${ov.date.toISOString().slice(0, 10)}`
    overridesByCompanyDate.set(key, ov.type as DayStatus)
  }

  const holidaysByCompanyDate = new Set<string>()
  for (const h of holidays) {
    holidaysByCompanyDate.add(`${h.companyId}:${h.date.toISOString().slice(0, 10)}`)
  }

  return {
    employeesByCode,
    payRuleTzByCompany,
    weeklyOffByCompany,
    defaultShiftByCompany,
    shiftAssignmentsByEmployee,
    overridesByCompanyDate,
    holidaysByCompanyDate,
  }
}

/**
 * Persists a single biometric device punch with per-item isolation, owner exclusion,
 * merge-only non-overwrite upsert, `P2002` retry outside `$transaction`, and
 * locked-payroll routing to `latePunchQueue`.
 */
export async function persistBiometricPunch(params: {
  punch: BiometricPunchInput
  deviceId: string | null
  preloaded?: BiometricBatchPreload | null
}): Promise<BiometricPunchResult> {
  const { punch, deviceId, preloaded } = params

  let empId: string
  let empRole: string | null
  let empAssignments: Array<{ companyId: string; isPrimary: boolean }> | null = null

  if (preloaded) {
    const cached = preloaded.employeesByCode.get(punch.employeeCode)
    if (!cached) {
      return { outcome: 'skipped', errorReason: 'Employee not found' }
    }
    empId = cached.id
    empRole = cached.userRole
    empAssignments = cached.assignments
  } else {
    const emp = await db.employee.findUnique({
      where: { employeeCode: punch.employeeCode },
      select: {
        id: true,
        user: { select: { role: true } },
        assignments: {
          where: { isActive: true },
          orderBy: [{ isPrimary: 'desc' }, { id: 'asc' }],
          select: { companyId: true, isPrimary: true },
        },
      },
    })
    if (!emp) {
      return { outcome: 'skipped', errorReason: 'Employee not found' }
    }
    empId = emp.id
    empRole = emp.user?.role ?? null
    empAssignments = emp.assignments
  }

  if (isOwnerRole(empRole)) {
    return { outcome: 'skipped', errorReason: 'Owner account excluded from attendance tracking' }
  }

  let targetCompanyId: string
  if (empAssignments && empAssignments.length > 0) {
    const resolved = resolveCompanyFromAssignments(empAssignments, punch.companyId)
    if (!resolved) {
      return { outcome: 'skipped', errorReason: 'No company assignment found for employee' }
    }
    targetCompanyId = resolved
  } else {
    try {
      targetCompanyId = await resolveAttendanceCompanyId(empId, punch.companyId)
    } catch {
      return { outcome: 'skipped', errorReason: 'No company assignment found for employee' }
    }
  }

  if (punch.companyId && targetCompanyId !== punch.companyId) {
    return {
      outcome: 'skipped',
      errorReason: `Company ${punch.companyId} not in employee assignments`,
    }
  }

  const timeZone = preloaded
    ? preloaded.payRuleTzByCompany.get(targetCompanyId) ?? 'Asia/Kolkata'
    : (await db.companyPayRule.findUnique({ where: { companyId: targetCompanyId }, select: { timezone: true } }))?.timezone || 'Asia/Kolkata'

  const punchInstant = punch.checkIn
    ? new Date(punch.checkIn)
    : punch.checkOut
      ? new Date(punch.checkOut)
      : new Date(`${punch.date}T00:00:00.000Z`)

  const targetDate = startOfZonedDay(punchInstant, timeZone)

  let shift: ResolvedShift
  if (preloaded) {
    const empAssigns = preloaded.shiftAssignmentsByEmployee.get(empId) ?? []
    const matchedAssign = empAssigns.find(
      (a) =>
        a.shift.companyId === targetCompanyId &&
        a.effectiveFrom <= targetDate &&
        (a.effectiveTo === null || a.effectiveTo >= targetDate)
    )
    const fallback = preloaded.defaultShiftByCompany.get(targetCompanyId)
    if (matchedAssign?.shift) {
      shift = matchedAssign.shift
    } else if (fallback) {
      shift = fallback
    } else {
      return { outcome: 'skipped', errorReason: 'No shift configured for company' }
    }
  } else {
    try {
      const resolved = await resolveShiftForDate(empId, targetCompanyId, targetDate, db)
      shift = resolved.shift
    } catch (err) {
      if (err instanceof ShiftResolutionError) {
        return { outcome: 'skipped', errorReason: 'No shift configured for company' }
      }
      throw err
    }
  }

  let dayStatus: DayStatus
  if (preloaded) {
    const utcKey = targetDate.toISOString().slice(0, 10)
    const override = preloaded.overridesByCompanyDate.get(`${targetCompanyId}:${utcKey}`)
    if (override) {
      dayStatus = override
    } else {
      const [y, m, d] = utcKey.split('-').map(Number)
      const dayOfWeek = new Date(Date.UTC(y, m - 1, d, 12, 0, 0)).getUTCDay()
      const weeklyOffDays = preloaded.weeklyOffByCompany.get(targetCompanyId) ?? [0]
      if (weeklyOffDays.includes(dayOfWeek)) {
        dayStatus = 'WEEK_OFF'
      } else if (preloaded.holidaysByCompanyDate.has(`${targetCompanyId}:${utcKey}`)) {
        dayStatus = 'HOLIDAY'
      } else {
        dayStatus = 'WORKING_DAY'
      }
    }
  } else {
    dayStatus = await getCompanyDayStatus(targetCompanyId, targetDate, db)
  }

  const isHoliday = dayStatus === 'HOLIDAY'
  const isWeekoff = dayStatus === 'WEEK_OFF'
  const dateKey = punch.date

  // Per-item transaction for atomic merge upsert (retry outside tx on P2002 so aborted tx is never reused)
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      let txOutcome: 'created' | 'updated' | 'skipped' | 'queued' = 'skipped'

      await db.$transaction(async (tx) => {
        await lockPayrollRunForDate(tx, targetCompanyId, targetDate, timeZone)
        const lockInfo = await isAttendanceLocked(targetCompanyId, targetDate, tx, timeZone)
        if (lockInfo.locked) {
          const lpInstant = punch.checkIn
            ? new Date(punch.checkIn)
            : punch.checkOut
              ? new Date(punch.checkOut)
              : targetDate

          const normalizedPunchDate = startOfZonedDay(lpInstant, timeZone)

          await tx.latePunchQueue.upsert({
            where: {
              employeeId_punchDate: {
                employeeId: empId,
                punchDate: normalizedPunchDate,
              },
            },
            create: {
              companyId: targetCompanyId,
              employeeId: empId,
              punchDate: normalizedPunchDate,
              punchTime: lpInstant,
              deviceId,
              status: 'PENDING',
              targetMonth: lockInfo.month ?? normalizedPunchDate.getUTCMonth() + 1,
              targetYear: lockInfo.year ?? normalizedPunchDate.getUTCFullYear(),
            },
            update: {
              punchTime: lpInstant,
              deviceId,
            },
          })
          txOutcome = 'queued'
          return
        }

        const existing = await tx.attendance.findUnique({
          where: {
            employeeId_companyId_date: {
              employeeId: empId,
              companyId: targetCompanyId,
              date: targetDate,
            },
          },
        })

        if (!existing) {
          const checkInUtc = punch.checkIn ?? null
          const checkOutUtc = punch.checkOut ?? null

          const classification = classifyDay({
            dateKey,
            isHoliday,
            isWeekoff,
            punches:
              checkInUtc || checkOutUtc
                ? {
                    checkInUtc,
                    checkOutUtc,
                    source: 'BIOMETRIC',
                  }
                : null,
            shift,
            timeZone,
          })

          const classificationData = toClassificationPersistence(classification, shift.id)

          await tx.attendance.create({
            data: {
              employeeId: empId,
              companyId: targetCompanyId,
              date: targetDate,
              checkIn: punch.checkIn ? new Date(punch.checkIn) : null,
              checkOut: punch.checkOut ? new Date(punch.checkOut) : null,
              source: 'BIOMETRIC',
              ...classificationData,
            },
          })
          txOutcome = 'created'
          return
        }

        // Existing record: fill ONLY empty fields (missing checkIn/checkOut), never overwrite non-null values
        const updateData: Record<string, unknown> = {}
        let fieldsChanged = false

        if (!existing.checkIn && punch.checkIn) {
          updateData.checkIn = new Date(punch.checkIn)
          fieldsChanged = true
        }

        if (!existing.checkOut && punch.checkOut) {
          updateData.checkOut = new Date(punch.checkOut)
          fieldsChanged = true
        }

        if (fieldsChanged) {
          const mergedCheckIn = (updateData.checkIn as Date | undefined) ?? existing.checkIn
          const mergedCheckOut = (updateData.checkOut as Date | undefined) ?? existing.checkOut

          const checkInUtc = mergedCheckIn ? mergedCheckIn.toISOString() : null
          const checkOutUtc = mergedCheckOut ? mergedCheckOut.toISOString() : null

          const classification = classifyDay({
            dateKey,
            isHoliday,
            isWeekoff,
            punches:
              checkInUtc || checkOutUtc
                ? {
                    checkInUtc,
                    checkOutUtc,
                    source: existing.source ?? 'BIOMETRIC',
                  }
                : null,
            shift,
            timeZone,
          })

          const classificationData = toClassificationPersistence(classification, shift.id)
          Object.assign(updateData, classificationData)

          await tx.attendance.update({
            where: {
              employeeId_companyId_date: {
                employeeId: empId,
                companyId: targetCompanyId,
                date: targetDate,
              },
            },
            data: updateData,
          })
          txOutcome = 'updated'
        } else {
          // Duplicate identical push - no-op
          txOutcome = 'skipped'
        }
      })

      return { outcome: txOutcome }
    } catch (txErr: unknown) {
      if (
        txErr instanceof Prisma.PrismaClientKnownRequestError &&
        txErr.code === 'P2002' &&
        attempt < 2
      ) {
        continue
      }
      throw txErr
    }
  }

  return { outcome: 'skipped' }
}
