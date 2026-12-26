import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest'
import { Prisma } from '@prisma/client'

const testUrl = process.env.TEST_DATABASE_URL?.trim()
if (!testUrl) {
  throw new Error('TEST_DATABASE_URL environment variable is required for integration tests')
}
process.env.DATABASE_URL = testUrl

let currentSession: { user: { id: string } } | null = null

vi.mock('next-auth', () => ({
  getServerSession: vi.fn(async () => currentSession),
}))

import { db } from '@/lib/db'
import { hashPassword } from '@/lib/password'
import { ROLES, AUDIT_ACTIONS } from '@/lib/constants'
import { GET as exportGET } from '@/app/api/export/[type]/route'

describe('OPT-01E Export Architecture Characterization (unihr_test)', () => {
  const suffix = `opt1e_exp_${Date.now().toString().slice(-6)}`
  const compNormalA = `${suffix}_ca`
  const compNormalB = `${suffix}_cb`
  const compInst = `${suffix}_inst`

  const saUserId = `${suffix}_sa`
  const caAUserId = `${suffix}_ca_u`
  const hrAUserId = `${suffix}_hr_u`
  const empUserId = `${suffix}_emp_u`
  const empId = `${suffix}_emp`
  const empBUserId = `${suffix}_empb_u`
  const empBId = `${suffix}_empb`
  const ownerEmpUserId = `${suffix}_own_u`
  const ownerEmpId = `${suffix}_own`

  const courseId = `${suffix}_crs`
  const batchId = `${suffix}_bat`
  const stuActiveId = `${suffix}_stu_act`
  const stuArchivedId = `${suffix}_stu_arc`
  const runAId = `${suffix}_run_a`

  const callExport = (type: string, query = '') =>
    exportGET(
      new Request(`http://localhost:3001/api/export/${type}${query ? `?${query}` : ''}`, { method: 'GET' }),
      { params: Promise.resolve({ type }) }
    )

  beforeAll(async () => {
    const rows = (await db.$queryRawUnsafe(
      'SELECT current_database() AS db, current_user AS usr'
    )) as Array<{ db: string; usr: string }>
    expect(rows[0].db).toBe('unihr_test')
    expect(rows[0].usr).toBe('unihr_tester')

    const hashed = hashPassword('Opt1eExportPass1!')

    await db.company.createMany({
      data: [
        { id: compNormalA, name: `Exp Co A ${suffix}`, code: `EXA_${suffix}`, type: 'NORMAL', timezone: 'Asia/Kolkata', weeklyOffDays: [0] },
        { id: compNormalB, name: `Exp Co B ${suffix}`, code: `EXB_${suffix}`, type: 'NORMAL', timezone: 'Asia/Kolkata', weeklyOffDays: [0] },
        { id: compInst, name: `Exp Inst ${suffix}`, code: `EXI_${suffix}`, type: 'INSTITUTE', timezone: 'Asia/Kolkata', weeklyOffDays: [0] },
      ],
    })

    await db.user.createMany({
      data: [
        { id: saUserId, email: `${saUserId}@test.local`, name: 'Export SA', passwordHash: hashed, role: ROLES.SUPER_ADMIN, isActive: true },
        { id: caAUserId, email: `${caAUserId}@test.local`, name: 'Export CA A', passwordHash: hashed, role: ROLES.COMPANY_ADMIN, isActive: true },
        { id: hrAUserId, email: `${hrAUserId}@test.local`, name: 'Export HR A', passwordHash: hashed, role: ROLES.HR, isActive: true },
        { id: empUserId, email: `${empUserId}@test.local`, name: 'Alice Employee', passwordHash: hashed, role: ROLES.EMPLOYEE, isActive: true },
        { id: empBUserId, email: `${empBUserId}@test.local`, name: 'Bob OtherCo', passwordHash: hashed, role: ROLES.EMPLOYEE, isActive: true },
        { id: ownerEmpUserId, email: `${ownerEmpUserId}@test.local`, name: 'Owner Legacy Emp', passwordHash: hashed, role: ROLES.SUPER_ADMIN, isActive: true },
      ],
    })

    await db.userCompanyScope.createMany({
      data: [
        { userId: caAUserId, companyId: compNormalA },
        { userId: caAUserId, companyId: compInst },
        { userId: hrAUserId, companyId: compNormalA },
        { userId: hrAUserId, companyId: compInst },
      ],
    })

    await db.employee.createMany({
      data: [
        {
          id: empId,
          userId: empUserId,
          employeeCode: `EXA01_${suffix}`,
          baseSalary: new Prisma.Decimal('30000.00'),
          status: 'ACTIVE',
        },
        {
          id: empBId,
          userId: empBUserId,
          employeeCode: `EXB01_${suffix}`,
          baseSalary: new Prisma.Decimal('30000.00'),
          status: 'ACTIVE',
        },
        {
          id: ownerEmpId,
          userId: ownerEmpUserId,
          employeeCode: `OWN01_${suffix}`,
          baseSalary: new Prisma.Decimal('0.00'),
          status: 'ACTIVE',
        },
      ],
    })

    await db.employeeCompanyAssignment.createMany({
      data: [
        { employeeId: empId, companyId: compNormalA, isPrimary: true },
        { employeeId: empBId, companyId: compNormalB, isPrimary: true },
        { employeeId: ownerEmpId, companyId: compNormalA, isPrimary: true },
      ],
    })

    await db.attendance.createMany({
      data: [
        {
          employeeId: empId,
          companyId: compNormalA,
          date: new Date('2026-05-10T00:00:00.000Z'),
          checkIn: new Date('2026-05-10T04:00:00.000Z'),
          checkOut: new Date('2026-05-10T13:00:00.000Z'),
          status: 'PRESENT',
          isLop: true,
          source: 'WEB',
        },
        {
          employeeId: empBId,
          companyId: compNormalB,
          date: new Date('2026-05-10T00:00:00.000Z'),
          status: 'PRESENT',
          isLop: false,
          source: 'WEB',
        },
        {
          employeeId: ownerEmpId,
          companyId: compNormalA,
          date: new Date('2026-05-10T00:00:00.000Z'),
          status: 'PRESENT',
          isLop: false,
          source: 'MANUAL',
        },
      ],
    })

    // Payroll V2 + Legacy (May 2026 V2 + Apr 2026 Legacy + May 2026 Legacy duplicate that must be skipped)
    await db.payrollRun.create({
      data: {
        id: runAId,
        companyId: compNormalA,
        month: 5,
        year: 2026,
        status: 'PAID',
        paidAt: new Date('2026-06-01T10:00:00.000Z'),
        paymentMode: 'BANK_TRANSFER',
        paymentReference: 'UTR12345',
        paidByUserId: saUserId,
        totalGross: new Prisma.Decimal('31000.00'),
        totalDeductions: new Prisma.Decimal('1500.00'),
        totalStatutory: new Prisma.Decimal('1800.00'),
        totalNet: new Prisma.Decimal('27700.00'),
      },
    })

    await db.payrollLine.create({
      data: {
        runId: runAId,
        employeeId: empId,
        gross: new Prisma.Decimal('31000.00'),
        deductions: new Prisma.Decimal('1500.00'),
        statutory: new Prisma.Decimal('1800.00'),
        tds: new Prisma.Decimal('200.00'),
        net: new Prisma.Decimal('27500.00'),
        daysPaid: new Prisma.Decimal('29.00'),
        lopDays: new Prisma.Decimal('1.00'),
        componentBreakdown: JSON.stringify({
          earnings: [
            { name: 'BASIC', type: 'BASIC', amount: '20000.00' },
            { name: 'HRA', type: 'ALLOWANCE', amount: '11000.00' },
          ],
          attendance: { lopDeduction: '1000.00', otAmount: '500.00' },
          adjustments: [
            { type: 'EARNING', amount: '300.00' },
            { type: 'DEDUCTION', amount: '100.00' },
          ],
        }),
      },
    })

    await db.payroll.createMany({
      data: [
        // Duplicate for May 2026 (must be suppressed because V2 exists)
        {
          employeeId: empId,
          month: 5,
          year: 2026,
          basic: new Prisma.Decimal('19000.00'),
          allowances: new Prisma.Decimal('1000.00'),
          deductions: new Prisma.Decimal('0.00'),
          netPay: new Prisma.Decimal('20000.00'),
          status: 'PAID',
        },
        // Historical legacy-only April 2026 (must be included)
        {
          employeeId: empId,
          month: 4,
          year: 2026,
          basic: new Prisma.Decimal('20000.00'),
          allowances: new Prisma.Decimal('5000.00'),
          deductions: new Prisma.Decimal('500.00'),
          netPay: new Prisma.Decimal('24500.00'),
          status: 'PAID',
          paidAt: new Date('2026-05-01T10:00:00.000Z'),
          paymentMode: 'NEFT',
          paymentReference: 'LEG-04',
          paidByUserId: saUserId,
        },
      ],
    })

    // Institute students + enrollment + fees
    await db.course.create({
      data: {
        id: courseId,
        companyId: compInst,
        name: 'Fullstack QA',
        code: `FSQA_${suffix}`,
        fee: new Prisma.Decimal('25000.00'),
      },
    })
    await db.batch.create({
      data: {
        id: batchId,
        companyId: compInst,
        courseId,
        name: 'Batch Alpha',
        startDate: new Date('2026-05-01T00:00:00.000Z'),
      },
    })
    await db.student.createMany({
      data: [
        {
          id: stuActiveId,
          companyId: compInst,
          code: `STU1_${suffix}`,
          name: '=HYPERLINK("http://evil","Click")',
          email: 'stu1@test.local',
          phone: '+91 9876543210',
          qualification: 'B.Tech',
          status: 'ACTIVE',
          createdAt: new Date('2026-05-02T00:00:00.000Z'),
        },
        {
          id: stuArchivedId,
          companyId: compInst,
          code: `STU2_${suffix}`,
          name: 'Archived Student',
          status: 'ARCHIVED',
          archivedAt: new Date('2026-05-15T00:00:00.000Z'),
          createdAt: new Date('2026-05-03T00:00:00.000Z'),
        },
      ],
    })
    await db.studentEnrollment.create({
      data: {
        companyId: compInst,
        studentId: stuActiveId,
        batchId,
        enrolledAt: new Date('2026-05-04T00:00:00.000Z'),
      },
    })
    await db.feePayment.create({
      data: {
        companyId: compInst,
        studentId: stuActiveId,
        courseId,
        invoiceNo: `RCPT_${suffix}`,
        kind: 'PAYMENT',
        status: 'CONFIRMED',
        amount: new Prisma.Decimal('12500.50'),
        method: 'UPI',
        reference: 'raw-ref',
        referenceDisplay: 'UPI-DISPLAY-99',
        paidAt: new Date('2026-05-12T08:30:00.000Z'),
        receivedById: caAUserId,
        note: 'First installment',
      },
    })
  })

  afterAll(async () => {
    vi.unstubAllEnvs()
    await db.auditLog.deleteMany({
      where: { userId: { in: [saUserId, caAUserId, hrAUserId, empUserId, empBUserId, ownerEmpUserId] } },
    })
    await db.feePayment.deleteMany({ where: { companyId: compInst } })
    await db.studentEnrollment.deleteMany({ where: { companyId: compInst } })
    await db.student.deleteMany({ where: { companyId: compInst } })
    await db.batch.deleteMany({ where: { companyId: compInst } })
    await db.course.deleteMany({ where: { companyId: compInst } })
    await db.payrollLine.deleteMany({ where: { runId: runAId } })
    await db.payrollRun.deleteMany({ where: { id: runAId } })
    await db.payroll.deleteMany({ where: { employeeId: { in: [empId, empBId, ownerEmpId] } } })
    await db.attendance.deleteMany({ where: { companyId: { in: [compNormalA, compNormalB] } } })
    await db.employeeCompanyAssignment.deleteMany({ where: { companyId: { in: [compNormalA, compNormalB] } } })
    await db.employee.deleteMany({ where: { id: { in: [empId, empBId, ownerEmpId] } } })
    await db.userCompanyScope.deleteMany({ where: { userId: { in: [caAUserId, hrAUserId] } } })
    await db.user.deleteMany({ where: { id: { in: [saUserId, caAUserId, hrAUserId, empUserId, empBUserId, ownerEmpUserId] } } })
    await db.company.deleteMany({ where: { id: { in: [compNormalA, compNormalB, compInst] } } })
  })

  it('rejects EMPLOYEE (403), unknown export type (404), and invalid date bounds (400)', async () => {
    currentSession = { user: { id: empUserId } }
    expect((await callExport('attendance', 'from=2026-05-01&to=2026-05-31')).status).toBe(403)

    currentSession = { user: { id: caAUserId } }
    expect((await callExport('unknown')).status).toBe(404)
    expect((await callExport('attendance')).status).toBe(400)
    expect((await callExport('fees')).status).toBe(400)
    expect((await callExport('attendance', 'from=2026-05-10&to=2026-05-01')).status).toBe(400)
    expect((await callExport('attendance', 'from=2025-01-01&to=2026-05-01')).status).toBe(400)
    expect((await callExport('attendance', 'from=bad&to=2026-05-01')).status).toBe(400)
  })

  it('exports attendance CSV with exact headers, BOM, CRLF, LOP status, owner exclusion, company scope, and AuditLog', async () => {
    currentSession = { user: { id: hrAUserId } }
    const res = await callExport('attendance', 'from=2026-05-01&to=2026-05-31')
    expect(res.status).toBe(200)
    expect(res.headers.get('Content-Type')).toBe('text/csv; charset=utf-8')
    expect(res.headers.get('Content-Disposition')).toBe('attachment; filename="unihr-attendance-2026-05-01_2026-05-31.csv"')
    expect(res.headers.get('Cache-Control')).toBe('private, no-store')
    expect(res.headers.get('X-Content-Type-Options')).toBe('nosniff')

    const buf = Buffer.from(await res.arrayBuffer())
    expect(buf[0]).toBe(0xef)
    expect(buf[1]).toBe(0xbb)
    expect(buf[2]).toBe(0xbf)
    const text = buf.subarray(3).toString('utf8')
    const lines = text.split('\r\n')
    expect(lines[0]).toBe('date,employeeCode,name,company,checkIn,checkOut,status,source')
    expect(lines.length).toBe(2)
    expect(lines[1]).toContain(`EXA01_${suffix}`)
    expect(lines[1]).toContain(',LOP,WEB')
    expect(text).not.toContain(`EXB01_${suffix}`)
    expect(text).not.toContain(`OWN01_${suffix}`)

    const audit = await db.auditLog.findFirst({
      where: { userId: hrAUserId, action: AUDIT_ACTIONS.EXPORT, entity: 'Export' },
      orderBy: { createdAt: 'desc' },
    })
    expect(audit).not.toBeNull()
    expect(JSON.parse(audit!.meta as string)).toMatchObject({
      type: 'attendance',
      from: '2026-05-01',
      to: '2026-05-31',
      rowCount: 1,
    })
  })

  it('exports payroll CSV with V2+LEGACY deduplication, exact 23 columns, breakdown extras, and RBAC/feature gates', async () => {
    vi.stubEnv('NODE_ENV', 'development')
    vi.stubEnv('ENABLE_DEMO_MODULES', 'false')
    currentSession = { user: { id: caAUserId } }
    expect((await callExport('payroll')).status).toBe(403)

    vi.stubEnv('ENABLE_DEMO_MODULES', 'true')
    currentSession = { user: { id: hrAUserId } }
    expect((await callExport('payroll')).status).toBe(403)

    currentSession = { user: { id: caAUserId } }
    expect((await callExport('payroll', `companyId=${compNormalB}`)).status).toBe(403)

    const res = await callExport('payroll', `companyId=${compNormalA}`)
    expect(res.status).toBe(200)
    expect(res.headers.get('Content-Disposition')).toBe('attachment; filename="unihr-payroll-all.csv"')

    const text = await res.text()
    const lines = text.split('\r\n')
    expect(lines[0]).toBe(
      'companyCode,runId,month,year,source,employeeCode,name,basic,allowances,gross,lopDays,lopDeduction,overtime,adjustments,deductions,statutory,tds,netPay,status,paidAt,paymentMode,paymentReference,paidByName'
    )
    // 1 V2 row (May 2026) + 1 LEGACY row (Apr 2026); duplicate May 2026 legacy row suppressed
    expect(lines.length).toBe(3)
    expect(lines[1]).toContain(`,${runAId},5,2026,V2,EXA01_${suffix},Alice Employee,20000.00,11000.00,31000.00,1.00,1000.00,500.00,200.00,1500.00,1800.00,200.00,27500.00,PAID,`)
    expect(lines[2]).toContain(`,,4,2026,LEGACY,EXA01_${suffix},Alice Employee,20000.00,5000.00,25000.00,,,,,500.00,,,24500.00,PAID,`)
    expect(text).not.toContain(',19000.00,')
  })

  it('exports students CSV with view filtering, enrollment fallback, formula neutralization, and 9 columns', async () => {
    vi.stubEnv('NODE_ENV', 'development')
    vi.stubEnv('ENABLE_INSTITUTE', 'true')
    currentSession = { user: { id: hrAUserId } }

    expect((await callExport('students', 'view=invalid')).status).toBe(400)

    const activeRes = await callExport('students', 'view=active')
    expect(activeRes.status).toBe(200)
    const activeLines = (await activeRes.text()).split('\r\n')
    expect(activeLines[0]).toBe('code,name,email,phone,qualification,status,course,batch,enrolledAt')
    expect(activeLines.length).toBe(2)
    expect(activeLines[1]).toContain(`STU1_${suffix},"'=HYPERLINK(""http://evil"",""Click"")"`)
    expect(activeLines[1]).toContain('Fullstack QA,Batch Alpha,2026-05-04')

    const archivedRes = await callExport('students', 'view=archived')
    const archivedLines = (await archivedRes.text()).split('\r\n')
    expect(archivedLines.length).toBe(2)
    expect(archivedLines[1]).toContain(`STU2_${suffix},Archived Student,,,,ARCHIVED,,,2026-05-03`)

    const allRes = await callExport('students', 'view=all')
    const allLines = (await allRes.text()).split('\r\n')
    expect(allLines.length).toBe(3)
  })

  it('exports fees CSV with HR denial (403), exact 11 columns, referenceDisplay precedence, and fixed-2 money', async () => {
    vi.stubEnv('NODE_ENV', 'development')
    vi.stubEnv('ENABLE_INSTITUTE', 'true')

    currentSession = { user: { id: hrAUserId } }
    expect((await callExport('fees', 'from=2026-05-01&to=2026-05-31')).status).toBe(403)

    currentSession = { user: { id: caAUserId } }
    const res = await callExport('fees', 'from=2026-05-01&to=2026-05-31')
    expect(res.status).toBe(200)
    expect(res.headers.get('Content-Disposition')).toBe('attachment; filename="unihr-fees-2026-05-01_2026-05-31.csv"')
    const lines = (await res.text()).split('\r\n')
    expect(lines[0]).toBe('receiptNo,kind,status,paidAt,studentCode,studentName,amount,method,reference,receivedBy,note')
    expect(lines.length).toBe(2)
    expect(lines[1]).toContain(`RCPT_${suffix},PAYMENT,CONFIRMED,2026-05-12T08:30:00.000Z,STU1_${suffix},`)
    expect(lines[1]).toContain(',12500.50,UPI,UPI-DISPLAY-99,Export CA A,First installment')
  })
})
