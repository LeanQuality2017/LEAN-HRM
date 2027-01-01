import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest'
import { Prisma } from '@prisma/client'
import { NextRequest } from 'next/server'

const testUrl = process.env.TEST_DATABASE_URL?.trim()
if (!testUrl) {
  throw new Error('TEST_DATABASE_URL environment variable is required for integration tests')
}
process.env.DATABASE_URL = testUrl
process.env.ENABLE_DEMO_MODULES = 'true'

const mockAuthState = {
  userId: '',
  role: 'EMPLOYEE',
  employeeId: null as string | null,
  administeredCompanyIds: null as string[] | null,
}

vi.mock('@/lib/db', async () => {
  const { PrismaClient } = await import('@prisma/client')
  const client = new PrismaClient({ datasources: { db: { url: process.env.TEST_DATABASE_URL } } })
  return { db: client }
})

vi.mock('@/lib/feature-gates', () => ({
  isPayrollEnabled: () => true,
}))

vi.mock('@/lib/api-auth', async () => {
  const actual = await vi.importActual<typeof import('@/lib/api-auth')>('@/lib/api-auth')
  return {
    ...actual,
    requireAuth: async (allowedRoles?: readonly string[]) => {
      if (allowedRoles && !allowedRoles.includes(mockAuthState.role)) {
        throw new actual.ApiError(403, 'Forbidden: insufficient role')
      }
      return {
        userId: mockAuthState.userId,
        email: 'synthetic-opt04e@example.invalid',
        name: 'Synthetic OPT04E Actor',
        role: mockAuthState.role,
        employeeId: mockAuthState.employeeId,
        companyIds: mockAuthState.administeredCompanyIds,
      }
    },
    getScopedCompanyIds: async () => mockAuthState.administeredCompanyIds,
    getAdministeredCompanyIds: async () => mockAuthState.administeredCompanyIds,
  }
})

import { db } from '@/lib/db'
import { normalizeLineBreakdownStrings } from '@/lib/payroll/employee-payslips'
import { loadPayslipRecord, mapPayslipData, generatePayslipPdf } from '@/lib/payroll/payslip-doc'
import { GET as salaryZonePayslipsGet } from '@/app/api/salary-zone/payslips/route'
import { GET as salaryZonePayslipPdfGet } from '@/app/api/salary-zone/payslips/[id]/pdf/route'
import { GET as payrollPdfGet } from '@/app/api/payroll/[id]/pdf/route'

