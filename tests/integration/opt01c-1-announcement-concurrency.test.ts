import { PrismaClient } from '@prisma/client'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { db } from '@/lib/db'
import { createAnnouncement } from '@/lib/announcements/service'
import { ROLES } from '@/lib/constants'

interface Deferred<T = void> {
  promise: Promise<T>
  resolve: (value: T | PromiseLike<T>) => void
}

function createDeferred<T = void>(): Deferred<T> {
  let resolve!: (value: T | PromiseLike<T>) => void
  const promise = new Promise<T>((res) => {
    resolve = res
  })
  return { promise, resolve }
}

async function waitUntilBlockedOnLock(
  observer: PrismaClient,
  pid: number,
  maxPolls = 200
): Promise<void> {
  for (let i = 0; i < maxPolls; i++) {
    const rows = await observer.$queryRaw<Array<{ waitEventType: string | null }>>`
      SELECT wait_event_type AS "waitEventType"
      FROM pg_stat_activity
      WHERE pid = ${pid}
    `
    if (rows[0]?.waitEventType === 'Lock') return
    await new Promise<void>((resolve) => setImmediate(resolve))
  }
  throw new Error(`Timed out waiting for backend pid=${pid} to block on PostgreSQL lock`)
}

describe('OPT-01C.1 Announcement notification concurrency & rollback integrity (unihr_test)', () => {
  const testUrl = process.env.TEST_DATABASE_URL?.trim() || ''
  if (!testUrl) {
    throw new Error('TEST_DATABASE_URL is required')
  }

  const clientA = new PrismaClient({ datasources: { db: { url: testUrl } } })
  const observer = new PrismaClient({ datasources: { db: { url: testUrl } } })

  const suffix = `o1c1_${Date.now().toString(36)}`
  const compAId = `${suffix}_ca`
  const compBId = `${suffix}_cb`
  const saKeepId = `${suffix}_sa_keep`
  const empAUserId = `${suffix}_emp_a_u`
  const empAId = `${suffix}_emp_a`
  const empBUserId = `${suffix}_emp_b_u`
  const empBId = `${suffix}_emp_b`
  const tempUserIds: string[] = []
  const createdAnnIds: string[] = []

  beforeAll(async () => {
    const rows = (await db.$queryRawUnsafe(
      'SELECT current_database() AS db, current_user AS usr'
    )) as Array<{ db: string; usr: string }>
    expect(rows[0].db).toBe('unihr_test')
    expect(rows[0].usr).toBe('unihr_tester')

    await observer.company.createMany({
      data: [
        { id: compAId, code: `C1A${suffix.slice(-4)}`, name: `O1C1 Co A ${suffix}`, type: 'NORMAL' },
        { id: compBId, code: `C1B${suffix.slice(-4)}`, name: `O1C1 Co B ${suffix}`, type: 'NORMAL' },
      ],
    })
    await observer.user.createMany({
      data: [
        {
          id: saKeepId,
          email: `${saKeepId}@test.local`,
          passwordHash: 'synthetic:not_used',
          name: 'SA Keep',
          role: ROLES.SUPER_ADMIN,
          isActive: true,
        },
        {
          id: empAUserId,
          email: `${empAUserId}@test.local`,
          passwordHash: 'synthetic:not_used',
          name: 'Emp A',
          role: ROLES.EMPLOYEE,
          isActive: true,
        },
        {
          id: empBUserId,
          email: `${empBUserId}@test.local`,
          passwordHash: 'synthetic:not_used',
          name: 'Emp B',
          role: ROLES.EMPLOYEE,
          isActive: true,
        },
      ],
    })
    await observer.employee.createMany({
      data: [
        {
          id: empAId,
          userId: empAUserId,
          employeeCode: `EA-${suffix}`,
          firstName: 'Emp',
          lastName: 'A',
          status: 'ACTIVE',
        },
        {
          id: empBId,
          userId: empBUserId,
          employeeCode: `EB-${suffix}`,
          firstName: 'Emp',
          lastName: 'B',
          status: 'ACTIVE',
        },
      ],
    })
    await observer.employeeCompanyAssignment.createMany({
      data: [
        { employeeId: empAId, companyId: compAId, isPrimary: true, isActive: true },
        { employeeId: empBId, companyId: compBId, isPrimary: true, isActive: true },
      ],
    })
  })

  afterAll(async () => {
    const allUserIds = [saKeepId, empAUserId, empBUserId, ...tempUserIds]
    await observer.notification.deleteMany({
      where: {
        OR: [{ title: { contains: suffix } }, { userId: { in: allUserIds } }],
      },
    })
    if (createdAnnIds.length > 0) {
      await observer.announcement.deleteMany({ where: { id: { in: createdAnnIds } } })
    }
    await observer.employeeCompanyAssignment.deleteMany({
      where: { companyId: { in: [compAId, compBId] } },
    })
    await observer.employee.deleteMany({ where: { id: { in: [empAId, empBId] } } })
    await observer.user.deleteMany({ where: { id: { in: allUserIds } } })
    await observer.company.deleteMany({ where: { id: { in: [compAId, compBId] } } })
    await Promise.all([clientA.$disconnect(), observer.$disconnect()])
  })

  it('committed concurrent user deletion is excluded cleanly without Notification_userId_fkey P2003, preserving eligible scoped recipients and zero duplicates', async () => {
    const saTempId = `${suffix}_sa_del_commit`
    tempUserIds.push(saTempId)
    await observer.user.create({
      data: {
        id: saTempId,
        email: `${saTempId}@test.local`,
        passwordHash: 'synthetic:not_used',
        name: 'SA Temp Commit',
        role: ROLES.SUPER_ADMIN,
        isActive: true,
      },
    })

    const lockedReady = createDeferred()
    const releaseDelete = createDeferred()
    const deleteTx = clientA.$transaction(async (tx) => {
      await tx.$executeRaw`DELETE FROM "User" WHERE "id" = ${saTempId}`
      lockedReady.resolve()
      await releaseDelete.promise
    })

    await lockedReady.promise

    // Find the backend PID of db's createAnnouncement transaction or run createAnnouncement while deleteTx holds the row lock
    const annTitle = `Committed Delete Race ${suffix}`
    const annPromise = createAnnouncement(
      { userId: saKeepId, role: ROLES.SUPER_ADMIN, employeeId: null, name: 'SA Keep' },
      null,
      { title: annTitle, content: 'Testing committed deletion serialization', companyId: compAId }
    )

    // Wait until a PostgreSQL session is blocked on Lock (waiting for deleteTx), then commit deleteTx
    const waitForAnnLock = async () => {
      for (let i = 0; i < 200; i++) {
        const rows = await observer.$queryRaw<Array<{ pid: number }>>`
          SELECT pid
          FROM pg_stat_activity
          WHERE datname = current_database()
            AND wait_event_type = 'Lock'
            AND query LIKE '%FOR KEY SHARE OF u%'
        `
        if (rows.length > 0) {
          await waitUntilBlockedOnLock(observer, rows[0].pid)
          return
        }
        await new Promise<void>((resolve) => setImmediate(resolve))
      }
    }
    await waitForAnnLock()
    releaseDelete.resolve()

    const [ann] = await Promise.all([annPromise, deleteTx])
    createdAnnIds.push(ann.id)

    const notifs = await observer.notification.findMany({
      where: { title: `📢 ${annTitle}` },
    })
    const userIds = notifs.map((n) => n.userId)
    expect(userIds).toContain(saKeepId)
    expect(userIds).toContain(empAUserId)
    expect(userIds).not.toContain(saTempId)
    expect(userIds).not.toContain(empBUserId) // Company isolation preserved
    expect(new Set(userIds).size).toBe(userIds.length) // Zero duplicates
  })

  it('rolled-back concurrent user deletion preserves recipient delivery and FOR NO KEY UPDATE does not drop eligible recipients', async () => {
    const saTempId = `${suffix}_sa_del_rollback`
    tempUserIds.push(saTempId)
    await observer.user.create({
      data: {
        id: saTempId,
        email: `${saTempId}@test.local`,
        passwordHash: 'synthetic:not_used',
        name: 'SA Temp Rollback',
        role: ROLES.SUPER_ADMIN,
        isActive: true,
      },
    })

    // 1. Rolled-back deletion
    const lockedReady = createDeferred()
    const releaseRollback = createDeferred()
    const rollbackTx = clientA
      .$transaction(async (tx) => {
        await tx.$executeRaw`DELETE FROM "User" WHERE "id" = ${saTempId}`
        lockedReady.resolve()
        await releaseRollback.promise
        throw new Error('ROLLBACK_DELETE')
      })
      .catch(() => 'rolled_back')

    await lockedReady.promise

    const annTitle = `Rollback Delete Race ${suffix}`
    const annPromise = createAnnouncement(
      { userId: saKeepId, role: ROLES.SUPER_ADMIN, employeeId: null, name: 'SA Keep' },
      null,
      { title: annTitle, content: 'Testing rolled-back deletion', companyId: compAId }
    )

    for (let i = 0; i < 200; i++) {
      const rows = await observer.$queryRaw<Array<{ pid: number }>>`
        SELECT pid
        FROM pg_stat_activity
        WHERE datname = current_database()
          AND wait_event_type = 'Lock'
          AND query LIKE '%FOR KEY SHARE OF u%'
      `
      if (rows.length > 0) {
        await waitUntilBlockedOnLock(observer, rows[0].pid)
        break
      }
      await new Promise<void>((resolve) => setImmediate(resolve))
    }
    releaseRollback.resolve()

    const [ann, txResult] = await Promise.all([annPromise, rollbackTx])
    createdAnnIds.push(ann.id)
    expect(txResult).toBe('rolled_back')

    const notifs = await observer.notification.findMany({
      where: { title: `📢 ${annTitle}` },
    })
    expect(notifs.map((n) => n.userId)).toContain(saTempId)

    // 2. Temporary FOR NO KEY UPDATE lock on saTempId does not block or skip delivery
    const nonKeyReady = createDeferred()
    const releaseNonKey = createDeferred()
    const nonKeyTx = clientA.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM "User" WHERE id = ${saTempId} FOR NO KEY UPDATE`
      nonKeyReady.resolve()
      await releaseNonKey.promise
    })
    await nonKeyReady.promise

    const annTitle2 = `NonKey Lock Race ${suffix}`
    const ann2 = await createAnnouncement(
      { userId: saKeepId, role: ROLES.SUPER_ADMIN, employeeId: null, name: 'SA Keep' },
      null,
      { title: annTitle2, content: 'Testing FOR NO KEY UPDATE', companyId: compAId }
    )
    createdAnnIds.push(ann2.id)
    releaseNonKey.resolve()
    await nonKeyTx

    const notifs2 = await observer.notification.findMany({
      where: { title: `📢 ${annTitle2}` },
    })
    expect(notifs2.map((n) => n.userId)).toContain(saTempId)
  })
})
