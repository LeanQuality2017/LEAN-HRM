import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import { PrismaClient, Prisma } from '@prisma/client'
import {
  resolveCompanyPayRuleForPeriod,
  resolveRegularisationWindowDays,
  DEFAULT_REGULARISATION_WINDOW_DAYS,
} from '@/lib/payroll/policy'
import { getCompanyPayrollCycle } from '@/lib/payroll/cycle'

const TEST_DB_URL = process.env.TEST_DATABASE_URL

describe.skipIf(!TEST_DB_URL)('Cutoff & Regularisation Policy DB Defaults and Boundaries (unihr_test)', () => {
  const prisma = new PrismaClient({
    datasources: { db: { url: TEST_DB_URL } },
  })

  const suffix = `regpol_${Date.now()}`
  let compDefaultId = ''
  let compCustomId = ''
  let compVersionedId = ''

  beforeAll(async () => {
    const [cDef, cCust, cVer] = await Promise.all([
      prisma.company.create({
        data: { code: `RD_${suffix}`.slice(0, 20), name: 'Reg Default Co', type: 'NORMAL', timezone: 'Asia/Kolkata' },
      }),
      prisma.company.create({
        data: { code: `RC_${suffix}`.slice(0, 20), name: 'Reg Custom Co', type: 'NORMAL', timezone: 'Asia/Kolkata' },
      }),
      prisma.company.create({
        data: { code: `RV_${suffix}`.slice(0, 20), name: 'Reg Versioned Co', type: 'NORMAL', timezone: 'Asia/Kolkata' },
      }),
    ])
    compDefaultId = cDef.id
    compCustomId = cCust.id
    compVersionedId = cVer.id
  })

  afterAll(async () => {
    await prisma.company.deleteMany({
      where: { id: { in: [compDefaultId, compCustomId, compVersionedId].filter(Boolean) } },
    })
    await prisma.$disconnect()
  })

  it('uses DB defaults cutoff=31 (month-end), regularisationWindowDays=7, otMultiplier=0.00', async () => {
    const created = await prisma.companyPayRule.create({
      data: { companyId: compDefaultId },
    })
    expect(created.payrollCutoffDay).toBe(31)
    expect(created.regularisationWindowDays).toBe(7)
    expect(created.otMultiplier.toFixed(2)).toBe('0.00')
    expect(resolveRegularisationWindowDays(created)).toBe(7)
  })

  it('preserves explicit custom values (e.g. 25 cutoff, 15 window, 1.50 OT) and never falls back to 30 when 7', async () => {
    const custom = await prisma.companyPayRule.create({
      data: {
        companyId: compCustomId,
        payrollCutoffDay: 25,
        regularisationWindowDays: 15,
        otMultiplier: new Prisma.Decimal('1.50'),
      },
    })
    expect(custom.payrollCutoffDay).toBe(25)
    expect(custom.regularisationWindowDays).toBe(15)
    expect(custom.otMultiplier.toFixed(2)).toBe('1.50')
    expect(resolveRegularisationWindowDays(custom)).toBe(15)
    expect(resolveRegularisationWindowDays({ regularisationWindowDays: 7 })).toBe(7)
    expect(resolveRegularisationWindowDays(null)).toBe(DEFAULT_REGULARISATION_WINDOW_DAYS)
  })

  it('resolves future-effective regularisation window without altering earlier period', async () => {
    await prisma.companyPayRuleVersion.createMany({
      data: [
        {
          companyId: compVersionedId,
          workingDaysBasis: 'FIXED_30',
          lopDeductionMode: 'BASIC',
          otMultiplier: new Prisma.Decimal('0.00'),
          payrollCutoffDay: 31,
          regularisationWindowDays: 7,
          currency: 'INR',
          timezone: 'Asia/Kolkata',
          effectiveFrom: new Date('2026-12-01T00:00:00.000Z'),
          changeReason: 'Approved December baseline policy',
        },
        {
          companyId: compVersionedId,
          workingDaysBasis: 'FIXED_30',
          lopDeductionMode: 'BASIC',
          otMultiplier: new Prisma.Decimal('0.00'),
          payrollCutoffDay: 31,
          regularisationWindowDays: 14,
          currency: 'INR',
          timezone: 'Asia/Kolkata',
          effectiveFrom: new Date('2027-01-01T00:00:00.000Z'),
          changeReason: 'Future January window increase to 14 days',
        },
      ],
    })

    // Cross-year check: Dec 2026 uses 7-day window; Jan 2027 uses 14-day window
    const dec = await resolveCompanyPayRuleForPeriod(prisma, compVersionedId, 2026, 12)
    const jan = await resolveCompanyPayRuleForPeriod(prisma, compVersionedId, 2027, 1)
    expect(resolveRegularisationWindowDays(dec)).toBe(7)
    expect(resolveRegularisationWindowDays(jan)).toBe(14)
  })

  it('handles month-end cutoff (31) accurately across Feb, leap Feb, 30-day and 31-day months', () => {
    expect(getCompanyPayrollCycle({ payrollCutoffDay: 31 }, 2027, 2).totalDays).toBe(28)
    expect(getCompanyPayrollCycle({ payrollCutoffDay: 31 }, 2028, 2).totalDays).toBe(29)
    expect(getCompanyPayrollCycle({ payrollCutoffDay: 31 }, 2027, 4).totalDays).toBe(30)
    expect(getCompanyPayrollCycle({ payrollCutoffDay: 31 }, 2027, 1).totalDays).toBe(31)
  })
})
