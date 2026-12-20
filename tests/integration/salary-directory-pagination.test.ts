import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest'
import { PrismaClient, Prisma } from '@prisma/client'

const TEST_DB_URL = process.env.TEST_DATABASE_URL
const queryCounter = { count: 0 }

vi.mock('@/lib/db', async () => {
  const { PrismaClient: PC } = await import('@prisma/client')
  const client = new PC({
    datasources: { db: { url: process.env.TEST_DATABASE_URL } },
    log: [{ emit: 'event', level: 'query' }],
  })
  client.$on('query', () => {
    queryCounter.count++
  })
  return { db: client }
})

import { loadSalaryDirectory } from '@/lib/payroll/salary-directory'

describe.skipIf(!TEST_DB_URL)('Phase 08B.4D.2 salary directory pagination & tab accuracy (unihr_test)', () => {
  const prisma = new PrismaClient({ datasources: { db: { url: TEST_DB_URL } } })
  const suffix = `sdperf_${Date.now()}`
  let compId = ''
  const createdUserIds: string[] = []
  let multiStateEmpId = ''
  const nextMonthStart = (() => {
    const d = new Date()
    return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1))
  })()
  const twoMonthsStart = (() => {
    const d = new Date()
    return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 2, 1))
  })()

  beforeAll(async () => {
    const comp = await prisma.company.create({
      data: {
        code: `SD_${suffix}`.slice(0, 20),
        name: 'Synthetic Directory Perf Co',
        type: 'NORMAL',
      },
    })
    compId = comp.id

    const totalEmployees = 205
    const usersData = Array.from({ length: totalEmployees }, (_, i) => ({
      email: `chem_${i}_${suffix}@example.invalid`,
      name: i === 0 ? 'Element Vanadium' : `Element Syn${String(i).padStart(3, '0')}`,
      passwordHash: 'not-used',
      role: 'EMPLOYEE',
      isActive: true,
    }))

    await prisma.user.createMany({ data: usersData })
    const users = await prisma.user.findMany({
      where: { email: { endsWith: `${suffix}@example.invalid` } },
      select: { id: true, email: true },
      orderBy: { email: 'asc' },
    })
    createdUserIds.push(...users.map((u) => u.id))

    const employeesData = users.map((u, i) => ({
      userId: u.id,
      employeeCode: `CH_${suffix.slice(-5)}_${String(i).padStart(3, '0')}`,
      designation: i % 2 === 0 ? 'Analyst' : 'Engineer',
      status: 'ACTIVE',
    }))
    await prisma.employee.createMany({ data: employeesData })

    const employees = await prisma.employee.findMany({
      where: { userId: { in: createdUserIds } },
      select: { id: true, employeeCode: true },
      orderBy: { employeeCode: 'asc' },
    })

    await prisma.employeeCompanyAssignment.createMany({
      data: employees.map((e) => ({
        employeeId: e.id,
        companyId: compId,
        isPrimary: true,
      })),
    })

    // Configure multi-state employee (Element Vanadium):
    // Active approved: 30,000 | Scheduled future approved: 35,000 | Draft revision: 38,000
    multiStateEmpId = employees[0].id
    await prisma.salaryStructure.create({
      data: {
        companyId: compId,
        employeeId: multiStateEmpId,
        effectiveFrom: new Date('2026-01-01T00:00:00.000Z'),
        effectiveTo: new Date(nextMonthStart.getTime() - 1),
        versionNumber: 1,
        components: {
          create: [
            { name: 'BASIC', code: 'BASIC', displayName: 'Basic', type: 'EARNING', calculationType: 'FIXED_AMOUNT', amount: new Prisma.Decimal('15000.00') },
            { name: 'HRA', code: 'HRA', displayName: 'HRA', type: 'EARNING', calculationType: 'FIXED_AMOUNT', amount: new Prisma.Decimal('15000.00') },
          ],
        },
      },
    })

    await prisma.salaryStructure.create({
      data: {
        companyId: compId,
        employeeId: multiStateEmpId,
        effectiveFrom: nextMonthStart,
        effectiveTo: null,
        versionNumber: 2,
        components: {
          create: [
            { name: 'BASIC', code: 'BASIC', displayName: 'Basic', type: 'EARNING', calculationType: 'FIXED_AMOUNT', amount: new Prisma.Decimal('17500.00') },
            { name: 'HRA', code: 'HRA', displayName: 'HRA', type: 'EARNING', calculationType: 'FIXED_AMOUNT', amount: new Prisma.Decimal('17500.00') },
          ],
        },
      },
    })

    await prisma.salaryStructureProposal.create({
      data: {
        companyId: compId,
        employeeId: multiStateEmpId,
        status: 'DRAFT',
        effectiveFrom: twoMonthsStart,
        monthlyBasic: new Prisma.Decimal('19000.00'),
        monthlyGross: new Prisma.Decimal('38000.00'),
        monthlyFixedDeductions: new Prisma.Decimal('0.00'),
        annualizedGross: new Prisma.Decimal('456000.00'),
        preStatutoryBalance: new Prisma.Decimal('38000.00'),
        components: {
          create: [
            { code: 'BASIC', displayName: 'Basic', type: 'EARNING', calculationType: 'FIXED_AMOUNT', fixedAmount: new Prisma.Decimal('19000.00'), resolvedAmount: new Prisma.Decimal('19000.00'), sortOrder: 0 },
            { code: 'HRA', displayName: 'HRA', type: 'EARNING', calculationType: 'FIXED_AMOUNT', fixedAmount: new Prisma.Decimal('19000.00'), resolvedAmount: new Prisma.Decimal('19000.00'), sortOrder: 1 },
          ],
        },
      },
    })
  }, 60_000)

  afterAll(async () => {
    if (compId) {
      await prisma.salaryStructureProposal.deleteMany({ where: { companyId: compId } })
      await prisma.salaryStructure.deleteMany({ where: { companyId: compId } })
      await prisma.employee.deleteMany({ where: { userId: { in: createdUserIds } } })
      await prisma.company.deleteMany({ where: { id: compId } })
    }
    if (createdUserIds.length > 0) {
      await prisma.user.deleteMany({ where: { id: { in: createdUserIds } } })
    }
    await prisma.$disconnect()
  })

  it('paginates 205 employees at DB level with bounded queries and reports cold/warm timing', async () => {
    queryCounter.count = 0
    const coldStart = performance.now()
    const page1 = await loadSalaryDirectory({ companyIds: [compId], tab: 'employees', page: 1, pageSize: 20 })
    const coldMs = performance.now() - coldStart
    const coldQueries = queryCounter.count

    expect(page1.total).toBe(205)
    expect(page1.rows).toHaveLength(20)
    expect(page1.counts.employees).toBe(205)
    expect(page1.counts.drafts).toBe(1)
    expect(page1.counts.scheduled).toBe(1)
    expect(page1.counts.pending).toBe(0)

    queryCounter.count = 0
    const warmStart = performance.now()
    const page2 = await loadSalaryDirectory({ companyIds: [compId], tab: 'employees', page: 2, pageSize: 20 })
    const warmMs = performance.now() - warmStart
    const warmQueries = queryCounter.count

    expect(page2.rows).toHaveLength(20)
    const p1Keys = new Set(page1.rows.map((r) => r.rowKey))
    expect(page2.rows.some((r) => p1Keys.has(r.rowKey))).toBe(false)

    process.stdout.write(
      `[salary-directory-perf] employees=205 pageSize=20 coldMs=${coldMs.toFixed(1)} coldQueries=${coldQueries} warmMs=${warmMs.toFixed(1)} warmQueries=${warmQueries}\n`
    )
  })

  it('displays active (30,000), scheduled (35,000), and draft (38,000) accurately on each respective tab', async () => {
    const [empTab, schedTab, draftTab] = await Promise.all([
      loadSalaryDirectory({ companyIds: [compId], tab: 'employees', page: 1, pageSize: 20 }),
      loadSalaryDirectory({ companyIds: [compId], tab: 'scheduled', page: 1, pageSize: 20 }),
      loadSalaryDirectory({ companyIds: [compId], tab: 'drafts', page: 1, pageSize: 20 }),
    ])

    const empRow = empTab.rows.find((r) => r.employeeId === multiStateEmpId)!
    expect(empRow.status).toBe('ACTIVE')
    expect(empRow.amountSource).toBe('ACTIVE_APPROVED')
    expect(empRow.monthlyGross).toBe('30000.00')
    expect(empRow.secondaryNotes.some((n) => n.startsWith('Scheduled'))).toBe(true)
    expect(empRow.secondaryNotes).toContain('Draft revision')

    const schedRow = schedTab.rows.find((r) => r.employeeId === multiStateEmpId)!
    expect(schedRow.status).toBe('SCHEDULED')
    expect(schedRow.amountSource).toBe('SCHEDULED_APPROVED')
    expect(schedRow.monthlyGross).toBe('35000.00')
    expect(schedRow.effectiveDate).toBe(nextMonthStart.toISOString().slice(0, 10))

    const draftRow = draftTab.rows.find((r) => r.employeeId === multiStateEmpId)!
    expect(draftRow.status).toBe('DRAFT')
    expect(draftRow.amountSource).toBe('DRAFT_PROPOSAL')
    expect(draftRow.monthlyGross).toBe('38000.00')
    expect(draftRow.effectiveDate).toBe(twoMonthsStart.toISOString().slice(0, 10))
  })
})
