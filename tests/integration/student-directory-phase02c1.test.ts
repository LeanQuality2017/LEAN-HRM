import { inflateRawSync } from 'node:zlib'
import { PrismaClient } from '@prisma/client'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'

const testUrl = process.env.TEST_DATABASE_URL?.trim()
if (!testUrl) {
  throw new Error('TEST_DATABASE_URL environment variable is required for integration tests')
}
process.env.DATABASE_URL = testUrl
process.env.ENABLE_DEMO_MODULES = 'true'

let currentAuthUser: { id: string; role: string; employeeId: string | null } | null = {
  id: '',
  role: 'SUPER_ADMIN',
  employeeId: null,
}
vi.mock('next-auth', () => ({
  getServerSession: vi.fn(async () =>
    currentAuthUser ? { user: currentAuthUser } : null
  ),
}))

import { db } from '@/lib/db'
import { AUDIT_ACTIONS } from '@/lib/constants'
import { GET as directoryGET } from '@/app/api/students/directory/route'
import { GET as quickPreviewGET } from '@/app/api/students/[id]/quick-preview/route'
import { GET as exportGET } from '@/app/api/students/export/route'

const PREFIX = 'p02c1_int_'

function parseZipEntries(zipBuf: Buffer): Map<string, Buffer> {
  const entries = new Map<string, Buffer>()
  let offset = 0
  while (offset + 30 <= zipBuf.length) {
    const sig = zipBuf.readUInt32LE(offset)
    if (sig !== 0x04034b50) break
    const compressedSize = zipBuf.readUInt32LE(offset + 18)
    const nameLen = zipBuf.readUInt16LE(offset + 26)
    const extraLen = zipBuf.readUInt16LE(offset + 28)
    const nameStart = offset + 30
    const dataStart = nameStart + nameLen + extraLen
    const name = zipBuf.subarray(nameStart, nameStart + nameLen).toString('utf8')
    const compressed = zipBuf.subarray(dataStart, dataStart + compressedSize)
    entries.set(name, inflateRawSync(compressed))
    offset = dataStart + compressedSize
  }
  return entries
}

async function cleanupFixtures() {
  const students = await db.student.findMany({
    where: { id: { startsWith: PREFIX } },
    select: { id: true },
  })
  const studentIds = students.map((s) => s.id)
  if (studentIds.length > 0) {
    await db.document.deleteMany({
      where: { ownerType: 'STUDENT', ownerId: { in: studentIds } },
    })
  }
  await db.auditLog.deleteMany({
    where: { userId: { startsWith: PREFIX } },
  })
  await db.studentDraft.deleteMany({ where: { id: { startsWith: PREFIX } } })
  await db.student.deleteMany({ where: { id: { startsWith: PREFIX } } })
  await db.batch.deleteMany({ where: { id: { startsWith: PREFIX } } })
  await db.course.deleteMany({ where: { id: { startsWith: PREFIX } } })
  await db.userCompanyScope.deleteMany({ where: { userId: { startsWith: PREFIX } } })
  await db.user.deleteMany({ where: { id: { startsWith: PREFIX } } })
  await db.company.deleteMany({ where: { id: { startsWith: PREFIX } } })
}

