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
import { getCompanyDayStatus } from '@/lib/calendar'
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

  await assertAttendanceNotLocked(companyId, today, db)

  let shift: ResolvedShift
  try {
    const resolved = await resolveShiftForDate(employeeId, companyId, today, db)
    shift = resolved.shift
  } catch (err) {
    console.error('[attendance-shift]', redactErrorForLog(err))
    throw new ApiError(400, err instanceof Error ? err.message : 'No shift configured')
  }

  const dayStatus = await getCompanyDayStatus(companyId, today, db)
  const isHoliday = dayStatus === 'HOLIDAY'
  const isWeekoff = dayStatus === 'WEEK_OFF'

  const payRule = await db.companyPayRule.findUnique({ where: { companyId } })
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

/**
 * Persists a single biometric device punch with per-item isolation, owner exclusion,
 * merge-only non-overwrite upsert, `P2002` retry outside `$transaction`, and
 * locked-payroll routing to `latePunchQueue`.
 */
export async function persistBiometricPunch(params: {
  punch: BiometricPunchInput
  deviceId: string | null
}): Promise<BiometricPunchResult> {
  const { punch, deviceId } = params

  const emp = await db.employee.findUnique({
    where: { employeeCode: punch.employeeCode },
    include: { assignments: true, user: { select: { role: true } } },
  })

  if (!emp) {
    return { outcome: 'skipped', errorReason: 'Employee not found' }
  }

  if (isOwnerRole(emp.user?.role)) {
    return { outcome: 'skipped', errorReason: 'Owner account excluded from attendance tracking' }
  }

  let targetCompanyId: string
  try {
    targetCompanyId = await resolveAttendanceCompanyId(emp.id, punch.companyId)
  } catch {
    return { outcome: 'skipped', errorReason: 'No company assignment found for employee' }
  }

  if (punch.companyId && targetCompanyId !== punch.companyId) {
    return {
      outcome: 'skipped',
      errorReason: `Company ${punch.companyId} not in employee assignments`,
    }
  }

  const payRule = await db.companyPayRule.findUnique({ where: { companyId: targetCompanyId } })
  const timeZone = payRule?.timezone || 'Asia/Kolkata'

  const punchInstant = punch.checkIn
    ? new Date(punch.checkIn)
    : punch.checkOut
      ? new Date(punch.checkOut)
      : new Date(`${punch.date}T00:00:00.000Z`)

  const targetDate = startOfZonedDay(punchInstant, timeZone)

  let shift: ResolvedShift
  try {
    const resolved = await resolveShiftForDate(emp.id, targetCompanyId, targetDate, db)
    shift = resolved.shift
  } catch (err) {
    if (err instanceof ShiftResolutionError) {
      return { outcome: 'skipped', errorReason: 'No shift configured for company' }
    }
    throw err
  }

  const dayStatus = await getCompanyDayStatus(targetCompanyId, targetDate, db)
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
                employeeId: emp.id,
                punchDate: normalizedPunchDate,
              },
            },
            create: {
              companyId: targetCompanyId,
              employeeId: emp.id,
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
              employeeId: emp.id,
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
              employeeId: emp.id,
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
                employeeId: emp.id,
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
