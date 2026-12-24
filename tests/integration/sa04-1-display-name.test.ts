import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest'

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
import { ROLES } from '@/lib/constants'
import { getAuth } from '@/lib/api-auth'
import { resolveDisplayName } from '@/lib/display-name'

describe('SA-04.1 display-name live identity resolution (unihr_test)', () => {
  const suffix = `sa041_${Date.now().toString().slice(-6)}`
  const ownerId = `${suffix}_owner`
  const emailOnlyOwnerId = `${suffix}_owner2`
  const empUserId = `${suffix}_emp_u`
  const empId = `${suffix}_emp`
  const password = 'Sa041StrongPassword!'

  beforeAll(async () => {
    const rows = (await db.$queryRawUnsafe(
      'SELECT current_database() AS db, current_user AS usr'
    )) as Array<{ db: string; usr: string }>
    expect(rows[0].db).toBe('unihr_test')
    expect(rows[0].usr).toBe('unihr_tester')

    const hashed = hashPassword(password)
    await db.user.createMany({
      data: [
        {
          id: ownerId,
          email: `owner_${suffix}@sa041.test`,
          name: 'independent owner',
          role: ROLES.SUPER_ADMIN,
          passwordHash: hashed,
          isActive: true,
        },
        {
          id: emailOnlyOwnerId,
          email: `owner.two_${suffix}@sa041.test`,
          name: '',
          role: ROLES.SUPER_ADMIN,
          passwordHash: hashed,
          isActive: true,
        },
        {
          id: empUserId,
          email: `emp_${suffix}@sa041.test`,
          name: 'Asha Official Full Name',
          role: ROLES.EMPLOYEE,
          passwordHash: hashed,
          isActive: true,
        },
      ],
    })
    await db.employee.create({
      data: {
        id: empId,
        userId: empUserId,
        employeeCode: `S41-${suffix.slice(-5)}`,
        joinedAt: new Date('2024-01-01'),
        status: 'ACTIVE',
        baseSalary: 50000,
        firstName: 'RegisteredFirst',
        preferredName: 'குமார்',
      },
    })
  })

  afterAll(async () => {
    await db.employee.deleteMany({ where: { id: empId } })
    await db.user.deleteMany({ where: { id: { in: [ownerId, emailOnlyOwnerId, empUserId] } } })
  })

  it('resolves an independent SUPER_ADMIN with no Employee record without failing', async () => {
    currentSession = { user: { id: ownerId } }
    const auth = await getAuth()
    expect(auth).not.toBeNull()
    expect(auth!.role).toBe(ROLES.SUPER_ADMIN)
    expect(auth!.employeeId).toBeNull()
    expect(auth!.firstName).toBeNull()
    expect(auth!.preferredName).toBeNull()
    expect(auth!.name).toBe('independent owner')
    expect(auth!.email).toBe(`owner_${suffix}@sa041.test`)
    expect(resolveDisplayName(auth!)).toBe('Independent')
  })

  it('falls back to the formatted email prefix when account full name is empty', async () => {
    currentSession = { user: { id: emailOnlyOwnerId } }
    const auth = await getAuth()
    expect(auth).not.toBeNull()
    expect(auth!.employeeId).toBeNull()
    expect(resolveDisplayName(auth!)).toBe('Owner Two Sa041')
  })

  it('returns live preferred/first name fields while preserving official account name', async () => {
    currentSession = { user: { id: empUserId } }
    const auth = await getAuth()
    expect(auth).not.toBeNull()
    expect(auth!.name).toBe('Asha Official Full Name')
    expect(auth!.firstName).toBe('RegisteredFirst')
    expect(auth!.preferredName).toBe('குமார்')
    expect(resolveDisplayName(auth!)).toBe('குமார்')
  })
})
