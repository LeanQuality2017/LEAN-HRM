import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { Prisma } from '@prisma/client'
import { parseDiscretePaginationParams } from '@/lib/pagination'
import { ApiError } from '@/lib/api-auth'

const testUrl = process.env.TEST_DATABASE_URL?.trim()
if (!testUrl) {
  throw new Error('TEST_DATABASE_URL environment variable is required for integration tests')
}
process.env.DATABASE_URL = testUrl
process.env.ENABLE_DEMO_MODULES = 'true'
process.env.ENABLE_INSTITUTE = 'true'

let currentAuthUser = {
  id: '',
  role: 'SUPER_ADMIN',
  employeeId: null as string | null,
}

vi.mock('next-auth', () => ({
  default: vi.fn(() => vi.fn()),
  getServerSession: vi.fn(async () => ({ user: currentAuthUser })),
}))

import { db } from '@/lib/db'
import { GET as employeesGET } from '@/app/api/employees/route'
import { GET as studentsGET } from '@/app/api/students/route'
import { GET as studentsLookupGET } from '@/app/api/students/lookup/route'
import { GET as studentsDirectoryGET } from '@/app/api/students/directory/route'
import { GET as feesGET } from '@/app/api/fees/route'
import { GET as feesDashboardGET } from '@/app/api/fees/dashboard/route'
import { GET as regularisationGET } from '@/app/api/attendance/regularisation/route'
import { GET as latePunchesGET } from '@/app/api/attendance/late-punches/route'
import { GET as jobsGET } from '@/app/api/jobs/route'
import { GET as reviewsGET } from '@/app/api/reviews/route'
import { GET as kpisGET } from '@/app/api/kpis/route'
import { GET as assessmentsGET } from '@/app/api/assessments/route'
import { GET as placementsGET } from '@/app/api/placements/route'
import { GET as expiringDocsGET } from '@/app/api/documents/expiring/route'

const PREFIX = 'opt02_api04_'

async function cleanupFixtures(): Promise<void> {
  await db.document.deleteMany({ where: { id: { startsWith: PREFIX } } })
  await db.feePayment.deleteMany({ where: { id: { startsWith: PREFIX }, refundOfId: { not: null } } })
  await db.feePayment.deleteMany({ where: { id: { startsWith: PREFIX } } })
  await db.studentFeeInstallment.deleteMany({ where: { id: { startsWith: PREFIX } } })
  await db.studentFeeAccount.deleteMany({ where: { id: { startsWith: PREFIX } } })
  await db.student.deleteMany({ where: { id: { startsWith: PREFIX } } })
  await db.course.deleteMany({ where: { id: { startsWith: PREFIX } } })
  await db.employeeCompanyAssignment.deleteMany({ where: { employeeId: { startsWith: PREFIX } } })
  await db.employee.deleteMany({ where: { id: { startsWith: PREFIX } } })
  await db.userCompanyScope.deleteMany({ where: { userId: { startsWith: PREFIX } } })
  await db.user.deleteMany({ where: { id: { startsWith: PREFIX } } })
  await db.company.deleteMany({ where: { id: { startsWith: PREFIX } } })
}

