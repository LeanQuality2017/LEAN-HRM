import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { Prisma } from '@prisma/client'

const testUrl = process.env.TEST_DATABASE_URL?.trim()
if (!testUrl) {
  throw new Error('TEST_DATABASE_URL environment variable is required for integration tests')
}
process.env.DATABASE_URL = testUrl
process.env.ENABLE_DEMO_MODULES = 'true'
process.env.EMAIL_ENABLED = 'false'
process.env.ENABLE_COMPANY_MAIL = 'false'

let currentSession: { user: { id: string } } | null = null

vi.mock('next-auth', () => ({
  getServerSession: vi.fn(async () => currentSession),
}))

import { db } from '@/lib/db'
import { hashPassword } from '@/lib/password'
import {
  AUDIT_ACTIONS,
  FULL_AND_FINAL_STATUS,
  PAYROLL_STATUS,
  ROLES,
} from '@/lib/constants'
import { PATCH as patchPayroll } from '@/app/api/payroll/route'

const BASE = 'http://localhost:3001'
const SA_PASSWORD = 'Fin01SuperAdmin!1'

function jsonReq(url: string, method: string, body?: unknown): Request {
  return new Request(`${BASE}${url}`, {
    method,
    headers: { 'Content-Type': 'application/json' },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  })
}

async function seedMonthAttendance(
  employeeId: string,
  companyId: string,
  year: number,
  month: number
) {
  const daysInMonth = new Date(Date.UTC(year, month, 0)).getUTCDate()
  const rows: Prisma.AttendanceCreateManyInput[] = []
  for (let d = 1; d <= daysInMonth; d++) {
    const dt = new Date(Date.UTC(year, month - 1, d, 0, 0, 0, 0))
    rows.push({
      employeeId,
      companyId,
      date: dt,
      status: dt.getUTCDay() === 0 ? 'WEEK_OFF' : 'PRESENT',
      isLop: false,
      source: 'MANUAL',
    })
  }
  await db.attendance.createMany({ data: rows, skipDuplicates: true })
}

