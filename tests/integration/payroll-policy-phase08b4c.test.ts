import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import { PrismaClient, Prisma } from '@prisma/client'
import {
  resolveCompanyPayRuleForPeriod,
  getCompanyPayrollPolicyState,
  parseEffectiveMonth,
  getNextPayrollMonth,
} from '@/lib/payroll/policy'

const TEST_DB_URL = process.env.TEST_DATABASE_URL

describe.skipIf(!TEST_DB_URL)('Phase 08B.4C DB migrations, OT default & policy versioning (unihr_test)', () => {
  const prisma = new PrismaClient({
    datasources: { db: { url: TEST_DB_URL } },
  })

  const suffix = `p08b4c_${Date.now()}`
  let compDefaultOtId = ''
  let compExistingOtId = ''
  let actorUserId = ''

  beforeAll(async () => {
    const [cDef, cExist, user] = await Promise.all([
      prisma.company.create({
        data: { code: `D_${suffix}`.slice(0, 20), name: 'Test Default OT Co', type: 'NORMAL', timezone: 'Asia/Kolkata' },
      }),
      prisma.company.create({
        data: { code: `X_${suffix}`.slice(0, 20), name: 'Test Existing OT Co', type: 'NORMAL', timezone: 'Asia/Kolkata' },
      }),
      prisma.user.create({
        data: {
          email: `sa_${suffix}@example.invalid`,
          name: 'Synthetic Policy Admin',
          passwordHash: 'not-used',
          role: 'SUPER_ADMIN',
          isActive: true,
        },
      }),
    ])
    compDefaultOtId = cDef.id
    compExistingOtId = cExist.id
    actorUserId = user.id
  })

  afterAll(async () => {
    const compIds = [compDefaultOtId, compExistingOtId].filter(Boolean)
    if (compIds.length > 0) {
      await prisma.company.deleteMany({ where: { id: { in: compIds } } })
    }
    if (actorUserId) {
      await prisma.user.deleteMany({ where: { id: actorUserId } })
    }
    await prisma.$disconnect()
  })

  it('defaults new CompanyPayRule.otMultiplier to 0.00 and preserves explicit 1.50', async () => {
    // Insert omitting otMultiplier so the PostgreSQL column DEFAULT is exercised
    const insertedDefault = await prisma.companyPayRule.create({
      data: { companyId: compDefaultOtId },
    })
    expect(insertedDefault.otMultiplier.toFixed(2)).toBe('0.00')

    // Insert explicitly setting 1.50 to verify preservation
    const insertedExplicit = await prisma.companyPayRule.create({
      data: {
        companyId: compExistingOtId,
        otMultiplier: new Prisma.Decimal('1.50'),
        workingDaysBasis: 'CALENDAR',
        lopDeductionMode: 'GROSS',
      },
    })
    expect(insertedExplicit.otMultiplier.toFixed(2)).toBe('1.50')
  })

  it('enforces unique (companyId, effectiveFrom), preserves current period rule, and records policy history', async () => {
    const nextMonth = getNextPayrollMonth(new Date(), 'Asia/Kolkata')
    const effectiveFrom = parseEffectiveMonth(nextMonth)

    // Schedule a future version for compExistingOtId
    const v1 = await prisma.companyPayRuleVersion.create({
      data: {
        companyId: compExistingOtId,
        workingDaysBasis: 'FIXED_30',
        lopDeductionMode: 'BASIC',
        lopDivisor: null,
        otMultiplier: new Prisma.Decimal('0.00'),
        payrollCutoffDay: 31,
        regularisationWindowDays: 30,
        currency: 'INR',
        timezone: 'Asia/Kolkata',
        effectiveFrom,
        changeReason: 'Future adoption of approved FIXED_30 BASIC policy',
        createdById: actorUserId,
      },
    })

    // Duplicate effective period rejected by PostgreSQL unique constraint
    await expect(
      prisma.companyPayRuleVersion.create({
        data: {
          companyId: compExistingOtId,
          workingDaysBasis: 'FIXED_30',
          lopDeductionMode: 'BASIC',
          lopDivisor: null,
          otMultiplier: new Prisma.Decimal('0.00'),
          payrollCutoffDay: 25,
          regularisationWindowDays: 30,
          currency: 'INR',
          timezone: 'Asia/Kolkata',
          effectiveFrom,
          changeReason: 'Duplicate effective period should fail',
          createdById: actorUserId,
        },
      })
    ).rejects.toThrow()

    // Current month still resolves to legacy CompanyPayRule (1.50 OT, CALENDAR, GROSS)
    const now = new Date()
    const currentResolved = await resolveCompanyPayRuleForPeriod(
      prisma,
      compExistingOtId,
      now.getUTCFullYear(),
      now.getUTCMonth() + 1
    )
    expect(currentResolved?.source).toBe('LEGACY')
    expect(currentResolved?.otMultiplier).toBe('1.50')
    expect(currentResolved?.workingDaysBasis).toBe('CALENDAR')

    // Future month resolves to the scheduled version (0.00 OT, FIXED_30, BASIC)
    const futureYear = effectiveFrom.getUTCFullYear()
    const futureMonth = effectiveFrom.getUTCMonth() + 1
    const futureResolved = await resolveCompanyPayRuleForPeriod(
      prisma,
      compExistingOtId,
      futureYear,
      futureMonth
    )
    expect(futureResolved?.source).toBe('VERSION')
    expect(futureResolved?.versionId).toBe(v1.id)
    expect(futureResolved?.otMultiplier).toBe('0.00')
    expect(futureResolved?.workingDaysBasis).toBe('FIXED_30')
    expect(futureResolved?.effectiveLopDivisor).toBe('30')

    // History state reports scheduled entry with actor name and diffs
    const state = await getCompanyPayrollPolicyState(prisma, compExistingOtId, 'Asia/Kolkata', now)
    expect(state.scheduledPolicies).toHaveLength(1)
    expect(state.scheduledPolicies[0].actorName).toBe('Synthetic Policy Admin')
    expect(state.scheduledPolicies[0].changedFields.some((d) => d.field === 'otMultiplier')).toBe(true)
  })

  it('resolves multi-version policies accurately and works with version-only company (no legacy CompanyPayRule)', async () => {
    const compVersionOnly = await prisma.company.create({
      data: {
        code: `VO_${suffix}`.slice(0, 20),
        name: 'Test Version Only Co',
        type: 'NORMAL',
        timezone: 'Asia/Kolkata',
      },
    })

    try {
      // Version 1: effective Jan 2027 (FIXED_30, BASIC, 0.00 OT, cutoff 25)
      await prisma.companyPayRuleVersion.create({
        data: {
          companyId: compVersionOnly.id,
          workingDaysBasis: 'FIXED_30',
          lopDeductionMode: 'BASIC',
          lopDivisor: null,
          otMultiplier: new Prisma.Decimal('0.00'),
          payrollCutoffDay: 25,
          regularisationWindowDays: 30,
          currency: 'INR',
          timezone: 'Asia/Kolkata',
          effectiveFrom: new Date('2027-01-01T00:00:00.000Z'),
          changeReason: 'Version 1 baseline policy without legacy row',
          createdById: actorUserId,
        },
      })

      // Version 2: effective Mar 2027 (FIXED_30, BASIC, 0.00 OT, month-end cutoff 31)
      await prisma.companyPayRuleVersion.create({
        data: {
          companyId: compVersionOnly.id,
          workingDaysBasis: 'FIXED_30',
          lopDeductionMode: 'BASIC',
          lopDivisor: null,
          otMultiplier: new Prisma.Decimal('0.00'),
          payrollCutoffDay: 31,
          regularisationWindowDays: 15,
          currency: 'INR',
          timezone: 'Asia/Kolkata',
          effectiveFrom: new Date('2027-03-01T00:00:00.000Z'),
          changeReason: 'Version 2 switches to month-end cutoff',
          createdById: actorUserId,
        },
      })

      // Period before V1 with no legacy row resolves to null
      expect(await resolveCompanyPayRuleForPeriod(prisma, compVersionOnly.id, 2026, 12)).toBeNull()

      // Feb 2027 resolves to V1 (cutoff 25, reg 30)
      const feb = await resolveCompanyPayRuleForPeriod(prisma, compVersionOnly.id, 2027, 2)
      expect(feb?.source).toBe('VERSION')
      expect(feb?.payrollCutoffDay).toBe(25)
      expect(feb?.regularisationWindowDays).toBe(30)

      // Mar 2027 resolves to V2 (cutoff 31, reg 15)
      const mar = await resolveCompanyPayRuleForPeriod(prisma, compVersionOnly.id, 2027, 3)
      expect(mar?.source).toBe('VERSION')
      expect(mar?.payrollCutoffDay).toBe(31)
      expect(mar?.regularisationWindowDays).toBe(15)
    } finally {
      await prisma.company.deleteMany({ where: { id: compVersionOnly.id } })
    }
  })
})
