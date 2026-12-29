import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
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
import { ROLES } from '@/lib/constants'
import { hashPassword } from '@/lib/password'
import { GET as employeesGET } from '@/app/api/employees/route'
import { GET as directoryGET } from '@/app/api/employees/directory/route'
import { GET as managersGET } from '@/app/api/employees/managers/route'
import { GET as exportGET } from '@/app/api/employees/export/route'
import { GET as quickProfileGET } from '@/app/api/employees/[id]/quick-profile/route'
import { GET as profileGET } from '@/app/api/employees/[id]/profile/route'
import { GET as employmentGET } from '@/app/api/employees/[id]/employment/route'

describe('OPT-03B.1D: Owner Exclusion & Shared Employee Isolation (unihr_test)', () => {
  const suffix = `opt3d_${Date.now().toString().slice(-6)}`
  const compAId = `${suffix}_ca`
  const compBId = `${suffix}_cb`
  const compCId = `${suffix}_cc`

  const indepOwnerId = `${suffix}_indep_sa`
  const legacyOwnerId = `${suffix}_leg_sa`
  const legacyOwnerEmpId = `${suffix}_leg_emp`

  const caAUserId = `${suffix}_caa_u`
  const caBUserId = `${suffix}_cab_u`
  const hrBUserId = `${suffix}_hrb_u`
  const caCUserId = `${suffix}_cac_u`
  const hrCUserId = `${suffix}_hrc_u`

  const mgrAUserId = `${suffix}_mgra_u`
  const mgrBUserId = `${suffix}_mgrb_u`
  const sharedUserId = `${suffix}_sh_u`
  const empBUserId = `${suffix}_eb_u`

  const mgrAEmpId = `${suffix}_mgra_e`
  const mgrBEmpId = `${suffix}_mgrb_e`
  const sharedEmpId = `${suffix}_sh_e`
  const empBEmpId = `${suffix}_eb_e`

  beforeAll(async () => {
    const rows = (await db.$queryRawUnsafe(
      'SELECT current_database() AS db, current_user AS usr'
    )) as Array<{ db: string; usr: string }>
    expect(rows[0].db).toBe('unihr_test')
    expect(rows[0].usr).toBe('unihr_tester')

    const hashed = hashPassword('Opt3dStrongPass!1')

    await db.company.createMany({
      data: [
        { id: compAId, name: `O3D Co A ${suffix}`, code: `O3DA_${suffix.slice(-4)}`, type: 'NORMAL', isActive: true },
        { id: compBId, name: `O3D Co B ${suffix}`, code: `O3DB_${suffix.slice(-4)}`, type: 'NORMAL', isActive: true },
        { id: compCId, name: `O3D Co C ${suffix}`, code: `O3DC_${suffix.slice(-4)}`, type: 'NORMAL', isActive: true },
      ],
    })

    await db.user.createMany({
      data: [
        { id: indepOwnerId, email: `indep_${suffix}@o3d.test`, name: `Indep Owner ${suffix}`, role: ROLES.SUPER_ADMIN, passwordHash: hashed, isActive: true },
        { id: legacyOwnerId, email: `leg_${suffix}@o3d.test`, name: `Legacy Owner ${suffix}`, role: ROLES.SUPER_ADMIN, passwordHash: hashed, isActive: true },
        { id: caAUserId, email: `caa_${suffix}@o3d.test`, name: `CA A ${suffix}`, role: ROLES.COMPANY_ADMIN, passwordHash: hashed, isActive: true },
        { id: caBUserId, email: `cab_${suffix}@o3d.test`, name: `CA B ${suffix}`, role: ROLES.COMPANY_ADMIN, passwordHash: hashed, isActive: true },
        { id: hrBUserId, email: `hrb_${suffix}@o3d.test`, name: `HR B ${suffix}`, role: ROLES.HR, passwordHash: hashed, isActive: true },
        { id: caCUserId, email: `cac_${suffix}@o3d.test`, name: `CA C ${suffix}`, role: ROLES.COMPANY_ADMIN, passwordHash: hashed, isActive: true },
        { id: hrCUserId, email: `hrc_${suffix}@o3d.test`, name: `HR C ${suffix}`, role: ROLES.HR, passwordHash: hashed, isActive: true },
        { id: mgrAUserId, email: `mgra_${suffix}@o3d.test`, name: `Mgr A ${suffix}`, role: ROLES.EMPLOYEE, passwordHash: hashed, isActive: true },
        { id: mgrBUserId, email: `mgrb_${suffix}@o3d.test`, name: `Mgr B ${suffix}`, role: ROLES.EMPLOYEE, passwordHash: hashed, isActive: true },
        { id: sharedUserId, email: `shared_${suffix}@o3d.test`, name: `Shared Staff ${suffix}`, phone: '+919876500001', role: ROLES.EMPLOYEE, passwordHash: hashed, isActive: true },
        { id: empBUserId, email: `empb_${suffix}@o3d.test`, name: `Emp B ${suffix}`, role: ROLES.EMPLOYEE, passwordHash: hashed, isActive: true },
      ],
    })

    // UserCompanyScope strictly governs administrative authority (independent of EmployeeCompanyAssignment)
    await db.userCompanyScope.createMany({
      data: [
        { userId: caAUserId, companyId: compAId },
        { userId: caBUserId, companyId: compBId },
        { userId: hrBUserId, companyId: compBId },
        { userId: caCUserId, companyId: compCId },
        { userId: hrCUserId, companyId: compCId },
      ],
    })

    await db.employee.createMany({
      data: [
        {
          id: legacyOwnerEmpId,
          userId: legacyOwnerId,
          employeeCode: `O3D-OWN-${suffix.slice(-4)}`,
          designation: 'Legacy Managing Director',
          status: 'ACTIVE',
          baseSalary: new Prisma.Decimal('250000.00'),
        },
        {
          id: mgrAEmpId,
          userId: mgrAUserId,
          employeeCode: `O3D-MA-${suffix.slice(-4)}`,
          designation: 'Manager Comp A',
          status: 'ACTIVE',
          baseSalary: new Prisma.Decimal('70000.00'),
        },
        {
          id: mgrBEmpId,
          userId: mgrBUserId,
          employeeCode: `O3D-MB-${suffix.slice(-4)}`,
          designation: 'Manager Comp B',
          status: 'ACTIVE',
          baseSalary: new Prisma.Decimal('72000.00'),
        },
        {
          id: empBEmpId,
          userId: empBUserId,
          employeeCode: `O3D-EB-${suffix.slice(-4)}`,
          designation: 'Peer Comp B',
          status: 'ACTIVE',
          baseSalary: new Prisma.Decimal('40000.00'),
        },
      ],
    })

    await db.employee.create({
      data: {
        id: sharedEmpId,
        userId: sharedUserId,
        employeeCode: `O3D-SH-${suffix.slice(-4)}`,
        designation: 'Comp A Primary Lead',
        status: 'ACTIVE',
        baseSalary: new Prisma.Decimal('87654.32'),
        managerId: mgrAEmpId,
        firstName: 'Shared',
        lastName: 'Staff',
        personalEmail: 'shared-personal@example.invalid',
      },
    })

    await db.employeeCompanyAssignment.createMany({
      data: [
        { employeeId: legacyOwnerEmpId, companyId: compAId, isPrimary: true, isActive: true },
        { employeeId: mgrAEmpId, companyId: compAId, isPrimary: true, isActive: true },
        { employeeId: mgrBEmpId, companyId: compBId, isPrimary: true, isActive: true },
        { employeeId: empBEmpId, companyId: compBId, isPrimary: true, isActive: true },
        // Shared employee: active in A (primary) & B (secondary), inactive in C
        {
          employeeId: sharedEmpId,
          companyId: compAId,
          isPrimary: true,
          isActive: true,
          designation: 'Comp A Primary Lead',
          managerId: mgrAEmpId,
        },
        {
          employeeId: sharedEmpId,
          companyId: compBId,
          isPrimary: false,
          isActive: true,
          designation: 'Comp B Specialist',
          managerId: mgrBEmpId,
        },
        {
          employeeId: sharedEmpId,
          companyId: compCId,
          isPrimary: false,
          isActive: false,
          designation: 'Comp C Inactive Title',
          managerId: null,
        },
      ],
    })
  })

  afterAll(async () => {
    await db.auditLog.deleteMany({
      where: {
        userId: {
          in: [
            indepOwnerId,
            legacyOwnerId,
            caAUserId,
            caBUserId,
            hrBUserId,
            caCUserId,
            hrCUserId,
            mgrAUserId,
            mgrBUserId,
            sharedUserId,
            empBUserId,
          ],
        },
      },
    })
    await db.employeeCompanyAssignment.deleteMany({
      where: { companyId: { in: [compAId, compBId, compCId] } },
    })
    await db.userCompanyScope.deleteMany({
      where: { companyId: { in: [compAId, compBId, compCId] } },
    })
    await db.employee.deleteMany({
      where: { id: { in: [sharedEmpId, empBEmpId, mgrBEmpId, mgrAEmpId, legacyOwnerEmpId] } },
    })
    await db.user.deleteMany({
      where: {
        id: {
          in: [
            indepOwnerId,
            legacyOwnerId,
            caAUserId,
            caBUserId,
            hrBUserId,
            caCUserId,
            hrCUserId,
            mgrAUserId,
            mgrBUserId,
            sharedUserId,
            empBUserId,
          ],
        },
      },
    })
    await db.company.deleteMany({ where: { id: { in: [compAId, compBId, compCId] } } })
    await db.$disconnect()
  })

  it('1. excludes SUPER_ADMIN legacy employee from GET /api/employees, directory, managers, export, searches, and counts without detaching DB record', async () => {
    for (const actorId of [indepOwnerId, caAUserId]) {
      currentSession = { user: { id: actorId } }

      const listRes = await employeesGET(
        new Request(`http://localhost/api/employees?q=O3D-&status=ALL&companyId=${compAId}`)
      )
      expect(listRes.status).toBe(200)
      const listJson = (await listRes.json()) as {
        total: number
        data: Array<{ id: string }>
      }
      const listIds = listJson.data.map((r) => r.id)
      expect(listIds).not.toContain(legacyOwnerEmpId)
      expect(listIds).toContain(mgrAEmpId)
      expect(listIds).toContain(sharedEmpId)
      expect(listJson.total).toBe(2)

      const searchOwnerRes = await employeesGET(
        new Request(`http://localhost/api/employees?q=O3D-OWN-${suffix.slice(-4)}&status=ALL`)
      )
      expect(searchOwnerRes.status).toBe(200)
      const searchOwnerJson = (await searchOwnerRes.json()) as { total: number; data: unknown[] }
      expect(searchOwnerJson.total).toBe(0)
      expect(searchOwnerJson.data).toEqual([])

      const dirRes = await directoryGET(
        new Request(`http://localhost/api/employees/directory?companyId=${compAId}&status=ALL`)
      )
      expect(dirRes.status).toBe(200)
      const dirJson = (await dirRes.json()) as {
        data: { total: number; rows: Array<{ id: string }> }
      }
      expect(dirJson.data.rows.map((r) => r.id)).not.toContain(legacyOwnerEmpId)
      expect(dirJson.data.total).toBe(2)

      const mgrRes = await managersGET(
        new Request(`http://localhost/api/employees/managers?companyId=${compAId}`)
      )
      expect(mgrRes.status).toBe(200)
      const mgrJson = (await mgrRes.json()) as { data: Array<{ id: string }> }
      expect(mgrJson.data.map((m) => m.id)).not.toContain(legacyOwnerEmpId)
    }

    currentSession = { user: { id: indepOwnerId } }
    const expRes = await exportGET(
      new Request(`http://localhost/api/employees/export?companyId=${compAId}&status=ALL`)
    )
    expect(expRes.status).toBe(200)
    expect(expRes.headers.get('X-Export-Record-Count')).toBe('2')

    // Legacy Employee + Assignment records remain preserved in DB (never deleted or detached)
    const legacyRow = await db.employee.findUnique({
      where: { id: legacyOwnerEmpId },
      include: { assignments: true },
    })
    expect(legacyRow).not.toBeNull()
    expect(legacyRow?.userId).toBe(legacyOwnerId)
    expect(legacyRow?.assignments.some((a) => a.companyId === compAId && a.isActive)).toBe(true)
  })

  it('2. scopes shared employee assignments, designations, managers, and salary visibility for Company Admin B and HR B', async () => {
    // Company Admin B (scoped only to compB): sees Comp B assignment/designation/manager + authorized salary
    currentSession = { user: { id: caBUserId } }
    const caEmpRes = await employeesGET(
      new Request(`http://localhost/api/employees?q=O3D-SH-${suffix.slice(-4)}`)
    )
    expect(caEmpRes.status).toBe(200)
    const caEmpJson = (await caEmpRes.json()) as {
      data: Array<{
        id: string
        designation: string
        managerId: string | null
        baseSalary?: number
        baseSalaryFormatted?: string
        assignments: Array<{ companyId: string; designation: string | null }>
      }>
    }
    expect(caEmpJson.data).toHaveLength(1)
    const caRow = caEmpJson.data[0]
    expect(caRow.assignments.map((a) => a.companyId)).toEqual([compBId])
    expect(caRow.designation).toBe('Comp B Specialist')
    expect(caRow.managerId).toBe(mgrBEmpId)
    expect(caRow.baseSalary).toBe(87654.32)
    expect(caRow.baseSalaryFormatted).toBe('87654.32')
    const caSerialized = JSON.stringify(caRow)
    expect(caSerialized).not.toContain('Comp A Primary Lead')
    expect(caSerialized).not.toContain('Comp C Inactive Title')
    expect(caSerialized).not.toContain(mgrAEmpId)

    const caDirRes = await directoryGET(
      new Request(`http://localhost/api/employees/directory?search=O3D-SH-${suffix.slice(-4)}`)
    )
    expect(caDirRes.status).toBe(200)
    const caDirJson = (await caDirRes.json()) as {
      data: {
        rows: Array<{
          id: string
          designation: string
          managerId: string | null
          managerName: string
          assignments: Array<{ companyId: string }>
        }>
      }
    }
    expect(caDirJson.data.rows).toHaveLength(1)
    expect(caDirJson.data.rows[0].designation).toBe('Comp B Specialist')
    expect(caDirJson.data.rows[0].managerId).toBe(mgrBEmpId)
    expect(caDirJson.data.rows[0].assignments.map((a) => a.companyId)).toEqual([compBId])
    expect(JSON.stringify(caDirJson)).not.toContain('87654')

    const caQpRes = await quickProfileGET(
      new Request(`http://localhost/api/employees/${sharedEmpId}/quick-profile`),
      { params: Promise.resolve({ id: sharedEmpId }) }
    )
    expect(caQpRes.status).toBe(200)
    const caQpJson = (await caQpRes.json()) as {
      data: { designation: string; manager: { employeeCode: string } | null; assignments: Array<{ companyId: string }> }
    }
    expect(caQpJson.data.designation).toBe('Comp B Specialist')
    expect(caQpJson.data.assignments.map((a) => a.companyId)).toEqual([compBId])
    expect(caQpJson.data.manager).toBeNull() // global emp.manager is mgrA (compA), hidden from compB-only admin

    // HR B (scoped only to compB): sees Comp B details ONLY, and NEVER baseSalary or baseSalaryFormatted
    currentSession = { user: { id: hrBUserId } }
    const hrEmpRes = await employeesGET(
      new Request(`http://localhost/api/employees?q=O3D-SH-${suffix.slice(-4)}`)
    )
    expect(hrEmpRes.status).toBe(200)
    const hrEmpText = await hrEmpRes.text()
    expect(hrEmpText).toContain('Comp B Specialist')
    expect(hrEmpText).not.toContain('baseSalary')
    expect(hrEmpText).not.toContain('baseSalaryFormatted')
    expect(hrEmpText).not.toContain('87654')
    expect(hrEmpText).not.toContain('Comp A Primary Lead')
    expect(hrEmpText).not.toContain(mgrAEmpId)

    const hrProfileRes = await profileGET(
      new Request(`http://localhost/api/employees/${sharedEmpId}/profile`),
      { params: Promise.resolve({ id: sharedEmpId }) }
    )
    expect(hrProfileRes.status).toBe(200)
    const hrProfileText = await hrProfileRes.text()
    expect(hrProfileText).toContain('Comp B Specialist')
    expect(hrProfileText).not.toContain('Comp A Primary Lead')
    expect(hrProfileText).not.toContain('baseSalary')
    expect(hrProfileText).not.toContain('87654')

    const hrEmploymentRes = await employmentGET(
      new Request(`http://localhost/api/employees/${sharedEmpId}/employment`),
      { params: Promise.resolve({ id: sharedEmpId }) }
    )
    expect(hrEmploymentRes.status).toBe(200)
    const hrEmploymentJson = (await hrEmploymentRes.json()) as {
      data: { assignments: Array<{ companyId: string }> }
    }
    expect(hrEmploymentJson.data.assignments.map((a) => a.companyId)).toEqual([compBId])
  })

  it('3. enforces inactive assignments confer no access, prevents duplicates for SUPER_ADMIN, and preserves employee self-service', async () => {
    // Inactive assignment in compC grants ZERO operational access to CA C and HR C
    for (const userId of [caCUserId, hrCUserId]) {
      currentSession = { user: { id: userId } }
      const listRes = await employeesGET(
        new Request(`http://localhost/api/employees?q=O3D-SH-${suffix.slice(-4)}`)
      )
      expect(listRes.status).toBe(200)
      const listJson = (await listRes.json()) as { total: number; data: unknown[] }
      expect(listJson.total).toBe(0)
      expect(listJson.data).toEqual([])

      const dirRes = await directoryGET(
        new Request(`http://localhost/api/employees/directory?search=O3D-SH-${suffix.slice(-4)}`)
      )
      expect(dirRes.status).toBe(200)
      const dirJson = (await dirRes.json()) as { data: { total: number; rows: unknown[] } }
      expect(dirJson.data.total).toBe(0)
      expect(dirJson.data.rows).toEqual([])

      expect(
        (
          await quickProfileGET(
            new Request(`http://localhost/api/employees/${sharedEmpId}/quick-profile`),
            { params: Promise.resolve({ id: sharedEmpId }) }
          )
        ).status
      ).toBe(403)
      expect(
        (
          await profileGET(
            new Request(`http://localhost/api/employees/${sharedEmpId}/profile`),
            { params: Promise.resolve({ id: sharedEmpId }) }
          )
        ).status
      ).toBe(403)
      expect(
        (
          await employmentGET(
            new Request(`http://localhost/api/employees/${sharedEmpId}/employment`),
            { params: Promise.resolve({ id: sharedEmpId }) }
          )
        ).status
      ).toBe(403)
    }

    // EmployeeCompanyAssignment in compB does NOT confer administrative authority over compB
    currentSession = { user: { id: empBUserId } }
    const empListRes = await employeesGET(new Request('http://localhost/api/employees'))
    expect(empListRes.status).toBe(200)
    expect((await empListRes.json()).data).toEqual([])
    expect(
      (await directoryGET(new Request('http://localhost/api/employees/directory'))).status
    ).toBe(403)
    expect(
      (
        await employmentGET(
          new Request(`http://localhost/api/employees/${sharedEmpId}/employment`),
          { params: Promise.resolve({ id: sharedEmpId }) }
        )
      ).status
    ).toBe(403)

    // SUPER_ADMIN sees shared employee only once in directory & list with all active assignments + salary
    currentSession = { user: { id: indepOwnerId } }
    const saDirRes = await directoryGET(
      new Request(`http://localhost/api/employees/directory?search=O3D-SH-${suffix.slice(-4)}`)
    )
    expect(saDirRes.status).toBe(200)
    const saDirJson = (await saDirRes.json()) as {
      data: { total: number; rows: Array<{ id: string; assignments: Array<{ companyId: string }> }> }
    }
    expect(saDirJson.data.total).toBe(1)
    expect(saDirJson.data.rows).toHaveLength(1)
    expect(saDirJson.data.rows[0].assignments.map((a) => a.companyId).sort()).toEqual(
      [compAId, compBId].sort()
    )

    const saEmpRes = await employeesGET(
      new Request(`http://localhost/api/employees?q=O3D-SH-${suffix.slice(-4)}`)
    )
    expect(saEmpRes.status).toBe(200)
    const saEmpJson = (await saEmpRes.json()) as {
      total: number
      data: Array<{ id: string; baseSalary?: number; baseSalaryFormatted?: string }>
    }
    expect(saEmpJson.total).toBe(1)
    expect(saEmpJson.data).toHaveLength(1)
    expect(saEmpJson.data[0].baseSalary).toBe(87654.32)
    expect(saEmpJson.data[0].baseSalaryFormatted).toBe('87654.32')

    // Shared employee self-service remains intact (own profile + own employment, never admin list or baseSalary)
    currentSession = { user: { id: sharedUserId } }
    const selfProfileRes = await profileGET(
      new Request(`http://localhost/api/employees/${sharedEmpId}/profile`),
      { params: Promise.resolve({ id: sharedEmpId }) }
    )
    expect(selfProfileRes.status).toBe(200)
    const selfProfileText = await selfProfileRes.text()
    expect(selfProfileText).toContain('shared-personal@example.invalid')
    expect(selfProfileText).not.toContain('baseSalary')
    expect(selfProfileText).not.toContain('87654')

    const selfEmploymentRes = await employmentGET(
      new Request(`http://localhost/api/employees/${sharedEmpId}/employment`),
      { params: Promise.resolve({ id: sharedEmpId }) }
    )
    expect(selfEmploymentRes.status).toBe(200)
    const selfEmploymentJson = (await selfEmploymentRes.json()) as {
      data: { assignments: Array<{ companyId: string; isActive: boolean }> }
    }
    expect(
      selfEmploymentJson.data.assignments
        .filter((a) => a.isActive)
        .map((a) => a.companyId)
        .sort()
    ).toEqual([compAId, compBId].sort())
  })
})
