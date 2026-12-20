import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import { PrismaClient, Prisma } from '@prisma/client'
import { getCompanyPayrollReadiness } from '@/lib/payroll/readiness'

const TEST_DB_URL = process.env.TEST_DATABASE_URL

describe.skipIf(!TEST_DB_URL)('getCompanyPayrollReadiness integration (unihr_test)', () => {
  const prisma = new PrismaClient({
    datasources: { db: { url: TEST_DB_URL } },
  })

  const suffix = `p08b4b_${Date.now()}`
  let compUnconfiguredId = ''
  let compReadyId = ''
  let compReviewId = ''
  let compEmptyId = ''
  let compSentinelId = ''
  let empIds: string[] = []

  async function snapshotScopedState(companyIds: string[], employeeIds: string[]) {
    const [payRules, structures, statutory] = await Promise.all([
      prisma.companyPayRule.findMany({
        where: { companyId: { in: companyIds } },
        orderBy: { id: 'asc' },
        select: {
          id: true,
          companyId: true,
          workingDaysBasis: true,
          lopDeductionMode: true,
          otMultiplier: true,
          payrollCutoffDay: true,
          regularisationWindowDays: true,
          currency: true,
          timezone: true,
          updatedAt: true,
        },
      }),
      prisma.salaryStructure.findMany({
        where: { OR: [{ companyId: { in: companyIds } }, { employeeId: { in: employeeIds } }] },
        orderBy: { id: 'asc' },
        select: {
          id: true,
          companyId: true,
          employeeId: true,
          effectiveFrom: true,
          effectiveTo: true,
          versionNumber: true,
          updatedAt: true,
        },
      }),
      prisma.statutoryProfile.findMany({
        where: { employeeId: { in: employeeIds } },
        orderBy: { id: 'asc' },
        select: {
          id: true,
          employeeId: true,
          pfApplicable: true,
          pfCeiling: true,
          esiApplicable: true,
          ptState: true,
          tdsRegime: true,
          updatedAt: true,
        },
      }),
    ])
    return { payRules, structures, statutory }
  }

  async function createSyntheticEmployee(code: string, userEmail: string) {
    const user = await prisma.user.create({
      data: {
        email: userEmail,
        name: `Synthetic ${code}`,
        passwordHash: 'not-used-in-test',
        role: 'EMPLOYEE',
        isActive: true,
      },
    })
    return prisma.employee.create({
      data: {
        userId: user.id,
        employeeCode: code,
        designation: 'Engineer',
        status: 'ACTIVE',
        baseSalary: new Prisma.Decimal('0.00'),
      },
    })
  }

  beforeAll(async () => {
    const [cUnconf, cReady, cReview, cEmpty, cSentinel] = await Promise.all([
      prisma.company.create({
        data: { code: `U_${suffix}`.slice(0, 20), name: 'Test Unconfigured Co', type: 'NORMAL', timezone: 'Asia/Kolkata' },
      }),
      prisma.company.create({
        data: { code: `R_${suffix}`.slice(0, 20), name: 'Test Ready Co', type: 'NORMAL', timezone: 'Asia/Kolkata' },
      }),
      prisma.company.create({
        data: { code: `V_${suffix}`.slice(0, 20), name: 'Test Review Co', type: 'NORMAL', timezone: 'Asia/Kolkata' },
      }),
      prisma.company.create({
        data: { code: `E_${suffix}`.slice(0, 20), name: 'Test Empty Co', type: 'NORMAL', timezone: 'Asia/Kolkata' },
      }),
      prisma.company.create({
        data: { code: `S_${suffix}`.slice(0, 20), name: 'Test Sentinel Co', type: 'NORMAL', timezone: 'Asia/Kolkata' },
      }),
    ])

    compUnconfiguredId = cUnconf.id
    compReadyId = cReady.id
    compReviewId = cReview.id
    compEmptyId = cEmpty.id
    compSentinelId = cSentinel.id

    await prisma.companyPayRule.createMany({
      data: [
        {
          companyId: compReadyId,
          workingDaysBasis: 'FIXED_30',
          lopDeductionMode: 'BASIC',
          otMultiplier: new Prisma.Decimal('0.00'),
          payrollCutoffDay: 31,
          regularisationWindowDays: 7,
          currency: 'INR',
          timezone: 'Asia/Kolkata',
        },
        {
          companyId: compReviewId,
          workingDaysBasis: 'FIXED_30',
          lopDeductionMode: 'BASIC',
          otMultiplier: new Prisma.Decimal('1.50'),
          payrollCutoffDay: 31,
          regularisationWindowDays: 7,
          currency: 'INR',
          timezone: 'Asia/Kolkata',
        },
        {
          companyId: compSentinelId,
          workingDaysBasis: 'FIXED_30',
          lopDeductionMode: 'BASIC',
          otMultiplier: new Prisma.Decimal('0.00'),
          payrollCutoffDay: 31,
          regularisationWindowDays: 7,
          currency: 'INR',
          timezone: 'Asia/Kolkata',
        },
      ],
    })

    // Shared employee assigned to both Ready and Review companies (explicit company-owned structures per company)
    const empValid = await createSyntheticEmployee(`EMP_V_${suffix}`, `v_${suffix}@example.invalid`)
    for (const targetCompanyId of [compReadyId, compReviewId]) {
      await prisma.salaryStructure.create({
        data: {
          companyId: targetCompanyId,
          employeeId: empValid.id,
          effectiveFrom: new Date('2026-01-01T00:00:00.000Z'),
          components: {
            create: [
              { name: 'BASIC', type: 'EARNING', amount: new Prisma.Decimal('20000.00') },
              { name: 'HRA', type: 'EARNING', amount: new Prisma.Decimal('8000.00') },
            ],
          },
        },
      })
    }
    await prisma.statutoryProfile.create({
      data: { employeeId: empValid.id, tdsRegime: 'NEW', ptState: 'TN' },
    })

    // Employee with missing structure and no statutory profile (in Unconfigured Co)
    const empMissing = await createSyntheticEmployee(`EMP_M_${suffix}`, `m_${suffix}@example.invalid`)

    // Employee with duplicate BASIC and missing TDS regime (in Review Co)
    const empDup = await createSyntheticEmployee(`EMP_D_${suffix}`, `d_${suffix}@example.invalid`)
    await prisma.salaryStructure.create({
      data: {
        employeeId: empDup.id,
        effectiveFrom: new Date('2026-01-01T00:00:00.000Z'),
        components: {
          create: [
            { name: 'BASIC', type: 'EARNING', amount: new Prisma.Decimal('10000.00') },
            { name: 'basic', type: 'EARNING', amount: new Prisma.Decimal('5000.00') },
          ],
        },
      },
    })
    await prisma.statutoryProfile.create({
      data: { employeeId: empDup.id, tdsRegime: '', ptState: 'TN' },
    })

    // Controlled sentinel employee in an unrelated company to catch cross-company writes
    const empSentinel = await createSyntheticEmployee(`EMP_S_${suffix}`, `s_${suffix}@example.invalid`)
    await prisma.salaryStructure.create({
      data: {
        companyId: compSentinelId,
        employeeId: empSentinel.id,
        effectiveFrom: new Date('2026-01-01T00:00:00.000Z'),
        components: {
          create: [{ name: 'BASIC', type: 'EARNING', amount: new Prisma.Decimal('25000.00') }],
        },
      },
    })
    await prisma.statutoryProfile.create({
      data: { employeeId: empSentinel.id, tdsRegime: 'NEW', ptState: 'TN' },
    })

    empIds = [empValid.id, empMissing.id, empDup.id, empSentinel.id]

    await prisma.employeeCompanyAssignment.createMany({
      data: [
        { employeeId: empValid.id, companyId: compReadyId, isPrimary: true },
        { employeeId: empValid.id, companyId: compReviewId, isPrimary: false },
        { employeeId: empMissing.id, companyId: compUnconfiguredId, isPrimary: true },
        { employeeId: empDup.id, companyId: compReviewId, isPrimary: true },
        { employeeId: empSentinel.id, companyId: compSentinelId, isPrimary: true },
      ],
    })
  })

  afterAll(async () => {
    const compIds = [compUnconfiguredId, compReadyId, compReviewId, compEmptyId, compSentinelId].filter(Boolean)
    const users = await prisma.user.findMany({
      where: { email: { endsWith: `${suffix}@example.invalid` } },
      select: { id: true },
    })
    const userIds = users.map((u) => u.id)
    if (compIds.length > 0) {
      await prisma.salaryStructure.deleteMany({ where: { companyId: { in: compIds } } })
    }
    if (userIds.length > 0) {
      await prisma.employee.deleteMany({ where: { userId: { in: userIds } } })
      await prisma.user.deleteMany({ where: { id: { in: userIds } } })
    }
    if (compIds.length > 0) {
      await prisma.company.deleteMany({ where: { id: { in: compIds } } })
    }
    await prisma.$disconnect()
  })

  it('evaluates company-scoped readiness without mutating DB state', async () => {
    const scopedCompanyIds = [compUnconfiguredId, compReadyId, compReviewId, compEmptyId, compSentinelId]
    const beforeSnapshot = await snapshotScopedState(scopedCompanyIds, empIds)

    const [rUnconf, rReady, rReview, rEmpty] = await Promise.all([
      getCompanyPayrollReadiness(compUnconfiguredId, { client: prisma }),
      getCompanyPayrollReadiness(compReadyId, { client: prisma }),
      getCompanyPayrollReadiness(compReviewId, { client: prisma }),
      getCompanyPayrollReadiness(compEmptyId, { client: prisma }),
    ])

    expect(rUnconf?.configurationState).toBe('NOT_CONFIGURED')
    expect(rUnconf?.policy.stored).toBeNull()
    expect(rUnconf?.salary.activeEmployees).toBe(1)
    expect(rUnconf?.salary.missingSalaryStructure).toBe(1)
    expect(rUnconf?.statutory.missingStatutoryProfile).toBe(1)

    expect(rReady?.configurationState).toBe('CONFIGURED')
    expect(rReady?.overallStatus).toBe('READY')
    expect(rReady?.salary.activeEmployees).toBe(1)
    expect(rReady?.salary.validBasicStructure).toBe(1)

    // Shared employee counted in both Ready and Review companies
    expect(rReview?.configurationState).toBe('REQUIRES_REVIEW')
    expect(rReview?.salary.activeEmployees).toBe(2)
    expect(rReview?.salary.validBasicStructure).toBe(1)
    expect(rReview?.salary.duplicateBasicComponents).toBe(1)
    expect(rReview?.statutory.missingTdsRegime).toBe(1)

    expect(rEmpty?.salary.activeEmployees).toBe(0)
    expect(rEmpty?.overallStatus).toBe('NOT_CONFIGURED')

    // Zero database mutation check (fixture-scoped + sentinel company, detects inserts/updates/deletes)
    const afterSnapshot = await snapshotScopedState(scopedCompanyIds, empIds)
    expect(afterSnapshot).toEqual(beforeSnapshot)
  })
})
