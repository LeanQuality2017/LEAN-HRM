import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { inflateRawSync } from 'node:zlib'
import { PrismaClient } from '@prisma/client'

const authState = vi.hoisted(() => ({
  current: {
    userId: '',
    role: 'SUPER_ADMIN',
    employeeId: null as string | null,
    email: 'admin@unihr.test',
    name: 'Test Admin',
  },
}))

vi.mock('@/lib/api-auth', async () => {
  const actual = await vi.importActual<typeof import('@/lib/api-auth')>('@/lib/api-auth')
  return {
    ...actual,
    requireAuth: async (allowedRoles?: string[]) => {
      if (allowedRoles && !allowedRoles.includes(authState.current.role)) {
        throw new actual.ApiError(403, 'Forbidden')
      }
      return authState.current
    },
  }
})

import { GET as getDirectory } from '@/app/api/employees/directory/route'
import { GET as getManagers } from '@/app/api/employees/managers/route'
import { GET as getExport } from '@/app/api/employees/export/route'
import { GET as getLegacyEmployees } from '@/app/api/employees/route'

const dbUrl = process.env.TEST_DATABASE_URL?.trim() || ''
const hasIsolatedTestDb =
  dbUrl.includes('127.0.0.1:5433/unihr_test') || dbUrl.includes('localhost:5433/unihr_test')

function extractSheetXmlFromXlsx(buf: Buffer): string {
  let offset = 0
  while (offset + 30 <= buf.length) {
    if (buf.readUInt32LE(offset) !== 0x04034b50) break
    const compressedSize = buf.readUInt32LE(offset + 18)
    const nameLen = buf.readUInt16LE(offset + 26)
    const extraLen = buf.readUInt16LE(offset + 28)
    const name = buf.subarray(offset + 30, offset + 30 + nameLen).toString('utf8')
    const dataStart = offset + 30 + nameLen + extraLen
    const compressed = buf.subarray(dataStart, dataStart + compressedSize)
    if (name.endsWith('xl/worksheets/sheet1.xml')) {
      return inflateRawSync(compressed).toString('utf8')
    }
    offset = dataStart + compressedSize
  }
  throw new Error('sheet1.xml missing in XLSX')
}

