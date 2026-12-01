import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest'

const testUrl = process.env.TEST_DATABASE_URL?.trim()
if (!testUrl) {
  throw new Error('TEST_DATABASE_URL environment variable is required for integration tests')
}
process.env.DATABASE_URL = testUrl

let currentAuthUser = { id: '', role: 'HR', employeeId: null as string | null }
vi.mock('next-auth', () => ({
  getServerSession: vi.fn(async () => ({ user: currentAuthUser })),
}))

import { db } from '@/lib/db'
import { POST as bulkAssignPOST } from '@/app/api/shift-assignments/route'

describe('Shift Assignment Tenant Isolation & History Integration Tests (unihr_test)', () => {
  const suffix = Date.now().toString().slice(-6)
  const compAId = `sa_comp_a_${suffix}`
  const compBId = `sa_comp_b_${suffix}`
  const hrAUserId = `sa_hr_a_${suffix}`
  const empAUserId = `sa_emp_a_u_${suffix}`
  const empBUserId = `sa_emp_b_u_${suffix}`
  const empAId = `sa_emp_a_${suffix}`
  const empBId = `sa_emp_b_${suffix}`
  const shiftA1Id = `sa_shift_a1_${suffix}`
  const shiftA2Id = `sa_shift_a2_${suffix}`
  const oldAssignId = `sa_assign_old_${suffix}`
  const createdAssignmentIds: string[] = [oldAssignId]

  beforeAll(async () => {
    const rows = (await db.$queryRawUnsafe(
      'SELECT current_database() AS db, current_user AS usr'
    )) as Array<{ db: string; usr: string }>
    expect(rows[0].db).toBe('unihr_test')
    expect(rows[0].usr).toBe('unihr_tester')

    await db.company.createMany({
      data: [
        { id: compAId, name: `Shift Co A ${suffix}`, code: `SCA_${suffix}`, type: 'NORMAL', isActive: true },
        { id: compBId, name: `Shift Co B ${suffix}`, code: `SCB_${suffix}`, type: 'NORMAL', isActive: true },
      ],
    })

    await db.user.createMany({
      data: [
        { id: hrAUserId, email: `hr_a_${suffix}@sa.test`, name: 'HR A', role: 'HR', passwordHash: 'x', isActive: true },
        { id: empAUserId, email: `emp_a_${suffix}@sa.test`, name: 'Emp A', role: 'EMPLOYEE', passwordHash: 'x', isActive: true },
        { id: empBUserId, email: `emp_b_${suffix}@sa.test`, name: 'Emp B', role: 'EMPLOYEE', passwordHash: 'x', isActive: true },
      ],
    })

    await db.userCompanyScope.create({
      data: { userId: hrAUserId, companyId: compAId },
    })

    await db.employee.createMany({
      data: [
        {
          id: empAId,
          userId: empAUserId,
          employeeCode: `SA-EA-${suffix}`,
          designation: 'Staff',
          joinedAt: new Date('2025-01-01T00:00:00.000Z'),
          status: 'ACTIVE',
        },
        {
          id: empBId,
          userId: empBUserId,
          employeeCode: `SA-EB-${suffix}`,
          designation: 'Staff',
          joinedAt: new Date('2025-01-01T00:00:00.000Z'),
          status: 'ACTIVE',
        },
      ],
    })

    await db.employeeCompanyAssignment.createMany({
      data: [
        { employeeId: empAId, companyId: compAId, isPrimary: true },
        { employeeId: empBId, companyId: compBId, isPrimary: true },
      ],
    })

    await db.shift.createMany({
      data: [
        {
          id: shiftA1Id,
          companyId: compAId,
          name: `Morning ${suffix}`,
          startTime: '09:00',
          endTime: '18:00',
          isDefault: true,
        },
        {
          id: shiftA2Id,
          companyId: compAId,
          name: `Evening ${suffix}`,
          startTime: '14:00',
          endTime: '23:00',
          isDefault: false,
        },
      ],
    })

    await db.employeeShiftAssignment.create({
      data: {
        id: oldAssignId,
        employeeId: empAId,
        shiftId: shiftA1Id,
        effectiveFrom: new Date('2026-01-01T00:00:00.000Z'),
        effectiveTo: null,
      },
    })
  })

  afterAll(async () => {
    const allEmpAAssignments = await db.employeeShiftAssignment.findMany({
      where: { employeeId: { in: [empAId, empBId] } },
      select: { id: true },
    })
    const idsToDelete = Array.from(new Set([...createdAssignmentIds, ...allEmpAAssignments.map((a) => a.id)]))

    await db.auditLog.deleteMany({
      where: { userId: hrAUserId, entity: 'EmployeeShiftAssignment' },
    })
    if (idsToDelete.length > 0) {
      await db.employeeShiftAssignment.deleteMany({
        where: { id: { in: idsToDelete } },
      })
    }
    await db.shift.deleteMany({ where: { id: { in: [shiftA1Id, shiftA2Id] } } })
    await db.employeeCompanyAssignment.deleteMany({ where: { employeeId: { in: [empAId, empBId] } } })
    await db.employee.deleteMany({ where: { id: { in: [empAId, empBId] } } })
    await db.userCompanyScope.deleteMany({ where: { userId: hrAUserId } })
    await db.user.deleteMany({ where: { id: { in: [hrAUserId, empAUserId, empBUserId] } } })
    await db.company.deleteMany({ where: { id: { in: [compAId, compBId] } } })
  })

  it('HR of company A cannot assign a company B employee to a company A shift', async () => {
    currentAuthUser = { id: hrAUserId, role: 'HR', employeeId: null }

    const res = await bulkAssignPOST(
      new Request('http://localhost/api/shift-assignments', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          shiftId: shiftA2Id,
          employeeIds: [empBId],
          effectiveFrom: '2026-05-01',
        }),
      })
    )

    expect(res.status).toBe(403)
    const countB = await db.employeeShiftAssignment.count({ where: { employeeId: empBId } })
    expect(countB).toBe(0)
  })

  it('preserves assignment history by setting effectiveTo on the old row', async () => {
    currentAuthUser = { id: hrAUserId, role: 'HR', employeeId: null }

    const res = await bulkAssignPOST(
      new Request('http://localhost/api/shift-assignments', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          shiftId: shiftA2Id,
          employeeIds: [empAId],
          effectiveFrom: '2026-05-01',
          replaceOpenAssignment: true,
        }),
      })
    )
    const json = await res.json()

    expect(res.status).toBe(200)
    expect(json.data.assigned).toBe(1)

    const rows = await db.employeeShiftAssignment.findMany({
      where: { employeeId: empAId },
      orderBy: { effectiveFrom: 'asc' },
    })
    expect(rows).toHaveLength(2)
    expect(rows[0].id).toBe(oldAssignId)
    expect(rows[0].effectiveTo?.toISOString()).toBe('2026-04-30T00:00:00.000Z')
    expect(rows[1].shiftId).toBe(shiftA2Id)
    expect(rows[1].effectiveTo).toBeNull()
  })
})
