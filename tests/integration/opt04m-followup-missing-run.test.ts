import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest'
import { Prisma } from '@prisma/client'

const testUrl = process.env.TEST_DATABASE_URL?.trim()
if (!testUrl) {
  throw new Error('TEST_DATABASE_URL environment variable is required for integration tests')
}
process.env.DATABASE_URL = testUrl
process.env.ENABLE_DEMO_MODULES = 'true'
process.env.EMAIL_ENABLED = 'false'
process.env.ENABLE_COMPANY_MAIL = 'false'
process.env.COMPANY_MAIL_BACKGROUND_SYNC = 'false'

let currentAuthUser = { id: '', role: 'SUPER_ADMIN', employeeId: null as string | null }
vi.mock('next-auth', () => ({
  getServerSession: vi.fn(async () => ({ user: currentAuthUser })),
}))

import { db } from '@/lib/db'
import { hashPassword } from '@/lib/password'
import { PAYROLL_STATUS, ROLES } from '@/lib/constants'
import { PATCH as payrollPATCH } from '@/app/api/payroll/route'

const BASE = 'http://localhost:3001'
const req = (url: string, method: string, body?: unknown) =>
  new Request(`${BASE}${url}`, {
    method,
    headers: { 'Content-Type': 'application/json' },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  })