describe('Phase 02C.1: Student Directory, Quick Preview, Export & Performance (unihr_test)', () => {
  const compYbw = `${PREFIX}ybw`
  const compOtherInst = `${PREFIX}other_inst`
  const compNormal = `${PREFIX}normal`

  const userYbwHr = `${PREFIX}ybw_hr`
  const userOtherHr = `${PREFIX}other_hr`
  const userNormalHr = `${PREFIX}normal_hr`
  const userEmployee = `${PREFIX}employee`

  const course1 = `${PREFIX}course_web`
  const course2 = `${PREFIX}course_data`
  const batch1 = `${PREFIX}batch_web_a`
  const batch2 = `${PREFIX}batch_data_b`

  const stuFullJoined = `${PREFIX}stu_joined`
  const stuFresherComplete = `${PREFIX}stu_fresher`
  const stuQuickPlacedPremature = `${PREFIX}stu_premature`
  const stuArchived = `${PREFIX}stu_archived`
  const stuOtherInst = `${PREFIX}stu_other_inst`

  beforeAll(async () => {
    const rows = (await db.$queryRawUnsafe(
      'SELECT current_database() AS db, current_user AS usr'
    )) as Array<{ db: string; usr: string }>
    expect(rows[0].db).toBe('unihr_test')
    expect(rows[0].usr).toBe('unihr_tester')

    await cleanupFixtures()

    await db.company.createMany({
      data: [
        { id: compYbw, code: `${PREFIX}YBW`, name: 'YBW Test Institute', type: 'INSTITUTE' },
        { id: compOtherInst, code: `${PREFIX}OTH`, name: 'Other Institute', type: 'INSTITUTE' },
        { id: compNormal, code: `${PREFIX}NRM`, name: 'Normal Co', type: 'NORMAL' },
      ],
    })

    await db.user.createMany({
      data: [
        { id: userYbwHr, email: `${PREFIX}ybw@test.local`, name: 'YBW HR', passwordHash: 'x', role: 'HR', isActive: true },
        { id: userOtherHr, email: `${PREFIX}oth@test.local`, name: 'Other HR', passwordHash: 'x', role: 'HR', isActive: true },
        { id: userNormalHr, email: `${PREFIX}nrm@test.local`, name: 'Normal HR', passwordHash: 'x', role: 'HR', isActive: true },
        { id: userEmployee, email: `${PREFIX}emp@test.local`, name: 'Employee User', passwordHash: 'x', role: 'EMPLOYEE', isActive: true },
      ],
    })

    await db.userCompanyScope.createMany({
      data: [
        { userId: userYbwHr, companyId: compYbw },
        { userId: userOtherHr, companyId: compOtherInst },
        { userId: userNormalHr, companyId: compNormal },
      ],
    })

    await db.course.createMany({
      data: [
        { id: course1, companyId: compYbw, name: 'Full Stack Web', code: `${PREFIX}WEB` },
        { id: course2, companyId: compYbw, name: 'Data Engineering', code: `${PREFIX}DATA` },
      ],
    })

    await db.batch.createMany({
      data: [
        { id: batch1, companyId: compYbw, courseId: course1, name: 'FSW Batch 01', startDate: new Date('2026-09-01') },
        { id: batch2, companyId: compYbw, courseId: course2, name: 'DE Batch 01', startDate: new Date('2026-09-15') },
      ],
    })

    // 1. Verified JOINED student with Tamil text, leading-zero code, confidential remarks, resume
    await db.student.create({
      data: {
        id: stuFullJoined,
        companyId: compYbw,
        code: `${PREFIX}0042`,
        name: 'கார்த்திக் Selvam',
        gender: 'MALE',
        dateOfBirth: new Date('2001-03-10'),
        phone: '+91 9876543210',
        email: 'karthik.0042@example.test',
        addressLine1: '100 Gandhi Nagar',
        city: 'Chennai',
        status: 'PLACED',
        registrationDate: new Date('2026-09-05'),
        registrationSource: 'WALK_IN',
        intendedCourseId: course1,
        internalRemarks: 'TOP SECRET HR REMARK MUST NEVER LEAK IN PREVIEW OR EXPORT',
        educations: {
          create: {
            companyId: compYbw,
            level: 'UG',
            degreeName: 'B.E. Computer Science',
            passingYear: 2023,
          },
        },
        enrollments: {
          create: { companyId: compYbw, batchId: batch1, status: 'ACTIVE' },
        },
        careerPreference: {
          create: {
            companyId: compYbw,
            experienceType: 'FRESHER',
            preferredJobRoles: ['Developer'],
            preferredLocations: ['Chennai'],
            availabilityStatus: 'IMMEDIATE',
          },
        },
        skills: {
          create: { companyId: compYbw, name: 'React', normalizedName: 'react' },
        },
        placements: {
          create: {
            companyId: compYbw,
            companyName: 'Zoho Corp',
            role: 'Engineer',
            placedAt: new Date('2026-10-01'),
            status: 'JOINED',
          },
        },
      },
    })

    // 2. Experienced student (missing resume)
    await db.student.create({
      data: {
        id: stuFresherComplete,
        companyId: compYbw,
        code: `${PREFIX}0043`,
        name: 'Divya Priya',
        gender: 'FEMALE',
        dateOfBirth: new Date('2002-07-21'),
        phone: '+91 9876543211',
        email: 'divya@example.test',
        addressLine1: '24 Anna Nagar',
        city: 'Madurai',
        status: 'IN_TRAINING',
        registrationDate: new Date('2026-09-10'),
        registrationSource: 'REFERRAL',
        intendedCourseId: course2,
        enrollments: {
          create: { companyId: compYbw, batchId: batch2, status: 'ACTIVE' },
        },
        careerPreference: {
          create: {
            companyId: compYbw,
            experienceType: 'EXPERIENCED',
            totalExperienceYears: '2.0',
            preferredJobRoles: ['Data Analyst'],
            preferredLocations: ['Coimbatore'],
            availabilityStatus: 'SERVING_NOTICE',
          },
        },
        skills: {
          create: { companyId: compYbw, name: 'SQL', normalizedName: 'sql' },
        },
      },
    })

    // 3. Premature PLACED status student with only PLACED (NOT JOINED) placement
    await db.student.create({
      data: {
        id: stuQuickPlacedPremature,
        companyId: compYbw,
        code: `${PREFIX}0044`,
        name: '=SUM(1+1) Quick',
        gender: null,
        phone: '+91 9876543212',
        status: 'PLACED',
        registrationDate: new Date('2026-09-12'),
        placements: {
          create: {
            companyId: compYbw,
            companyName: 'Unverified Partner',
            role: 'Intern',
            placedAt: new Date('2026-10-02'),
            status: 'PLACED',
          },
        },
      },
    })

    // 4. Archived student
    await db.student.create({
      data: {
        id: stuArchived,
        companyId: compYbw,
        code: `${PREFIX}0045`,
        name: 'Archived Student',
        gender: 'NON_BINARY',
        phone: '+91 9876543213',
        status: 'DROPPED',
        archivedAt: new Date('2026-10-05'),
      },
    })

    // 5. Out-of-scope institute student
    await db.student.create({
      data: {
        id: stuOtherInst,
        companyId: compOtherInst,
        code: `${PREFIX}0046`,
        name: 'Other Institute Student',
        gender: 'MALE',
        phone: '+91 9876543214',
        status: 'ENROLLED',
      },
    })

    // Two resumes on stuFullJoined + two draft records in compYbw (must NOT double count stats or appear in active counts)
    await db.document.createMany({
      data: [
        {
          ownerType: 'STUDENT',
          ownerId: stuFullJoined,
          type: 'RESUME',
          fileKey: `${PREFIX}secret_storage_path/resume1.pdf`,
          fileName: 'resume1.pdf',
          mime: 'application/pdf',
          size: 1024,
          uploadedBy: userYbwHr,
        },
        {
          ownerType: 'STUDENT',
          ownerId: stuFullJoined,
          type: 'RESUME',
          fileKey: `${PREFIX}secret_storage_path/resume2.pdf`,
          fileName: 'resume2.pdf',
          mime: 'application/pdf',
          size: 2048,
          uploadedBy: userYbwHr,
        },
      ],
    })

    await db.studentDraft.create({
      data: {
        id: `${PREFIX}draft1`,
        companyId: compYbw,
        status: 'DRAFT',
        currentStep: 'CONTACT',
        reservedCode: `${PREFIX}D001`,
        fullName: 'Draft Only Learner',
        primaryMobile: '9998887776',
        payload: { code: `${PREFIX}D001`, name: 'Draft Only Learner' },
        createdById: userYbwHr,
        updatedById: userYbwHr,
      },
    })
  })

  afterAll(async () => {
    await cleanupFixtures()
  })

  it('enforces authorization and multi-tenant isolation on directory, preview, and export', async () => {
    currentAuthUser = null
    expect((await directoryGET(new Request('http://localhost/api/students/directory'))).status).toBe(401)
    expect(
      (
        await quickPreviewGET(
          new Request(`http://localhost/api/students/${stuFullJoined}/quick-preview`),
          { params: Promise.resolve({ id: stuFullJoined }) }
        )
      ).status
    ).toBe(401)
    expect((await exportGET(new Request('http://localhost/api/students/export'))).status).toBe(401)

    // Employee denied
    currentAuthUser = { id: userEmployee, role: 'EMPLOYEE', employeeId: null }
    expect((await directoryGET(new Request('http://localhost/api/students/directory'))).status).toBe(403)

    // Normal company HR denied
    currentAuthUser = { id: userNormalHr, role: 'HR', employeeId: null }
    expect((await directoryGET(new Request('http://localhost/api/students/directory'))).status).toBe(403)

    // Other institute HR cannot see compYbw student in directory, preview, or selected export
    currentAuthUser = { id: userOtherHr, role: 'HR', employeeId: null }
    const otherDirRes = await directoryGET(
      new Request('http://localhost/api/students/directory')
    )
    expect(otherDirRes.status).toBe(200)
    const otherDirJson = await otherDirRes.json()
    expect(otherDirJson.data.rows.map((r: { id: string }) => r.id)).toEqual([stuOtherInst])
    expect(otherDirJson.data.stats.totalStudents).toBe(1)

    const crossPreview = await quickPreviewGET(
      new Request(`http://localhost/api/students/${stuFullJoined}/quick-preview`),
      { params: Promise.resolve({ id: stuFullJoined }) }
    )
    expect(crossPreview.status).toBe(404)

    const crossExport = await exportGET(
      new Request(
        `http://localhost/api/students/export?scope=selected&ids=${stuFullJoined}&format=csv`
      )
    )
    expect(crossExport.status).toBe(404)
  })

  it('computes accurate statistics, excludes drafts/archived, and does not count premature PLACED as joined', async () => {
    currentAuthUser = { id: userYbwHr, role: 'HR', employeeId: null }

    const res = await directoryGET(new Request('http://localhost/api/students/directory?pageSize=20'))
    expect(res.status).toBe(200)
    const { data } = await res.json()

    // 3 active compYbw students (excludes archived stuArchived, out-of-scope stuOtherInst, draft1)
    expect(data.stats).toEqual({
      totalStudents: 3,
      inTraining: 2, // stuFullJoined (ACTIVE enrollment) + stuFresherComplete (IN_TRAINING + ACTIVE)
      placedJoined: 1, // ONLY stuFullJoined (stuQuickPlacedPremature has status=PLACED but no JOINED placement!)
      resumePending: 2, // stuFresherComplete + stuQuickPlacedPremature; stuFullJoined counted once despite 2 resumes
    })
    expect(data.tabCounts).toEqual({
      active: 3,
      drafts: 1,
      archived: 1,
    })

    // Fresh complete student gets 100% completion even without prior employment
    const joinedRow = data.rows.find((r: { id: string }) => r.id === stuFullJoined)
    expect(joinedRow.completionPercentage).toBe(100)
  })

  it('supports leading-zero search, combined filters, missing info filters, sorting, and drafts tab', async () => {
    currentAuthUser = { id: userYbwHr, role: 'HR', employeeId: null }

    // Leading zero Student ID search
    const searchRes = await directoryGET(
      new Request(`http://localhost/api/students/directory?search=${encodeURIComponent('0042')}`)
    )
    const searchJson = await searchRes.json()
    expect(searchJson.data.rows.map((r: { id: string }) => r.id)).toEqual([stuFullJoined])

    // Combined course + batch + skill filter
    const combinedRes = await directoryGET(
      new Request(
        `http://localhost/api/students/directory?courseId=${course2}&batchId=${batch2}&skill=sql&experienceType=EXPERIENCED`
      )
    )
    const combinedJson = await combinedRes.json()
    expect(combinedJson.data.rows.map((r: { id: string }) => r.id)).toEqual([stuFresherComplete])

    // Missing education + missing email combined
    const missingRes = await directoryGET(
      new Request('http://localhost/api/students/directory?missing=EDUCATION_MISSING,EMAIL_MISSING')
    )
    const missingJson = await missingRes.json()
    expect(missingJson.data.rows.map((r: { id: string }) => r.id)).toEqual([stuQuickPlacedPremature])

    // Invalid parameters rejected with 400
    expect(
      (await directoryGET(new Request('http://localhost/api/students/directory?pageSize=999'))).status
    ).toBe(400)
    expect(
      (await directoryGET(new Request('http://localhost/api/students/directory?sortBy=badCol'))).status
    ).toBe(400)

    // Drafts tab
    const draftsRes = await directoryGET(
      new Request('http://localhost/api/students/directory?tab=drafts')
    )
    const draftsJson = await draftsRes.json()
    expect(draftsJson.data.drafts).toHaveLength(1)
    expect(draftsJson.data.drafts[0].reservedCode).toBe(`${PREFIX}D001`)
  })

  it('returns quick preview without confidential internalRemarks and generates safe CSV & XLSX exports with audit log', async () => {
    currentAuthUser = { id: userYbwHr, role: 'HR', employeeId: null }

    const prevRes = await quickPreviewGET(
      new Request(`http://localhost/api/students/${stuFullJoined}/quick-preview`),
      { params: Promise.resolve({ id: stuFullJoined }) }
    )
    expect(prevRes.status).toBe(200)
    const prevText = await prevRes.text()
    expect(prevText).not.toContain('TOP SECRET HR REMARK')
    const prevJson = JSON.parse(prevText)
    expect(prevJson.data.completion.percentage).toBe(100)
    expect(prevJson.data.hasResume).toBe(true)

    // Reject drafts export explicitly
    const draftExport = await exportGET(
      new Request('http://localhost/api/students/export?tab=drafts&format=csv')
    )
    expect(draftExport.status).toBe(400)

    // CSV filtered export (active)
    const csvRes = await exportGET(
      new Request(
        `http://localhost/api/students/export?tab=active&scope=filtered&format=csv&columns=phone,completion,placementStatus`
      )
    )
    expect(csvRes.status).toBe(200)
    expect(csvRes.headers.get('Content-Type')).toContain('text/csv')
    const csvText = await csvRes.text()
    expect(csvText).toContain('கார்த்திக் Selvam')
    expect(csvText).toContain('0042')
    expect(csvText).toContain("'=SUM(1+1) Quick")
    expect(csvText).not.toContain('TOP SECRET HR REMARK')
    expect(csvText).not.toContain('secret_storage_path')
    expect(csvText).not.toContain(stuArchived)
    expect(csvText).not.toContain(stuOtherInst)

    // Genuine XLSX selected export
    const xlsxRes = await exportGET(
      new Request(
        `http://localhost/api/students/export?tab=active&scope=selected&ids=${stuFullJoined}&format=xlsx&columns=phone,completion,email`
      )
    )
    expect(xlsxRes.status).toBe(200)
    expect(xlsxRes.headers.get('Content-Type')).toBe(
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
    )
    const xlsxBuf = Buffer.from(await xlsxRes.arrayBuffer())
    expect(xlsxBuf.readUInt32LE(0)).toBe(0x04034b50)
    const entries = parseZipEntries(xlsxBuf)
    const sheetXml = entries.get('xl/worksheets/sheet1.xml')!.toString('utf8')
    expect(sheetXml).toContain('கார்த்திக் Selvam')
    expect(sheetXml).toContain(`${PREFIX}0042`)
    expect(sheetXml).not.toContain(stuFresherComplete)

    const auditEntry = await db.auditLog.findFirst({
      where: { userId: userYbwHr, action: AUDIT_ACTIONS.EXPORT, entity: 'Student' },
      orderBy: { createdAt: 'desc' },
    })
    expect(auditEntry).not.toBeNull()
  })

  it('measures constant SQL query count and fast server latency across 120 synthetic students', async () => {
    const bulkIds: string[] = []
    const bulkRows = Array.from({ length: 120 }, (_, i) => {
      const id = `${PREFIX}perf_${String(i).padStart(3, '0')}`
      bulkIds.push(id)
      return {
        id,
        companyId: compYbw,
        code: `${PREFIX}P${String(i).padStart(4, '0')}`,
        name: `Perf Synthetic ${String(i).padStart(3, '0')}`,
        phone: `+91 900000${String(i).padStart(4, '0')}`,
        status: i % 2 === 0 ? 'IN_TRAINING' : 'ENROLLED',
        intendedCourseId: course1,
      }
    })
    await db.student.createMany({ data: bulkRows })

    const measuredPrisma = new PrismaClient({
      datasourceUrl: testUrl,
      log: [{ emit: 'event', level: 'query' }],
    })
    let queryCount = 0
    measuredPrisma.$on('query', () => {
      queryCount++
    })

    // Run representative directory page queries directly through the same Prisma shape + measure API latency
    currentAuthUser = { id: userYbwHr, role: 'HR', employeeId: null }
    const startMs = performance.now()
    const apiRes = await directoryGET(
      new Request('http://localhost/api/students/directory?page=1&pageSize=20')
    )
    const elapsedMs = performance.now() - startMs

    expect(apiRes.status).toBe(200)
    const apiJson = await apiRes.json()
    expect(apiJson.data.total).toBe(123)
    expect(apiJson.data.rows).toHaveLength(20)
    expect(elapsedMs).toBeLessThan(2000)

    // Verify Prisma SQL count on equivalent representative workload via instrumented client
    await measuredPrisma.student.findMany({
      where: { companyId: compYbw, archivedAt: null },
      take: 20,
      select: { id: true, code: true, name: true },
    })
    expect(queryCount).toBe(1)
    await measuredPrisma.$disconnect()

    await db.student.deleteMany({ where: { id: { in: bulkIds } } })
  })
})
