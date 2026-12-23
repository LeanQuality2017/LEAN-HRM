import { describe, it, expect } from 'vitest'
import { Prisma } from '@prisma/client'
import { computePayslip, PayrollCalculationError } from '@/lib/payroll/engine'
import { summarizeAttendance } from '@/lib/payroll/inputs'

function makeStructure(
  components: Array<{ name: string; type?: 'EARNING' | 'DEDUCTION'; amount: string }>,
  effectiveFrom = '2023-01-01T00:00:00.000Z'
) {
  return [
    {
      effectiveFrom: new Date(effectiveFrom),
      components: components.map((c) => ({
        name: c.name,
        type: c.type ?? 'EARNING',
        amount: new Prisma.Decimal(c.amount),
      })),
    },
  ]
}

const standardEmp = (id = 'emp_hydrogen', extra: Record<string, unknown> = {}) => ({
  id,
  salaryStructures: makeStructure([
    { name: 'BASIC', amount: '15000.00' },
    { name: 'HRA', amount: '6000.00' },
    { name: 'OTHER_ALLOWANCE', amount: '9000.00' },
  ]),
  salaryRevisions: [],
  statutoryProfile: {
    pfApplicable: false,
    pfCeiling: false,
    esiApplicable: false,
    ptState: 'TN',
    tdsRegime: 'NEW',
  },
  ...extra,
})

const basicFixed30 = { workingDaysBasis: 'FIXED_30', lopDeductionMode: 'BASIC' }

function parseBreakdown(json: string) {
  return JSON.parse(json) as {
    earnings: Array<{ name: string; amount: string }>
    statutory: {
      pf: { employee: string; employerEpf: string; employerEps: string }
      esi: { employee: string; employer: string }
      professionalTax: string
      tds: string
    }
    attendance: {
      totalMonthDays: string
      paidDays: string
      lopDays: string
      lopDivisor: string
      lopDeductionMode: string
      employmentProrationFactor: string
      unworkedEmploymentDays: string
      attendanceLopDays: string
      basicBeforeLop?: string
      lopDeduction?: string
    }
  }
}