describe('OPT-04D.1 FIN-01: Legacy Payroll Financial Integrity (unihr_test)', () => {
  const suffix = `d1_${Date.now().toString().slice(-6)}`
  const compLqsId = `${suffix}_lqs`
  const compLkeId = `${suffix}_lke`
  const compYbwId = `${suffix}_ybw`
  const allCompanyIds = [compLqsId, compLkeId, compYbwId]

  const saUserId = `${suffix}_sa_u`
  const saEmail = `sa_${suffix}@d1.test`
  const caLqsUserId = `${suffix}_calq_u`
  const caYbwUserId = `${suffix}_cayb_u`
  const createdUserIds: string[] = [saUserId, caLqsUserId, caYbwUserId]
  const createdEmployeeIds: string[] = []

  async function createEmployee(params: {
    key: string
    companyIds: string[]
    baseSalary?: string
    role?: string
  }) {
    const pwd = hashPassword('Fin01Emp!1')
    const userId = `${suffix}_${params.key}_u`
    const employeeId = `${suffix}_${params.key}_e`
    createdUserIds.push(userId)
    createdEmployeeIds.push(employeeId)

    await db.user.create({
      data: {
        id: userId,
        email: `${params.key}_${suffix}@d1.test`,
        name: `D1 ${params.key}`,
        role: params.role ?? ROLES.EMPLOYEE,
        passwordHash: pwd,
        isActive: true,
      },
    })
    await db.employee.create({
      data: {
        id: employeeId,
        userId,
        employeeCode: `D1${params.key.slice(0, 5)}${suffix.slice(-3)}`,
        status: 'ACTIVE',
        joinedAt: new Date('2025-01-01T00:00:00.000Z'),
        baseSalary: new Prisma.Decimal(params.baseSalary ?? '30000.00'),
        assignments: {
          create: params.companyIds.map((companyId, idx) => ({
            companyId,
            isPrimary: idx === 0,
            isActive: true,
            joinedAt: new Date('2025-01-01T00:00:00.000Z'),
          })),
        },
      },
    })
    return { userId, employeeId }
  }

  async function createLegacyPayroll(params: {
    employeeId: string
    year: number
    month: number
    status: string
    basic?: string
    allowances?: string
    deductions?: string
  }) {
    const basic = new Prisma.Decimal(params.basic ?? '25000.00')
    const allowances = new Prisma.Decimal(params.allowances ?? '5000.00')
    const deductions = new Prisma.Decimal(params.deductions ?? '1000.00')
    const netPay = basic.add(allowances).sub(deductions)
    return db.payroll.create({
      data: {
        employeeId: params.employeeId,
        year: params.year,
        month: params.month,
        basic,
        allowances,
        deductions,
        netPay,
        status: params.status,
      },
    })
  }

  async function createRunWithLine(params: {
    companyId: string
    employeeId: string
    year: number
    month: number
    status: string
    gross?: string
    deductions?: string
    statutory?: string
    net?: string
  }) {
    const gross = new Prisma.Decimal(params.gross ?? '30000.00')
    const deductions = new Prisma.Decimal(params.deductions ?? '1000.00')
    const statutory = new Prisma.Decimal(params.statutory ?? '0.00')
    const net = new Prisma.Decimal(params.net ?? gross.sub(deductions).sub(statutory).toFixed(2))
    const run = await db.payrollRun.upsert({
      where: {
        companyId_month_year: {
          companyId: params.companyId,
          month: params.month,
          year: params.year,
        },
      },
      update: {},
      create: {
        companyId: params.companyId,
        month: params.month,
        year: params.year,
        status: params.status,
        totalGross: new Prisma.Decimal('0.00'),
        totalDeductions: new Prisma.Decimal('0.00'),
        totalStatutory: new Prisma.Decimal('0.00'),
        totalNet: new Prisma.Decimal('0.00'),
      },
    })
    const line = await db.payrollLine.create({
      data: {
        runId: run.id,
        employeeId: params.employeeId,
        gross,
        deductions,
        statutory,
        net,
        daysPaid: new Prisma.Decimal('30.00'),
        lopDays: new Prisma.Decimal('0.00'),
      },
    })
    const agg = await db.payrollLine.aggregate({
      where: { runId: run.id },
      _sum: { gross: true, deductions: true, statutory: true, net: true },
    })
    const updatedRun = await db.payrollRun.update({
      where: { id: run.id },
      data: {
        totalGross: agg._sum.gross ?? new Prisma.Decimal('0.00'),
        totalDeductions: agg._sum.deductions ?? new Prisma.Decimal('0.00'),
        totalStatutory: agg._sum.statutory ?? new Prisma.Decimal('0.00'),
        totalNet: agg._sum.net ?? new Prisma.Decimal('0.00'),
      },
    })
    return { run: updatedRun, line }
  }

  beforeAll(async () => {
    const rows = (await db.$queryRawUnsafe(
      'SELECT current_database() AS db, current_user AS usr'
    )) as Array<{ db: string; usr: string }>
    expect(rows[0].db).toBe('unihr_test')
    expect(rows[0].usr).toBe('unihr_tester')

    await db.company.createMany({
      data: [
        { id: compLqsId, name: `D1 LQS ${suffix}`, code: `D1Q${suffix.slice(-4)}`, type: 'NORMAL', timezone: 'Asia/Kolkata', weeklyOffDays: [0], isActive: true },
        { id: compLkeId, name: `D1 LKE ${suffix}`, code: `D1K${suffix.slice(-4)}`, type: 'NORMAL', timezone: 'Asia/Kolkata', weeklyOffDays: [0], isActive: true },
        { id: compYbwId, name: `D1 YBW ${suffix}`, code: `D1Y${suffix.slice(-4)}`, type: 'INSTITUTE', timezone: 'Asia/Kolkata', weeklyOffDays: [0], isActive: true },
      ],
    })
    await db.companyPayRule.createMany({
      data: allCompanyIds.map((companyId) => ({
        companyId,
        workingDaysBasis: 'FIXED_30',
        lopDeductionMode: 'GROSS',
        otMultiplier: new Prisma.Decimal('0.00'),
        timezone: 'Asia/Kolkata',
      })),
    })

    const saPwd = hashPassword(SA_PASSWORD)
    const caPwd = hashPassword('Fin01Ca!1')
    await db.user.createMany({
      data: [
        { id: saUserId, email: saEmail, name: 'D1 SA', role: ROLES.SUPER_ADMIN, passwordHash: saPwd, isActive: true },
        { id: caLqsUserId, email: `calq_${suffix}@d1.test`, name: 'D1 LQS CA', role: ROLES.COMPANY_ADMIN, passwordHash: caPwd, isActive: true },
        { id: caYbwUserId, email: `cayb_${suffix}@d1.test`, name: 'D1 YBW CA', role: ROLES.COMPANY_ADMIN, passwordHash: caPwd, isActive: true },
      ],
    })
    await db.userCompanyScope.createMany({
      data: [
        { userId: caLqsUserId, companyId: compLqsId },
        { userId: caYbwUserId, companyId: compYbwId },
      ],
    })
  })

  afterAll(async () => {
    await db.fullAndFinalLineItem.deleteMany({ where: { case: { companyId: { in: allCompanyIds } } } })
    await db.fullAndFinalCase.deleteMany({ where: { companyId: { in: allCompanyIds } } })
    await db.payrollLine.deleteMany({ where: { run: { companyId: { in: allCompanyIds } } } })
    await db.payrollRun.deleteMany({ where: { companyId: { in: allCompanyIds } } })
    await db.payroll.deleteMany({ where: { employeeId: { in: createdEmployeeIds } } })
    await db.attendance.deleteMany({ where: { companyId: { in: allCompanyIds } } })
    await db.notification.deleteMany({ where: { userId: { in: createdUserIds } } })
    await db.auditLog.deleteMany({ where: { userId: { in: createdUserIds } } })
    await db.companyPayRule.deleteMany({ where: { companyId: { in: allCompanyIds } } })
    await db.employeeCompanyAssignment.deleteMany({ where: { companyId: { in: allCompanyIds } } })
    await db.employee.deleteMany({ where: { id: { in: createdEmployeeIds } } })
    await db.userCompanyScope.deleteMany({ where: { companyId: { in: allCompanyIds } } })
    await db.user.deleteMany({ where: { id: { in: createdUserIds } } })
    await db.company.deleteMany({ where: { id: { in: allCompanyIds } } })
  })

  it('allows DRAFT manual edit for in-scope CA/SA, syncs same-company DRAFT line & run totals, and audits companyId', async () => {
    const { employeeId } = await createEmployee({ key: 'drf', companyIds: [compLqsId] })
    const legacy = await createLegacyPayroll({
      employeeId,
      year: 2026,
      month: 1,
      status: PAYROLL_STATUS.DRAFT,
      basic: '25000.00',
      allowances: '5000.00',
      deductions: '1000.00',
    })
    const { run, line } = await createRunWithLine({
      companyId: compLqsId,
      employeeId,
      year: 2026,
      month: 1,
      status: PAYROLL_STATUS.DRAFT,
      gross: '30000.00',
      deductions: '1000.00',
      net: '29000.00',
    })

    currentSession = { user: { id: caLqsUserId } }
    const res = await patchPayroll(
      jsonReq(`/api/payroll?id=${legacy.id}`, 'PATCH', {
        basic: '26000.00',
        allowances: '6000.00',
        deductions: '1500.00',
      })
    )
    expect(res.status).toBe(200)
    const json = (await res.json()) as { ok: boolean; data: { netPay: string; basic: string } }
    expect(json.ok).toBe(true)
    expect(json.data.basic).toBe('26000.00')
    expect(json.data.netPay).toBe('30500.00')

    const updatedLine = await db.payrollLine.findUniqueOrThrow({ where: { id: line.id } })
    expect(updatedLine.gross.toFixed(2)).toBe('32000.00')
    expect(updatedLine.deductions.toFixed(2)).toBe('1500.00')
    expect(updatedLine.net.toFixed(2)).toBe('30500.00')
    expect(updatedLine.isManual).toBe(true)

    const updatedRun = await db.payrollRun.findUniqueOrThrow({ where: { id: run.id } })
    expect(updatedRun.totalGross.toFixed(2)).toBe('32000.00')
    expect(updatedRun.totalDeductions.toFixed(2)).toBe('1500.00')
    expect(updatedRun.totalNet.toFixed(2)).toBe('30500.00')

    const audit = await db.auditLog.findFirst({
      where: {
        action: AUDIT_ACTIONS.PAYROLL_MANUAL_EDIT,
        entity: 'Payroll',
        entityId: legacy.id,
      },
      orderBy: { createdAt: 'desc' },
    })
    expect(audit).not.toBeNull()
    expect(audit?.companyId).toBe(compLqsId)

    // A V2 lock that wins before a legacy edit must protect both records.
    await db.payrollRun.update({ where: { id: run.id }, data: { status: PAYROLL_STATUS.LOCKED } })
    const stale = await patchPayroll(jsonReq('/api/payroll?id=' + legacy.id, 'PATCH', { basic: '27000.00' }))
    expect(stale.status).toBe(409)
    expect((await db.payroll.findUniqueOrThrow({ where: { id: legacy.id } })).basic.toFixed(2)).toBe('26000.00')
  })

  it.each([
    [PAYROLL_STATUS.LOCKED, 2],
    [PAYROLL_STATUS.PROCESSED, 3],
    [PAYROLL_STATUS.PAID, 4],
  ] as const)(
    'prohibits manual edits on %s legacy payroll and leaves Payroll/Line/Run unchanged',
    async (status, month) => {
      const { employeeId } = await createEmployee({ key: `no${month}`, companyIds: [compLqsId] })
      const legacy = await createLegacyPayroll({
        employeeId,
        year: 2026,
        month,
        status,
        basic: '25000.00',
        allowances: '5000.00',
        deductions: '1000.00',
      })
      const { run, line } = await createRunWithLine({
        companyId: compLqsId,
        employeeId,
        year: 2026,
        month,
        status,
        gross: '30000.00',
        deductions: '1000.00',
        net: '29000.00',
      })

      currentSession = { user: { id: saUserId } }
      const res = await patchPayroll(
        jsonReq(`/api/payroll?id=${legacy.id}`, 'PATCH', {
          basic: '99999.00',
        })
      )
      expect([400, 409]).toContain(res.status)

      const afterLegacy = await db.payroll.findUniqueOrThrow({ where: { id: legacy.id } })
      const afterLine = await db.payrollLine.findUniqueOrThrow({ where: { id: line.id } })
      const afterRun = await db.payrollRun.findUniqueOrThrow({ where: { id: run.id } })
      expect(afterLegacy.basic.toFixed(2)).toBe('25000.00')
      expect(afterLegacy.netPay.toFixed(2)).toBe('29000.00')
      expect(afterLine.gross.toFixed(2)).toBe('30000.00')
      expect(afterRun.totalGross.toFixed(2)).toBe('30000.00')
    }
  )

  it('rejects negative net pay and inconsistent gross/net payloads on legacy edit with zero DB mutation', async () => {
    const { employeeId } = await createEmployee({ key: 'neg', companyIds: [compLqsId] })
    const legacy = await createLegacyPayroll({
      employeeId,
      year: 2026,
      month: 5,
      status: PAYROLL_STATUS.DRAFT,
      basic: '20000.00',
      allowances: '5000.00',
      deductions: '1000.00',
    })

    currentSession = { user: { id: saUserId } }

    const negRes = await patchPayroll(
      jsonReq(`/api/payroll?id=${legacy.id}`, 'PATCH', {
        deductions: '30000.00',
      })
    )
    expect(negRes.status).toBe(400)

    const badGrossRes = await patchPayroll(
      jsonReq(`/api/payroll?id=${legacy.id}`, 'PATCH', {
        basic: '20000.00',
        allowances: '5000.00',
        gross: '40000.00',
      })
    )
    expect(badGrossRes.status).toBe(400)

    const badNetRes = await patchPayroll(
      jsonReq(`/api/payroll?id=${legacy.id}`, 'PATCH', {
        basic: '20000.00',
        allowances: '5000.00',
        deductions: '1000.00',
        net: '29999.00',
      })
    )
    expect(badNetRes.status).toBe(400)

    const after = await db.payroll.findUniqueOrThrow({ where: { id: legacy.id } })
    expect(after.deductions.toFixed(2)).toBe('1000.00')
    expect(after.netPay.toFixed(2)).toBe('24000.00')
  })

  it('serializes concurrent legacy edit vs PAID transition without overwriting PAID or leaving partial state', async () => {
    const { employeeId } = await createEmployee({ key: 'conc', companyIds: [compLqsId] })
    const legacy = await createLegacyPayroll({
      employeeId,
      year: 2026,
      month: 6,
      status: PAYROLL_STATUS.PROCESSED,
      basic: '25000.00',
      allowances: '5000.00',
      deductions: '1000.00',
    })

    currentSession = { user: { id: saUserId } }
    const deniedPayment = await patchPayroll(jsonReq('/api/payroll?id=' + legacy.id, 'PATCH', {
      status: PAYROLL_STATUS.PAID, paymentMode: 'BANK_TRANSFER', paymentReference: 'No proof',
    }))
    expect(deniedPayment.status).toBe(403)
    const deniedAudit = await db.auditLog.findFirstOrThrow({
      where: { userId: saUserId, action: 'STEP_UP_FAILURE', entityId: legacy.id },
    })
    expect(deniedAudit.companyId).toBe(compLqsId)
    const [editRes, payRes] = await Promise.all([
      patchPayroll(
        jsonReq(`/api/payroll?id=${legacy.id}`, 'PATCH', {
          basic: '40000.00',
        })
      ),
      patchPayroll(
        jsonReq(`/api/payroll?id=${legacy.id}`, 'PATCH', {
          status: PAYROLL_STATUS.PAID,
          email: saEmail,
          password: SA_PASSWORD,
          paymentMode: 'BANK_TRANSFER',
          paymentReference: `REF-${suffix}-CONC`,
        })
      ),
    ])

    // Manual edit on PROCESSED must be rejected; PAID transition must succeed cleanly without tampered amount
    expect([400, 409]).toContain(editRes.status)
    expect(payRes.status).toBe(200)

    const after = await db.payroll.findUniqueOrThrow({ where: { id: legacy.id } })
    expect(after.status).toBe(PAYROLL_STATUS.PAID)
    expect(after.basic.toFixed(2)).toBe('25000.00')
    expect(after.netPay.toFixed(2)).toBe('29000.00')
  })

  it('enforces cross-company isolation for shared employees and denies out-of-scope CA (403) / ambiguous edit (409)', async () => {
    const { employeeId: lqsOnlyEmp } = await createEmployee({ key: 'iso', companyIds: [compLqsId] })
    const lqsLegacy = await createLegacyPayroll({
      employeeId: lqsOnlyEmp,
      year: 2026,
      month: 7,
      status: PAYROLL_STATUS.DRAFT,
    })

    // Out-of-scope YBW admin cannot touch LQS legacy payroll
    currentSession = { user: { id: caYbwUserId } }
    const outOfScopeRes = await patchPayroll(
      jsonReq(`/api/payroll?id=${lqsLegacy.id}`, 'PATCH', { basic: '28000.00' })
    )
    expect(outOfScopeRes.status).toBe(403)

    // Shared employee across LQS + LKE + YBW: Company B (LKE) has a PAID PayrollLine for 2026-07
    const { employeeId: sharedEmp } = await createEmployee({
      key: 'shd',
      companyIds: [compLqsId, compLkeId, compYbwId],
    })
    const sharedLegacy = await createLegacyPayroll({
      employeeId: sharedEmp,
      year: 2026,
      month: 7,
      status: PAYROLL_STATUS.DRAFT,
    })
    const { line: lkePaidLine } = await createRunWithLine({
      companyId: compLkeId,
      employeeId: sharedEmp,
      year: 2026,
      month: 7,
      status: PAYROLL_STATUS.PAID,
      gross: '35000.00',
      deductions: '0.00',
      net: '35000.00',
    })
    const { line: ybwDraftLine } = await createRunWithLine({
      companyId: compYbwId,
      employeeId: sharedEmp,
      year: 2026,
      month: 7,
      status: PAYROLL_STATUS.DRAFT,
      gross: '20000.00',
      deductions: '0.00',
      net: '20000.00',
    })

    // SA editing ambiguous multi-company legacy record must fail closed (409) and never mutate LKE PAID or YBW DRAFT lines
    currentSession = { user: { id: saUserId } }
    const deniedPayment = await patchPayroll(jsonReq('/api/payroll?id=' + sharedLegacy.id, 'PATCH', {
      status: PAYROLL_STATUS.PAID, paymentMode: 'BANK_TRANSFER', paymentReference: 'No proof',
    }))
    expect(deniedPayment.status).toBe(403)
    const deniedAudit = await db.auditLog.findFirstOrThrow({
      where: { userId: saUserId, action: 'STEP_UP_FAILURE', entityId: sharedLegacy.id },
    })
    expect(deniedAudit.companyId).toBe(null)
    const ambigRes = await patchPayroll(
      jsonReq(`/api/payroll?id=${sharedLegacy.id}`, 'PATCH', { basic: '50000.00' })
    )
    expect(ambigRes.status).toBe(409)

    // Even LQS-scoped CA editing shared legacy record must fail closed (409) and NEVER mutate shared legacy, LKE PAID, or YBW DRAFT lines
    currentSession = { user: { id: caLqsUserId } }
    const scopedSharedEditRes = await patchPayroll(
      jsonReq(`/api/payroll?id=${sharedLegacy.id}`, 'PATCH', { basic: '28000.00' })
    )
    expect(scopedSharedEditRes.status).toBe(409)

    const afterSharedLegacy = await db.payroll.findUniqueOrThrow({ where: { id: sharedLegacy.id } })
    expect(afterSharedLegacy.basic.toFixed(2)).toBe('25000.00')
    expect(afterSharedLegacy.netPay.toFixed(2)).toBe('29000.00')
    const sharedEditAudit = await db.auditLog.findFirst({
      where: {
        action: AUDIT_ACTIONS.PAYROLL_MANUAL_EDIT,
        entity: 'Payroll',
        entityId: sharedLegacy.id,
      },
    })
    expect(sharedEditAudit).toBeNull()

    const afterLke = await db.payrollLine.findUniqueOrThrow({ where: { id: lkePaidLine.id } })
    const afterYbw = await db.payrollLine.findUniqueOrThrow({ where: { id: ybwDraftLine.id } })
    expect(afterLke.gross.toFixed(2)).toBe('35000.00')
    expect(afterLke.isManual).toBe(false)
    expect(afterYbw.gross.toFixed(2)).toBe('20000.00')
    expect(afterYbw.isManual).toBe(false)
  })

  it('blocks status-only transitions (DRAFT -> LOCKED -> PROCESSED -> PAID) with 409 for shared employees as SA and scoped CA', async () => {
    const { userId: sharedUserId, employeeId: sharedEmp } = await createEmployee({
      key: 'stamb',
      companyIds: [compLqsId, compLkeId],
    })
    await seedMonthAttendance(sharedEmp, compLqsId, 2026, 10)
    await seedMonthAttendance(sharedEmp, compLkeId, 2026, 10)

    const draftLegacy = await createLegacyPayroll({
      employeeId: sharedEmp,
      year: 2026,
      month: 10,
      status: PAYROLL_STATUS.DRAFT,
    })
    const lockedLegacy = await createLegacyPayroll({
      employeeId: sharedEmp,
      year: 2025,
      month: 11,
      status: PAYROLL_STATUS.LOCKED,
    })
    const processedLegacy = await createLegacyPayroll({
      employeeId: sharedEmp,
      year: 2025,
      month: 12,
      status: PAYROLL_STATUS.PROCESSED,
    })
    await seedMonthAttendance(sharedEmp, compLqsId, 2025, 11)
    await seedMonthAttendance(sharedEmp, compLkeId, 2025, 11)

    // Scoped CA (LQS only) must get 409 on DRAFT -> LOCKED and LOCKED -> PROCESSED
    currentSession = { user: { id: caLqsUserId } }
    expect(
      (
        await patchPayroll(
          jsonReq(`/api/payroll?id=${draftLegacy.id}`, 'PATCH', { status: PAYROLL_STATUS.LOCKED })
        )
      ).status
    ).toBe(409)
    expect(
      (
        await patchPayroll(
          jsonReq(`/api/payroll?id=${lockedLegacy.id}`, 'PATCH', {
            status: PAYROLL_STATUS.PROCESSED,
          })
        )
      ).status
    ).toBe(409)

    // SA must get 409 on DRAFT -> LOCKED, LOCKED -> PROCESSED, and PROCESSED -> PAID
    currentSession = { user: { id: saUserId } }
    expect(
      (
        await patchPayroll(
          jsonReq(`/api/payroll?id=${draftLegacy.id}`, 'PATCH', { status: PAYROLL_STATUS.LOCKED })
        )
      ).status
    ).toBe(409)
    expect(
      (
        await patchPayroll(
          jsonReq(`/api/payroll?id=${lockedLegacy.id}`, 'PATCH', {
            status: PAYROLL_STATUS.PROCESSED,
          })
        )
      ).status
    ).toBe(409)
    expect(
      (
        await patchPayroll(
          jsonReq(`/api/payroll?id=${processedLegacy.id}`, 'PATCH', {
            status: PAYROLL_STATUS.PAID,
            email: saEmail,
            password: SA_PASSWORD,
            paymentMode: 'BANK_TRANSFER',
            paymentReference: `REF-${suffix}-STAMB`,
          })
        )
      ).status
    ).toBe(409)

    // Zero status mutations, zero notifications, zero PAYROLL_LOCK/PROCESS/PAY audits
    expect((await db.payroll.findUniqueOrThrow({ where: { id: draftLegacy.id } })).status).toBe(
      PAYROLL_STATUS.DRAFT
    )
    expect((await db.payroll.findUniqueOrThrow({ where: { id: lockedLegacy.id } })).status).toBe(
      PAYROLL_STATUS.LOCKED
    )
    expect(
      (await db.payroll.findUniqueOrThrow({ where: { id: processedLegacy.id } })).status
    ).toBe(PAYROLL_STATUS.PROCESSED)

    const notifs = await db.notification.findMany({ where: { userId: sharedUserId } })
    expect(notifs).toHaveLength(0)

    const audits = await db.auditLog.findMany({
      where: {
        entity: 'Payroll',
        entityId: { in: [draftLegacy.id, lockedLegacy.id, processedLegacy.id] },
        action: {
          in: [
            AUDIT_ACTIONS.PAYROLL_LOCK,
            AUDIT_ACTIONS.PAYROLL_PROCESS,
            AUDIT_ACTIONS.PAYROLL_PAY,
          ],
        },
      },
    })
    expect(audits).toHaveLength(0)
  })

  it('does not discard historical exited company (LQS ended inside month, LKE active) or miss LQS F&F overlap / exceptions', async () => {
    const pwd = hashPassword('Fin01Emp!1')
    const userId = `${suffix}_hist_u`
    const employeeId = `${suffix}_hist_e`
    createdUserIds.push(userId)
    createdEmployeeIds.push(employeeId)

    await db.user.create({
      data: {
        id: userId,
        email: `hist_${suffix}@d1.test`,
        name: 'D1 hist',
        role: ROLES.EMPLOYEE,
        passwordHash: pwd,
        isActive: true,
      },
    })
    await db.employee.create({
      data: {
        id: employeeId,
        userId,
        employeeCode: `D1hist${suffix.slice(-3)}`,
        status: 'ACTIVE',
        joinedAt: new Date('2025-01-01T00:00:00.000Z'),
        baseSalary: new Prisma.Decimal('30000.00'),
        assignments: {
          create: [
            {
              // Put active LKE first to also catch arbitrary assignments[0] fallbacks
              companyId: compLkeId,
              isPrimary: true,
              isActive: true,
              joinedAt: new Date('2025-01-01T00:00:00.000Z'),
            },
            {
              companyId: compLqsId,
              isPrimary: false,
              isActive: false,
              joinedAt: new Date('2025-01-01T00:00:00.000Z'),
              endedAt: new Date('2026-03-15T00:00:00.000Z'),
            },
          ],
        },
      },
    })

    // Full attendance in active LKE for 2026-03, missing attendance in exited LQS before 2026-03-15
    await seedMonthAttendance(employeeId, compLkeId, 2026, 3)

    const histLocked = await createLegacyPayroll({
      employeeId,
      year: 2026,
      month: 3,
      status: PAYROLL_STATUS.LOCKED,
    })

    // Must fail closed (409) because both LQS (ended mid-month) and LKE (active) overlap 2026-03;
    // must NOT falsely attribute to LKE or silently ignore LQS attendance exceptions.
    currentSession = { user: { id: saUserId } }
    const procRes = await patchPayroll(
      jsonReq(`/api/payroll?id=${histLocked.id}`, 'PATCH', {
        status: PAYROLL_STATUS.PROCESSED,
      })
    )
    expect(procRes.status).toBe(409)
    expect((await db.payroll.findUniqueOrThrow({ where: { id: histLocked.id } })).status).toBe(
      PAYROLL_STATUS.LOCKED
    )

    // APPROVED F&F in exited LQS for 2026-03
    await db.fullAndFinalCase.create({
      data: {
        companyId: compLqsId,
        employeeId,
        exitDate: new Date('2026-03-15T00:00:00.000Z'),
        status: FULL_AND_FINAL_STATUS.APPROVED,
        salaryMonth: 3,
        salaryYear: 2026,
        finalSalaryIncluded: true,
        finalGross: new Prisma.Decimal('15000.00'),
        finalNet: new Prisma.Decimal('15000.00'),
        createdById: saUserId,
      },
    })

    const histProcessed = await db.payroll.update({
      where: { id: histLocked.id },
      data: { status: PAYROLL_STATUS.PROCESSED },
    })
    const payRes = await patchPayroll(
      jsonReq(`/api/payroll?id=${histProcessed.id}`, 'PATCH', {
        status: PAYROLL_STATUS.PAID,
        email: saEmail,
        password: SA_PASSWORD,
        paymentMode: 'BANK_TRANSFER',
        paymentReference: `REF-${suffix}-HIST`,
      })
    )
    expect(payRes.status).toBe(409)

    const falseLkeAudit = await db.auditLog.findFirst({
      where: {
        entity: 'Payroll',
        entityId: histLocked.id,
        companyId: compLkeId,
      },
    })
    expect(falseLkeAudit).toBeNull()
    expect((await db.payroll.findUniqueOrThrow({ where: { id: histLocked.id } })).status).toBe(
      PAYROLL_STATUS.PROCESSED
    )
  })

  it('blocks legacy edit/payment and run PROCESSED -> PAID with 409 when APPROVED/PAID F&F covers the period', async () => {
    const { employeeId } = await createEmployee({ key: 'fnf', companyIds: [compLkeId] })
    const legacy = await createLegacyPayroll({
      employeeId,
      year: 2026,
      month: 8,
      status: PAYROLL_STATUS.PROCESSED,
    })
    const { run } = await createRunWithLine({
      companyId: compLkeId,
      employeeId,
      year: 2026,
      month: 8,
      status: PAYROLL_STATUS.PROCESSED,
    })

    await db.fullAndFinalCase.create({
      data: {
        companyId: compLkeId,
        employeeId,
        exitDate: new Date('2026-08-25T00:00:00.000Z'),
        status: FULL_AND_FINAL_STATUS.APPROVED,
        salaryMonth: 8,
        salaryYear: 2026,
        finalSalaryIncluded: true,
        finalGross: new Prisma.Decimal('25000.00'),
        finalNet: new Prisma.Decimal('25000.00'),
        createdById: saUserId,
      },
    })

    currentSession = { user: { id: saUserId } }
    const legacyPayRes = await patchPayroll(
      jsonReq(`/api/payroll?id=${legacy.id}`, 'PATCH', {
        status: PAYROLL_STATUS.PAID,
        email: saEmail,
        password: SA_PASSWORD,
        paymentMode: 'BANK_TRANSFER',
        paymentReference: `REF-${suffix}-FNF-L`,
      })
    )
    expect(legacyPayRes.status).toBe(409)

    const runPayRes = await patchPayroll(
      jsonReq(`/api/payroll?runId=${run.id}`, 'PATCH', {
        status: PAYROLL_STATUS.PAID,
        email: saEmail,
        password: SA_PASSWORD,
        paymentMode: 'BANK_TRANSFER',
        paymentReference: `REF-${suffix}-FNF-R`,
      })
    )
    expect(runPayRes.status).toBe(409)

    const afterLegacy = await db.payroll.findUniqueOrThrow({ where: { id: legacy.id } })
    const afterRun = await db.payrollRun.findUniqueOrThrow({ where: { id: run.id } })
    expect(afterLegacy.status).toBe(PAYROLL_STATUS.PROCESSED)
    expect(afterRun.status).toBe(PAYROLL_STATUS.PROCESSED)
  })

  it('preserves approval separation (CA cannot mark PAID) and audits companyId on LOCK/PROCESS/PAY', async () => {
    const { employeeId } = await createEmployee({ key: 'sep', companyIds: [compLqsId] })
    await seedMonthAttendance(employeeId, compLqsId, 2026, 9)
    const legacy = await createLegacyPayroll({
      employeeId,
      year: 2026,
      month: 9,
      status: PAYROLL_STATUS.DRAFT,
    })

    // CA can LOCK and PROCESS but CANNOT mark PAID
    currentSession = { user: { id: caLqsUserId } }
    expect(
      (await patchPayroll(jsonReq(`/api/payroll?id=${legacy.id}`, 'PATCH', { status: PAYROLL_STATUS.LOCKED }))).status
    ).toBe(200)
    expect(
      (await patchPayroll(jsonReq(`/api/payroll?id=${legacy.id}`, 'PATCH', { status: PAYROLL_STATUS.PROCESSED }))).status
    ).toBe(200)
    expect(
      (
        await patchPayroll(
          jsonReq(`/api/payroll?id=${legacy.id}`, 'PATCH', {
            status: PAYROLL_STATUS.PAID,
            email: saEmail,
            password: SA_PASSWORD,
            paymentMode: 'BANK_TRANSFER',
            paymentReference: `REF-${suffix}-CA`,
          })
        )
      ).status
    ).toBe(403)

    // SA with step-up marks PAID cleanly
    currentSession = { user: { id: saUserId } }
    expect(
      (
        await patchPayroll(
          jsonReq(`/api/payroll?id=${legacy.id}`, 'PATCH', {
            status: PAYROLL_STATUS.PAID,
            email: saEmail,
            password: SA_PASSWORD,
            paymentMode: 'BANK_TRANSFER',
            paymentReference: `REF-${suffix}-SA`,
          })
        )
      ).status
    ).toBe(200)

    for (const action of [AUDIT_ACTIONS.PAYROLL_LOCK, AUDIT_ACTIONS.PAYROLL_PROCESS, AUDIT_ACTIONS.PAYROLL_PAY]) {
      const log = await db.auditLog.findFirst({
        where: { action, entity: 'Payroll', entityId: legacy.id },
        orderBy: { createdAt: 'desc' },
      })
      expect(log).not.toBeNull()
      expect(log?.companyId).toBe(compLqsId)
    }
  })
})
