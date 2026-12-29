import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { db } from '@/lib/db'
import { logAudit, logAuditSafe } from '@/lib/audit'
import { GET as getAudit } from '@/app/api/audit/route'
import { POST as archiveAudit } from '@/app/api/audit/archive/route'
import { ROLES, AUDIT_ACTIONS } from '@/lib/constants'

const sessionState = vi.hoisted(() => ({
  userId: '',
  role: 'SUPER_ADMIN',
  employeeId: null as string | null,
}))

vi.mock('next-auth', () => ({
  getServerSession: async () =>
    sessionState.userId
      ? {
          user: {
            id: sessionState.userId,
            role: sessionState.role,
            employeeId: sessionState.employeeId,
            name: 'Test User',
          },
        }
      : null,
}))

describe('OPT-03B.4C (OPT03-F07): Audit History Management', () => {
  const tag = `opt03b4c_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`
  let coAId = ''
  let coBId = ''
  let saUserId = ''
  let caAUserId = ''
  let hrAUserId = ''
  let sharedUserId = ''
  let createdLogIds: string[] = []

  beforeEach(async () => {
    createdLogIds = []
    const coA = await db.company.create({
      data: { name: `Audit Co A ${tag}`, code: `AA_${tag.slice(-6)}`.toUpperCase() },
    })
    const coB = await db.company.create({
      data: { name: `Audit Co B ${tag}`, code: `AB_${tag.slice(-6)}`.toUpperCase() },
    })
    coAId = coA.id
    coBId = coB.id

    const sa = await db.user.create({
      data: { email: `sa_${tag}@test.local`, name: 'SA', role: ROLES.SUPER_ADMIN, passwordHash: 'x', isActive: true },
    })
    const caA = await db.user.create({
      data: { email: `caa_${tag}@test.local`, name: 'CA A', role: ROLES.COMPANY_ADMIN, passwordHash: 'x', isActive: true },
    })
    const hrA = await db.user.create({
      data: { email: `hra_${tag}@test.local`, name: 'HR A', role: ROLES.HR, passwordHash: 'x', isActive: true },
    })
    const shared = await db.user.create({
      data: { email: `sh_${tag}@test.local`, name: 'Shared', role: ROLES.EMPLOYEE, passwordHash: 'x', isActive: true },
    })
    saUserId = sa.id
    caAUserId = caA.id
    hrAUserId = hrA.id
    sharedUserId = shared.id

    await db.userCompanyScope.createMany({
      data: [
        { userId: caAIdOr(caAUserId), companyId: coAId },
        { userId: hrAUserId, companyId: coAId },
      ],
    })

    const emp = await db.employee.create({
      data: {
        userId: sharedUserId,
        employeeCode: `EMP_${tag.slice(-8)}`.toUpperCase(),
        firstName: 'Shared',
        lastName: 'Staff',
      },
    })
    await db.employeeCompanyAssignment.createMany({
      data: [
        { employeeId: emp.id, companyId: coAId, isPrimary: true, isActive: true },
        { employeeId: emp.id, companyId: coBId, isPrimary: false, isActive: true },
      ],
    })
  })

  afterEach(async () => {
    if (createdLogIds.length > 0) {
      await db.auditLog.deleteMany({ where: { id: { in: createdLogIds } } })
    }
    await db.auditLog.deleteMany({ where: { userId: { in: [saUserId, caAUserId, hrAUserId, sharedUserId] } } })
    await db.auditLog.deleteMany({ where: { companyId: { in: [coAId, coBId] } } })
    await db.employeeCompanyAssignment.deleteMany({ where: { companyId: { in: [coAId, coBId] } } })
    await db.employee.deleteMany({ where: { userId: sharedUserId } })
    await db.userCompanyScope.deleteMany({ where: { companyId: { in: [coAId, coBId] } } })
    await db.user.deleteMany({ where: { id: { in: [saUserId, caAUserId, hrAUserId, sharedUserId] } } })
    await db.company.deleteMany({ where: { id: { in: [coAId, coBId] } } })
  })

  it('isolates known companyId rows even for shared-employee actors while preserving legacy NULL rows', async () => {
    const logA = await logAudit(db, sharedUserId, AUDIT_ACTIONS.EMPLOYEE_PROFILE_UPDATE, 'Employee', 'e1', {
      companyId: coAId,
      secretToken: 'should-be-redacted',
    })
    const logB = await logAudit(db, sharedUserId, AUDIT_ACTIONS.EMPLOYEE_PROFILE_UPDATE, 'Employee', 'e2', {
      companyId: coBId,
    })
    const logFail = await logAudit(
      db,
      sharedUserId,
      AUDIT_ACTIONS.STEP_UP_FAILURE,
      'Security',
      sharedUserId,
      { reason: 'bad password' },
      { companyId: coAId, outcome: 'FAILURE' }
    )
    // Legacy row with NULL companyId & NULL outcome
    const legacy = await db.auditLog.create({
      data: {
        userId: sharedUserId,
        companyId: null,
        outcome: null,
        action: AUDIT_ACTIONS.USER_CREATE,
        entity: 'User',
        entityId: sharedUserId,
        meta: JSON.stringify({ note: 'legacy row' }),
      },
    })
    createdLogIds.push(logA.id, logB.id, logFail.id, legacy.id)

    expect(logA.meta).not.toContain('should-be-redacted')
    expect(logA.outcome).toBe('SUCCESS')
    expect(logFail.outcome).toBe('FAILURE')

    // Company A admin MUST see logA, logFail, and own legacy row, but NEVER logB or shared-actor legacy row!
    const caOwnLegacy = await db.auditLog.create({
      data: {
        userId: caAUserId,
        companyId: null,
        outcome: null,
        action: AUDIT_ACTIONS.USER_CREATE,
        entity: 'User',
        entityId: caAUserId,
        meta: JSON.stringify({ note: 'ca own legacy row' }),
      },
    })
    createdLogIds.push(caOwnLegacy.id)

    sessionState.userId = caAUserId
    sessionState.role = ROLES.COMPANY_ADMIN
    const resA = await getAudit(new Request(`http://localhost/api/audit?page=1&pageSize=50`))
    expect(resA.status).toBe(200)
    expect(resA.headers.get('cache-control')).toContain('no-store')
    const jsonA = await resA.json()
    const idsA = (jsonA.data as Array<{ id: string }>).map((r) => r.id)
    expect(idsA).toContain(logA.id)
    expect(idsA).toContain(logFail.id)
    expect(idsA).toContain(caOwnLegacy.id)
    expect(idsA).not.toContain(legacy.id)
    expect(idsA).not.toContain(logB.id)

    // Explicit out-of-scope companyId filter MUST return 403
    const resForbidden = await getAudit(new Request(`http://localhost/api/audit?companyId=${coBId}`))
    expect(resForbidden.status).toBe(403)

    // Outcome filters work accurately (SUCCESS / FAILURE / UNKNOWN)
    const resFail = await getAudit(new Request(`http://localhost/api/audit?outcome=FAILURE&companyId=${coAId}`))
    const jsonFail = await resFail.json()
    expect((jsonFail.data as Array<{ id: string }>).map((r) => r.id)).toEqual([logFail.id])

    // Scoped admin querying ?companyId=legacy sees ONLY own legacy row, never shared employee's legacy row
    const resCaLegacy = await getAudit(new Request(`http://localhost/api/audit?outcome=UNKNOWN&companyId=legacy`))
    const jsonCaLegacy = await resCaLegacy.json()
    const caLegacyIds = (jsonCaLegacy.data as Array<{ id: string }>).map((r) => r.id)
    expect(caLegacyIds).toContain(caOwnLegacy.id)
    expect(caLegacyIds).not.toContain(legacy.id)

    // SUPER_ADMIN retains global visibility incl. company B and ALL legacy NULL rows
    sessionState.userId = saUserId
    sessionState.role = ROLES.SUPER_ADMIN
    const resSA = await getAudit(new Request(`http://localhost/api/audit?companyId=${coBId}`))
    const jsonSA = await resSA.json()
    expect((jsonSA.data as Array<{ id: string }>).map((r) => r.id)).toContain(logB.id)

    const resSALegacy = await getAudit(new Request(`http://localhost/api/audit?outcome=UNKNOWN&companyId=legacy`))
    const jsonSALegacy = await resSALegacy.json()
    expect((jsonSALegacy.data as Array<{ id: string }>).map((r) => r.id)).toContain(legacy.id)
  })

  it('archives non-destructively (SUPER_ADMIN only), preserves immutability, and rolls back failed tx audits', async () => {
    const oldRow = await db.auditLog.create({
      data: {
        userId: saUserId,
        companyId: coAId,
        outcome: 'SUCCESS',
        action: AUDIT_ACTIONS.USER_ACTIVATE,
        entity: 'User',
        entityId: caAUserId,
        meta: JSON.stringify({ note: 'immutable' }),
        createdAt: new Date('2025-01-10T10:00:00.000Z'),
      },
    })
    createdLogIds.push(oldRow.id)

    // Non-SUPER_ADMIN denied archival
    sessionState.userId = caAUserId
    sessionState.role = ROLES.COMPANY_ADMIN
    const denied = await archiveAudit(
      new Request('http://localhost/api/audit/archive', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ids: [oldRow.id], reason: 'Unauthorized attempt' }),
      })
    )
    expect(denied.status).toBe(403)

    // SUPER_ADMIN archives non-destructively
    sessionState.userId = saUserId
    sessionState.role = ROLES.SUPER_ADMIN
    const ok = await archiveAudit(
      new Request('http://localhost/api/audit/archive', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          beforeDate: '2025-12-31',
          companyId: coAId,
          reason: 'Annual archival policy',
        }),
      })
    )
    expect(ok.status).toBe(200)
    const okJson = await ok.json()
    expect(okJson.data.archivedCount).toBe(1)

    const persisted = await db.auditLog.findUnique({ where: { id: oldRow.id } })
    expect(persisted).not.toBeNull()
    expect(persisted!.archivedAt).not.toBeNull()
    expect(persisted!.archivedById).toBe(saUserId)
    expect(persisted!.archiveReason).toBe('Annual archival policy')
    // Immutable fields unchanged
    expect(persisted!.action).toBe(AUDIT_ACTIONS.USER_ACTIVATE)
    expect(persisted!.meta).toBe(JSON.stringify({ note: 'immutable' }))

    // Hidden from default Active view, visible in Archived view
    const activeRes = await getAudit(new Request(`http://localhost/api/audit?companyId=${coAId}&archive=active`))
    expect(((await activeRes.json()).data as Array<{ id: string }>).map((r) => r.id)).not.toContain(oldRow.id)
    const archRes = await getAudit(new Request(`http://localhost/api/audit?companyId=${coAId}&archive=archived`))
    expect(((await archRes.json()).data as Array<{ id: string }>).map((r) => r.id)).toContain(oldRow.id)

    // Rolled-back transaction MUST NOT persist a false success audit row
    const rollbackEntityId = `rb_${tag}`
    await expect(
      db.$transaction(async (tx) => {
        await logAudit(tx, saUserId, AUDIT_ACTIONS.USER_CREATE, 'User', rollbackEntityId, { companyId: coAId })
        throw new Error('forced rollback')
      })
    ).rejects.toThrow('forced rollback')
    const ghost = await db.auditLog.findFirst({ where: { entityId: rollbackEntityId } })
    expect(ghost).toBeNull()

    // logAuditSafe swallows errors and never throws or exposes secrets
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const brokenClient = {
      auditLog: {
        create: async () => {
          throw new Error('db down Bearer super-secret-token-xyz')
        },
      },
    } as unknown as typeof db
    const safeRes = await logAuditSafe(brokenClient, saUserId, 'TEST_FAIL', 'Test', 'x', { token: 'abc' })
    expect(safeRes).toBeNull()
    expect(warnSpy).toHaveBeenCalled()
    expect(String(warnSpy.mock.calls[0]?.[1] ?? '')).not.toContain('super-secret-token-xyz')
    warnSpy.mockRestore()
  })

  it('filters by company timezone boundaries and prevents double-archival under concurrency', async () => {
    await db.company.update({ where: { id: coAId }, data: { timezone: 'Asia/Kolkata' } })

    // 2026-12-27T19:00:00.000Z is 2026-12-28 00:30:00 IST
    const istEarlyMorning = await db.auditLog.create({
      data: {
        userId: saUserId,
        companyId: coAId,
        outcome: 'SUCCESS',
        action: AUDIT_ACTIONS.USER_ACTIVATE,
        entity: 'User',
        entityId: caAUserId,
        meta: JSON.stringify({ note: 'ist-boundary' }),
        createdAt: new Date('2026-12-27T19:00:00.000Z'),
      },
    })
    createdLogIds.push(istEarlyMorning.id)

    sessionState.userId = caAUserId
    sessionState.role = ROLES.COMPANY_ADMIN

    const resOn28 = await getAudit(
      new Request(`http://localhost/api/audit?companyId=${coAId}&from=2026-12-28&to=2026-12-28`)
    )
    expect(resOn28.status).toBe(200)
    const idsOn28 = ((await resOn28.json()).data as Array<{ id: string }>).map((r) => r.id)
    expect(idsOn28).toContain(istEarlyMorning.id)

    const resOn27 = await getAudit(
      new Request(`http://localhost/api/audit?companyId=${coAId}&from=2026-12-27&to=2026-12-27`)
    )
    expect(resOn27.status).toBe(200)
    const idsOn27 = ((await resOn27.json()).data as Array<{ id: string }>).map((r) => r.id)
    expect(idsOn27).not.toContain(istEarlyMorning.id)

    // Concurrent archive calls on the same row: exactly 1 succeeds in flipping archivedAt
    sessionState.userId = saUserId
    sessionState.role = ROLES.SUPER_ADMIN
    const [arch1, arch2] = await Promise.all([
      archiveAudit(
        new Request('http://localhost/api/audit/archive', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ ids: [istEarlyMorning.id], companyId: coAId, reason: 'Concurrent test 1' }),
        })
      ),
      archiveAudit(
        new Request('http://localhost/api/audit/archive', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ ids: [istEarlyMorning.id], companyId: coAId, reason: 'Concurrent test 2' }),
        })
      ),
    ])
    expect(arch1.status).toBe(200)
    expect(arch2.status).toBe(200)
    const c1 = (await arch1.json()).data.archivedCount as number
    const c2 = (await arch2.json()).data.archivedCount as number
    expect(c1 + c2).toBe(1)

    const persisted = await db.auditLog.findUnique({ where: { id: istEarlyMorning.id } })
    expect(persisted?.meta).toBe(JSON.stringify({ note: 'ist-boundary' }))
    expect(persisted?.outcome).toBe('SUCCESS')
    expect(persisted?.createdAt.toISOString()).toBe('2026-12-27T19:00:00.000Z')
  })
})

function caAIdOr(id: string): string {
  return id
}