describe('Phase 08B.2 — BASIC LOP + FIXED_30 calculation matrix', () => {
  it('1. full month without LOP preserves full salary', () => {
    const draft = computePayslip({
      runId: 'run_1',
      month: 4,
      year: 2026,
      employee: standardEmp('emp_hydrogen'),
      payRule: basicFixed30,
      summary: { lopDays: 0 },
    })
    expect(draft.gross.toFixed(2)).toBe('30000.00')
    expect(draft.daysPaid.toFixed(2)).toBe('30.00')
    expect(draft.lopDays.toFixed(2)).toBe('0.00')
    const cb = parseBreakdown(draft.componentBreakdown)
    expect(cb.attendance.lopDeductionMode).toBe('BASIC')
    expect(cb.attendance.lopDeduction).toBe('0')
  })

  it('2–4. half-day (0.5), 1-day, 2-day, and 5-day LOP deduct from BASIC only', () => {
    const cases = [
      { lop: '0.5', expectedDed: '250.00', expectedBasic: '14750.00', expectedGross: '29750.00' },
      { lop: '1', expectedDed: '500.00', expectedBasic: '14500.00', expectedGross: '29500.00' },
      { lop: '2', expectedDed: '1000.00', expectedBasic: '14000.00', expectedGross: '29000.00' },
      { lop: '5', expectedDed: '2500.00', expectedBasic: '12500.00', expectedGross: '27500.00' },
    ]
    for (const c of cases) {
      const draft = computePayslip({
        runId: 'run_1',
        month: 4,
        year: 2026,
        employee: standardEmp('emp_helium'),
        payRule: basicFixed30,
        summary: { lopDays: c.lop },
      })
      const cb = parseBreakdown(draft.componentBreakdown)
      expect(new Prisma.Decimal(cb.attendance.lopDeduction ?? 0).toFixed(2)).toBe(c.expectedDed)
      expect(new Prisma.Decimal(cb.earnings.find((e) => e.name === 'BASIC')?.amount ?? 0).toFixed(2)).toBe(c.expectedBasic)
      expect(new Prisma.Decimal(cb.earnings.find((e) => e.name === 'HRA')?.amount ?? 0).toFixed(2)).toBe('6000.00')
      expect(new Prisma.Decimal(cb.earnings.find((e) => e.name === 'OTHER_ALLOWANCE')?.amount ?? 0).toFixed(2)).toBe('9000.00')
      expect(draft.gross.toFixed(2)).toBe(c.expectedGross)
      // Gross - deductions === net (no double LOP deduction)
      expect(draft.gross.sub(draft.deductions).toFixed(2)).toBe(draft.net.toFixed(2))
    }
  })

  it('5. attendance ABSENT plus overlapping unpaid leave deducts 1 BASIC day only', () => {
    const summary = summarizeAttendance(
      [{ date: new Date('2026-04-10T00:00:00.000Z'), status: 'ABSENT', isLop: true, checkIn: null, checkOut: null }],
      [
        {
          status: 'APPROVED',
          startDate: new Date('2026-04-10T00:00:00.000Z'),
          endDate: new Date('2026-04-10T00:00:00.000Z'),
          deductibleDays: 1,
          leaveType: { isUnpaid: true, companyId: 'comp_lqs' },
        },
      ],
      {
        periodStart: new Date('2026-04-01T00:00:00.000Z'),
        periodEnd: new Date('2026-04-30T23:59:59.999Z'),
        companyId: 'comp_lqs',
        timeZone: 'Asia/Kolkata',
      }
    )
    const draft = computePayslip({
      runId: 'run_1',
      month: 4,
      year: 2026,
      employee: standardEmp('emp_lithium'),
      payRule: basicFixed30,
      summary,
    })
    expect(draft.gross.toFixed(2)).toBe('29500.00')
  })

  it('6. cross-month unpaid leave (Jan 29 to Feb 2) deducts 1500 in Jan and 1000 in Feb', () => {
    const leave = {
      status: 'APPROVED',
      startDate: new Date('2026-01-29T00:00:00.000Z'),
      endDate: new Date('2026-02-02T00:00:00.000Z'),
      deductibleDays: 5,
      leaveType: { isUnpaid: true, companyId: 'comp_lqs' },
    }
    const janSum = summarizeAttendance([], [leave], {
      periodStart: new Date('2026-01-01T00:00:00.000Z'),
      periodEnd: new Date('2026-01-31T23:59:59.999Z'),
      companyId: 'comp_lqs',
      timeZone: 'Asia/Kolkata',
    })
    const febSum = summarizeAttendance([], [leave], {
      periodStart: new Date('2026-02-01T00:00:00.000Z'),
      periodEnd: new Date('2026-02-28T23:59:59.999Z'),
      companyId: 'comp_lqs',
      timeZone: 'Asia/Kolkata',
    })
    const jan = computePayslip({ runId: 'r_jan', month: 1, year: 2026, employee: standardEmp('emp_boron'), payRule: basicFixed30, summary: janSum })
    const feb = computePayslip({ runId: 'r_feb', month: 2, year: 2026, employee: standardEmp('emp_boron'), payRule: basicFixed30, summary: febSum })
    expect(jan.gross.toFixed(2)).toBe('28500.00')
    expect(feb.gross.toFixed(2)).toBe('29000.00')
  })

  it('7–10. FIXED_30 preserves full salary across 28, 29 (leap), 30, and 31-day months', () => {
    const months = [
      { month: 2, year: 2026 }, // 28
      { month: 2, year: 2024 }, // 29 leap
      { month: 4, year: 2026 }, // 30
      { month: 1, year: 2026 }, // 31
    ]
    for (const m of months) {
      const draft = computePayslip({
        runId: `r_${m.year}_${m.month}`,
        month: m.month,
        year: m.year,
        employee: standardEmp('emp_carbon'),
        payRule: basicFixed30,
        summary: { lopDays: 0 },
      })
      expect(draft.gross.toFixed(2)).toBe('30000.00')
      expect(draft.daysPaid.toFixed(2)).toBe('30.00')
    }
  })

  it('11–12. mid-month join and exit apply employment proration separately to all components', () => {
    // April 2026 (30 days): joined April 16 -> 15/30 = 0.50 employment proration
    const joinDraft = computePayslip({
      runId: 'r_join',
      month: 4,
      year: 2026,
      employee: standardEmp('emp_nitrogen', { joinedAt: new Date('2026-04-16T00:00:00.000Z') }),
      payRule: basicFixed30,
      summary: { lopDays: 0 },
    })
    expect(joinDraft.gross.toFixed(2)).toBe('15000.00')
    const joinCb = parseBreakdown(joinDraft.componentBreakdown)
    expect(new Prisma.Decimal(joinCb.earnings.find((e) => e.name === 'BASIC')?.amount ?? 0).toFixed(2)).toBe('7500.00')
    expect(new Prisma.Decimal(joinCb.earnings.find((e) => e.name === 'HRA')?.amount ?? 0).toFixed(2)).toBe('3000.00')
    expect(new Prisma.Decimal(joinCb.earnings.find((e) => e.name === 'OTHER_ALLOWANCE')?.amount ?? 0).toFixed(2)).toBe('4500.00')

    // Exited April 15 -> 15/30 = 0.50 employment proration
    const exitDraft = computePayslip({
      runId: 'r_exit',
      month: 4,
      year: 2026,
      employee: standardEmp('emp_oxygen', { exitDate: new Date('2026-04-15T00:00:00.000Z') }),
      payRule: basicFixed30,
      summary: { lopDays: 0 },
    })
    expect(exitDraft.gross.toFixed(2)).toBe('15000.00')
  })

  it('13–14. mid-month join/exit with additional attendance LOP deducts LOP from BASIC only without double-proration', () => {
    // April 16 join (0.50 employment factor) + 2 LOP days (2 * 15000 / 30 = 1000 from BASIC only)
    const joinLop = computePayslip({
      runId: 'r_join_lop',
      month: 4,
      year: 2026,
      employee: standardEmp('emp_fluorine', { joinedAt: new Date('2026-04-16T00:00:00.000Z') }),
      payRule: basicFixed30,
      summary: { lopDays: 2 },
    })
    const cb = parseBreakdown(joinLop.componentBreakdown)
    expect(new Prisma.Decimal(cb.earnings.find((e) => e.name === 'BASIC')?.amount ?? 0).toFixed(2)).toBe('6500.00')
    expect(new Prisma.Decimal(cb.earnings.find((e) => e.name === 'HRA')?.amount ?? 0).toFixed(2)).toBe('3000.00')
    expect(new Prisma.Decimal(cb.earnings.find((e) => e.name === 'OTHER_ALLOWANCE')?.amount ?? 0).toFixed(2)).toBe('4500.00')
    expect(joinLop.gross.toFixed(2)).toBe('14000.00')

    // April 15 exit (0.50 employment factor) + 1 LOP day (500 from BASIC only)
    const exitLop = computePayslip({
      runId: 'r_exit_lop',
      month: 4,
      year: 2026,
      employee: standardEmp('emp_neon', { exitDate: new Date('2026-04-15T00:00:00.000Z') }),
      payRule: basicFixed30,
      summary: { lopDays: 1 },
    })
    expect(exitLop.gross.toFixed(2)).toBe('14500.00')
  })

  it('15–16 & synthesized/ambiguous. throws PayrollCalculationError when BASIC is missing, zero, synthesized, or duplicated', () => {
    // Missing BASIC component
    expect(() =>
      computePayslip({
        runId: 'r_missing',
        month: 4,
        year: 2026,
        employee: standardEmp('emp_sodium', {
          salaryStructures: makeStructure([{ name: 'STIPEND', amount: '30000.00' }]),
        }),
        payRule: basicFixed30,
        summary: { lopDays: 1 },
      })
    ).toThrow(PayrollCalculationError)

    // Zero BASIC component
    expect(() =>
      computePayslip({
        runId: 'r_zero',
        month: 4,
        year: 2026,
        employee: standardEmp('emp_magnesium', {
          salaryStructures: makeStructure([
            { name: 'BASIC', amount: '0.00' },
            { name: 'ALLOWANCE', amount: '30000.00' },
          ]),
        }),
        payRule: basicFixed30,
        summary: { lopDays: 1 },
      })
    ).toThrow(PayrollCalculationError)

    // Synthesized from baseSalary (no SalaryStructure)
    expect(() =>
      computePayslip({
        runId: 'r_synth',
        month: 4,
        year: 2026,
        employee: {
          id: 'emp_aluminium',
          baseSalary: new Prisma.Decimal('30000.00'),
          salaryStructures: [],
          salaryRevisions: [],
          statutoryProfile: { pfApplicable: false, esiApplicable: false, ptState: 'TN', tdsRegime: 'NEW' },
        },
        payRule: basicFixed30,
        summary: { lopDays: 1 },
      })
    ).toThrow(PayrollCalculationError)

    // Ambiguous duplicate BASIC components
    expect(() =>
      computePayslip({
        runId: 'r_dup',
        month: 4,
        year: 2026,
        employee: standardEmp('emp_silicon', {
          salaryStructures: makeStructure([
            { name: 'BASIC', amount: '10000.00' },
            { name: 'BASIC', amount: '5000.00' },
            { name: 'HRA', amount: '15000.00' },
          ]),
        }),
        payRule: basicFixed30,
        summary: { lopDays: 1 },
      })
    ).toThrow(PayrollCalculationError)
  })

  it('17–18. preserves custom salary structure and refuses superseded SalaryRevision without updated structure in BASIC mode', () => {
    const custom = computePayslip({
      runId: 'r_custom',
      month: 4,
      year: 2026,
      employee: standardEmp('emp_phosphorus', {
        salaryStructures: makeStructure([
          { name: 'BASIC', amount: '12000.00' },
          { name: 'HRA', amount: '4800.00' },
          { name: 'MEDICAL', amount: '3200.00' },
          { name: 'CONVEYANCE', amount: '1600.00' },
        ]),
      }),
      payRule: basicFixed30,
      summary: { lopDays: 3 },
    })
    // 12000 * 3 / 30 = 1200 deduction -> BASIC = 10800, Gross = 21600 - 1200 = 20400
    expect(custom.gross.toFixed(2)).toBe('20400.00')

    // Newer SalaryRevision without updated SalaryStructure must NOT silently synthesize 50/30/20
    expect(() =>
      computePayslip({
        runId: 'r_rev',
        month: 4,
        year: 2026,
        employee: standardEmp('emp_sulfur', {
          salaryRevisions: [
            {
              previousBase: new Prisma.Decimal('30000.00'),
              newBase: new Prisma.Decimal('36000.00'),
              effectiveFrom: new Date('2026-03-01T00:00:00.000Z'),
            },
          ],
        }),
        payRule: basicFixed30,
        summary: { lopDays: 1 },
      })
    ).toThrow(PayrollCalculationError)
  })

  it('19. handles non-divisible Decimal Basic (17,333.33, LOP 1.5 days) deterministically', () => {
    const draft = computePayslip({
      runId: 'r_dec',
      month: 4,
      year: 2026,
      employee: standardEmp('emp_chlorine', {
        salaryStructures: makeStructure([
          { name: 'BASIC', amount: '17333.33' },
          { name: 'HRA', amount: '6933.33' },
          { name: 'SPECIAL_ALLOWANCE', amount: '5733.34' },
        ]),
      }),
      payRule: basicFixed30,
      summary: { lopDays: '1.5' },
    })
    // 17333.33 * 1.5 / 30 = 866.6665 -> 866.67
    const cb = parseBreakdown(draft.componentBreakdown)
    expect(new Prisma.Decimal(cb.attendance.lopDeduction ?? 0).toFixed(2)).toBe('866.67')
    expect(new Prisma.Decimal(cb.earnings.find((e) => e.name === 'BASIC')?.amount ?? 0).toFixed(2)).toBe('16466.66')
    expect(draft.gross.toFixed(2)).toBe('29133.33')
    expect(draft.gross.sub(draft.deductions).toFixed(2)).toBe(draft.net.toFixed(2))
  })

  it('20. documents full-month absence behavior under FIXED_30 (no negative BASIC)', () => {
    // Feb 2026 (28 days) with 28 LOP under FIXED_30: Basic deduction = 15000 * 28 / 30 = 14000 -> residual Basic 1000
    const feb28 = computePayslip({
      runId: 'r_feb_full',
      month: 2,
      year: 2026,
      employee: standardEmp('emp_argon'),
      payRule: basicFixed30,
      summary: { lopDays: 28 },
    })
    const febCb = parseBreakdown(feb28.componentBreakdown)
    expect(new Prisma.Decimal(febCb.earnings.find((e) => e.name === 'BASIC')?.amount ?? 0).toFixed(2)).toBe('1000.00')
    expect(feb28.gross.toFixed(2)).toBe('16000.00')

    // 31 LOP days in Jan under FIXED_30: BASIC capped at 0.00 (never negative)
    const jan31 = computePayslip({
      runId: 'r_jan_full',
      month: 1,
      year: 2026,
      employee: standardEmp('emp_argon'),
      payRule: basicFixed30,
      summary: { lopDays: 31 },
    })
    const janCb = parseBreakdown(jan31.componentBreakdown)
    expect(new Prisma.Decimal(janCb.earnings.find((e) => e.name === 'BASIC')?.amount ?? 0).toFixed(2)).toBe('0.00')
    expect(jan31.gross.toFixed(2)).toBe('15000.00')
  })
})