describe('OPT-04E: Payslip Financial Accuracy (FIN-06) Integration (unihr_test)', () => {
  const suffix = `o4e_${Date.now().toString().slice(-7)}`
  const compAId = `${suffix}_cA`
  const compBId = `${suffix}_cB`

  const empUserId = `${suffix}_eu`
  const sharedUserId = `${suffix}_su`
  const otherUserId = `${suffix}_ou`
  const caBUserId = `${suffix}_cab`
  const saUserId = `${suffix}_sa`
  const empId = `${suffix}_e1`
  const sharedEmpId = `${suffix}_es`
  const otherEmpId = `${suffix}_e2`

  const statOnlyRunId = `${suffix}_r1`
  const mixedRunId = `${suffix}_r2`
  const zeroRunId = `${suffix}_r3`
  const roundingRunId = `${suffix}_r4`
  const draftRunId = `${suffix}_r5`
  const adjRunId = `${suffix}_r6`
  const manualRunId = `${suffix}_r7`
  const sharedBRunId = `${suffix}_r8`
  const corruptRunId = `${suffix}_r9`

  const statOnlyLineId = `${suffix}_l1`
  const mixedLineId = `${suffix}_l2`
  const zeroLineId = `${suffix}_l3`
  const roundingLineId = `${suffix}_l4`
  const draftLineId = `${suffix}_l5`
  const adjLineId = `${suffix}_l6`
  const manualLineId = `${suffix}_l7`
  const sharedBLineId = `${suffix}_l8`
  const corruptLineId = `${suffix}_l9`
  const legacyPayrollId = `${suffix}_leg`

  beforeAll(async () => {
    const dbInfo = (await db.$queryRawUnsafe(
      'SELECT current_database() AS db, current_user AS usr'
    )) as Array<{ db: string; usr: string }>
    expect(dbInfo[0]?.db).toBe('unihr_test')
    expect(dbInfo[0]?.usr).toBe('unihr_tester')

    await db.company.createMany({
      data: [
        { id: compAId, code: `O4EA${suffix.slice(-4)}`, name: 'OPT04E Alpha Ltd', type: 'NORMAL', timezone: 'Asia/Kolkata' },
        { id: compBId, code: `O4EB${suffix.slice(-4)}`, name: 'OPT04E Beta Ltd', type: 'NORMAL', timezone: 'Asia/Kolkata' },
      ],
    })

    await db.user.createMany({
      data: [
        { id: empUserId, email: `${suffix}_emp@example.invalid`, name: 'Cobalt Employee', role: 'EMPLOYEE', passwordHash: 'x', isActive: true },
        { id: sharedUserId, email: `${suffix}_shd@example.invalid`, name: 'Palladium Shared', role: 'EMPLOYEE', passwordHash: 'x', isActive: true },
        { id: otherUserId, email: `${suffix}_oth@example.invalid`, name: 'Nickel Peer', role: 'EMPLOYEE', passwordHash: 'x', isActive: true },
        { id: caBUserId, email: `${suffix}_cab@example.invalid`, name: 'Zinc Admin B', role: 'COMPANY_ADMIN', passwordHash: 'x', isActive: true },
        { id: saUserId, email: `${suffix}_sa@example.invalid`, name: 'Platinum Owner', role: 'SUPER_ADMIN', passwordHash: 'x', isActive: true },
      ],
    })

    await db.userCompanyScope.create({
      data: { userId: caBUserId, companyId: compBId },
    })

    await db.employee.createMany({
      data: [
        { id: empId, userId: empUserId, employeeCode: `O4E1${suffix.slice(-4)}`, designation: 'Engineer', status: 'ACTIVE', joinedAt: new Date('2025-01-01T00:00:00.000Z') },
        { id: sharedEmpId, userId: sharedUserId, employeeCode: `O4ES${suffix.slice(-4)}`, designation: 'Lead', status: 'ACTIVE', joinedAt: new Date('2025-01-01T00:00:00.000Z') },
        { id: otherEmpId, userId: otherUserId, employeeCode: `O4E2${suffix.slice(-4)}`, designation: 'Analyst', status: 'ACTIVE', joinedAt: new Date('2025-01-01T00:00:00.000Z') },
      ],
    })

    await db.employeeCompanyAssignment.createMany({
      data: [
        { employeeId: empId, companyId: compAId, designation: 'Engineer', isPrimary: true, isActive: true },
        { employeeId: sharedEmpId, companyId: compAId, designation: 'Lead A', isPrimary: true, isActive: true },
        { employeeId: sharedEmpId, companyId: compBId, designation: 'Specialist B', isPrimary: false, isActive: true },
        { employeeId: otherEmpId, companyId: compBId, designation: 'Analyst', isPrimary: true, isActive: true },
      ],
    })

    // Runs in FY 2026-27 (April 2026 .. August 2026)
    await db.payrollRun.createMany({
      data: [
        { id: statOnlyRunId, companyId: compAId, month: 4, year: 2026, status: 'PAID', paidAt: new Date('2026-04-30T10:00:00.000Z'), totalGross: new Prisma.Decimal('50000.00'), totalDeductions: new Prisma.Decimal('2008.33'), totalStatutory: new Prisma.Decimal('2008.33'), totalNet: new Prisma.Decimal('47991.67') },
        { id: mixedRunId, companyId: compAId, month: 5, year: 2026, status: 'PAID', paidAt: new Date('2026-05-31T10:00:00.000Z'), totalGross: new Prisma.Decimal('50000.00'), totalDeductions: new Prisma.Decimal('3508.33'), totalStatutory: new Prisma.Decimal('2008.33'), totalNet: new Prisma.Decimal('46491.67') },
        { id: zeroRunId, companyId: compAId, month: 6, year: 2026, status: 'PAID', paidAt: new Date('2026-06-30T10:00:00.000Z'), totalGross: new Prisma.Decimal('30000.00'), totalDeductions: new Prisma.Decimal('0.00'), totalStatutory: new Prisma.Decimal('0.00'), totalNet: new Prisma.Decimal('30000.00') },
        { id: roundingRunId, companyId: compAId, month: 7, year: 2026, status: 'PAID', paidAt: new Date('2026-07-31T10:00:00.000Z'), totalGross: new Prisma.Decimal('20000.00'), totalDeductions: new Prisma.Decimal('2500.01'), totalStatutory: new Prisma.Decimal('1800.01'), totalNet: new Prisma.Decimal('17499.99') },
        { id: draftRunId, companyId: compAId, month: 8, year: 2026, status: 'DRAFT', totalGross: new Prisma.Decimal('50000.00'), totalDeductions: new Prisma.Decimal('2000.00'), totalStatutory: new Prisma.Decimal('2000.00'), totalNet: new Prisma.Decimal('48000.00') },
        { id: adjRunId, companyId: compAId, month: 9, year: 2026, status: 'PAID', paidAt: new Date('2026-09-30T10:00:00.000Z'), totalGross: new Prisma.Decimal('52500.00'), totalDeductions: new Prisma.Decimal('3500.00'), totalStatutory: new Prisma.Decimal('2000.00'), totalNet: new Prisma.Decimal('49000.00') },
        { id: manualRunId, companyId: compAId, month: 10, year: 2026, status: 'PAID', paidAt: new Date('2026-10-31T10:00:00.000Z'), totalGross: new Prisma.Decimal('55000.00'), totalDeductions: new Prisma.Decimal('4000.00'), totalStatutory: new Prisma.Decimal('2000.00'), totalNet: new Prisma.Decimal('51000.00') },
        { id: sharedBRunId, companyId: compBId, month: 10, year: 2026, status: 'PAID', paidAt: new Date('2026-10-31T10:00:00.000Z'), totalGross: new Prisma.Decimal('40000.00'), totalDeductions: new Prisma.Decimal('2000.00'), totalStatutory: new Prisma.Decimal('0.00'), totalNet: new Prisma.Decimal('38000.00') },
        { id: corruptRunId, companyId: compAId, month: 11, year: 2026, status: 'PAID', paidAt: new Date('2026-11-30T10:00:00.000Z'), totalGross: new Prisma.Decimal('50000.00'), totalDeductions: new Prisma.Decimal('3000.00'), totalStatutory: new Prisma.Decimal('1800.00'), totalNet: new Prisma.Decimal('47000.00') },
      ],
    })

    await db.payrollLine.createMany({
      data: [
        {
          id: statOnlyLineId,
          runId: statOnlyRunId,
          employeeId: empId,
          gross: new Prisma.Decimal('50000.00'),
          deductions: new Prisma.Decimal('2008.33'),
          statutory: new Prisma.Decimal('2008.33'),
          tds: new Prisma.Decimal('0.00'),
          net: new Prisma.Decimal('47991.67'),
          daysPaid: new Prisma.Decimal('30.00'),
          lopDays: new Prisma.Decimal('0.00'),
          componentBreakdown: JSON.stringify({
            month: 4,
            year: 2026,
            earnings: [
              { name: 'BASIC', amount: '30000.00' },
              { name: 'HRA', amount: '20000.00' },
            ],
            deductions: [],
            statutory: {
              pf: { employee: '1800.00' },
              esi: { employee: '0.00' },
              professionalTax: '208.33',
              tds: '0.00',
            },
            attendance: { paidDays: '30.00', lopDays: '0.00' },
          }),
        },
        {
          id: mixedLineId,
          runId: mixedRunId,
          employeeId: empId,
          gross: new Prisma.Decimal('50000.00'),
          deductions: new Prisma.Decimal('3508.33'),
          statutory: new Prisma.Decimal('2008.33'),
          tds: new Prisma.Decimal('0.00'),
          net: new Prisma.Decimal('46491.67'),
          daysPaid: new Prisma.Decimal('31.00'),
          lopDays: new Prisma.Decimal('0.00'),
          componentBreakdown: JSON.stringify({
            month: 5,
            year: 2026,
            earnings: [
              { name: 'BASIC', amount: '30000.00' },
              { name: 'HRA', amount: '20000.00' },
            ],
            deductions: [{ name: 'CANTEEN', amount: '1500.00' }],
            statutory: {
              pf: { employee: '1800.00' },
              esi: { employee: '0.00' },
              professionalTax: '208.33',
              tds: '0.00',
            },
            attendance: { paidDays: '31.00', lopDays: '0.00' },
          }),
        },
        {
          id: zeroLineId,
          runId: zeroRunId,
          employeeId: empId,
          gross: new Prisma.Decimal('30000.00'),
          deductions: new Prisma.Decimal('0.00'),
          statutory: new Prisma.Decimal('0.00'),
          tds: new Prisma.Decimal('0.00'),
          net: new Prisma.Decimal('30000.00'),
          daysPaid: new Prisma.Decimal('30.00'),
          lopDays: new Prisma.Decimal('0.00'),
          componentBreakdown: JSON.stringify({
            month: 6,
            year: 2026,
            earnings: [{ name: 'BASIC', amount: '30000.00' }],
            deductions: [],
            statutory: { pf: { employee: '0.00' }, esi: { employee: '0.00' }, professionalTax: '0.00', tds: '0.00' },
            attendance: { paidDays: '30.00', lopDays: '0.00' },
          }),
        },
        {
          id: roundingLineId,
          runId: roundingRunId,
          employeeId: empId,
          gross: new Prisma.Decimal('20000.00'),
          deductions: new Prisma.Decimal('2500.01'),
          statutory: new Prisma.Decimal('1800.01'),
          tds: new Prisma.Decimal('0.00'),
          net: new Prisma.Decimal('17499.99'),
          daysPaid: new Prisma.Decimal('31.00'),
          lopDays: new Prisma.Decimal('0.00'),
          // Missing breakdown exercises fallback path through loadPayslipRecord + mapPayslipData
          componentBreakdown: null,
        },
        {
          id: draftLineId,
          runId: draftRunId,
          employeeId: empId,
          gross: new Prisma.Decimal('50000.00'),
          deductions: new Prisma.Decimal('2000.00'),
          statutory: new Prisma.Decimal('2000.00'),
          tds: new Prisma.Decimal('0.00'),
          net: new Prisma.Decimal('48000.00'),
          daysPaid: new Prisma.Decimal('31.00'),
          lopDays: new Prisma.Decimal('0.00'),
          componentBreakdown: null,
        },
        {
          id: adjLineId,
          runId: adjRunId,
          employeeId: empId,
          gross: new Prisma.Decimal('52500.00'),
          deductions: new Prisma.Decimal('3500.00'),
          statutory: new Prisma.Decimal('2000.00'),
          tds: new Prisma.Decimal('0.00'),
          net: new Prisma.Decimal('49000.00'),
          daysPaid: new Prisma.Decimal('30.00'),
          lopDays: new Prisma.Decimal('0.00'),
          componentBreakdown: JSON.stringify({
            month: 9,
            year: 2026,
            earnings: [
              { name: 'BASIC', amount: '30000.00' },
              { name: 'HRA', amount: '20000.00' },
            ],
            deductions: [{ name: 'CANTEEN', amount: '1000.00' }],
            statutory: {
              pf: { employee: '1800.00' },
              esi: { employee: '0.00' },
              professionalTax: '200.00',
              tds: '0.00',
            },
            adjustments: [
              {
                id: 'adj-priv-1',
                type: 'ADDITION',
                reason: 'Quarterly Performance Bonus',
                amount: '2500.00',
                internalNote: 'INTERNAL_SECRET_NOTE',
                approvedById: 'sa-secret-id',
              },
              {
                id: 'adj-priv-2',
                type: 'DEDUCTION',
                reason: 'Salary Advance Recovery',
                amount: '500.00',
              },
            ],
            attendance: { paidDays: '30.00', lopDays: '0.00' },
          }),
        },
        {
          id: manualLineId,
          runId: manualRunId,
          employeeId: empId,
          isManual: true,
          gross: new Prisma.Decimal('55000.00'),
          deductions: new Prisma.Decimal('4000.00'),
          statutory: new Prisma.Decimal('2000.00'),
          tds: new Prisma.Decimal('0.00'),
          net: new Prisma.Decimal('51000.00'),
          daysPaid: new Prisma.Decimal('31.00'),
          lopDays: new Prisma.Decimal('0.00'),
          componentBreakdown: JSON.stringify({
            month: 10,
            year: 2026,
            isManual: true,
            manualBasic: '40000.00',
            manualAllowances: '15000.00',
            manualDeductions: '4000.00',
            manualNet: '51000.00',
            earnings: [{ name: 'STALE_BASIC', amount: '20000.00' }],
            deductions: [{ name: 'STALE_DED', amount: '500.00' }],
            adjustments: [{ id: 'stale-adj', type: 'ADDITION', reason: 'STALE_BONUS', amount: '1234.00' }],
          }),
        },
        {
          id: sharedBLineId,
          runId: sharedBRunId,
          employeeId: sharedEmpId,
          gross: new Prisma.Decimal('40000.00'),
          deductions: new Prisma.Decimal('2000.00'),
          statutory: new Prisma.Decimal('0.00'),
          tds: new Prisma.Decimal('0.00'),
          net: new Prisma.Decimal('38000.00'),
          daysPaid: new Prisma.Decimal('31.00'),
          lopDays: new Prisma.Decimal('0.00'),
          componentBreakdown: JSON.stringify({
            month: 10,
            year: 2026,
            earnings: [{ name: 'BASIC', amount: '40000.00' }],
            deductions: [{ name: 'ADVANCE', amount: '2000.00' }],
            statutory: { pf: { employee: '0.00' }, esi: { employee: '0.00' }, professionalTax: '0.00', tds: '0.00' },
          }),
        },
        {
          id: corruptLineId,
          runId: corruptRunId,
          employeeId: empId,
          gross: new Prisma.Decimal('50000.00'),
          deductions: new Prisma.Decimal('3000.00'),
          statutory: new Prisma.Decimal('1800.00'),
          tds: new Prisma.Decimal('0.00'),
          net: new Prisma.Decimal('47000.00'),
          daysPaid: new Prisma.Decimal('30.00'),
          lopDays: new Prisma.Decimal('0.00'),
          componentBreakdown: JSON.stringify({
            earnings: [{ name: 'PARTIAL_BASIC', amount: '30000.00' }],
            deductions: [{ name: 'BAD', amount: 'oops' }],
          }),
        },
      ],
    })

    // Legacy Payroll record (March 2026 -> FY 2025-26)
    await db.payroll.create({
      data: {
        id: legacyPayrollId,
        employeeId: empId,
        month: 3,
        year: 2026,
        basic: new Prisma.Decimal('20000.00'),
        allowances: new Prisma.Decimal('10000.00'),
        deductions: new Prisma.Decimal('2500.00'),
        netPay: new Prisma.Decimal('27500.00'),
        status: 'PAID',
        paidAt: new Date('2026-03-31T10:00:00.000Z'),
      },
    })
  })

  afterAll(async () => {
    await db.payrollLine.deleteMany({ where: { id: { in: [statOnlyLineId, mixedLineId, zeroLineId, roundingLineId, draftLineId, adjLineId, manualLineId, sharedBLineId, corruptLineId] } } })
    await db.payrollRun.deleteMany({ where: { id: { in: [statOnlyRunId, mixedRunId, zeroRunId, roundingRunId, draftRunId, adjRunId, manualRunId, sharedBRunId, corruptRunId] } } })
    await db.payroll.deleteMany({ where: { id: legacyPayrollId } })
    await db.employeeCompanyAssignment.deleteMany({ where: { companyId: { in: [compAId, compBId] } } })
    await db.userCompanyScope.deleteMany({ where: { companyId: { in: [compAId, compBId] } } })
    await db.employee.deleteMany({ where: { id: { in: [empId, sharedEmpId, otherEmpId] } } })
    await db.user.deleteMany({ where: { id: { in: [empUserId, sharedUserId, otherUserId, caBUserId, saUserId] } } })
    await db.company.deleteMany({ where: { id: { in: [compAId, compBId] } } })
    await db.$disconnect()
  })

  it('SalaryZone API returns exact totalDeductions without double-counting statutory (statutory-only, mixed, zero, rounding)', async () => {
    mockAuthState.userId = empUserId
    mockAuthState.role = 'EMPLOYEE'
    mockAuthState.employeeId = empId
    mockAuthState.administeredCompanyIds = null

    const res = await salaryZonePayslipsGet(
      new NextRequest(`http://localhost:3001/api/salary-zone/payslips?fy=2026&companyId=${compAId}`)
    )
    expect(res.status).toBe(200)
    const json = (await res.json()) as {
      ok: boolean
      data: { payslips: Array<{ id: string; grossEarnings: string; totalDeductions: string; netPay: string }> }
    }
    const byId = new Map(json.data.payslips.map((p) => [p.id, p]))

    // Statutory-only
    expect(byId.get(statOnlyLineId)).toMatchObject({
      grossEarnings: '50000.00',
      totalDeductions: '2008.33',
      netPay: '47991.67',
    })
    // Mixed
    expect(byId.get(mixedLineId)).toMatchObject({
      grossEarnings: '50000.00',
      totalDeductions: '3508.33',
      netPay: '46491.67',
    })
    // Zero
    expect(byId.get(zeroLineId)).toMatchObject({
      grossEarnings: '30000.00',
      totalDeductions: '0.00',
      netPay: '30000.00',
    })
    // Rounding
    expect(byId.get(roundingLineId)).toMatchObject({
      grossEarnings: '20000.00',
      totalDeductions: '2500.01',
      netPay: '17499.99',
    })
    // DRAFT hidden from SalaryZone
    expect(byId.has(draftLineId)).toBe(false)
  })

  it('reconciles normalizeLineBreakdownStrings, loadPayslipRecord, mapPayslipData and generated PDF identically', async () => {
    const rawMixed = await db.payrollLine.findUniqueOrThrow({ where: { id: mixedLineId } })
    const tableRow = normalizeLineBreakdownStrings(rawMixed)
    expect(tableRow.deductions).toBe('3508.33')
    expect(tableRow.netPay).toBe('46491.67')

    const loadedMixed = await loadPayslipRecord(mixedLineId)
    expect(loadedMixed?.deductions).toBe('3508.33')
    const mappedMixed = mapPayslipData(loadedMixed)
    expect(mappedMixed.totalDeductions).toBe(3508.33)
    expect(mappedMixed.statutoryDeductions).toBe(2008.33)
    expect(mappedMixed.netPay).toBe(46491.67)

    const pdfMixed = generatePayslipPdf(mappedMixed).toString('utf-8')
    expect(pdfMixed).toContain('INR 3508.33')
    expect(pdfMixed).toContain('INR 46491.67')
    expect(pdfMixed).not.toContain('INR 5516.66')

    const loadedFallback = await loadPayslipRecord(roundingLineId)
    expect(loadedFallback?.deductions).toBe('2500.01')
    const mappedFallback = mapPayslipData(loadedFallback)
    expect(mappedFallback.totalDeductions).toBe(2500.01)
    expect(mappedFallback.statutoryDeductions).toBe(1800.01)
    expect(mappedFallback.items.find((i) => i.name === 'Other Deductions')?.amount).toBe(700)
    const pdfFallback = generatePayslipPdf(mappedFallback).toString('utf-8')
    expect(pdfFallback).toContain('INR 2500.01')
    expect(pdfFallback).not.toContain('INR 4300.02')
  })

  it('preserves legacy Payroll compatibility in FY 2025-26', async () => {
    mockAuthState.userId = empUserId
    mockAuthState.role = 'EMPLOYEE'
    mockAuthState.employeeId = empId
    mockAuthState.administeredCompanyIds = null

    const res = await salaryZonePayslipsGet(
      new NextRequest(`http://localhost:3001/api/salary-zone/payslips?fy=2025&companyId=${compAId}`)
    )
    expect(res.status).toBe(200)
    const json = (await res.json()) as {
      data: { payslips: Array<{ id: string; grossEarnings: string; totalDeductions: string; netPay: string }> }
    }
    const leg = json.data.payslips.find((p) => p.id === legacyPayrollId)
    expect(leg).toMatchObject({
      grossEarnings: '30000.00',
      totalDeductions: '2500.00',
      netPay: '27500.00',
    })
  })

  it('preserves authorization: peer 404, DRAFT 404, Company B admin 404, SUPER_ADMIN excluded from SalaryZone', async () => {
    // Peer cannot read employee PDF via SalaryZone or Payroll API
    mockAuthState.userId = otherUserId
    mockAuthState.role = 'EMPLOYEE'
    mockAuthState.employeeId = otherEmpId
    mockAuthState.administeredCompanyIds = null

    expect(
      (await salaryZonePayslipPdfGet(new Request('http://localhost:3001/x'), { params: Promise.resolve({ id: statOnlyLineId }) })).status
    ).toBe(404)
    expect(
      (await payrollPdfGet(new Request('http://localhost:3001/x'), { params: Promise.resolve({ id: statOnlyLineId }) })).status
    ).toBe(404)

    // Owner cannot read DRAFT PDF
    mockAuthState.userId = empUserId
    mockAuthState.role = 'EMPLOYEE'
    mockAuthState.employeeId = empId
    expect(
      (await salaryZonePayslipPdfGet(new Request('http://localhost:3001/x'), { params: Promise.resolve({ id: draftLineId }) })).status
    ).toBe(404)

    // Company B admin cannot read Company A employee payslip PDF
    mockAuthState.userId = caBUserId
    mockAuthState.role = 'COMPANY_ADMIN'
    mockAuthState.employeeId = null
    mockAuthState.administeredCompanyIds = [compBId]
    expect(
      (await payrollPdfGet(new Request('http://localhost:3001/x'), { params: Promise.resolve({ id: statOnlyLineId }) })).status
    ).toBe(404)

    // SUPER_ADMIN owner excluded from SalaryZone personal profile and cannot download another user's payslip via SalaryZone
    mockAuthState.userId = saUserId
    mockAuthState.role = 'SUPER_ADMIN'
    mockAuthState.employeeId = null
    mockAuthState.administeredCompanyIds = null
    const saSzRes = await salaryZonePayslipsGet(new NextRequest('http://localhost:3001/api/salary-zone/payslips?fy=2026'))
    expect(saSzRes.status).toBe(200)
    const saSzJson = (await saSzRes.json()) as { data: { hasEmployeeProfile: boolean; payslips: unknown[] } }
    expect(saSzJson.data.hasEmployeeProfile).toBe(false)
    expect(saSzJson.data.payslips).toEqual([])
    expect(
      (await salaryZonePayslipPdfGet(new Request('http://localhost:3001/x'), { params: Promise.resolve({ id: statOnlyLineId }) })).status
    ).toBe(404)
  })

  it('FIN-07: reconciles persisted adjustments across SalaryZone API, management PDF, and SalaryZone PDF without leaking internal metadata', async () => {
    mockAuthState.userId = empUserId
    mockAuthState.role = 'EMPLOYEE'
    mockAuthState.employeeId = empId
    mockAuthState.administeredCompanyIds = null

    const szListRes = await salaryZonePayslipsGet(
      new NextRequest(`http://localhost:3001/api/salary-zone/payslips?fy=2026&companyId=${compAId}`)
    )
    expect(szListRes.status).toBe(200)
    const szListJson = (await szListRes.json()) as {
      data: { payslips: Array<{ id: string; grossEarnings: string; totalDeductions: string; netPay: string }> }
    }
    expect(szListJson.data.payslips.find((p) => p.id === adjLineId)).toMatchObject({
      grossEarnings: '52500.00',
      totalDeductions: '3500.00',
      netPay: '49000.00',
    })

    const szPdfRes = await salaryZonePayslipPdfGet(new Request('http://localhost:3001/x'), {
      params: Promise.resolve({ id: adjLineId }),
    })
    expect(szPdfRes.status).toBe(200)
    const szPdfText = Buffer.from(await szPdfRes.arrayBuffer()).toString('utf-8')

    const mgmtPdfRes = await payrollPdfGet(new Request('http://localhost:3001/x'), {
      params: Promise.resolve({ id: adjLineId }),
    })
    expect(mgmtPdfRes.status).toBe(200)
    const mgmtPdfText = Buffer.from(await mgmtPdfRes.arrayBuffer()).toString('utf-8')

    for (const pdfText of [szPdfText, mgmtPdfText]) {
      expect(pdfText.startsWith('%PDF-1.4')).toBe(true)
      expect(pdfText.endsWith('%%EOF')).toBe(true)
      expect(pdfText).toContain('Quarterly Performance Bonus')
      expect(pdfText).toContain('Adjustment - Addition')
      expect(pdfText).toContain('INR 2500.00')
      expect(pdfText).toContain('Salary Advance Recovery')
      expect(pdfText).toContain('Adjustment - Deduction')
      expect(pdfText).toContain('INR 500.00')
      expect(pdfText).toContain('INR 52500.00')
      expect(pdfText).toContain('INR 3500.00')
      expect(pdfText).toContain('INR 49000.00')
      expect(pdfText).not.toContain('adj-priv-1')
      expect(pdfText).not.toContain('adj-priv-2')
      expect(pdfText).not.toContain('INTERNAL_SECRET_NOTE')
      expect(pdfText).not.toContain('sa-secret-id')
    }
  })

  it('OPT-04E.1: manual edit hides stale snapshot, corrupt snapshot falls back atomically, and shared-employee admin scoping uses run.companyId', async () => {
    // 1. Manual PAID line ignores stale components across loader, mapper, PDF & SalaryZone
    const loadedManual = await loadPayslipRecord(manualLineId)
    expect(loadedManual).not.toBeNull()
    expect('isManual' in loadedManual! && loadedManual.isManual).toBe(true)
    const mappedManual = mapPayslipData(loadedManual)
    expect(mappedManual.gross).toBe(55000)
    expect(mappedManual.totalDeductions).toBe(4000)
    expect(mappedManual.netPay).toBe(51000)
    expect(mappedManual.items.map((i) => i.name)).toEqual(['Basic Salary', 'Allowances', 'Deductions'])
    const manualPdf = generatePayslipPdf(mappedManual).toString('utf-8')
    expect(manualPdf).toContain('INR 55000.00')
    expect(manualPdf).toContain('INR 4000.00')
    expect(manualPdf).toContain('INR 51000.00')
    expect(manualPdf).not.toContain('STALE_BASIC')
    expect(manualPdf).not.toContain('STALE_DED')
    expect(manualPdf).not.toContain('STALE_BONUS')

    // 2. Corrupt/partial line discards partial earnings atomically
    const loadedCorrupt = await loadPayslipRecord(corruptLineId)
    const mappedCorrupt = mapPayslipData(loadedCorrupt)
    expect(mappedCorrupt.items).toEqual([
      { name: 'Gross Earnings', amount: 50000, type: 'EARNING', category: 'OTHER' },
      { name: 'Statutory Deductions', amount: 1800, type: 'DEDUCTION', category: 'STATUTORY' },
      { name: 'Other Deductions', amount: 1200, type: 'DEDUCTION', category: 'OTHER' },
    ])

    // 3. Shared employee Company B payslip displays Company B header & blocks Company A admin (404)
    const loadedB = await loadPayslipRecord(sharedBLineId)
    const mappedB = mapPayslipData(loadedB)
    expect(mappedB.company.name).toBe('OPT04E Beta Ltd')
    expect(mappedB.employee.designation).toBe('Specialist B')

    // Admin scoped ONLY to Company A cannot download Company B run PDF for shared employee
    mockAuthState.userId = caBUserId
    mockAuthState.role = 'COMPANY_ADMIN'
    mockAuthState.employeeId = null
    mockAuthState.administeredCompanyIds = [compAId]
    expect(
      (await payrollPdfGet(new Request('http://localhost:3001/x'), { params: Promise.resolve({ id: sharedBLineId }) })).status
    ).toBe(404)

    // Admin scoped to Company B CAN download Company B run PDF
    mockAuthState.administeredCompanyIds = [compBId]
    const bPdfRes = await payrollPdfGet(new Request('http://localhost:3001/x'), {
      params: Promise.resolve({ id: sharedBLineId }),
    })
    expect(bPdfRes.status).toBe(200)
    expect(Buffer.from(await bPdfRes.arrayBuffer()).toString('utf-8')).toContain('OPT04E Beta Ltd')
  })
})
