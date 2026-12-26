import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest'
import { Prisma } from '@prisma/client'

const testUrl = process.env.TEST_DATABASE_URL?.trim()
if (!testUrl) {
  throw new Error('TEST_DATABASE_URL environment variable is required for integration tests')
}
process.env.DATABASE_URL = testUrl

let currentSession: { user: { id: string } } | null = null

vi.mock('next-auth', () => ({
  getServerSession: vi.fn(async () => currentSession),
}))

import { db } from '@/lib/db'
import { hashPassword } from '@/lib/password'
import { ROLES, ATTENDANCE_STATUS, AUDIT_ACTIONS } from '@/lib/constants'
import { startOfZonedDay } from '@/lib/shared/timezone'
import { POST as attendancePOST, PATCH as attendancePATCH } from '@/app/api/attendance/route'
import { POST as syncPOST } from '@/app/api/attendance/sync/route'

describe('OPT-01E Attendance Architecture Characterization (unihr_test)', () => {
  const suffix = `opt1e_${Date.now().toString().slice(-6)}`
  const compId = `${suffix}_comp`
  const shiftId = `${suffix}_shift`
  const saUserId = `${suffix}_sa`
  const hrUserId = `${suffix}_hr`
  const empUserId = `${suffix}_eu`
  const empId = `${suffix}_emp`
  const empCode = `E1_${suffix}`
  const ownerEmpId = `${suffix}_own_emp`
  const ownerEmpCode = `OWN_${suffix}`
  const testApiKey = `key_${suffix}`
  let prevApiKey: string | undefined

  beforeAll(async () => {
    const rows = (await db.$queryRawUnsafe(
      'SELECT current_database() AS db, current_user AS usr'
    )) as Array<{ db: string; usr: string }>
    expect(rows[0].db).toBe('unihr_test')
    expect(rows[0].usr).toBe('unihr_tester')

    prevApiKey = process.env.BIOMETRIC_API_KEY
    process.env.BIOMETRIC_API_KEY = testApiKey

    const hashed = hashPassword('Opt1eStrongPassword1!')

    await db.company.create({
      data: {
        id: compId,
        name: `OPT1E Co ${suffix}`,
        code: `O1E_${suffix}`,
        timezone: 'Asia/Kolkata',
        weeklyOffDays: [0],
      },
    })

    await db.companyPayRule.create({
      data: {
        companyId: compId,
        timezone: 'Asia/Kolkata',
      },
    })

    await db.shift.create({
      data: {
        id: shiftId,
        companyId: compId,
        name: 'General Shift',
        startTime: '09:30',
        endTime: '18:30',
        breakMinutes: 60,
        graceMinutes: 15,
        halfDayThresholdMinutes: 240,
        weekoffMultiplier: new Prisma.Decimal('2.00'),
        isDefault: true,
      },
    })

    await db.user.createMany({
      data: [
        {
          id: saUserId,
          email: `${saUserId}@test.local`,
          name: 'OPT1E SA',
          passwordHash: hashed,
          role: ROLES.SUPER_ADMIN,
          isActive: true,
        },
        {
          id: hrUserId,
          email: `${hrUserId}@test.local`,
          name: 'OPT1E HR',
          passwordHash: hashed,
          role: ROLES.HR,
          isActive: true,
        },
        {
          id: empUserId,
          email: `${empUserId}@test.local`,
          name: 'OPT1E Emp',
          passwordHash: hashed,
          role: ROLES.EMPLOYEE,
          isActive: true,
        },
      ],
    })

    await db.userCompanyScope.create({
      data: { userId: hrUserId, companyId: compId },
    })

    await db.employee.createMany({
      data: [
        {
          id: empId,
          userId: empUserId,
          employeeCode: empCode,
          designation: 'Engineer',
          status: 'ACTIVE',
        },
        {
          id: ownerEmpId,
          userId: saUserId,
          employeeCode: ownerEmpCode,
          designation: 'Director',
          status: 'ACTIVE',
        },
      ],
    })

    await db.employeeCompanyAssignment.createMany({
      data: [
        { employeeId: empId, companyId: compId, isPrimary: true, isActive: true },
        { employeeId: ownerEmpId, companyId: compId, isPrimary: true, isActive: true },
      ],
    })
  })

  afterAll(async () => {
    if (prevApiKey === undefined) {
      delete process.env.BIOMETRIC_API_KEY
    } else {
      process.env.BIOMETRIC_API_KEY = prevApiKey
    }

    await db.auditLog.deleteMany({
      where: {
        OR: [
          { userId: { in: [saUserId, hrUserId, empUserId] } },
          { action: AUDIT_ACTIONS.ATTENDANCE_SYNC },
        ],
      },
    })
    await db.latePunchQueue.deleteMany({ where: { companyId: compId } })
    await db.attendance.deleteMany({ where: { companyId: compId } })
    await db.payrollRun.deleteMany({ where: { companyId: compId } })
    await db.employeeCompanyAssignment.deleteMany({ where: { companyId: compId } })
    await db.employee.deleteMany({ where: { id: { in: [empId, ownerEmpId] } } })
    await db.userCompanyScope.deleteMany({ where: { companyId: compId } })
    await db.user.deleteMany({ where: { id: { in: [saUserId, hrUserId, empUserId] } } })
    await db.shift.deleteMany({ where: { companyId: compId } })
    await db.companyPayRule.deleteMany({ where: { companyId: compId } })
    await db.company.deleteMany({ where: { id: compId } })
  })

  it('Web POST /api/attendance: enforces owner exclusion and CHECK_IN -> CHECK_OUT -> 400 lifecycle', async () => {
    // Owner excluded
    currentSession = { user: { id: saUserId } }
    const saRes = await attendancePOST()
    expect(saRes.status).toBe(403)

    // Pre-create a stub attendance row with null checkIn for today to verify update-on-null-checkIn path
    const today = startOfZonedDay(new Date(), 'Asia/Kolkata')
    await db.attendance.create({
      data: {
        employeeId: empId,
        companyId: compId,
        date: today,
        status: ATTENDANCE_STATUS.ABSENT,
        source: 'WEB',
      },
    })

    // 1. CHECK_IN
    currentSession = { user: { id: empUserId } }
    const inRes = await attendancePOST()
    expect(inRes.status).toBe(200)
    const inJson = (await inRes.json()) as {
      ok: boolean
      action: string
      attendance: { id: string; checkIn: string; checkOut: string | null; shiftId: string; source: string }
    }
    expect(inJson.ok).toBe(true)
    expect(inJson.action).toBe('CHECK_IN')
    expect(inJson.attendance.checkIn).toBeTruthy()
    expect(inJson.attendance.checkOut).toBeNull()
    expect(inJson.attendance.shiftId).toBe(shiftId)
    expect(inJson.attendance.source).toBe('WEB')

    // 2. CHECK_OUT
    const outRes = await attendancePOST()
    expect(outRes.status).toBe(200)
    const outJson = (await outRes.json()) as {
      ok: boolean
      action: string
      attendance: { id: string; checkIn: string; checkOut: string; shiftId: string; classifiedAt: string }
    }
    expect(outJson.ok).toBe(true)
    expect(outJson.action).toBe('CHECK_OUT')
    expect(outJson.attendance.checkOut).toBeTruthy()
    expect(outJson.attendance.shiftId).toBe(shiftId)
    expect(outJson.attendance.classifiedAt).toBeTruthy()

    // 3. Duplicate 3rd punch -> 400
    const dupRes = await attendancePOST()
    expect(dupRes.status).toBe(400)
    const dupJson = (await dupRes.json()) as { error: string }
    expect(dupJson.error).toMatch(/Already checked in and out/i)
  })

  it('Biometric POST /api/attendance/sync: auth, invalid JSON, owner exclusion, merge-only non-overwrite, and locked latePunchQueue routing', async () => {
    // 1. Unauthorized API key
    const unauthRes = await syncPOST(
      new Request('http://localhost/api/attendance/sync', {
        method: 'POST',
        headers: { 'x-api-key': 'wrong-key', 'Content-Type': 'application/json' },
        body: JSON.stringify({ punches: [] }),
      })
    )
    expect(unauthRes.status).toBe(401)

    // 2. Malformed JSON -> 400
    const badJsonRes = await syncPOST(
      new Request('http://localhost/api/attendance/sync', {
        method: 'POST',
        headers: { 'x-api-key': testApiKey, 'Content-Type': 'application/json' },
        body: '{invalid-json',
      })
    )
    expect(badJsonRes.status).toBe(400)
    expect(await badJsonRes.json()).toEqual({ error: 'Invalid JSON body' })

    // 3. Owner excluded + initial checkIn create (2026-05-11 Monday, 09:50 IST = 04:20 UTC -> LATE 5m)
    const firstInIso = '2026-05-11T04:20:00.000Z'
    const res1 = await syncPOST(
      new Request('http://localhost/api/attendance/sync', {
        method: 'POST',
        headers: { 'x-api-key': testApiKey, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          deviceId: 'DEV-01',
          punches: [
            { employeeCode: ownerEmpCode, date: '2026-05-11', checkIn: firstInIso },
            { employeeCode: empCode, date: '2026-05-11', checkIn: firstInIso },
          ],
        }),
      })
    )
    expect(res1.status).toBe(200)
    const j1 = (await res1.json()) as {
      created: number
      updated: number
      skipped: number
      errors: Array<{ employeeCode: string; reason: string }>
    }
    expect(j1.created).toBe(1)
    expect(j1.updated).toBe(0)
    expect(j1.skipped).toBe(1)
    expect(j1.errors[0]?.reason).toMatch(/Owner account excluded/i)

    const targetDate = startOfZonedDay(new Date(firstInIso), 'Asia/Kolkata')
    const attAfter1 = await db.attendance.findUniqueOrThrow({
      where: { employeeId_companyId_date: { employeeId: empId, companyId: compId, date: targetDate } },
    })
    expect(attAfter1.status).toBe(ATTENDANCE_STATUS.LATE)
    expect(attAfter1.lateMinutes).toBe(5)
    expect(attAfter1.source).toBe('BIOMETRIC')

    // 4. Merge-only update: send different checkIn + checkOut (20:00 IST = 14:30 UTC -> 10h10m gross, 9h10m net, 10m OT)
    const secondInIso = '2026-05-11T03:30:00.000Z'
    const outIso = '2026-05-11T14:30:00.000Z'
    const res2 = await syncPOST(
      new Request('http://localhost/api/attendance/sync', {
        method: 'POST',
        headers: { 'x-api-key': testApiKey, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          punches: [{ employeeCode: empCode, date: '2026-05-11', checkIn: secondInIso, checkOut: outIso }],
        }),
      })
    )
    expect(res2.status).toBe(200)
    const j2 = (await res2.json()) as { created: number; updated: number; skipped: number }
    expect(j2.created).toBe(0)
    expect(j2.updated).toBe(1)
    expect(j2.skipped).toBe(0)

    const attAfter2 = await db.attendance.findUniqueOrThrow({
      where: { employeeId_companyId_date: { employeeId: empId, companyId: compId, date: targetDate } },
    })
    // Original checkIn must NOT be overwritten
    expect(attAfter2.checkIn?.toISOString()).toBe(firstInIso)
    expect(attAfter2.checkOut?.toISOString()).toBe(outIso)
    expect(attAfter2.otMinutes).toBe(10)

    // 5. Duplicate push when both checkIn and checkOut already exist -> skipped: 1
    const res3 = await syncPOST(
      new Request('http://localhost/api/attendance/sync', {
        method: 'POST',
        headers: { 'x-api-key': testApiKey, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          punches: [{ employeeCode: empCode, date: '2026-05-11', checkIn: secondInIso, checkOut: outIso }],
        }),
      })
    )
    expect(res3.status).toBe(200)
    const j3 = (await res3.json()) as { created: number; updated: number; skipped: number }
    expect(j3.skipped).toBe(1)
    expect(j3.updated).toBe(0)

    // 6. Locked payroll month routes punch to latePunchQueue + writes summary AuditLog
    const run = await db.payrollRun.create({
      data: { companyId: compId, month: 5, year: 2026, status: 'LOCKED', runById: hrUserId },
    })
    try {
      const lockedInIso = '2026-05-12T04:00:00.000Z'
      const resLocked = await syncPOST(
        new Request('http://localhost/api/attendance/sync', {
          method: 'POST',
          headers: { 'x-api-key': testApiKey, 'Content-Type': 'application/json' },
          body: JSON.stringify({
            deviceId: 'DEV-LOCKED',
            punches: [{ employeeCode: empCode, date: '2026-05-12', checkIn: lockedInIso }],
          }),
        })
      )
      expect(resLocked.status).toBe(200)

      const lockedDate = startOfZonedDay(new Date(lockedInIso), 'Asia/Kolkata')
      const queued = await db.latePunchQueue.findUnique({
        where: { employeeId_punchDate: { employeeId: empId, punchDate: lockedDate } },
      })
      expect(queued).not.toBeNull()
      expect(queued?.status).toBe('PENDING')
      expect(queued?.targetMonth).toBe(5)
      expect(queued?.targetYear).toBe(2026)
      expect(queued?.deviceId).toBe('DEV-LOCKED')

      const syncAudits = await db.auditLog.findMany({
        where: { action: AUDIT_ACTIONS.ATTENDANCE_SYNC },
        orderBy: { createdAt: 'desc' },
        take: 1,
      })
      expect(syncAudits).toHaveLength(1)
    } finally {
      await db.payrollRun.delete({ where: { id: run.id } })
    }
  })

  it('PATCH /api/attendance: time-only recompute updates classification via classifyDay and logs audit', async () => {
    currentSession = { user: { id: hrUserId } }
    const patchDate = startOfZonedDay(new Date('2026-05-13T04:00:00.000Z'), 'Asia/Kolkata')
    const att = await db.attendance.create({
      data: {
        employeeId: empId,
        companyId: compId,
        date: patchDate,
        status: ATTENDANCE_STATUS.ABSENT,
        isLop: true,
        source: 'WEB',
      },
    })

    // Correct times to 10:00 IST (04:30 UTC -> 15m past grace -> LATE 15m) to 20:00 IST (14:30 UTC -> 10h gross, 9h net -> 0 OT)
    const res = await attendancePATCH(
      new Request(`http://localhost/api/attendance?id=${att.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          checkIn: '2026-05-13T04:30:00.000Z',
          checkOut: '2026-05-13T14:30:00.000Z',
          note: 'Manual time correction',
        }),
      })
    )
    expect(res.status).toBe(200)
    const updated = await db.attendance.findUniqueOrThrow({ where: { id: att.id } })
    expect(updated.status).toBe(ATTENDANCE_STATUS.LATE)
    expect(updated.lateMinutes).toBe(15)
    expect(updated.isLop).toBe(false)

    const audit = await db.auditLog.findFirst({
      where: { entityId: att.id, action: AUDIT_ACTIONS.REGULARISATION_APPROVE },
    })
    expect(audit).not.toBeNull()
  })
})