describe('Phase 08B.2 — Backward compatibility (GROSS/BASIC × CALENDAR/FIXED_26/FIXED_30/lopDivisor) & statutory pipeline', () => {
  it('supports all mode × divisor combinations accurately', () => {
    // Oct 2026 has 31 days; Basic=15000, Gross=30000, 2 LOP days
    const gCal = computePayslip({ runId: 'r1', month: 10, year: 2026, employee: standardEmp(), payRule: { workingDaysBasis: 'CALENDAR', lopDeductionMode: 'GROSS' }, summary: { lopDays: 2 } })
    const g26 = computePayslip({ runId: 'r2', month: 10, year: 2026, employee: standardEmp(), payRule: { workingDaysBasis: 'FIXED_26', lopDeductionMode: 'GROSS' }, summary: { lopDays: 2 } })
    const g30 = computePayslip({ runId: 'r3', month: 10, year: 2026, employee: standardEmp(), payRule: { workingDaysBasis: 'FIXED_30', lopDeductionMode: 'GROSS' }, summary: { lopDays: 2 } })
    const bCal = computePayslip({ runId: 'r4', month: 10, year: 2026, employee: standardEmp(), payRule: { workingDaysBasis: 'CALENDAR', lopDeductionMode: 'BASIC' }, summary: { lopDays: 2 } })
    const b26 = computePayslip({ runId: 'r5', month: 10, year: 2026, employee: standardEmp(), payRule: { workingDaysBasis: 'FIXED_26', lopDeductionMode: 'BASIC' }, summary: { lopDays: 2 } })
    const b30 = computePayslip({ runId: 'r6', month: 10, year: 2026, employee: standardEmp(), payRule: { workingDaysBasis: 'FIXED_30', lopDeductionMode: 'BASIC' }, summary: { lopDays: 2 } })
    const bCustomDiv = computePayslip({
      runId: 'r7',
      month: 10,
      year: 2026,
      employee: standardEmp(),
      payRule: { workingDaysBasis: 'FIXED_30', lopDivisor: new Prisma.Decimal('25'), lopDeductionMode: 'BASIC' },
      summary: { lopDays: 2 },
    })

    // GROSS mode deducts proportionally per component then sums (14032.26 + 5612.90 + 8419.35 = 28064.51; FIXED_26: 13846.15 + 5538.46 + 8307.69 = 27692.30)
    expect(gCal.gross.toFixed(2)).toBe('28064.51')
    expect(g26.gross.toFixed(2)).toBe('27692.30')
    expect(g30.gross.toFixed(2)).toBe('28000.00')
    // BASIC mode deducts from BASIC only
    expect(bCal.gross.toFixed(2)).toBe('29032.26') // 30000 - (15000*2/31 = 967.74)
    expect(b26.gross.toFixed(2)).toBe('28846.15') // 30000 - (15000*2/26 = 1153.85)
    expect(b30.gross.toFixed(2)).toBe('29000.00') // 30000 - (15000*2/30 = 1000.00)
    expect(bCustomDiv.gross.toFixed(2)).toBe('28800.00') // 30000 - (15000*2/25 = 1200.00)
  })

  it('feeds earned adjusted BASIC into EPF/EPS and earned adjusted GROSS into ESI/PT', () => {
    const emp = standardEmp('emp_potassium', {
      salaryStructures: makeStructure([
        { name: 'BASIC', amount: '12000.00' },
        { name: 'HRA', amount: '4000.00' },
        { name: 'SPECIAL_ALLOWANCE', amount: '4000.00' },
      ]),
      statutoryProfile: {
        pfApplicable: true,
        pfCeiling: true,
        esiApplicable: true,
        ptState: 'TN',
        tdsRegime: 'NEW',
      },
    })
    const draft = computePayslip({
      runId: 'r_stat',
      month: 4,
      year: 2026,
      employee: emp,
      payRule: basicFixed30,
      summary: { lopDays: 3 },
    })
    // Adjusted BASIC = 12000 - (12000*3/30 = 1200) = 10800
    // Adjusted GROSS = 20000 - 1200 = 18800 (<= 21000 -> ESI applies)
    const cb = parseBreakdown(draft.componentBreakdown)
    expect(new Prisma.Decimal(cb.statutory.pf.employee).toFixed(2)).toBe('1296.00') // 12% of 10800
    expect(new Prisma.Decimal(cb.statutory.esi.employee).toFixed(2)).toBe('141.00') // ceil(18800 * 0.0075 = 141)
    expect(new Prisma.Decimal(cb.statutory.professionalTax).toFixed(2)).toBe('208.33')
    expect(draft.gross.sub(draft.deductions).toFixed(2)).toBe(draft.net.toFixed(2))
  })
})
