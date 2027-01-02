import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { Prisma } from '@prisma/client'

const testUrl = process.env.TEST_DATABASE_URL?.trim()
if (!testUrl) {
  throw new Error('TEST_DATABASE_URL environment variable is required for integration tests')
}
process.env.DATABASE_URL = testUrl
process.env.ENABLE_DEMO_MODULES = 'true'
process.env.EMAIL_ENABLED = 'false'
process.env.ENABLE_COMPANY_MAIL = 'false'

let currentSession: { user: { id: string } } | null = null

vi.mock('next-auth', () => ({
  getServerSession: vi.fn(async () => currentSession),
}))

import * as auditModule from '@/lib/audit'
import { db } from '@/lib/db'
import { hashPassword } from '@/lib/password'
import { EXIT_STATUS, EXIT_TYPE, ROLES } from '@/lib/constants'
import { POST as settlementPOST } from '@/app/api/payroll/settlement/route'
import {
  buildSettlementEmployeeOptions,
  resolveEmployeeOptionForCompany,
} from '@/lib/settlement/case-options'

const BASE = 'http://localhost:3001'

function jsonReq(url: string, method: string, body?: unknown): Request {
  return new Request(`${BASE}${url}`, {
    method,
    headers: { 'Content-Type': 'application/json' },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  })
}

