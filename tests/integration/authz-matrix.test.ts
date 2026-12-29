import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { ROLES } from '@/lib/constants'
import { EXPECTED, type AuthzExpectation, type HttpMethod } from '../lib/authz-matrix-manifest.data'

const testUrl = process.env.TEST_DATABASE_URL?.trim()
if (!testUrl) {
  throw new Error('TEST_DATABASE_URL environment variable is required for integration tests')
}
process.env.DATABASE_URL = testUrl
process.env.ENABLE_DEMO_MODULES = 'true'
process.env.ENABLE_COMPANY_MAIL = 'true'

interface MockAuthUser {
  id: string
  role: string
  employeeId: string | null
}

let currentSession: { user: MockAuthUser; sessionId?: string; sessionRecordId?: string } | null = null

vi.mock('next-auth', () => ({
  default: vi.fn(() => vi.fn()),
  getServerSession: vi.fn(async () => currentSession),
}))

import { db } from '@/lib/db'
import { createUserSession } from '@/lib/security/session-service'

type RouteHandler = (
  req: Request,
  context: { params: Promise<Record<string, string>> }
) => Promise<Response>

type RouteModule = Partial<Record<HttpMethod, RouteHandler>>

const ALL_ROLES = [
  ROLES.SUPER_ADMIN,
  ROLES.COMPANY_ADMIN,
  ROLES.HR,
  ROLES.EMPLOYEE,
] as const

const routeModuleCache = new Map<string, RouteModule>()

async function loadRouteModule(routePath: string): Promise<RouteModule> {
  const cached = routeModuleCache.get(routePath)
  if (cached) return cached

  const absPath = path.resolve(process.cwd(), `src/app${routePath}/route.ts`)
  const mod = (await import(pathToFileURL(absPath).href)) as RouteModule
  routeModuleCache.set(routePath, mod)
  return mod
}

function makeRequest(routePath: string, method: HttpMethod): Request {
  const url = `http://localhost${routePath}`
  if (method === 'GET' || method === 'DELETE') {
    return new Request(url, { method })
  }
  return new Request(url, {
    method,
    headers: { 'content-type': 'application/json' },
    body: '{}',
  })
}

function makeContext() {
  return {
    params: Promise.resolve({
      id: 'matrix_nonexistent_id',
      attachmentId: 'matrix_nonexistent_attachment',
      type: 'employees',
      lineItemId: 'matrix_nonexistent_line_item',
      educationId: 'matrix_nonexistent_education',
      skillId: 'matrix_nonexistent_skill',
      certificationId: 'matrix_nonexistent_certification',
      documentId: 'matrix_nonexistent_document',
    }),
  }
}

