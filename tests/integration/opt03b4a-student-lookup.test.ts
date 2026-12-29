import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'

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
import { ROLES } from '@/lib/constants'
import { hashPassword } from '@/lib/password'
import { GET as studentsLookupGET } from '@/app/api/students/lookup/route'

describe('OPT-03B.4A (OPT03-F05): Student lookup eligibility, masking & tenant isolation (unihr_test)', () => {
  const prevEnableDemoModules = process.env.ENABLE_DEMO_MODULES
  const suffix = `opt34a_${Date.now().toString().slice(-6)}`
  const instAId = `${suffix}_insta`
  const instBId = `${suffix}_instb`
  const normalCoId = `${suffix}_norm`

  const superAdminId = `${suffix}_sa`
  const hrInstAId = `${suffix}_hr_a`
  const hrInstBId = `${suffix}_hr_b`
  const hrNormalId = `${suffix}_hr_n`
  const employeeId = `${suffix}_emp`

  const stuActiveAId = `${suffix}_stu_a1`
  const stuArchivedAId = `${suffix}_stu_a2`
  const stuActiveBId = `${suffix}_stu_b1`

  const stuACode = `${suffix.toUpperCase()}-A01`
  const stuAPhone = '9876543210'
  const stuAEmail = `${suffix}.alpha@student.test`
  const stuBCode = `${suffix.toUpperCase()}-B01`
  const stuBPhone = '9123456780'
  const stuBEmail = `${suffix}.beta@student.test`

  beforeAll(async () => {
    process.env.ENABLE_DEMO_MODULES = 'true'

    const rows = (await db.$queryRawUnsafe(
      'SELECT current_database() AS db, current_user AS usr'
    )) as Array<{ db: string; usr: string }>
    expect(rows[0].db).toBe('unihr_test')
    expect(rows[0].usr).toBe('unihr_tester')

    const passwordHash = hashPassword('Opt34aStrongPass!1')

    await db.company.createMany({
      data: [
        { id: instAId, name: 'Lookup Institute A', code: `${suffix}_IA`, type: 'INSTITUTE', isActive: true },
        { id: instBId, name: 'Lookup Institute B', code: `${suffix}_IB`, type: 'INSTITUTE', isActive: true },
        { id: normalCoId, name: 'Lookup Normal Co', code: `${suffix}_NC`, type: 'NORMAL', isActive: true },
      ],
    })

    await db.user.createMany({
      data: [
        { id: superAdminId, email: `${suffix}_sa@test.local`, name: 'SA Lookup', role: ROLES.SUPER_ADMIN, isActive: true, passwordHash },
        { id: hrInstAId, email: `${suffix}_hra@test.local`, name: 'HR Inst A', role: ROLES.HR, isActive: true, passwordHash },
        { id: hrInstBId, email: `${suffix}_hrb@test.local`, name: 'HR Inst B', role: ROLES.HR, isActive: true, passwordHash },
        { id: hrNormalId, email: `${suffix}_hrn@test.local`, name: 'HR Normal', role: ROLES.HR, isActive: true, passwordHash },
        { id: employeeId, email: `${suffix}_emp@test.local`, name: 'Emp Lookup', role: ROLES.EMPLOYEE, isActive: true, passwordHash },
      ],
    })

    await db.userCompanyScope.createMany({
      data: [
        { userId: hrInstAId, companyId: instAId },
        { userId: hrInstBId, companyId: instBId },
        { userId: hrNormalId, companyId: normalCoId },
      ],
    })

    await db.student.createMany({
      data: [
        {
          id: stuActiveAId,
          companyId: instAId,
          code: stuACode,
          name: `${suffix} Alpha Learner`,
          phone: stuAPhone,
          email: stuAEmail,
          status: 'ACTIVE',
          archivedAt: null,
        },
        {
          id: stuArchivedAId,
          companyId: instAId,
          code: `${suffix.toUpperCase()}-A02`,
          name: `${suffix} Archived Learner`,
          phone: '9000011111',
          email: `${suffix}.archived@student.test`,
          status: 'ARCHIVED',
          archivedAt: new Date(),
        },
        {
          id: stuActiveBId,
          companyId: instBId,
          code: stuBCode,
          name: `${suffix} Beta Learner`,
          phone: stuBPhone,
          email: stuBEmail,
          status: 'ACTIVE',
          archivedAt: null,
        },
      ],
    })
  })

  afterAll(async () => {
    process.env.ENABLE_DEMO_MODULES = prevEnableDemoModules
    await db.student.deleteMany({ where: { id: { in: [stuActiveAId, stuArchivedAId, stuActiveBId] } } })
    await db.userCompanyScope.deleteMany({ where: { userId: { in: [hrInstAId, hrInstBId, hrNormalId] } } })
    await db.user.deleteMany({ where: { id: { in: [superAdminId, hrInstAId, hrInstBId, hrNormalId, employeeId] } } })
    await db.company.deleteMany({ where: { id: { in: [instAId, instBId, normalCoId] } } })
  })

  it('allows authorized institute HR to search by name, code, phone, and email without exposing phone/email', async () => {
    currentSession = { user: { id: hrInstAId } }

    const queries = [
      'Alpha Learner',
      stuACode,
      stuAPhone,
      stuAEmail.toUpperCase(),
    ]

    for (const q of queries) {
      const res = await studentsLookupGET(
        new Request(`http://localhost/api/students/lookup?q=${encodeURIComponent(q)}&view=active&includeResumeStatus=1`)
      )
      expect(res.status).toBe(200)
      expect(res.headers.get('cache-control')).toBe('private, no-store')

      const body = (await res.json()) as {
        ok: boolean
        data: Array<Record<string, unknown>>
      }
      expect(body.ok).toBe(true)
      expect(body.data).toHaveLength(1)

      const item = body.data[0]
      expect(Object.keys(item).sort()).toEqual(['code', 'hasResume', 'id', 'name', 'status'])
      expect(item.id).toBe(stuActiveAId)
      expect(item.code).toBe(stuACode)
      expect(item.hasResume).toBe(false)
      expect(item).not.toHaveProperty('phone')
      expect(item).not.toHaveProperty('email')
      expect(item).not.toHaveProperty('address')
      expect(item).not.toHaveProperty('companyId')
    }
  })

  it('enforces strict institute tenant isolation across name, code, phone, and email queries', async () => {
    currentSession = { user: { id: hrInstAId } }

    for (const q of ['Beta Learner', stuBCode, stuBPhone, stuBEmail]) {
      const res = await studentsLookupGET(
        new Request(`http://localhost/api/students/lookup?q=${encodeURIComponent(q)}&view=all`)
      )
      expect(res.status).toBe(200)
      const body = (await res.json()) as { ok: boolean; data: Array<{ id: string }> }
      expect(body.data).toEqual([])
    }

    currentSession = { user: { id: superAdminId } }
    const saRes = await studentsLookupGET(
      new Request(`http://localhost/api/students/lookup?q=${encodeURIComponent(stuBEmail)}&view=active`)
    )
    expect(saRes.status).toBe(200)
    const saBody = (await saRes.json()) as { ok: boolean; data: Array<{ id: string }> }
    expect(saBody.data.map((s) => s.id)).toEqual([stuActiveBId])
  })

  it('supports view filtering, minimal fields without resume flag, and bounded validation', async () => {
    currentSession = { user: { id: hrInstAId } }

    const activeRes = await studentsLookupGET(
      new Request(`http://localhost/api/students/lookup?q=${encodeURIComponent(suffix)}&view=active`)
    )
    const activeBody = (await activeRes.json()) as { data: Array<Record<string, unknown>> }
    expect(activeBody.data.map((s) => s.id)).toEqual([stuActiveAId])
    expect(Object.keys(activeBody.data[0]).sort()).toEqual(['code', 'id', 'name', 'status'])

    const archivedRes = await studentsLookupGET(
      new Request(`http://localhost/api/students/lookup?q=${encodeURIComponent(suffix)}&view=archived`)
    )
    const archivedBody = (await archivedRes.json()) as { data: Array<{ id: string }> }
    expect(archivedBody.data.map((s) => s.id)).toEqual([stuArchivedAId])

    const allRes = await studentsLookupGET(
      new Request(`http://localhost/api/students/lookup?q=${encodeURIComponent(suffix)}&view=all&take=1`)
    )
    const allBody = (await allRes.json()) as { data: Array<{ id: string }> }
    expect(allBody.data).toHaveLength(1)

    for (const badUrl of [
      'http://localhost/api/students/lookup?view=deleted',
      'http://localhost/api/students/lookup?take=0',
      'http://localhost/api/students/lookup?take=51',
      'http://localhost/api/students/lookup?take=abc',
    ]) {
      const badRes = await studentsLookupGET(new Request(badUrl))
      expect(badRes.status).toBe(400)
    }
  })

  it('denies unauthenticated, EMPLOYEE, and non-institute HR callers', async () => {
    currentSession = null
    expect((await studentsLookupGET(new Request('http://localhost/api/students/lookup'))).status).toBe(401)

    currentSession = { user: { id: employeeId } }
    expect((await studentsLookupGET(new Request('http://localhost/api/students/lookup'))).status).toBe(403)

    currentSession = { user: { id: hrNormalId } }
    expect((await studentsLookupGET(new Request('http://localhost/api/students/lookup'))).status).toBe(403)
  })
})