describe('OPT-04B.3: Unified settlement UI/API exit-date policy parity (unihr_test)', () => {
  const suffix = `o4b3p_${Date.now().toString().slice(-6)}`
  const lqsId = `${suffix}_lqs`
  const lkeId = `${suffix}_lke`
  const ybwId = `${suffix}_ybw`

  const saUserId = `${suffix}_sa_u`
  const hrYbwUserId = `${suffix}_hry_u`
  const empMismatchUserId = `${suffix}_mm_u`
  const empConflictUserId = `${suffix}_cf_u`
  const empLifecycleUserId = `${suffix}_lc_u`
  const empLegacySingleUserId = `${suffix}_sg_u`

  const empMismatchId = `${suffix}_mm_e`
  const empConflictId = `${suffix}_cf_e`
  const empLifecycleId = `${suffix}_lc_e`
  const empLegacySingleId = `${suffix}_sg_e`

  const allCompanyIds = [lqsId, lkeId, ybwId]
  const allUserIds = [
    saUserId,
    hrYbwUserId,
    empMismatchUserId,
    empConflictUserId,
    empLifecycleUserId,
    empLegacySingleUserId,
  ]
  const allEmployeeIds = [
    empMismatchId,
    empConflictId,
    empLifecycleId,
    empLegacySingleId,
  ]

  beforeAll(async () => {
    const rows = (await db.$queryRawUnsafe(
      'SELECT current_database() AS db, current_user AS usr'
    )) as Array<{ db: string; usr: string }>
    expect(rows[0].db).toBe('unihr_test')
    expect(rows[0].usr).toBe('unihr_tester')

    const pwd = hashPassword('Opt04b3pTest!1')

    await db.company.createMany({
      data: [
        { id: lqsId, name: `OPT04B3P LQS ${suffix}`, code: `Q3P${suffix.slice(-5)}`, type: 'NORMAL', timezone: 'Asia/Kolkata', weeklyOffDays: [0], isActive: true },
        { id: lkeId, name: `OPT04B3P LKE ${suffix}`, code: `K3P${suffix.slice(-5)}`, type: 'NORMAL', timezone: 'Asia/Kolkata', weeklyOffDays: [0], isActive: true },
        { id: ybwId, name: `OPT04B3P YBW ${suffix}`, code: `Y3P${suffix.slice(-5)}`, type: 'INSTITUTE', timezone: 'Asia/Kolkata', weeklyOffDays: [0], isActive: true },
      ],
    })

    await db.user.createMany({
      data: [
        { id: saUserId, email: `sa_${suffix}@o4b3p.test`, name: 'OPT04B3P SA', role: ROLES.SUPER_ADMIN, passwordHash: pwd, isActive: true },
        { id: hrYbwUserId, email: `hry_${suffix}@o4b3p.test`, name: 'HR YBW', role: ROLES.HR, passwordHash: pwd, isActive: true },
        { id: empMismatchUserId, email: `mm_${suffix}@o4b3p.test`, name: 'Mismatch 3Co', role: ROLES.EMPLOYEE, passwordHash: pwd, isActive: true },
        { id: empConflictUserId, email: `cf_${suffix}@o4b3p.test`, name: 'Unexplained Global', role: ROLES.EMPLOYEE, passwordHash: pwd, isActive: true },
        { id: empLifecycleUserId, email: `lc_${suffix}@o4b3p.test`, name: 'Lifecycle Exit', role: ROLES.EMPLOYEE, passwordHash: pwd, isActive: true },
        { id: empLegacySingleUserId, email: `sg_${suffix}@o4b3p.test`, name: 'Legacy Single', role: ROLES.EMPLOYEE, passwordHash: pwd, isActive: true },
      ],
    })

    await db.userCompanyScope.create({
      data: { userId: hrYbwUserId, companyId: ybwId },
    })

    const join = new Date('2025-01-01T00:00:00.000Z')
    await db.employee.createMany({
      data: [
        // Exact reported scenario: LQS ended Sep 15, LKE ended Oct 25, global exitDate Oct 25, YBW active un-ended
        { id: empMismatchId, userId: empMismatchUserId, employeeCode: `O3PM${suffix.slice(-4)}`, status: 'ACTIVE', joinedAt: join, exitDate: new Date('2026-10-25T00:00:00.000Z'), baseSalary: new Prisma.Decimal('40000.00') },
        // Contradictory legacy global exitDate that matches NO ended assignment
        { id: empConflictId, userId: empConflictUserId, employeeCode: `O3PC${suffix.slice(-4)}`, status: 'ACTIVE', joinedAt: join, exitDate: new Date('2026-12-01T00:00:00.000Z'), baseSalary: new Prisma.Decimal('40000.00') },
        // Authoritative INACTIVE employee with COMPLETED lifecycle exit covering YBW
        { id: empLifecycleId, userId: empLifecycleUserId, employeeCode: `O3PL${suffix.slice(-4)}`, status: 'INACTIVE', joinedAt: join, exitDate: new Date('2026-10-25T00:00:00.000Z'), baseSalary: new Prisma.Decimal('40000.00') },
        // Single-company legacy employee with global exitDate and endedAt=null
        { id: empLegacySingleId, userId: empLegacySingleUserId, employeeCode: `O3PS${suffix.slice(-4)}`, status: 'ACTIVE', joinedAt: join, exitDate: new Date('2026-09-10T00:00:00.000Z'), baseSalary: new Prisma.Decimal('30000.00') },
      ],
    })

    await db.employeeCompanyAssignment.createMany({
      data: [
        { employeeId: empMismatchId, companyId: lqsId, isPrimary: true, isActive: false, joinedAt: join, endedAt: new Date('2026-09-15T00:00:00.000Z') },
        { employeeId: empMismatchId, companyId: lkeId, isPrimary: false, isActive: true, joinedAt: join, endedAt: new Date('2026-10-25T00:00:00.000Z') },
        { employeeId: empMismatchId, companyId: ybwId, isPrimary: false, isActive: true, joinedAt: new Date('2026-02-01T00:00:00.000Z'), endedAt: null },

        { employeeId: empConflictId, companyId: lqsId, isPrimary: true, isActive: false, joinedAt: join, endedAt: new Date('2026-09-15T00:00:00.000Z') },
        { employeeId: empConflictId, companyId: ybwId, isPrimary: false, isActive: true, joinedAt: join, endedAt: null },

        { employeeId: empLifecycleId, companyId: lqsId, isPrimary: true, isActive: false, joinedAt: join, endedAt: new Date('2026-09-15T00:00:00.000Z') },
        { employeeId: empLifecycleId, companyId: ybwId, isPrimary: false, isActive: true, joinedAt: join, endedAt: null },

        { employeeId: empLegacySingleId, companyId: lqsId, isPrimary: true, isActive: true, joinedAt: join, endedAt: null },
      ],
    })

    await db.employeeExitRecord.create({
      data: {
        employeeId: empLifecycleId,
        exitType: EXIT_TYPE.RESIGNATION,
        status: EXIT_STATUS.COMPLETED,
        companyIds: [ybwId],
        effectiveDate: new Date('2026-10-25T00:00:00.000Z'),
        actualLastWorkingDate: new Date('2026-10-25T00:00:00.000Z'),
        createdById: saUserId,
        reason: 'Authoritative completed exit covering YBW',
      },
    })
  })

  afterAll(async () => {
    await db.auditLog.deleteMany({ where: { userId: { in: allUserIds } } })
    await db.fullAndFinalCase.deleteMany({ where: { companyId: { in: allCompanyIds } } })
    await db.employeeExitRecord.deleteMany({ where: { employeeId: { in: allEmployeeIds } } })
    await db.employeeCompanyAssignment.deleteMany({ where: { companyId: { in: allCompanyIds } } })
    await db.userCompanyScope.deleteMany({ where: { companyId: { in: allCompanyIds } } })
    await db.employee.deleteMany({ where: { id: { in: allEmployeeIds } } })
    await db.user.deleteMany({ where: { id: { in: allUserIds } } })
    await db.company.deleteMany({ where: { id: { in: allCompanyIds } } })
    await db.$disconnect()
  })

  it('1. accepts YBW 2026-11-10 settlement when global exitDate 2026-10-25 matches LKE endedAt while YBW is active un-ended', async () => {
    const tzMap = new Map([[lqsId, 'Asia/Kolkata'], [lkeId, 'Asia/Kolkata'], [ybwId, 'Asia/Kolkata']])
    const empRow = await db.employee.findUniqueOrThrow({
      where: { id: empMismatchId },
      select: {
        id: true,
        employeeCode: true,
        status: true,
        joinedAt: true,
        exitDate: true,
        user: { select: { name: true } },
        assignments: { select: { companyId: true, isActive: true, joinedAt: true, endedAt: true } },
        exitRecords: { where: { status: EXIT_STATUS.COMPLETED }, select: { companyIds: true } },
      },
    })

    currentSession = { user: { id: hrYbwUserId } }
    // Verify rollback on in-transaction failure leaves YBW assignment, global exitDate, and cases untouched
    const spy = vi.spyOn(auditModule, 'logAudit').mockRejectedValueOnce(new Error('Simulated tx failure'))
    try {
      const failedRes = await settlementPOST(
        jsonReq('/api/payroll/settlement', 'POST', {
          companyId: ybwId,
          employeeId: empMismatchId,
          exitDate: '2026-11-10',
        })
      )
      expect(failedRes.status).toBe(500)
    } finally {
      spy.mockRestore()
    }
    expect(await db.fullAndFinalCase.count({ where: { employeeId: empMismatchId, companyId: ybwId } })).toBe(0)
    expect((await db.employeeCompanyAssignment.findFirstOrThrow({ where: { employeeId: empMismatchId, companyId: ybwId } })).endedAt).toBeNull()

    currentSession = { user: { id: hrYbwUserId } }
    const res = await settlementPOST(
      jsonReq('/api/payroll/settlement', 'POST', {
        companyId: ybwId,
        employeeId: empMismatchId,
        exitDate: '2026-11-10',
      })
    )
    expect(res.status).toBe(201)

    const [opt] = buildSettlementEmployeeOptions([empRow], {
      companyFilterIds: [ybwId],
      companyTimezoneById: tzMap,
    })
    const ybwOpt = resolveEmployeeOptionForCompany(opt, ybwId)
    expect(ybwOpt?.recordedExitDate).toBeNull()
    expect(ybwOpt?.policyKind).toBe('EDITABLE')

    const after = await db.employee.findUniqueOrThrow({
      where: { id: empMismatchId },
      include: { assignments: true, user: { select: { isActive: true } } },
    })
    expect(after.assignments.find((a) => a.companyId === lqsId)?.endedAt?.toISOString().slice(0, 10)).toBe('2026-09-15')
    expect(after.assignments.find((a) => a.companyId === lkeId)?.endedAt?.toISOString().slice(0, 10)).toBe('2026-10-25')
    expect(after.assignments.find((a) => a.companyId === ybwId)?.endedAt?.toISOString().slice(0, 10)).toBe('2026-11-10')
    // Preserve existing global exitDate record (never silently overwritten from settlement case)
    expect(after.exitDate?.toISOString().slice(0, 10)).toBe('2026-10-25')
    expect(after.status).toBe('ACTIVE')
    expect(after.user.isActive).toBe(true)

    // Subsequent conflicting date for YBW MUST be rejected (409) with zero mutation
    const conflictRes = await settlementPOST(
      jsonReq('/api/payroll/settlement', 'POST', {
        companyId: ybwId,
        employeeId: empMismatchId,
        exitDate: '2026-11-15',
      })
    )
    expect(conflictRes.status).toBe(409)
    expect(await db.fullAndFinalCase.count({ where: { employeeId: empMismatchId, companyId: ybwId } })).toBe(1)
  })

  it('2. blocks unexplained contradictory global exitDate and authoritative lifecycle exit in both UI policy and API with zero mutations', async () => {
    const tzMap = new Map([[lqsId, 'Asia/Kolkata'], [lkeId, 'Asia/Kolkata'], [ybwId, 'Asia/Kolkata']])
    const rows = await db.employee.findMany({
      where: { id: { in: [empConflictId, empLifecycleId, empLegacySingleId] } },
      select: {
        id: true,
        employeeCode: true,
        status: true,
        joinedAt: true,
        exitDate: true,
        user: { select: { name: true } },
        assignments: { select: { companyId: true, isActive: true, joinedAt: true, endedAt: true } },
        exitRecords: { where: { status: EXIT_STATUS.COMPLETED }, select: { companyIds: true } },
      },
    })

    const opts = buildSettlementEmployeeOptions(rows, {
      companyFilterIds: null,
      companyTimezoneById: tzMap,
    })

    // Unexplained global exitDate (2026-12-01 matches no ended assignment) -> CONFLICT_REQUIRES_REVIEW
    const conflictOpt = resolveEmployeeOptionForCompany(opts.find((o) => o.id === empConflictId), ybwId)
    expect(conflictOpt?.policyKind).toBe('CONFLICT_REQUIRES_REVIEW')
    expect(conflictOpt?.recordedExitDate).toBe('2026-12-01')

    // Authoritative lifecycle exit covering YBW -> CONFLICT_REQUIRES_REVIEW
    const lifecycleOpt = resolveEmployeeOptionForCompany(opts.find((o) => o.id === empLifecycleId), ybwId)
    expect(lifecycleOpt?.policyKind).toBe('CONFLICT_REQUIRES_REVIEW')
    expect(lifecycleOpt?.recordedExitDate).toBe('2026-10-25')

    // Single-company legacy -> LOCKED_GLOBAL_LEGACY
    const legacyOpt = resolveEmployeeOptionForCompany(opts.find((o) => o.id === empLegacySingleId), lqsId)
    expect(legacyOpt?.policyKind).toBe('LOCKED_GLOBAL_LEGACY')
    expect(legacyOpt?.recordedExitDate).toBe('2026-09-10')

    currentSession = { user: { id: saUserId } }
    expect((await settlementPOST(jsonReq('/api/payroll/settlement', 'POST', { companyId: ybwId, employeeId: empConflictId, exitDate: '2026-11-10' }))).status).toBe(409)
    expect((await settlementPOST(jsonReq('/api/payroll/settlement', 'POST', { companyId: ybwId, employeeId: empLifecycleId, exitDate: '2026-11-10' }))).status).toBe(409)
    expect((await settlementPOST(jsonReq('/api/payroll/settlement', 'POST', { companyId: lqsId, employeeId: empLegacySingleId, exitDate: '2026-09-15' }))).status).toBe(409)

    expect(await db.fullAndFinalCase.count({ where: { employeeId: { in: [empConflictId, empLifecycleId, empLegacySingleId] } } })).toBe(0)
    expect((await db.employeeCompanyAssignment.findFirstOrThrow({ where: { employeeId: empConflictId, companyId: ybwId } })).endedAt).toBeNull()
    expect((await db.employeeCompanyAssignment.findFirstOrThrow({ where: { employeeId: empLifecycleId, companyId: ybwId } })).endedAt).toBeNull()
    expect((await db.employeeCompanyAssignment.findFirstOrThrow({ where: { employeeId: empLegacySingleId, companyId: lqsId } })).endedAt).toBeNull()
  })
})