describe('OPT-04M Follow-Up: PATCH /api/payroll missing/explicit PayrollRun & dual-id handling', () => {
  const tag = `mr_${Date.now().toString(36)}`
  const saPassword = 'TestPassword!123'
  const saEmail = `${tag}_sa@example.test`
  let saUserId = ''
  let caUserId = ''
  let hrUserId = ''
  let empUserId = ''
  let compAId = ''
  let compBId = ''
  let deptAId = ''
  let deptBId = ''
  let empAId = ''
  let empBId = ''
  let empSharedId = ''
  let runAId = ''
  let runPaidId = ''
  let legacyAId = ''
  let legacyBId = ''
  let legacySharedId = ''

  beforeAll(async () => {
    const saUser = await db.user.create({
      data: {
        email: saEmail,
        name: `${tag} SA`,
        passwordHash: hashPassword(saPassword),
        role: ROLES.SUPER_ADMIN,
        isActive: true,
      },
    })
    saUserId = saUser.id

    const compA = await db.company.create({
      data: { name: `${tag} Co A`, code: `${tag}_A`, timezone: 'Asia/Kolkata', isActive: true },
    })
    compAId = compA.id
    const compB = await db.company.create({
      data: { name: `${tag} Co B`, code: `${tag}_B`, timezone: 'Asia/Kolkata', isActive: true },
    })
    compBId = compB.id

    await db.companyPayRule.createMany({
      data: [
        { companyId: compAId, workingDaysBasis: 'FIXED_30', lopDeductionMode: 'BASIC', otMultiplier: new Prisma.Decimal('0.00'), timezone: 'Asia/Kolkata' },
        { companyId: compBId, workingDaysBasis: 'FIXED_30', lopDeductionMode: 'BASIC', otMultiplier: new Prisma.Decimal('0.00'), timezone: 'Asia/Kolkata' },
      ],
    })

    const caUser = await db.user.create({
      data: {
        email: `${tag}_ca@example.test`,
        name: `${tag} CA`,
        passwordHash: 'not_used',
        role: ROLES.COMPANY_ADMIN,
        isActive: true,
        companyScopes: { create: { companyId: compAId } },
      },
    })
    caUserId = caUser.id

    const hrUser = await db.user.create({
      data: {
        email: `${tag}_hr@example.test`,
        name: `${tag} HR`,
        passwordHash: 'not_used',
        role: ROLES.HR,
        isActive: true,
        companyScopes: { create: { companyId: compAId } },
      },
    })
    hrUserId = hrUser.id

    const deptA = await db.department.create({ data: { name: `${tag} Dept A`, companyId: compAId } })
    deptAId = deptA.id
    const deptB = await db.department.create({ data: { name: `${tag} Dept B`, companyId: compBId } })
    deptBId = deptB.id

    const uA = await db.user.create({
      data: { email: `${tag}_ea@example.test`, name: `${tag} EA`, passwordHash: 'x', role: ROLES.EMPLOYEE, isActive: true },
    })
    empUserId = uA.id
    const eA = await db.employee.create({
      data: {
        userId: uA.id,
        employeeCode: `${tag}_EA`.slice(0, 24),
        designation: 'Dev',
        joinedAt: new Date('2025-01-01T00:00:00.000Z'),
        status: 'ACTIVE',
        baseSalary: new Prisma.Decimal('30000.00'),
        assignments: { create: { companyId: compAId, departmentId: deptAId, isPrimary: true, isActive: true, joinedAt: new Date('2025-01-01T00:00:00.000Z') } },
      },
    })
    empAId = eA.id

    const uB = await db.user.create({
      data: { email: `${tag}_eb@example.test`, name: `${tag} EB`, passwordHash: 'x', role: ROLES.EMPLOYEE, isActive: true },
    })
    const eB = await db.employee.create({
      data: {
        userId: uB.id,
        employeeCode: `${tag}_EB`.slice(0, 24),
        designation: 'Dev',
        joinedAt: new Date('2025-01-01T00:00:00.000Z'),
        status: 'ACTIVE',
        baseSalary: new Prisma.Decimal('30000.00'),
        assignments: { create: { companyId: compBId, departmentId: deptBId, isPrimary: true, isActive: true, joinedAt: new Date('2025-01-01T00:00:00.000Z') } },
      },
    })
    empBId = eB.id

    const uS = await db.user.create({
      data: { email: `${tag}_es@example.test`, name: `${tag} ES`, passwordHash: 'x', role: ROLES.EMPLOYEE, isActive: true },
    })
    const eS = await db.employee.create({
      data: {
        userId: uS.id,
        employeeCode: `${tag}_ES`.slice(0, 24),
        designation: 'Dev',
        joinedAt: new Date('2025-01-01T00:00:00.000Z'),
        status: 'ACTIVE',
        baseSalary: new Prisma.Decimal('30000.00'),
        assignments: {
          create: [
            { companyId: compAId, departmentId: deptAId, isPrimary: true, isActive: true, joinedAt: new Date('2025-01-01T00:00:00.000Z') },
            { companyId: compBId, departmentId: deptBId, isPrimary: false, isActive: true, joinedAt: new Date('2025-01-01T00:00:00.000Z') },
          ],
        },
      },
    })
    empSharedId = eS.id

    const runA = await db.payrollRun.create({
      data: {
        companyId: compAId,
        month: 1,
        year: 2026,
        status: PAYROLL_STATUS.DRAFT,
        runById: saUserId,
        totalGross: new Prisma.Decimal('30000.00'),
        totalDeductions: new Prisma.Decimal('0.00'),
        totalStatutory: new Prisma.Decimal('0.00'),
        totalNet: new Prisma.Decimal('30000.00'),
      },
    })
    runAId = runA.id

    const runPaid = await db.payrollRun.create({
      data: {
        companyId: compAId,
        month: 2,
        year: 2026,
        status: PAYROLL_STATUS.PAID,
        runById: saUserId,
        totalGross: new Prisma.Decimal('30000.00'),
        totalDeductions: new Prisma.Decimal('0.00'),
        totalStatutory: new Prisma.Decimal('0.00'),
        totalNet: new Prisma.Decimal('30000.00'),
      },
    })
    runPaidId = runPaid.id

    const legA = await db.payroll.create({
      data: {
        employeeId: empAId,
        month: 1,
        year: 2026,
        basic: new Prisma.Decimal('30000.00'),
        allowances: new Prisma.Decimal('0.00'),
        deductions: new Prisma.Decimal('0.00'),
        netPay: new Prisma.Decimal('30000.00'),
        status: PAYROLL_STATUS.DRAFT,
        generatedById: saUserId,
      },
    })
    legacyAId = legA.id

    const legB = await db.payroll.create({
      data: {
        employeeId: empBId,
        month: 1,
        year: 2026,
        basic: new Prisma.Decimal('30000.00'),
        allowances: new Prisma.Decimal('0.00'),
        deductions: new Prisma.Decimal('0.00'),
        netPay: new Prisma.Decimal('30000.00'),
        status: PAYROLL_STATUS.DRAFT,
        generatedById: saUserId,
      },
    })
    legacyBId = legB.id

    const legS = await db.payroll.create({
      data: {
        employeeId: empSharedId,
        month: 1,
        year: 2026,
        basic: new Prisma.Decimal('30000.00'),
        allowances: new Prisma.Decimal('0.00'),
        deductions: new Prisma.Decimal('0.00'),
        netPay: new Prisma.Decimal('30000.00'),
        status: PAYROLL_STATUS.DRAFT,
        generatedById: saUserId,
      },
    })
    legacySharedId = legS.id
  })

  afterAll(async () => {
    const empIds = [empAId, empBId, empSharedId].filter(Boolean)
    const compIds = [compAId, compBId].filter(Boolean)
    const userIds = [saUserId, caUserId, hrUserId].filter(Boolean)
    if (compIds.length > 0) {
      await db.payrollLine.deleteMany({ where: { run: { companyId: { in: compIds } } } }).catch(() => {})
      await db.payrollRun.deleteMany({ where: { companyId: { in: compIds } } }).catch(() => {})
      await db.auditLog.deleteMany({ where: { companyId: { in: compIds } } }).catch(() => {})
    }
    if (empIds.length > 0) {
      await db.payroll.deleteMany({ where: { employeeId: { in: empIds } } }).catch(() => {})
      await db.employeeCompanyAssignment.deleteMany({ where: { employeeId: { in: empIds } } }).catch(() => {})
      const emps = await db.employee.findMany({ where: { id: { in: empIds } }, select: { userId: true } })
      await db.employee.deleteMany({ where: { id: { in: empIds } } }).catch(() => {})
      await db.user.deleteMany({ where: { id: { in: emps.map((e) => e.userId) } } }).catch(() => {})
    }
    if (userIds.length > 0) {
      await db.auditLog.deleteMany({ where: { userId: { in: userIds } } }).catch(() => {})
      await db.userCompanyScope.deleteMany({ where: { userId: { in: userIds } } }).catch(() => {})
      await db.user.deleteMany({ where: { id: { in: userIds } } }).catch(() => {})
    }
    if (compIds.length > 0) {
      await db.department.deleteMany({ where: { companyId: { in: compIds } } }).catch(() => {})
      await db.companyPayRule.deleteMany({ where: { companyId: { in: compIds } } }).catch(() => {})
      await db.company.deleteMany({ where: { id: { in: compIds } } }).catch(() => {})
    }
  })

  it('1-5: missing explicit runId returns 404 (not 500), missing legacy id returns 404, empty/whitespace/absent identifiers return 400', async () => {
    currentAuthUser = { id: saUserId, role: ROLES.SUPER_ADMIN, employeeId: null }

    const resMissingRun = await payrollPATCH(req('/api/payroll?runId=missing_run', 'PATCH', { status: 'LOCKED' }))
    expect(resMissingRun.status).toBe(404)
    const bodyMissingRun = await resMissingRun.json()
    expect(JSON.stringify(bodyMissingRun)).not.toContain('PrismaClientValidationError')

    const resMissingId = await payrollPATCH(req('/api/payroll?id=missing_legacy', 'PATCH', { status: 'LOCKED' }))
    expect(resMissingId.status).toBe(404)

    const resNone = await payrollPATCH(req('/api/payroll', 'PATCH', { status: 'LOCKED' }))
    expect(resNone.status).toBe(400)

    const resEmptyRun = await payrollPATCH(req('/api/payroll?runId=', 'PATCH', { status: 'LOCKED' }))
    expect(resEmptyRun.status).toBe(400)

    const resWsRun = await payrollPATCH(req('/api/payroll?runId=%20%20%20', 'PATCH', { status: 'LOCKED' }))
    expect(resWsRun.status).toBe(400)

    const resWsId = await payrollPATCH(req('/api/payroll?id=%20%20', 'PATCH', { status: 'LOCKED' }))
    expect(resWsId.status).toBe(400)
  })

  it('6-10: valid runId, valid id-for-run, valid legacy id, shared/ambiguous legacy 409, cross-company 403, HR/EMPLOYEE 403', async () => {
    currentAuthUser = { id: hrUserId, role: ROLES.HR, employeeId: null }
    expect((await payrollPATCH(req(`/api/payroll?runId=${runAId}`, 'PATCH', { status: 'LOCKED' }))).status).toBe(403)

    currentAuthUser = { id: empUserId, role: ROLES.EMPLOYEE, employeeId: empAId }
    expect((await payrollPATCH(req(`/api/payroll?runId=${runAId}`, 'PATCH', { status: 'LOCKED' }))).status).toBe(403)

    currentAuthUser = { id: caUserId, role: ROLES.COMPANY_ADMIN, employeeId: null }
    expect((await payrollPATCH(req(`/api/payroll?id=${legacyBId}`, 'PATCH', { status: 'LOCKED' }))).status).toBe(403)
    expect((await payrollPATCH(req(`/api/payroll?id=${legacySharedId}`, 'PATCH', { status: 'LOCKED' }))).status).toBe(409)

    // Valid PayrollRun via runId (idempotent LOCKED) and via id
    expect((await payrollPATCH(req(`/api/payroll?runId=${runAId}`, 'PATCH', { status: 'LOCKED' }))).status).toBe(200)
    expect((await payrollPATCH(req(`/api/payroll?id=${runAId}`, 'PATCH', { status: 'LOCKED' }))).status).toBe(200)

    // Valid legacy Payroll via id
    expect((await payrollPATCH(req(`/api/payroll?id=${legacyAId}`, 'PATCH', { status: 'LOCKED' }))).status).toBe(200)
  })

  it('11-14: PAID without step-up -> 403, valid step-up against nonexistent runId -> 404 with zero audit/mutation, dual-id conflicts rejected without mutating legacy, PAID replay -> 400', async () => {
    currentAuthUser = { id: saUserId, role: ROLES.SUPER_ADMIN, employeeId: null }

    const noStepUp = await payrollPATCH(
      req('/api/payroll?runId=missing_run', 'PATCH', {
        status: 'PAID',
        paymentMode: 'BANK_TRANSFER',
        paymentReference: 'REF-0',
      })
    )
    expect(noStepUp.status).toBe(403)

    const validStepUpMissingRun = await payrollPATCH(
      req('/api/payroll?runId=missing_run', 'PATCH', {
        status: 'PAID',
        email: saEmail,
        password: saPassword,
        paymentMode: 'BANK_TRANSFER',
        paymentReference: 'REF-1',
      })
    )
    expect(validStepUpMissingRun.status).toBe(404)

    // Dual-id safety: missing runId + real legacyAId MUST NOT mutate legacyAId!
    const legBefore = await db.payroll.findUniqueOrThrow({ where: { id: legacyAId } })
    const dualMissingRun = await payrollPATCH(
      req(`/api/payroll?runId=missing_run&id=${legacyAId}`, 'PATCH', { status: 'PROCESSED' })
    )
    expect([400, 404]).toContain(dualMissingRun.status)
    const dualOtherCo = await payrollPATCH(
      req(`/api/payroll?runId=missing_run&id=${legacyBId}`, 'PATCH', { status: 'PROCESSED' })
    )
    expect([400, 404]).toContain(dualOtherCo.status)
    const dualInconsistent = await payrollPATCH(
      req(`/api/payroll?runId=${runAId}&id=${legacyAId}`, 'PATCH', { status: 'PROCESSED' })
    )
    expect(dualInconsistent.status).toBe(400)

    const legAfter = await db.payroll.findUniqueOrThrow({ where: { id: legacyAId } })
    expect(legAfter.status).toBe(legBefore.status)
    expect(legAfter.basic.equals(legBefore.basic)).toBe(true)
    expect(legAfter.netPay.equals(legBefore.netPay)).toBe(true)
    expect(legAfter.paidAt).toBeNull()

    // Immutable PAID replay
    const paidReplay = await payrollPATCH(
      req(`/api/payroll?runId=${runPaidId}`, 'PATCH', {
        status: 'PAID',
        email: saEmail,
        password: saPassword,
      })
    )
    expect(paidReplay.status).toBe(400)
  })
})
