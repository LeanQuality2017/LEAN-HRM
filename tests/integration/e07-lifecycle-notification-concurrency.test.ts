import { Prisma, PrismaClient } from '@prisma/client'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import {
  findActiveSuperAdminUserIds,
  findScopedHrUserIds,
  notifyLifecycleUsers,
} from '@/lib/employees/lifecycle-service'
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

describe('E07 lifecycle notification delivery integrity (unihr_test)', () => {
  const testUrl = process.env.TEST_DATABASE_URL?.trim() || ''
  if (!testUrl) {
    throw new Error('TEST_DATABASE_URL must be enforced by tests/vitest.setup.ts')
  }

  const clientA = new PrismaClient({ datasources: { db: { url: testUrl } } })
  const clientB = new PrismaClient({ datasources: { db: { url: testUrl } } })
  const observer = new PrismaClient({ datasources: { db: { url: testUrl } } })

  const suffix = `t643_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`
  const compAId = `${suffix}_ca`
  const compBId = `${suffix}_cb`
  const saKeepId = `${suffix}_sa_keep`
  const hrAId = `${suffix}_hr_a`
  const caAId = `${suffix}_ca_a`
  const hrInactiveId = `${suffix}_hr_off`
  const hrBId = `${suffix}_hr_b`
  const empAId = `${suffix}_emp_a`
  const createdTempUserIds: string[] = []

  async function createSyntheticUser(id: string, role: string, isActive = true): Promise<string> {
    await observer.user.create({
      data: {
        id,
        email: `${id}@t643.test`,
        passwordHash: 'synthetic:not_used',
        name: id,
        role,
        isActive,
      },
    })
    return id
  }

  beforeAll(async () => {
    await observer.company.createMany({
      data: [
        { id: compAId, code: `T643A${suffix.slice(-4)}`, name: `T643 Co A ${suffix}`, type: 'NORMAL' },
        { id: compBId, code: `T643B${suffix.slice(-4)}`, name: `T643 Co B ${suffix}`, type: 'NORMAL' },
      ],
    })
    await createSyntheticUser(saKeepId, ROLES.SUPER_ADMIN, true)
    await createSyntheticUser(hrAId, ROLES.HR, true)
    await createSyntheticUser(caAId, ROLES.COMPANY_ADMIN, true)
    await createSyntheticUser(hrInactiveId, ROLES.HR, false)
    await createSyntheticUser(hrBId, ROLES.HR, true)
    await createSyntheticUser(empAId, ROLES.EMPLOYEE, true)

    await observer.userCompanyScope.createMany({
      data: [
        { userId: hrAId, companyId: compAId },
        { userId: caAId, companyId: compAId },
        { userId: hrInactiveId, companyId: compAId },
        { userId: hrBId, companyId: compBId },
        { userId: empAId, companyId: compAId },
      ],
    })
  })

  afterAll(async () => {
    const allUserIds = [
      saKeepId,
      hrAId,
      caAId,
      hrInactiveId,
      hrBId,
      empAId,
      ...createdTempUserIds,
    ]
    await observer.notification.deleteMany({
      where: {
        OR: [
          { title: { contains: suffix } },
          { userId: { in: allUserIds } },
        ],
      },
    })
    await observer.userCompanyScope.deleteMany({ where: { companyId: { in: [compAId, compBId] } } })
    await observer.user.deleteMany({ where: { id: { in: allUserIds } } })
    await observer.company.deleteMany({ where: { id: { in: [compAId, compBId] } } })
    await Promise.all([
      clientA.$disconnect(),
      clientB.$disconnect(),
      observer.$disconnect(),
    ])
  })

  it('reproduces the original unguarded P2003 FK race deterministically', async () => {
    const tempSaId = `${suffix}_sa_race`
    createdTempUserIds.push(tempSaId)
    await createSyntheticUser(tempSaId, ROLES.SUPER_ADMIN, true)

    const readDone = createDeferred()
    const deleteCommitted = createDeferred()

    const txReader = clientA.$transaction(async (tx) => {
      // Simulate the pre-T6.4.2 unguarded lookup (no FOR KEY SHARE)
      const rows = await tx.user.findMany({
        where: { id: tempSaId, role: ROLES.SUPER_ADMIN, isActive: true },
        select: { id: true },
      })
      expect(rows.map((r) => r.id)).toEqual([tempSaId])
      readDone.resolve()
      await deleteCommitted.promise
      await notifyLifecycleUsers(tx, [tempSaId], `race-${suffix}`, 'msg', '/lifecycle')
    })

    const txDeleter = (async () => {
      await readDone.promise
      await clientB.user.delete({ where: { id: tempSaId } })
      deleteCommitted.resolve()
    })()

    let caughtCode: string | undefined
    try {
      await Promise.all([txReader, txDeleter])
    } catch (err) {
      if (err instanceof Prisma.PrismaClientKnownRequestError) {
        caughtCode = err.code
      } else {
        throw err
      }
    }
    expect(caughtCode).toBe('P2003')
  })

  it('excludes a concurrently deleted SUPER_ADMIN cleanly without P2003', async () => {
    const tempSaId = `${suffix}_sa_del_commit`
    createdTempUserIds.push(tempSaId)
    await createSyntheticUser(tempSaId, ROLES.SUPER_ADMIN, true)

    const deleteHeld = createDeferred()
    const allowCommit = createDeferred()
    const readerPidReady = createDeferred<number>()
    const title = `del-commit-${suffix}`

    const txDeleter = clientB.$transaction(async (tx) => {
      await tx.user.delete({ where: { id: tempSaId } })
      deleteHeld.resolve()
      await allowCommit.promise
    })

    await deleteHeld.promise

    const txReader = clientA.$transaction(async (tx) => {
      const [{ pid }] = await tx.$queryRaw<Array<{ pid: number }>>`SELECT pg_backend_pid() AS pid`
      readerPidReady.resolve(pid)
      const saIds = await findActiveSuperAdminUserIds(tx)
      await notifyLifecycleUsers(tx, saIds, title, 'msg', '/lifecycle')
      return saIds
    })

    const readerPid = await readerPidReady.promise
    await waitUntilBlockedOnLock(observer, readerPid)
    allowCommit.resolve()

    const [, saIds] = await Promise.all([txDeleter, txReader])
    expect(saIds).toContain(saKeepId)
    expect(saIds).not.toContain(tempSaId)

    const delivered = await observer.notification.findMany({
      where: { title },
      select: { userId: true },
    })
    const deliveredIds = delivered.map((n) => n.userId)
    expect(deliveredIds).toContain(saKeepId)
    expect(deliveredIds).not.toContain(tempSaId)
    expect(new Set(deliveredIds).size).toBe(deliveredIds.length)
  })

  it('preserves notification delivery when a concurrent DELETE rolls back', async () => {
    const tempSaId = `${suffix}_sa_del_rb`
    createdTempUserIds.push(tempSaId)
    await createSyntheticUser(tempSaId, ROLES.SUPER_ADMIN, true)

    const deleteHeld = createDeferred()
    const allowRollback = createDeferred()
    const readerPidReady = createDeferred<number>()
    const title = `del-rb-${suffix}`

    const txDeleter = clientB
      .$transaction(async (tx) => {
        await tx.user.delete({ where: { id: tempSaId } })
        deleteHeld.resolve()
        await allowRollback.promise
        throw new Error('INTENTIONAL_ROLLBACK')
      })
      .catch((err: Error) => {
        if (err.message !== 'INTENTIONAL_ROLLBACK') throw err
      })

    await deleteHeld.promise

    const txReader = clientA.$transaction(async (tx) => {
      const [{ pid }] = await tx.$queryRaw<Array<{ pid: number }>>`SELECT pg_backend_pid() AS pid`
      readerPidReady.resolve(pid)
      const saIds = await findActiveSuperAdminUserIds(tx)
      await notifyLifecycleUsers(tx, saIds, title, 'msg', '/lifecycle')
      return saIds
    })

    const readerPid = await readerPidReady.promise
    await waitUntilBlockedOnLock(observer, readerPid)
    allowRollback.resolve()

    const [, saIds] = await Promise.all([txDeleter, txReader])
    expect(saIds).toContain(tempSaId)

    const delivered = await observer.notification.findMany({
      where: { title, userId: tempSaId },
      select: { userId: true },
    })
    expect(delivered).toHaveLength(1)
  })

  it('preserves notification delivery for an active SUPER_ADMIN holding a temporary FOR UPDATE lock', async () => {
    const tempSaId = `${suffix}_sa_tmp_lock`
    createdTempUserIds.push(tempSaId)
    await createSyntheticUser(tempSaId, ROLES.SUPER_ADMIN, true)

    const lockHeld = createDeferred()
    const allowRelease = createDeferred()
    const readerPidReady = createDeferred<number>()
    const title = `tmp-lock-${suffix}`

    const txLocker = clientB.$transaction(async (tx) => {
      await tx.$queryRaw<Array<{ id: string }>>`
        SELECT "id" FROM "User" WHERE "id" = ${tempSaId} FOR UPDATE
      `
      lockHeld.resolve()
      await allowRelease.promise
    })

    await lockHeld.promise

    const txReader = clientA.$transaction(async (tx) => {
      const [{ pid }] = await tx.$queryRaw<Array<{ pid: number }>>`SELECT pg_backend_pid() AS pid`
      readerPidReady.resolve(pid)
      const saIds = await findActiveSuperAdminUserIds(tx)
      await notifyLifecycleUsers(tx, saIds, title, 'msg', '/lifecycle')
      return saIds
    })

    const readerPid = await readerPidReady.promise
    await waitUntilBlockedOnLock(observer, readerPid)
    allowRelease.resolve()

    const [, saIds] = await Promise.all([txLocker, txReader])
    expect(saIds).toContain(tempSaId)

    const delivered = await observer.notification.findMany({
      where: { title, userId: tempSaId },
      select: { userId: true },
    })
    expect(delivered).toHaveLength(1)
  })

  it('enforces role/company scope and deduplicates recipients in notifyLifecycleUsers', async () => {
    const title = `scope-dedup-${suffix}`
    const scopedIds = await clientA.$transaction(async (tx) => {
      const ids = await findScopedHrUserIds(tx, [compAId, compAId])
      await notifyLifecycleUsers(tx, [...ids, ...ids], title, 'msg', '/lifecycle')
      return ids
    })

    expect(scopedIds).toEqual([caAId, hrAId].sort())
    expect(scopedIds).not.toContain(hrInactiveId)
    expect(scopedIds).not.toContain(hrBId)
    expect(scopedIds).not.toContain(empAId)

    const delivered = await observer.notification.findMany({
      where: { title },
      select: { userId: true },
    })
    expect(delivered.map((d) => d.userId).sort()).toEqual([caAId, hrAId].sort())
  })

  it('fails closed on bounded lock timeout without partial writes', async () => {
    const tempSaId = `${suffix}_sa_timeout`
    createdTempUserIds.push(tempSaId)
    await createSyntheticUser(tempSaId, ROLES.SUPER_ADMIN, true)

    const lockHeld = createDeferred()
    const allowRelease = createDeferred()
    const originalCompany = await observer.company.findUniqueOrThrow({
      where: { id: compAId },
      select: { name: true },
    })

    const txLocker = clientB.$transaction(async (tx) => {
      await tx.$queryRaw<Array<{ id: string }>>`
        SELECT "id" FROM "User" WHERE "id" = ${tempSaId} FOR UPDATE
      `
      lockHeld.resolve()
      await allowRelease.promise
    })

    await lockHeld.promise

    let caught = false
    let errorMessage = ''
    try {
      await clientA.$transaction(async (tx) => {
        await tx.$executeRaw`SELECT set_config('lock_timeout', '150ms', true)`
        await tx.company.update({
          where: { id: compAId },
          data: { name: `SHOULD_ROLL_BACK_${suffix}` },
        })
        await findActiveSuperAdminUserIds(tx)
      })
    } catch (err) {
      caught = true
      errorMessage = err instanceof Error ? err.message : String(err)
    } finally {
      allowRelease.resolve()
      await txLocker
    }

    expect(caught).toBe(true)
    expect(errorMessage).toMatch(/55P03|lock timeout/i)

    const companyAfter = await observer.company.findUniqueOrThrow({
      where: { id: compAId },
      select: { name: true },
    })
    expect(companyAfter.name).toBe(originalCompany.name)
  })
})