describe('Exhaustive API Route Authz Matrix (unihr_test)', () => {
  const suffix = Date.now().toString().slice(-6)
  const compId = `matrix_comp_${suffix}`

  const userIds = {
    SUPER_ADMIN: `matrix_sa_${suffix}`,
    COMPANY_ADMIN: `matrix_ca_${suffix}`,
    HR: `matrix_hr_${suffix}`,
    EMPLOYEE: `matrix_emp_${suffix}`,
    DEACTIVATED: `matrix_deact_${suffix}`,
  }

  const empIds = {
    SUPER_ADMIN: `matrix_e_sa_${suffix}`,
    COMPANY_ADMIN: `matrix_e_ca_${suffix}`,
    HR: `matrix_e_hr_${suffix}`,
    EMPLOYEE: `matrix_e_emp_${suffix}`,
  }

  const usersByRole: Record<string, MockAuthUser> = {}
  const sessionsByRole: Record<string, { rawToken: string; id: string }> = {}

  beforeAll(async () => {
    const rows = (await db.$queryRawUnsafe(
      'SELECT current_database() AS db, current_user AS usr'
    )) as Array<{ db: string; usr: string }>
    expect(rows[0].db).toBe('unihr_test')
    expect(rows[0].usr).toBe('unihr_tester')

    await db.company.create({
      data: {
        id: compId,
        name: `Matrix Co ${suffix}`,
        code: `MTX_${suffix}`,
        type: 'INSTITUTE',
        timezone: 'Asia/Kolkata',
        weeklyOffDays: [0],
      },
    })

    await db.user.createMany({
      data: [
        {
          id: userIds.SUPER_ADMIN,
          email: `matrix_sa_${suffix}@unihr.test`,
          name: 'Matrix Super Admin',
          role: ROLES.SUPER_ADMIN,
          passwordHash: 'x',
          isActive: true,
        },
        {
          id: userIds.COMPANY_ADMIN,
          email: `matrix_ca_${suffix}@unihr.test`,
          name: 'Matrix Company Admin',
          role: ROLES.COMPANY_ADMIN,
          passwordHash: 'x',
          isActive: true,
        },
        {
          id: userIds.HR,
          email: `matrix_hr_${suffix}@unihr.test`,
          name: 'Matrix HR',
          role: ROLES.HR,
          passwordHash: 'x',
          isActive: true,
        },
        {
          id: userIds.EMPLOYEE,
          email: `matrix_emp_${suffix}@unihr.test`,
          name: 'Matrix Employee',
          role: ROLES.EMPLOYEE,
          passwordHash: 'x',
          isActive: true,
        },
        {
          id: userIds.DEACTIVATED,
          email: `matrix_deact_${suffix}@unihr.test`,
          name: 'Matrix Deactivated',
          role: ROLES.EMPLOYEE,
          passwordHash: 'x',
          isActive: false,
        },
      ],
    })

    await db.userCompanyScope.createMany({
      data: [
        { userId: userIds.COMPANY_ADMIN, companyId: compId },
        { userId: userIds.HR, companyId: compId },
      ],
    })

    const staffSeeds = [
      { id: empIds.SUPER_ADMIN, userId: userIds.SUPER_ADMIN, code: `MTX_SA_${suffix}` },
      { id: empIds.COMPANY_ADMIN, userId: userIds.COMPANY_ADMIN, code: `MTX_CA_${suffix}` },
      { id: empIds.HR, userId: userIds.HR, code: `MTX_HR_${suffix}` },
      { id: empIds.EMPLOYEE, userId: userIds.EMPLOYEE, code: `MTX_EMP_${suffix}` },
    ]

    for (const s of staffSeeds) {
      await db.employee.create({
        data: {
          id: s.id,
          userId: s.userId,
          employeeCode: s.code,
          status: 'ACTIVE',
          joinedAt: new Date('2025-01-01T00:00:00.000Z'),
          assignments: { create: { companyId: compId, isPrimary: true } },
        },
      })
    }

    usersByRole[ROLES.SUPER_ADMIN] = {
      id: userIds.SUPER_ADMIN,
      role: ROLES.SUPER_ADMIN,
      employeeId: empIds.SUPER_ADMIN,
    }
    usersByRole[ROLES.COMPANY_ADMIN] = {
      id: userIds.COMPANY_ADMIN,
      role: ROLES.COMPANY_ADMIN,
      employeeId: empIds.COMPANY_ADMIN,
    }
    usersByRole[ROLES.HR] = { id: userIds.HR, role: ROLES.HR, employeeId: empIds.HR }
    usersByRole[ROLES.EMPLOYEE] = { id: userIds.EMPLOYEE, role: ROLES.EMPLOYEE, employeeId: empIds.EMPLOYEE }
    usersByRole.DEACTIVATED = { id: userIds.DEACTIVATED, role: ROLES.EMPLOYEE, employeeId: null }

    for (const role of ALL_ROLES) {
      const created = await createUserSession({
        userId: userIds[role],
        userAgent: 'Mozilla/5.0 AuthzMatrix',
        ipAddress: '127.0.0.1',
      })
      sessionsByRole[role] = { rawToken: created.rawToken, id: created.id }
    }
  }, 30_000)

  afterAll(async () => {
    currentSession = null
    await db.userSession.deleteMany({ where: { userId: { in: Object.values(userIds) } } })
    await db.auditLog.deleteMany({ where: { userId: { in: Object.values(userIds) } } })
    await db.employeeRegistrationDraft.deleteMany({
      where: {
        OR: [
          { createdById: { in: Object.values(userIds) } },
          { updatedById: { in: Object.values(userIds) } },
        ],
      },
    })
    await db.studentDraft.deleteMany({ where: { companyId: compId } })
    await db.employeeCompanyAssignment.deleteMany({ where: { companyId: compId } })
    await db.employee.deleteMany({ where: { id: { in: Object.values(empIds) } } })
    await db.userCompanyScope.deleteMany({ where: { companyId: compId } })
    await db.user.deleteMany({ where: { id: { in: Object.values(userIds) } } })
    await db.company.deleteMany({ where: { id: compId } })
  }, 30_000)

  it('verifies every route in EXPECTED for anonymous, nonexistent, deactivated, and all supported staff roles', async () => {
    const entries = Object.entries(EXPECTED)
    const unreviewed: string[] = []

    for (const [routePath, methodMap] of entries) {
      const mod = await loadRouteModule(routePath)

      for (const [methodKey, expectation] of Object.entries(methodMap) as Array<
        [HttpMethod, AuthzExpectation]
      >) {
        if (expectation === 'UNREVIEWED') {
          unreviewed.push(`${methodKey} ${routePath}`)
          continue
        }

        const handler = mod[methodKey]
        expect(typeof handler, `Missing export ${methodKey} on ${routePath}`).toBe('function')

        if (expectation === 'PUBLIC' || expectation === 'HMAC') {
          continue
        }

        // a) No session -> 401
        currentSession = null
        const anonRes = await handler!(makeRequest(routePath, methodKey), makeContext())
        expect(anonRes.status, `No session on ${methodKey} ${routePath}`).toBe(401)

        // Session referencing nonexistent DB user -> 401
        currentSession = {
          user: { id: `nonexistent_${suffix}`, role: ROLES.SUPER_ADMIN, employeeId: null },
        }
        const missingUserRes = await handler!(makeRequest(routePath, methodKey), makeContext())
        expect(missingUserRes.status, `Nonexistent user on ${methodKey} ${routePath}`).toBe(401)

        // b) Deactivated user -> 401
        currentSession = { user: usersByRole.DEACTIVATED }
        const deactRes = await handler!(makeRequest(routePath, methodKey), makeContext())
        expect(deactRes.status, `Deactivated user on ${methodKey} ${routePath}`).toBe(401)

        // c) Allowed roles -> not 401/403; d) Disallowed roles -> 403
        for (const role of ALL_ROLES) {
          currentSession = {
            user: usersByRole[role],
            sessionId: sessionsByRole[role]?.rawToken,
            sessionRecordId: sessionsByRole[role]?.id,
          }
          const res = await handler!(makeRequest(routePath, methodKey), makeContext())
          const allowed = expectation === 'SESSION_ONLY' || expectation.includes(role)

          if (allowed) {
            expect(
              res.status !== 401 && res.status !== 403,
              `Allowed role ${role} got ${res.status} on ${methodKey} ${routePath}`
            ).toBe(true)
          } else {
            expect(res.status, `Disallowed role ${role} on ${methodKey} ${routePath}`).toBe(403)
          }

          if (routePath === '/api/auth/sessions/revoke-all' && allowed) {
            const fresh = await createUserSession({
              userId: userIds[role],
              userAgent: 'Mozilla/5.0 AuthzMatrix',
              ipAddress: '127.0.0.1',
            })
            sessionsByRole[role] = { rawToken: fresh.rawToken, id: fresh.id }
          }
        }
      }
    }

    expect(unreviewed, `UNREVIEWED routes found: ${unreviewed.join(', ')}`).toEqual([])
  }, 120_000)

  it('enforces x-api-key HMAC/secret authentication on POST /api/attendance/sync', async () => {
    const prevKey = process.env.BIOMETRIC_API_KEY
    process.env.BIOMETRIC_API_KEY = 'matrix-biometric-test-key-32-chars'
    try {
      const mod = await loadRouteModule('/api/attendance/sync')
      const handler = mod.POST!

      const noKeyRes = await handler(
        new Request('http://localhost/api/attendance/sync', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ punches: [] }),
        }),
        makeContext()
      )
      expect(noKeyRes.status).toBe(401)

      const wrongKeyRes = await handler(
        new Request('http://localhost/api/attendance/sync', {
          method: 'POST',
          headers: { 'content-type': 'application/json', 'x-api-key': 'wrong-key' },
          body: JSON.stringify({ punches: [] }),
        }),
        makeContext()
      )
      expect(wrongKeyRes.status).toBe(401)

      const validKeyRes = await handler(
        new Request('http://localhost/api/attendance/sync', {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            'x-api-key': 'matrix-biometric-test-key-32-chars',
          },
          body: JSON.stringify({ punches: [] }),
        }),
        makeContext()
      )
      expect(validKeyRes.status).not.toBe(401)
    } finally {
      if (prevKey === undefined) {
        delete process.env.BIOMETRIC_API_KEY
      } else {
        process.env.BIOMETRIC_API_KEY = prevKey
      }
    }
  })
})