describe.skipIf(!hasIsolatedTestDb)('E08 employee directory & server pagination integration (unihr_test)', () => {
  const prisma = new PrismaClient({ datasources: { db: { url: dbUrl } } })
  const suffix = `e08_${Date.now().toString().slice(-6)}`
  const createdUserIds: string[] = []
  const createdEmployeeIds: string[] = []
  const createdDeptIds: string[] = []
  const createdDesigIds: string[] = []
  const createdLocIds: string[] = []
  const createdCompanyIds: string[] = []

  let companyAId = ''
  let companyBId = ''
  let saUserId = ''
  let caAUserId = ''
  let hrAUserId = ''
  let empUserId = ''

  let deptAId = ''
  let deptBId = ''
  let desigAId = ''
  let locAId = ''
  let mgrAEmpId = ''
  let sharedEmpId = ''
  let inactiveEmpId = ''
  let inactiveAssignEmpId = ''
  let completeEmpId = ''

  beforeAll(async () => {
    const companyA = await prisma.company.create({
      data: {
        name: `E08 Test Co A ${suffix}`,
        code: `E08A_${suffix}`.slice(0, 20),
        type: 'NORMAL',
        isActive: true,
      },
    })
    const companyB = await prisma.company.create({
      data: {
        name: `E08 Test Co B ${suffix}`,
        code: `E08B_${suffix}`.slice(0, 20),
        type: 'NORMAL',
        isActive: true,
      },
    })
    companyAId = companyA.id
    companyBId = companyB.id
    createdCompanyIds.push(companyA.id, companyB.id)

    const sa = await prisma.user.create({
      data: {
        email: `sa_${suffix}@test.local`,
        name: 'SA E08',
        passwordHash: 'unused',
        role: 'SUPER_ADMIN',
        isActive: true,
      },
    })
    saUserId = sa.id
    createdUserIds.push(sa.id)

    const caA = await prisma.user.create({
      data: {
        email: `caA_${suffix}@test.local`,
        name: 'CA A E08',
        passwordHash: 'unused',
        role: 'COMPANY_ADMIN',
        isActive: true,
        companyScopes: { create: [{ companyId: companyAId }] },
      },
    })
    caAUserId = caA.id
    createdUserIds.push(caA.id)

    const hrA = await prisma.user.create({
      data: {
        email: `hrA_${suffix}@test.local`,
        name: 'HR A E08',
        passwordHash: 'unused',
        role: 'HR',
        isActive: true,
        companyScopes: { create: [{ companyId: companyAId }] },
      },
    })
    hrAUserId = hrA.id
    createdUserIds.push(hrA.id)

    const deptA = await prisma.department.create({
      data: {
        companyId: companyAId,
        name: `Eng ${suffix}`,
        normalizedName: `eng ${suffix}`,
      },
    })
    deptAId = deptA.id
    createdDeptIds.push(deptA.id)

    const deptB = await prisma.department.create({
      data: {
        companyId: companyBId,
        name: `Ops ${suffix}`,
        normalizedName: `ops ${suffix}`,
      },
    })
    deptBId = deptB.id
    createdDeptIds.push(deptB.id)

    const desigA = await prisma.designation.create({
      data: {
        companyId: companyAId,
        name: `Architect ${suffix}`,
        normalizedName: `architect ${suffix}`,
      },
    })
    desigAId = desigA.id
    createdDesigIds.push(desigA.id)

    const locA = await prisma.officeLocation.create({
      data: {
        companyId: companyAId,
        name: `Campus ${suffix}`,
        normalizedName: `campus ${suffix}`,
        city: 'Pune',
        state: 'Maharashtra',
        country: 'India',
      },
    })
    locAId = locA.id
    createdLocIds.push(locA.id)

    // Create Manager A (on a later alphabetical code so it won't be on page 1 of pageSize=10)
    const mgrUser = await prisma.user.create({
      data: {
        email: `z_mgr_${suffix}@test.local`,
        name: `Zeta Manager ${suffix}`,
        phone: '+919000000099',
        passwordHash: 'hashed',
        role: 'EMPLOYEE',
        isActive: true,
      },
    })
    createdUserIds.push(mgrUser.id)
    const mgrEmp = await prisma.employee.create({
      data: {
        userId: mgrUser.id,
        employeeCode: `Z99-${suffix}`,
        designation: 'Engineering Director',
        status: 'ACTIVE',
        joinedAt: new Date('2025-01-10T00:00:00Z'),
        assignments: {
          create: {
            companyId: companyAId,
            isPrimary: true,
            isActive: true,
            departmentId: deptAId,
            designationId: desigAId,
            designation: desigA.name,
            employmentType: 'PERMANENT',
            workMode: 'WORK_FROM_OFFICE',
            locationId: locAId,
          },
        },
      },
    })
    mgrAEmpId = mgrEmp.id
    createdEmployeeIds.push(mgrEmp.id)

    // Create 26 Company A active employees for multi-page testing (total >= 27 active in Company A)
    for (let i = 1; i <= 26; i++) {
      const idx = String(i).padStart(2, '0')
      const isCompleteRow = i === 1
      const isDisabledLogin = i === 2
      const u = await prisma.user.create({
        data: {
          email: `emp${idx}_${suffix}@test.local`,
          name: i === 1 ? `Alpha Complete ${suffix}` : `Dir Staff ${idx} ${suffix}`,
          phone: `+9198000000${idx}`,
          passwordHash: isDisabledLogin ? 'hashed' : isCompleteRow ? 'hashed' : '',
          role: 'EMPLOYEE',
          isActive: isCompleteRow,
        },
      })
      createdUserIds.push(u.id)
      if (i === 1) empUserId = u.id

      const emp = await prisma.employee.create({
        data: {
          userId: u.id,
          employeeCode: `E${idx}-${suffix}`,
          designation: i === 1 ? desigA.name : 'Associate',
          baseSalary: 777777,
          status: 'ACTIVE',
          probationStatus: i === 1 ? 'CONFIRMED' : 'ON_PROBATION',
          joinedAt: new Date(i === 1 ? '2026-06-15T00:00:00Z' : '2026-01-15T00:00:00Z'),
          managerId: mgrAEmpId,
          ...(isCompleteRow
            ? {
                firstName: 'Alpha',
                lastName: 'Complete',
                dateOfBirth: new Date('1996-05-05T00:00:00Z'),
                gender: 'FEMALE',
                permanentAddress: {
                  line1: '101 Main St',
                  city: 'Pune',
                  district: 'Pune',
                  state: 'MH',
                  postalCode: '411001',
                  country: 'India',
                },
                sameAsPermanent: true,
                emergencyContacts: [
                  { name: 'Guardian', relationship: 'Parent', mobile: '+919800000000' },
                ],
              }
            : {}),
          assignments: {
            create: {
              companyId: companyAId,
              isPrimary: true,
              isActive: true,
              departmentId: i <= 5 ? deptAId : null,
              designationId: i === 1 ? desigAId : null,
              designation: i === 1 ? desigA.name : 'Associate',
              managerId: mgrAEmpId,
              employmentType: i === 1 ? 'CONTRACT' : 'PERMANENT',
              workMode: i === 1 ? 'HYBRID' : 'WORK_FROM_OFFICE',
              locationId: i === 1 ? locAId : null,
            },
          },
        },
      })
      createdEmployeeIds.push(emp.id)
      if (isCompleteRow) completeEmpId = emp.id
    }

    // Shared employee active in BOTH Company A (deptA) and Company B (deptB)
    const sharedUser = await prisma.user.create({
      data: {
        email: `shared_${suffix}@test.local`,
        name: `Shared Staff ${suffix}`,
        phone: '+919811111111',
        passwordHash: 'hashed',
        role: 'EMPLOYEE',
        isActive: true,
      },
    })
    createdUserIds.push(sharedUser.id)
    const sharedEmp = await prisma.employee.create({
      data: {
        userId: sharedUser.id,
        employeeCode: `SH-${suffix}`,
        designation: 'Shared Specialist',
        baseSalary: 999999,
        status: 'ACTIVE',
        joinedAt: new Date('2026-03-01T00:00:00Z'),
        assignments: {
          create: [
            {
              companyId: companyAId,
              isPrimary: true,
              isActive: true,
              departmentId: deptAId,
              employmentType: 'PERMANENT',
              workMode: 'WORK_FROM_OFFICE',
            },
            {
              companyId: companyBId,
              isPrimary: false,
              isActive: true,
              departmentId: deptBId,
              employmentType: 'CONSULTANT',
              workMode: 'WORK_FROM_HOME',
            },
          ],
        },
      },
    })
    sharedEmpId = sharedEmp.id
    createdEmployeeIds.push(sharedEmp.id)

    // Inactive employee in Company A (excluded by default ACTIVE filter)
    const inactUser = await prisma.user.create({
      data: {
        email: `inact_${suffix}@test.local`,
        name: `Inactive Staff ${suffix}`,
        passwordHash: '',
        role: 'EMPLOYEE',
        isActive: false,
      },
    })
    createdUserIds.push(inactUser.id)
    const inactEmp = await prisma.employee.create({
      data: {
        userId: inactUser.id,
        employeeCode: `IN-${suffix}`,
        designation: 'Former Analyst',
        status: 'INACTIVE',
        exitDate: new Date('2026-08-01T00:00:00Z'),
        assignments: {
          create: { companyId: companyAId, isPrimary: true, isActive: false },
        },
      },
    })
    inactiveEmpId = inactEmp.id
    createdEmployeeIds.push(inactEmp.id)

    // Active employee whose ONLY Company B assignment is INACTIVE (must be excluded for Company B)
    const inactAssignUser = await prisma.user.create({
      data: {
        email: `inact_assign_${suffix}@test.local`,
        name: `Exited B Staff ${suffix}`,
        passwordHash: '',
        role: 'EMPLOYEE',
        isActive: false,
      },
    })
    createdUserIds.push(inactAssignUser.id)
    const inactAssignEmp = await prisma.employee.create({
      data: {
        userId: inactAssignUser.id,
        employeeCode: `IB-${suffix}`,
        designation: 'Exited B Role',
        status: 'ACTIVE',
        assignments: {
          create: { companyId: companyBId, isPrimary: true, isActive: false },
        },
      },
    })
    inactiveAssignEmpId = inactAssignEmp.id
    createdEmployeeIds.push(inactAssignEmp.id)
  })

  afterAll(async () => {
    await prisma.auditLog.deleteMany({
      where: { userId: { in: createdUserIds } },
    })
    await prisma.employeeCompanyAssignment.deleteMany({
      where: { employeeId: { in: createdEmployeeIds } },
    })
    await prisma.employee.deleteMany({ where: { id: { in: createdEmployeeIds } } })
    await prisma.userCompanyScope.deleteMany({ where: { userId: { in: createdUserIds } } })
    await prisma.user.deleteMany({ where: { id: { in: createdUserIds } } })
    await prisma.department.deleteMany({
      where: { OR: [{ id: { in: createdDeptIds } }, { companyId: { in: createdCompanyIds } }] },
    })
    await prisma.designation.deleteMany({
      where: { OR: [{ id: { in: createdDesigIds } }, { companyId: { in: createdCompanyIds } }] },
    })
    await prisma.officeLocation.deleteMany({
      where: { OR: [{ id: { in: createdLocIds } }, { companyId: { in: createdCompanyIds } }] },
    })
    await prisma.company.deleteMany({ where: { id: { in: createdCompanyIds } } })
    await prisma.$disconnect()
  })

  it('defaults to ACTIVE only, pageSize=25, accurate scoped total, and paginates across 10/25/50/100', async () => {
    authState.current = {
      userId: caAUserId,
      role: 'COMPANY_ADMIN',
      employeeId: null,
      email: 'ca@test.local',
      name: 'CA A',
    }

    const res25 = await getDirectory(
      new Request(`http://localhost/api/employees/directory?search=${suffix}`)
    )
    expect(res25.status).toBe(200)
    const json25 = (await res25.json()) as {
      data: {
        rows: Array<{ id: string; employeeCode: string }>
        total: number
        page: number
        pageSize: number
        totalPages: number
      }
    }
    // 26 + 1 manager + 1 shared = 28 active employees in Company A (excludes inactiveEmpId)
    expect(json25.data.total).toBe(28)
    expect(json25.data.page).toBe(1)
    expect(json25.data.pageSize).toBe(25)
    expect(json25.data.totalPages).toBe(2)
    expect(json25.data.rows).toHaveLength(25)
    expect(json25.data.rows.some((r) => r.id === inactiveEmpId)).toBe(false)

    // Page 2 with pageSize 25 returns remaining 3
    const resP2 = await getDirectory(
      new Request(`http://localhost/api/employees/directory?search=${suffix}&page=2&pageSize=25`)
    )
    const jsonP2 = (await resP2.json()) as { data: { rows: Array<{ id: string }>; page: number } }
    expect(jsonP2.data.page).toBe(2)
    expect(jsonP2.data.rows).toHaveLength(3)

    // Out-of-range page clamps to last page
    const resOverflow = await getDirectory(
      new Request(`http://localhost/api/employees/directory?search=${suffix}&page=99&pageSize=10`)
    )
    const jsonOverflow = (await resOverflow.json()) as {
      data: { rows: Array<{ id: string }>; page: number; totalPages: number }
    }
    expect(jsonOverflow.data.totalPages).toBe(3)
    expect(jsonOverflow.data.page).toBe(3)
    expect(jsonOverflow.data.rows).toHaveLength(8)

    // Invalid pageSize -> 400
    const badSize = await getDirectory(
      new Request('http://localhost/api/employees/directory?pageSize=17')
    )
    expect(badSize.status).toBe(400)
  })

  it('deduplicates shared employees and applies company-specific filters to the same assignment', async () => {
    authState.current = {
      userId: saUserId,
      role: 'SUPER_ADMIN',
      employeeId: null,
      email: 'sa@test.local',
      name: 'SA',
    }

    // Shared employee appears ONCE under global search
    const sharedRes = await getDirectory(
      new Request(`http://localhost/api/employees/directory?search=SH-${suffix}`)
    )
    const sharedJson = (await sharedRes.json()) as { data: { rows: Array<{ id: string }>; total: number } }
    expect(sharedJson.data.total).toBe(1)
    expect(sharedJson.data.rows.map((r) => r.id)).toEqual([sharedEmpId])

    // Cross-company mismatch on same assignment: Company A + Dept B must NOT match shared employee!
    const crossMatchRes = await getDirectory(
      new Request(
        `http://localhost/api/employees/directory?search=${suffix}&companyId=${companyAId}&departmentId=${deptBId}`
      )
    )
    const crossMatchJson = (await crossMatchRes.json()) as { data: { total: number } }
    expect(crossMatchJson.data.total).toBe(0)

    // Matching Company B + Dept B + WORK_FROM_HOME matches shared employee
    const sameAssignRes = await getDirectory(
      new Request(
        `http://localhost/api/employees/directory?search=${suffix}&companyId=${companyBId}&departmentId=${deptBId}&workMode=WORK_FROM_HOME`
      )
    )
    const sameAssignJson = (await sameAssignRes.json()) as {
      data: { rows: Array<{ id: string }>; total: number }
    }
    expect(sameAssignJson.data.total).toBe(1)
    expect(sameAssignJson.data.rows[0]?.id).toBe(sharedEmpId)

    // Inactive assignment in Company B is excluded
    const inactAssignRes = await getDirectory(
      new Request(
        `http://localhost/api/employees/directory?search=IB-${suffix}&companyId=${companyBId}`
      )
    )
    const inactAssignJson = (await inactAssignRes.json()) as { data: { total: number } }
    expect(inactAssignJson.data.total).toBe(0)
  })

  it('supports combined filters (search, designation, manager, probation, dates, login, completion)', async () => {
    authState.current = {
      userId: caAUserId,
      role: 'COMPANY_ADMIN',
      employeeId: null,
      email: 'ca@test.local',
      name: 'CA A',
    }

    const res = await getDirectory(
      new Request(
        `http://localhost/api/employees/directory?search=${encodeURIComponent(
          '+919800000001'
        )}&companyId=${companyAId}&departmentId=${deptAId}&designationId=${desigAId}&managerId=${mgrAEmpId}&employmentType=CONTRACT&probationStatus=CONFIRMED&locationId=${locAId}&workMode=HYBRID&joinedFrom=2026-06-01&joinedTo=2026-06-30&loginStatus=ACTIVE&profileCompletion=COMPLETE`
      )
    )
    expect(res.status).toBe(200)
    const json = (await res.json()) as {
      data: { rows: Array<{ id: string; profileCompletionPct: number }>; total: number }
    }
    expect(json.data.total).toBe(1)
    expect(json.data.rows[0]?.id).toBe(completeEmpId)
    expect(json.data.rows[0]?.profileCompletionPct).toBe(100)
    expect(JSON.stringify(json)).not.toContain('777777')
    expect(JSON.stringify(json)).not.toContain('passwordHash')
  })

  it('enforces cross-company isolation and provides independent manager lookup off-page', async () => {
    authState.current = {
      userId: caAUserId,
      role: 'COMPANY_ADMIN',
      employeeId: null,
      email: 'ca@test.local',
      name: 'CA A',
    }

    // Company A admin cannot query Company B
    const forbidden = await getDirectory(
      new Request(`http://localhost/api/employees/directory?companyId=${companyBId}`)
    )
    expect(forbidden.status).toBe(403)

    // Independent manager search finds Zeta Manager even though Zeta is not on page 1
    const mgrRes = await getManagers(
      new Request(
        `http://localhost/api/employees/managers?companyId=${companyAId}&q=${encodeURIComponent(
          `Zeta Manager ${suffix}`
        )}`
      )
    )
    expect(mgrRes.status).toBe(200)
    const mgrJson = (await mgrRes.json()) as { data: Array<{ id: string; employeeCode: string }> }
    expect(mgrJson.data.some((m) => m.id === mgrAEmpId)).toBe(true)

    // Company-filtered view on shared employee must not leak Company A primary manager/designation into Company B
    authState.current = {
      userId: saUserId,
      role: 'SUPER_ADMIN',
      employeeId: null,
      email: 'sa@test.local',
      name: 'SA',
    }
    const compBSharedRes = await getDirectory(
      new Request(
        `http://localhost/api/employees/directory?search=SH-${suffix}&companyId=${companyBId}`
      )
    )
    const compBSharedJson = (await compBSharedRes.json()) as {
      data: { rows: Array<{ managerId: string | null; managerName: string }> }
    }
    expect(compBSharedJson.data.rows[0]?.managerId).toBeNull()
    expect(compBSharedJson.data.rows[0]?.managerName).toBe('-')
  })

  it('denies export to HR and EMPLOYEE, scopes COMPANY_ADMIN export, and exports filtered XLSX for SUPER_ADMIN', async () => {
    // EMPLOYEE denied
    authState.current = {
      userId: empUserId,
      role: 'EMPLOYEE',
      employeeId: completeEmpId,
      email: 'emp@test.local',
      name: 'Emp',
    }
    expect(
      (await getExport(new Request('http://localhost/api/employees/export'))).status
    ).toBe(403)

    // HR denied
    authState.current = {
      userId: hrAUserId,
      role: 'HR',
      employeeId: null,
      email: 'hr@test.local',
      name: 'HR A',
    }
    expect(
      (await getExport(new Request('http://localhost/api/employees/export'))).status
    ).toBe(403)

    // COMPANY_ADMIN scoped export (all 28 matching across pages, not just 10/25)
    authState.current = {
      userId: caAUserId,
      role: 'COMPANY_ADMIN',
      employeeId: null,
      email: 'ca@test.local',
      name: 'CA A',
    }
    const caExport = await getExport(
      new Request(`http://localhost/api/employees/export?search=${suffix}`)
    )
    expect(caExport.status).toBe(200)
    expect(caExport.headers.get('Content-Type')).toBe(
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
    )
    expect(caExport.headers.get('X-Export-Record-Count')).toBe('28')
    const caBuf = Buffer.from(await caExport.arrayBuffer())
    const sheetXml = extractSheetXmlFromXlsx(caBuf)
    expect(sheetXml).toContain(`E01-${suffix}`)
    expect(sheetXml).toContain(`Z99-${suffix}`)
    expect(sheetXml).not.toContain('777777')
    expect(sheetXml).not.toContain('999999')
    expect(sheetXml).not.toContain('101 Main St')

    // Company A Admin cannot export Company B
    expect(
      (
        await getExport(
          new Request(`http://localhost/api/employees/export?companyId=${companyBId}`)
        )
      ).status
    ).toBe(403)

    // SUPER_ADMIN filtered export
    authState.current = {
      userId: saUserId,
      role: 'SUPER_ADMIN',
      employeeId: null,
      email: 'sa@test.local',
      name: 'SA',
    }
    const saExport = await getExport(
      new Request(`http://localhost/api/employees/export?search=${suffix}&employmentType=CONSULTANT`)
    )
    expect(saExport.status).toBe(200)
    expect(saExport.headers.get('X-Export-Record-Count')).toBe('1')
  })

  it('preserves existing GET /api/employees consumer compatibility', async () => {
    authState.current = {
      userId: caAUserId,
      role: 'COMPANY_ADMIN',
      employeeId: null,
      email: 'ca@test.local',
      name: 'CA A',
    }
    const legacyRes = await getLegacyEmployees(
      new Request(`http://localhost/api/employees?q=E01-${suffix}`)
    )
    expect(legacyRes.status).toBe(200)
    const legacyJson = (await legacyRes.json()) as {
      ok: boolean
      data: Array<{ id: string; employeeCode: string }>
    }
    expect(legacyJson.ok).toBe(true)
    expect(Array.isArray(legacyJson.data)).toBe(true)
    expect(legacyJson.data[0]?.id).toBe(completeEmpId)
  })
})
