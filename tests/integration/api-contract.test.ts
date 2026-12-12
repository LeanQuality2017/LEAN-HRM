import fs from 'node:fs'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { EXPECTED, type AuthzExpectation, type HttpMethod } from '../lib/authz-matrix-manifest.data'
import {
  compareContractEntry,
  shapeOf,
  type ContractEntry,
  type ContractSnapshot,
} from './api-contract.helper'

const testUrl = process.env.TEST_DATABASE_URL?.trim()
if (!testUrl) {
  throw new Error('TEST_DATABASE_URL environment variable is required for integration tests')
}
process.env.DATABASE_URL = testUrl
process.env.ENABLE_DEMO_MODULES = 'true'
process.env.ENABLE_COMPANY_MAIL = 'true'

let currentAuthUser = { id: '', role: 'SUPER_ADMIN', employeeId: null as string | null }
vi.mock('next-auth', () => ({
  default: vi.fn(() => vi.fn()),
  getServerSession: vi.fn(async () => ({ user: currentAuthUser })),
}))

import { db } from '@/lib/db'

type RouteHandler = (
  req: Request,
  context: { params: Promise<Record<string, string>> }
) => Promise<Response>

type RouteModule = Partial<Record<HttpMethod, RouteHandler>>

const SNAPSHOT_PATH = path.resolve(process.cwd(), 'tests/integration/api-contract.snapshot.json')

function resolveTargetRole(expectation: AuthzExpectation): string {
  if (expectation === 'SESSION_ONLY') return 'EMPLOYEE'
  if (Array.isArray(expectation) && expectation.length > 0) return expectation[0]
  return 'SUPER_ADMIN'
}

describe('API Response Shape Contract Guard (unihr_test)', () => {
  const suffix = Date.now().toString().slice(-6)
  const compId = `contract_comp_${suffix}`
  const userId = `contract_sa_${suffix}`
  const empId = `contract_emp_${suffix}`
  let currentDbRole = 'SUPER_ADMIN'

  beforeAll(async () => {
    const rows = (await db.$queryRawUnsafe(
      'SELECT current_database() AS db, current_user AS usr'
    )) as Array<{ db: string; usr: string }>
    expect(rows[0].db).toBe('unihr_test')
    expect(rows[0].usr).toBe('unihr_tester')

    await db.company.create({
      data: {
        id: compId,
        name: `Contract Co ${suffix}`,
        code: `CTR_${suffix}`,
        type: 'NORMAL',
        timezone: 'Asia/Kolkata',
        weeklyOffDays: [0],
      },
    })

    await db.user.create({
      data: {
        id: userId,
        email: `contract_sa_${suffix}@unihr.test`,
        name: 'Contract Probe Admin',
        role: 'SUPER_ADMIN',
        passwordHash: 'x',
        isActive: true,
      },
    })

    await db.employee.create({
      data: {
        id: empId,
        userId,
        employeeCode: `CTR_E_${suffix}`,
        status: 'ACTIVE',
        joinedAt: new Date('2025-01-01T00:00:00.000Z'),
        assignments: {
          create: {
            companyId: compId,
            isPrimary: true,
          },
        },
      },
    })

    currentAuthUser = { id: userId, role: 'SUPER_ADMIN', employeeId: empId }
  })

  afterAll(async () => {
    await db.employeeCompanyAssignment.deleteMany({ where: { employeeId: empId } }).catch(() => {})
    await db.employee.deleteMany({ where: { id: empId } }).catch(() => {})
    await db.user.deleteMany({ where: { id: userId } }).catch(() => {})
    await db.company.deleteMany({ where: { id: compId } }).catch(() => {})
  })

  it('guards all authenticated GET route response shapes against breaking drift', async () => {
    const rawSnapshot = fs.readFileSync(SNAPSHOT_PATH, 'utf8')
    const snapshot = JSON.parse(rawSnapshot) as ContractSnapshot
    const nextSnapshot: ContractSnapshot = { ...snapshot }

    const allFailures: string[] = []
    let routesProbed = 0
    let totalAssertions = 0
    let snapshotUpdated = false

    for (const [routePath, methods] of Object.entries(EXPECTED)) {
      const expectation = methods.GET
      if (
        !expectation ||
        expectation === 'PUBLIC' ||
        expectation === 'HMAC' ||
        expectation === 'UNREVIEWED'
      ) {
        continue
      }

      const targetRole = resolveTargetRole(expectation)
      if (currentDbRole !== targetRole) {
        await db.user.update({
          where: { id: userId },
          data: { role: targetRole },
        })
        currentDbRole = targetRole
      }
      currentAuthUser = { id: userId, role: targetRole, employeeId: empId }

      const absPath = path.resolve(process.cwd(), `src/app${routePath}/route.ts`)
      const mod = (await import(pathToFileURL(absPath).href)) as RouteModule
      const handler = mod.GET
      expect(handler, `Missing GET handler for ${routePath}`).toBeTypeOf('function')

      const req = new Request(`http://localhost${routePath}`, { method: 'GET' })
      const res = await handler!(req, {
        params: Promise.resolve({ id: 'contract_probe_id' }),
      })

      let lines: string[] = []
      const contentType = res.headers.get('content-type') ?? ''
      if (contentType.includes('application/json')) {
        const body = (await res.clone().json()) as unknown
        lines = shapeOf(body)
      }

      const routeKey = `${routePath} GET`
      const observed: ContractEntry = { status: res.status, lines }
      const result = compareContractEntry(routeKey, snapshot[routeKey], observed)

      routesProbed++
      totalAssertions += result.assertionCount

      if (result.failures.length > 0) {
        allFailures.push(...result.failures)
      } else if (result.updated) {
        nextSnapshot[routeKey] = result.mergedEntry
        snapshotUpdated = true
      }
    }

    if (allFailures.length > 0) {
      console.error(`[api-contract] FAILURES (${allFailures.length}):\n${allFailures.join('\n')}`)
      expect(allFailures, allFailures.join('\n')).toEqual([])
    }

    if (snapshotUpdated) {
      const sortedSnapshot: ContractSnapshot = {}
      for (const key of Object.keys(nextSnapshot).sort()) {
        sortedSnapshot[key] = nextSnapshot[key]
      }
      fs.writeFileSync(SNAPSHOT_PATH, JSON.stringify(sortedSnapshot, null, 2) + '\n', 'utf8')
      console.log(
        '[api-contract] snapshot updated - commit tests/integration/api-contract.snapshot.json'
      )
    }

    const snapshotEntries = Object.keys(nextSnapshot).length
    console.log(
      `[api-contract] routesProbed=${routesProbed} assertions=${totalAssertions} snapshotEntries=${snapshotEntries}`
    )
    expect(routesProbed).toBeGreaterThan(0)
  })
})