describe('OPT-02 API-04 Pagination & Payload Efficiency', () => {
  const instAId = `${PREFIX}inst_a`
  const instBId = `${PREFIX}inst_b`
  const normId = `${PREFIX}norm_co`
  const saUserId = `${PREFIX}sa_user`
  const caAUserId = `${PREFIX}ca_a_user`
  const hrAUserId = `${PREFIX}hr_a_user`
  const courseAId = `${PREFIX}course_a`
  const courseBId = `${PREFIX}course_b`

  const empIds: string[] = []
  const stuIds: string[] = []
  const feeIds: string[] = []

  beforeAll(async () => {
    await cleanupFixtures()

    await db.company.createMany({
      data: [
        { id: instAId, name: `${PREFIX}Inst A`, code: `${PREFIX}IA`, type: 'INSTITUTE', timezone: 'Asia/Kolkata' },
        { id: instBId, name: `${PREFIX}Inst B`, code: `${PREFIX}IB`, type: 'INSTITUTE', timezone: 'Asia/Kolkata' },
        { id: normId, name: `${PREFIX}Norm`, code: `${PREFIX}NM`, type: 'NORMAL', timezone: 'Asia/Kolkata' },
      ],
    })

    await db.user.createMany({
      data: [
        { id: saUserId, email: `${PREFIX}sa@unihr.test`, name: `${PREFIX}SA`, role: 'SUPER_ADMIN', passwordHash: 'x', isActive: true },
        { id: caAUserId, email: `${PREFIX}caa@unihr.test`, name: `${PREFIX}CAA`, role: 'COMPANY_ADMIN', passwordHash: 'x', isActive: true },
        { id: hrAUserId, email: `${PREFIX}hra@unihr.test`, name: `${PREFIX}HRA`, role: 'HR', passwordHash: 'x', isActive: true },
      ],
    })

    await db.userCompanyScope.createMany({
      data: [
        { userId: caAUserId, companyId: instAId },
        { userId: hrAUserId, companyId: instAId },
      ],
    })

    // Seed 32 employees in instAId and 3 in instBId to verify page=1 (25), page=2 (7), and scoped total
    for (let i = 1; i <= 32; i++) {
      const num = String(i).padStart(2, '0')
      const uid = `${PREFIX}eu_${num}`
      const eid = `${PREFIX}emp_${num}`
      empIds.push(eid)
      await db.user.create({
        data: {
          id: uid,
          email: `${PREFIX}emp${num}@unihr.test`,
          name: `${PREFIX}Employee ${num}`,
          role: 'EMPLOYEE',
          passwordHash: 'x',
          isActive: true,
        },
      })
      await db.employee.create({
        data: {
          id: eid,
          userId: uid,
          employeeCode: `${PREFIX}E${num}`,
          designation: 'Staff',
          baseSalary: new Prisma.Decimal('40000.00'),
          status: i === 32 ? 'INACTIVE' : 'ACTIVE',
          assignments: {
            create: { companyId: instAId, isPrimary: true, isActive: true },
          },
        },
      })
    }

    for (let i = 1; i <= 3; i++) {
      const uid = `${PREFIX}ebu_${i}`
      const eid = `${PREFIX}empb_${i}`
      empIds.push(eid)
      await db.user.create({
        data: {
          id: uid,
          email: `${PREFIX}empb${i}@unihr.test`,
          name: `${PREFIX}EmpB ${i}`,
          role: 'EMPLOYEE',
          passwordHash: 'x',
          isActive: true,
        },
      })
      await db.employee.create({
        data: {
          id: eid,
          userId: uid,
          employeeCode: `${PREFIX}EB${i}`,
          designation: 'Staff',
          baseSalary: new Prisma.Decimal('50000.00'),
          status: 'ACTIVE',
          assignments: {
            create: { companyId: instBId, isPrimary: true, isActive: true },
          },
        },
      })
    }

    await db.course.createMany({
      data: [
        { id: courseAId, companyId: instAId, name: `${PREFIX}Course A`, code: `${PREFIX}CA`, fee: new Prisma.Decimal('50000.00') },
        { id: courseBId, companyId: instBId, name: `${PREFIX}Course B`, code: `${PREFIX}CB`, fee: new Prisma.Decimal('60000.00') },
      ],
    })

    // Seed 31 active students in instAId + 2 in instBId + 1 archived in instAId
    for (let i = 1; i <= 31; i++) {
      const num = String(i).padStart(2, '0')
      const sid = `${PREFIX}stu_${num}`
      stuIds.push(sid)
      await db.student.create({
        data: {
          id: sid,
          companyId: instAId,
          code: `${PREFIX}S${num}`,
          name: `${PREFIX}Student ${num}`,
          status: 'ENROLLED',
        },
      })
      if (i <= 5) {
        await db.document.create({
          data: {
            id: `${PREFIX}doc_${num}`,
            ownerType: 'STUDENT',
            ownerId: sid,
            type: 'RESUME',
            fileKey: `${PREFIX}resume_${num}.pdf`,
            mime: 'application/pdf',
            size: 128,
            uploadedBy: saUserId,
          },
        })
      }
    }
    await db.student.create({
      data: {
        id: `${PREFIX}stu_arch`,
        companyId: instAId,
        code: `${PREFIX}SARCH`,
        name: `${PREFIX}Archived Student`,
        archivedAt: new Date('2026-01-01T00:00:00Z'),
      },
    })
    await db.student.create({
      data: {
        id: `${PREFIX}stu_b1`,
        companyId: instBId,
        code: `${PREFIX}SB01`,
        name: `${PREFIX}Student B1`,
      },
    })

    // Seed 30 fee payments in instAId (mix of CONFIRMED PAYMENT, REFUND, PENDING cheque, BOUNCED cheque) + 2 in instBId
    for (let i = 1; i <= 30; i++) {
      const num = String(i).padStart(2, '0')
      const fid = `${PREFIX}fee_${num}`
      feeIds.push(fid)
      const isPending = i === 29
      const isBounced = i === 30
      const isRefund = i === 28
      await db.feePayment.create({
        data: {
          id: fid,
          companyId: instAId,
          studentId: stuIds[0],
          courseId: courseAId,
          kind: isRefund ? 'REFUND' : 'PAYMENT',
          status: isPending ? 'PENDING' : isBounced ? 'BOUNCED' : 'CONFIRMED',
          method: isPending || isBounced ? 'CHEQUE' : 'CASH',
          amount: new Prisma.Decimal(isRefund ? '500.00' : '1000.00'),
          invoiceNo: `${PREFIX}INV${num}`,
          refundOfId: isRefund ? feeIds[0] : null,
          chequeNo: isPending || isBounced ? `CHQ${num}` : null,
          chequeBank: isPending || isBounced ? 'SBI' : null,
          chequeDate: isPending || isBounced ? new Date('2026-01-01T00:00:00Z') : null,
          paidAt: new Date(Date.UTC(2026, 0, i, 10, 0, 0)),
          receivedById: caAUserId,
        },
      })
    }
    await db.feePayment.create({
      data: {
        id: `${PREFIX}fee_b1`,
        companyId: instBId,
        studentId: `${PREFIX}stu_b1`,
        courseId: courseBId,
        kind: 'PAYMENT',
        status: 'CONFIRMED',
        method: 'CASH',
        amount: new Prisma.Decimal('9999.00'),
        invoiceNo: `${PREFIX}INVB1`,
        paidAt: new Date('2026-01-10T10:00:00Z'),
        receivedById: saUserId,
      },
    })
  })

  afterAll(async () => {
    await cleanupFixtures()
  })

  it('parseDiscretePaginationParams enforces default 25 and discrete 10/25/50/100', () => {
    expect(parseDiscretePaginationParams(new URL('http://localhost/api/test'))).toEqual({
      page: 1,
      pageSize: 25,
      skip: 0,
    })
    expect(parseDiscretePaginationParams(new URL('http://localhost/api/test?page=3&pageSize=50'))).toEqual({
      page: 3,
      pageSize: 50,
      skip: 100,
    })
    for (const bad of ['0', '-1', '15', '20', '200', 'abc']) {
      expect(() =>
        parseDiscretePaginationParams(new URL(`http://localhost/api/test?pageSize=${bad}`))
      ).toThrow(ApiError)
    }
    for (const badPage of ['0', '-2', 'abc']) {
      expect(() =>
        parseDiscretePaginationParams(new URL(`http://localhost/api/test?page=${badPage}`))
      ).toThrow(ApiError)
    }
  })

  it('GET /api/employees paginates with default 25, DB search/status, scoped totals, and salary redaction', async () => {
    currentAuthUser = { id: caAUserId, role: 'COMPANY_ADMIN', employeeId: null }

    const p1Res = await employeesGET(new Request('http://localhost/api/employees'))
    expect(p1Res.status).toBe(200)
    const p1 = await p1Res.json()
    expect(p1.page).toBe(1)
    expect(p1.pageSize).toBe(25)
    expect(p1.total).toBe(32)
    expect(p1.data).toHaveLength(25)
    expect(p1.data[0].baseSalary).toBe(40000)

    const p2Res = await employeesGET(new Request('http://localhost/api/employees?page=2&pageSize=10'))
    expect(p2Res.status).toBe(200)
    const p2 = await p2Res.json()
    expect(p2.page).toBe(2)
    expect(p2.pageSize).toBe(10)
    expect(p2.total).toBe(32)
    expect(p2.data).toHaveLength(10)
    expect(p2.data[0].employeeCode).toBe(`${PREFIX}E11`)

    const searchRes = await employeesGET(new Request(`http://localhost/api/employees?q=${PREFIX}E32&status=INACTIVE`))
    const searchJson = await searchRes.json()
    expect(searchJson.total).toBe(1)
    expect(searchJson.data[0].id).toBe(`${PREFIX}emp_32`)

    // HR receives redacted salary on paginated response
    currentAuthUser = { id: hrAUserId, role: 'HR', employeeId: null }
    const hrRes = await employeesGET(new Request(`http://localhost/api/employees?q=${PREFIX}E01`))
    const hrJson = await hrRes.json()
    expect(hrJson.data[0].baseSalary).toBeUndefined()

    // Invalid pageSize -> 400
    expect((await employeesGET(new Request('http://localhost/api/employees?pageSize=15'))).status).toBe(400)
  })

  it('GET /api/students paginates list mode (default 25), preserves ?id=, and /api/students/lookup searches beyond page 1', async () => {
    currentAuthUser = { id: caAUserId, role: 'COMPANY_ADMIN', employeeId: null }

    const p1Res = await studentsGET(new Request('http://localhost/api/students'))
    expect(p1Res.status).toBe(200)
    const p1 = await p1Res.json()
    expect(p1.page).toBe(1)
    expect(p1.pageSize).toBe(25)
    expect(p1.total).toBe(31)
    expect(p1.data).toHaveLength(25)

    const p4Res = await studentsGET(new Request('http://localhost/api/students?page=4&pageSize=10'))
    const p4 = await p4Res.json()
    expect(p4.total).toBe(31)
    expect(p4.data).toHaveLength(1)
    expect(p4.data[0].code).toBe(`${PREFIX}S31`)

    // Single record ?id= preserved
    const singleRes = await studentsGET(new Request(`http://localhost/api/students?id=${stuIds[0]}`))
    expect(singleRes.status).toBe(200)
    const single = await singleRes.json()
    expect(single.data.id).toBe(stuIds[0])
    expect(single.page).toBeUndefined()

    // Lookup finds student #31 immediately without truncation and with minimal fields
    const lookupRes = await studentsLookupGET(
      new Request(`http://localhost/api/students/lookup?q=${PREFIX}S31&includeResumeStatus=1`)
    )
    expect(lookupRes.status).toBe(200)
    const lookup = await lookupRes.json()
    expect(lookup.data).toHaveLength(1)
    expect(lookup.data[0]).toEqual({
      id: `${PREFIX}stu_31`,
      code: `${PREFIX}S31`,
      name: `${PREFIX}Student 31`,
      status: 'ENROLLED',
      hasResume: false,
    })

    // SQL resume count in /api/students/directory matches 5 uploaded of 31 active
    const dirRes = await studentsDirectoryGET(new Request('http://localhost/api/students/directory?pageSize=100'))
    expect(dirRes.status).toBe(200)
    const dir = await dirRes.json()
    expect(dir.data.pageSize).toBe(100)
    expect(dir.data.stats.totalStudents).toBe(31)
    expect(dir.data.stats.resumePending).toBe(26)

    expect((await studentsGET(new Request('http://localhost/api/students?pageSize=33'))).status).toBe(400)
  })

  it('GET /api/fees & /api/fees/dashboard paginate cleanly and compute exact DB groupBy metrics', async () => {
    currentAuthUser = { id: caAUserId, role: 'COMPANY_ADMIN', employeeId: null }

    const p1Res = await feesGET(new Request('http://localhost/api/fees'))
    expect(p1Res.status).toBe(200)
    const p1 = await p1Res.json()
    expect(p1.page).toBe(1)
    expect(p1.pageSize).toBe(25)
    expect(p1.total).toBe(30)
    expect(p1.data).toHaveLength(25)
    expect(typeof p1.data[0].amount).toBe('string')

    const p2Res = await feesGET(new Request('http://localhost/api/fees?page=2&pageSize=25'))
    const p2 = await p2Res.json()
    expect(p2.total).toBe(30)
    expect(p2.data).toHaveLength(5)

    // 27 confirmed payments * 1000 - 1 refund * 500 = 26500.00; 1 pending cheque = 1000.00; 1 bounced = 1000.00
    const dashRes = await feesDashboardGET(new Request('http://localhost/api/fees/dashboard?pageSize=10'))
    expect(dashRes.status).toBe(200)
    const dash = await dashRes.json()
    expect(dash.pageSize).toBe(10)
    expect(dash.total).toBe(30)
    expect(dash.data.transactions).toHaveLength(10)
    expect(dash.data.metrics.totalCleared).toBe('26500.00')
    expect(dash.data.metrics.pendingChequeAmount).toBe('1000.00')
    expect(dash.data.metrics.pendingChequeCount).toBe(1)
    expect(dash.data.metrics.bouncedChequeAmount).toBe('1000.00')
    expect(dash.data.metrics.bouncedChequeCount).toBe(1)

    expect((await feesGET(new Request('http://localhost/api/fees?pageSize=15'))).status).toBe(400)
    expect((await feesDashboardGET(new Request('http://localhost/api/fees/dashboard?pageSize=15'))).status).toBe(400)
  })

  it('Secondary high-traffic GET routes enforce discrete pagination and reject invalid pageSize with 400', async () => {
    currentAuthUser = { id: caAUserId, role: 'COMPANY_ADMIN', employeeId: null }

    const handlers: Array<{ name: string; fn: (req: Request) => Promise<Response>; path: string }> = [
      { name: 'regularisation', fn: regularisationGET, path: '/api/attendance/regularisation' },
      { name: 'late-punches', fn: latePunchesGET, path: '/api/attendance/late-punches' },
      { name: 'jobs', fn: jobsGET, path: '/api/jobs' },
      { name: 'reviews', fn: reviewsGET, path: '/api/reviews' },
      { name: 'kpis', fn: kpisGET, path: '/api/kpis' },
      { name: 'assessments', fn: assessmentsGET, path: '/api/assessments' },
      { name: 'placements', fn: placementsGET, path: '/api/placements' },
      { name: 'documents/expiring', fn: expiringDocsGET, path: '/api/documents/expiring' },
    ]

    for (const h of handlers) {
      const okRes = await h.fn(new Request(`http://localhost${h.path}`))
      expect(okRes.status, `${h.name} 200`).toBe(200)
      const okJson = await okRes.json()
      expect(okJson.page).toBe(1)
      expect(okJson.pageSize).toBe(25)
      expect(typeof okJson.total).toBe('number')

      const badRes = await h.fn(new Request(`http://localhost${h.path}?pageSize=15`))
      expect(badRes.status, `${h.name} invalid pageSize 400`).toBe(400)
    }
  })

  it('OPT03-F01: count queries match filtered totals, empty results, multi-page distinctness, and company isolation', async () => {
    currentAuthUser = { id: caAUserId, role: 'COMPANY_ADMIN', employeeId: null }

    // 1. Employees: excludes instBId (3 rows) from scoped total (32) and empty search returns 0
    const empAllRes = await employeesGET(new Request('http://localhost/api/employees?pageSize=100'))
    const empAll = await empAllRes.json()
    expect(empAll.total).toBe(32)
    expect(empAll.data.some((e: { employeeCode: string }) => e.employeeCode.startsWith(`${PREFIX}EB`))).toBe(false)

    const empEmptyRes = await employeesGET(new Request(`http://localhost/api/employees?q=${PREFIX}NO_MATCH`))
    const empEmpty = await empEmptyRes.json()
    expect(empEmpty.total).toBe(0)
    expect(empEmpty.data).toEqual([])

    const empActiveRes = await employeesGET(new Request('http://localhost/api/employees?status=ACTIVE&pageSize=100'))
    const empActive = await empActiveRes.json()
    expect(empActive.total).toBe(31)
    expect(empActive.data).toHaveLength(31)

    // 2. Students: excludes instBId student (stu_b1) and matches archived filter total (1)
    const stuEmptyRes = await studentsGET(new Request(`http://localhost/api/students?q=${PREFIX}SB01`))
    const stuEmpty = await stuEmptyRes.json()
    expect(stuEmpty.total).toBe(0)
    expect(stuEmpty.data).toEqual([])

    const stuArchRes = await studentsGET(new Request('http://localhost/api/students?view=archived'))
    const stuArch = await stuArchRes.json()
    expect(stuArch.total).toBe(1)
    expect(stuArch.data[0].id).toBe(`${PREFIX}stu_arch`)

    // 3. Fees: excludes instBId fee (fee_b1), matches filtered status totals, and page 1/2 are disjoint
    const feePendingRes = await feesGET(new Request('http://localhost/api/fees?status=PENDING'))
    const feePending = await feePendingRes.json()
    expect(feePending.total).toBe(1)
    expect(feePending.data).toHaveLength(1)

    const feeEmptyRes = await feesGET(new Request(`http://localhost/api/fees?q=${PREFIX}INVB1`))
    const feeEmpty = await feeEmptyRes.json()
    expect(feeEmpty.total).toBe(0)
    expect(feeEmpty.data).toEqual([])

    const feeP1 = await (await feesGET(new Request('http://localhost/api/fees?page=1&pageSize=10'))).json()
    const feeP2 = await (await feesGET(new Request('http://localhost/api/fees?page=2&pageSize=10'))).json()
    expect(feeP1.total).toBe(30)
    expect(feeP2.total).toBe(30)
    const p1Ids = new Set(feeP1.data.map((f: { id: string }) => f.id))
    expect(feeP2.data.some((f: { id: string }) => p1Ids.has(f.id))).toBe(false)
  })
})
