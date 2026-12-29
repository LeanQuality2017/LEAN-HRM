import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { inflateRawSync } from 'node:zlib'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { Prisma } from '@prisma/client'

const testUrl = process.env.TEST_DATABASE_URL?.trim()
if (!testUrl) {
  throw new Error('TEST_DATABASE_URL environment variable is required for integration tests')
}
process.env.DATABASE_URL = testUrl
process.env.EMAIL_ENABLED = 'false'

let currentSession: { user: { id: string } } | null = null

vi.mock('next-auth', () => ({
  getServerSession: vi.fn(async () => currentSession),
}))

import { db } from '@/lib/db'
import { AUDIT_ACTIONS, PAYROLL_STATUS, ROLES } from '@/lib/constants'
import { hashPassword } from '@/lib/password'
import { writeMockObject } from '@/lib/documents/mock-storage'
import { PATCH as profilePATCH } from '@/app/api/profile/route'
import { GET as employeesGET } from '@/app/api/employees/route'
import { GET as empProfileGET } from '@/app/api/employees/[id]/profile/route'
import { GET as empQuickProfileGET } from '@/app/api/employees/[id]/quick-profile/route'
import { GET as empEmploymentGET } from '@/app/api/employees/[id]/employment/route'
import { GET as empEducationGET } from '@/app/api/employees/[id]/education/route'
import { GET as empHistoryGET } from '@/app/api/employees/[id]/history/route'
import { GET as attendanceGET } from '@/app/api/attendance/route'
import { POST as regularisationPOST } from '@/app/api/attendance/regularisation/route'
import { GET as regularisationDetailGET } from '@/app/api/attendance/regularisation/[id]/route'
import { GET as leaveBalanceGET } from '@/app/api/leaves/balance/route'
import { GET as documentsGET } from '@/app/api/documents/route'
import { GET as documentsExpiringGET } from '@/app/api/documents/expiring/route'
import { GET as documentDownloadGET } from '@/app/api/documents/[id]/download/route'
import { POST as documentPresignPOST } from '@/app/api/documents/presign/route'
import { GET as salaryZoneGET } from '@/app/api/salary-zone/route'
import { GET as salaryZoneHistoryGET } from '@/app/api/salary-zone/history/route'
import { GET as salaryZonePayslipsGET } from '@/app/api/salary-zone/payslips/route'
import { GET as salaryZonePayslipPdfGET } from '@/app/api/salary-zone/payslips/[id]/pdf/route'
import { GET as salaryZoneStructurePdfGET } from '@/app/api/salary-zone/structure/pdf/route'
import { GET as salaryStructuresGET } from '@/app/api/salary-structures/route'
import { GET as salaryStructureDetailGET } from '@/app/api/salary-structures/[id]/route'
import { POST as salaryStructureExportPOST } from '@/app/api/salary-structures/export/route'
import { GET as payrollGET } from '@/app/api/payroll/route'
import { GET as payrollPdfGET } from '@/app/api/payroll/[id]/pdf/route'
import { GET as settlementStatementGET } from '@/app/api/payroll/settlement/[id]/statement/route'
import { GET as employeesExportGET } from '@/app/api/employees/export/route'
import { GET as domainExportGET } from '@/app/api/export/[type]/route'
import { GET as feesExportXlsxGET } from '@/app/api/fees/export/xlsx/route'
import { GET as placementsExportGET } from '@/app/api/placements/export/route'
import { GET as studentsExportGET } from '@/app/api/students/export/route'

const makeReq = (url: string, method = 'GET', body?: unknown) =>
  new Request(url, {
    method,
    headers: { 'Content-Type': 'application/json' },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  })

function extractZipText(buf: Buffer): string {
  const parts: string[] = []
  let offset = 0
  while (offset + 30 <= buf.length) {
    const sig = buf.readUInt32LE(offset)
    if (sig !== 0x04034b50) break
    const method = buf.readUInt16LE(offset + 8)
    const compSize = buf.readUInt32LE(offset + 18)
    const nameLen = buf.readUInt16LE(offset + 26)
    const extraLen = buf.readUInt16LE(offset + 28)
    const dataStart = offset + 30 + nameLen + extraLen
    const compData = buf.subarray(dataStart, dataStart + compSize)
    const raw = method === 8 ? inflateRawSync(compData) : compData
    parts.push(raw.toString('utf8'))
    offset = dataStart + compSize
  }
  return parts.join('\n')
}

describe('OPT-03B.1F (OPT03-A01e): Employee Self-Service & Export Permission Matrix (unihr_test)', () => {
  const suffix = `opt3f_${Date.now().toString().slice(-6)}`
  const mockDir = fs.mkdtempSync(path.join(os.tmpdir(), `unihr-opt3f-${suffix}-`))

  const origEnv = {
    S3_ACCESS_KEY_ID: process.env.S3_ACCESS_KEY_ID,
    S3_SECRET_ACCESS_KEY: process.env.S3_SECRET_ACCESS_KEY,
    MOCK_STORAGE_DIR: process.env.MOCK_STORAGE_DIR,
    ENABLE_PAYROLL: process.env.ENABLE_PAYROLL,
    ENABLE_INSTITUTE: process.env.ENABLE_INSTITUTE,
    ENABLE_DEMO_MODULES: process.env.ENABLE_DEMO_MODULES,
  }

  const compAId = `${suffix}_compA`
  const compBId = `${suffix}_compB`
  const compOldId = `${suffix}_compOld`
  const instCId = `${suffix}_instC`

  const saUserId = `${suffix}_sa_u`
  const legacyOwnerUserId = `${suffix}_leg_u`
  const legacyOwnerEmpId = `${suffix}_leg_e`

  const caAUserId = `${suffix}_caa_u`
  const caAEmpId = `${suffix}_caa_e`
  const caInstUserId = `${suffix}_cai_u`
  const caInstEmpId = `${suffix}_cai_e`

  const hrAUserId = `${suffix}_hra_u`
  const hrAEmpId = `${suffix}_hra_e`
  const hrSelfCompBUserId = `${suffix}_hrsb_u`
  const hrSelfCompBEmpId = `${suffix}_hrsb_e`
  const hrInstUserId = `${suffix}_hri_u`
  const hrInstEmpId = `${suffix}_hri_e`

  const empAUserId = `${suffix}_empa_u`
  const empAEmpId = `${suffix}_empa_e`
  const empBUserId = `${suffix}_empb_u`
  const empBEmpId = `${suffix}_empb_e`
  const sharedUserId = `${suffix}_sh_u`
  const sharedEmpId = `${suffix}_sh_e`

  const ltAId = `${suffix}_lt_a`
  const ltBId = `${suffix}_lt_b`
  const structAId = `${suffix}_ss_a`
  const structBId = `${suffix}_ss_b`
  const proposalAId = `${suffix}_prop_a`

  const runAPaidId = `${suffix}_run_a_paid`
  const runAProcId = `${suffix}_run_a_proc`
  const runBPaidId = `${suffix}_run_b_paid`
  const lineAPaidId = `${suffix}_line_a_paid`
  const lineAProcId = `${suffix}_line_a_proc`
  const lineBPaidId = `${suffix}_line_b_paid`
  const fnfCaseId = `${suffix}_fnf_a`

  const regBId = `${suffix}_reg_b`
  const docAId = `${suffix}_doc_a`
  const docBId = `${suffix}_doc_b`
  const docHrSelfId = `${suffix}_doc_hrself`

  const studentId = `${suffix}_stu_c`
  const feeId = `${suffix}_fee_c`
  const referralId = `${suffix}_ref_c`
  const offerId = `${suffix}_off_c`

  const docKeyA = `employees/${empAEmpId}/id_proof/${suffix}_a.pdf`
  const docKeyB = `employees/${empBEmpId}/id_proof/${suffix}_b.pdf`
  const docKeyHrSelf = `employees/${hrSelfCompBEmpId}/id_proof/${suffix}_hr.pdf`
  const invoiceNo = `INV3F-${suffix}`

  beforeAll(async () => {
    const rows = (await db.$queryRawUnsafe(
      'SELECT current_database() AS db, current_user AS usr'
    )) as Array<{ db: string; usr: string }>
    expect(rows[0].db).toBe('unihr_test')
    expect(rows[0].usr).toBe('unihr_tester')

    delete process.env.S3_ACCESS_KEY_ID
    delete process.env.S3_SECRET_ACCESS_KEY
    process.env.MOCK_STORAGE_DIR = mockDir
    process.env.ENABLE_PAYROLL = 'true'
    process.env.ENABLE_INSTITUTE = 'true'
    process.env.ENABLE_DEMO_MODULES = 'true'

    const passwordHash = hashPassword('Opt3fStrongPass!1')
    const todayUtc = new Date('2026-06-15T00:00:00.000Z')

    await db.company.createMany({
      data: [
        { id: compAId, name: `OPT3F Comp A ${suffix}`, code: `3FA_${suffix}`, type: 'NORMAL', timezone: 'Asia/Kolkata' },
        { id: compBId, name: `OPT3F Comp B ${suffix}`, code: `3FB_${suffix}`, type: 'NORMAL', timezone: 'Asia/Kolkata' },
        { id: compOldId, name: `OPT3F Comp Old ${suffix}`, code: `3FO_${suffix}`, type: 'NORMAL', timezone: 'Asia/Kolkata' },
        { id: instCId, name: `OPT3F Inst C ${suffix}`, code: `3FI_${suffix}`, type: 'INSTITUTE', timezone: 'Asia/Kolkata' },
      ],
    })

    await db.user.createMany({
      data: [
        { id: saUserId, email: `sa_${suffix}@unihr.test`, name: `SA ${suffix}`, passwordHash, role: ROLES.SUPER_ADMIN, isActive: true },
        { id: legacyOwnerUserId, email: `leg_${suffix}@unihr.test`, name: `Legacy Owner ${suffix}`, passwordHash, role: ROLES.SUPER_ADMIN, isActive: true },
        { id: caAUserId, email: `caa_${suffix}@unihr.test`, name: `CA CompA ${suffix}`, passwordHash, role: ROLES.COMPANY_ADMIN, isActive: true },
        { id: caInstUserId, email: `cai_${suffix}@unihr.test`, name: `CA InstC ${suffix}`, passwordHash, role: ROLES.COMPANY_ADMIN, isActive: true },
        { id: hrAUserId, email: `hra_${suffix}@unihr.test`, name: `HR CompA ${suffix}`, passwordHash, role: ROLES.HR, isActive: true },
        { id: hrSelfCompBUserId, email: `hrsb_${suffix}@unihr.test`, name: `HR Self CompB ${suffix}`, passwordHash, role: ROLES.HR, isActive: true },
        { id: hrInstUserId, email: `hri_${suffix}@unihr.test`, name: `HR InstC ${suffix}`, passwordHash, role: ROLES.HR, isActive: true },
        { id: empAUserId, email: `empa_${suffix}@unihr.test`, name: `Emp Alpha ${suffix}`, passwordHash, role: ROLES.EMPLOYEE, isActive: true },
        { id: empBUserId, email: `empb_${suffix}@unihr.test`, name: `Emp Beta ${suffix}`, passwordHash, role: ROLES.EMPLOYEE, isActive: true },
        { id: sharedUserId, email: `sh_${suffix}@unihr.test`, name: `Shared Staff ${suffix}`, passwordHash, role: ROLES.EMPLOYEE, isActive: true },
      ],
    })

    await db.userCompanyScope.createMany({
      data: [
        { userId: caAUserId, companyId: compAId },
        { userId: caInstUserId, companyId: instCId },
        { userId: hrAUserId, companyId: compAId },
        { userId: hrSelfCompBUserId, companyId: compAId }, // Administers ONLY Comp A while employed in Comp B
        { userId: hrInstUserId, companyId: instCId },
      ],
    })

    await db.employee.createMany({
      data: [
        { id: legacyOwnerEmpId, userId: legacyOwnerUserId, employeeCode: `LEG-${suffix}`, designation: 'OwnerSecret', baseSalary: new Prisma.Decimal('99000.00'), status: 'ACTIVE' },
        { id: caAEmpId, userId: caAUserId, employeeCode: `CAA-${suffix}`, designation: 'Director A', baseSalary: new Prisma.Decimal('75000.00'), status: 'ACTIVE' },
        { id: caInstEmpId, userId: caInstUserId, employeeCode: `CAI-${suffix}`, designation: 'Director Inst', baseSalary: new Prisma.Decimal('76000.00'), status: 'ACTIVE' },
        { id: hrAEmpId, userId: hrAUserId, employeeCode: `HRA-${suffix}`, designation: 'HR Lead A', baseSalary: new Prisma.Decimal('45000.00'), status: 'ACTIVE' },
        { id: hrSelfCompBEmpId, userId: hrSelfCompBUserId, employeeCode: `HRSB-${suffix}`, designation: 'HR Self B', baseSalary: new Prisma.Decimal('46000.00'), status: 'ACTIVE' },
        { id: hrInstEmpId, userId: hrInstUserId, employeeCode: `HRI-${suffix}`, designation: 'HR Inst', baseSalary: new Prisma.Decimal('47000.00'), status: 'ACTIVE' },
        { id: empAEmpId, userId: empAUserId, employeeCode: `EMPA-${suffix}`, designation: 'Engineer A', baseSalary: new Prisma.Decimal('51234.56'), status: 'ACTIVE' },
        { id: empBEmpId, userId: empBUserId, employeeCode: `EMPB-${suffix}`, designation: 'Engineer B', baseSalary: new Prisma.Decimal('62345.67'), status: 'ACTIVE' },
        { id: sharedEmpId, userId: sharedUserId, employeeCode: `SH-${suffix}`, designation: 'Shared Lead A', baseSalary: new Prisma.Decimal('58000.00'), status: 'ACTIVE' },
      ],
    })

    await db.employeeCompanyAssignment.createMany({
      data: [
        { employeeId: legacyOwnerEmpId, companyId: compAId, isPrimary: true, isActive: true, designation: 'OwnerSecret' },
        { employeeId: caAEmpId, companyId: compAId, isPrimary: true, isActive: true, designation: 'Director A' },
        { employeeId: caInstEmpId, companyId: instCId, isPrimary: true, isActive: true, designation: 'Director Inst' },
        { employeeId: hrAEmpId, companyId: compAId, isPrimary: true, isActive: true, designation: 'HR Lead A' },
        { employeeId: hrSelfCompBEmpId, companyId: compBId, isPrimary: true, isActive: true, designation: 'HR Self B' },
        { employeeId: hrInstEmpId, companyId: instCId, isPrimary: true, isActive: true, designation: 'HR Inst' },
        { employeeId: empAEmpId, companyId: compAId, isPrimary: true, isActive: true, designation: 'Engineer A' },
        { employeeId: empBEmpId, companyId: compBId, isPrimary: true, isActive: true, designation: 'Engineer B' },
        { employeeId: sharedEmpId, companyId: compAId, isPrimary: true, isActive: true, designation: 'Shared Lead A' },
        { employeeId: sharedEmpId, companyId: compBId, isPrimary: false, isActive: true, designation: 'Shared Lead B' },
        { employeeId: sharedEmpId, companyId: compOldId, isPrimary: false, isActive: false, designation: 'Inactive Role Old' },
      ],
    })

    await db.leaveType.createMany({
      data: [
        { id: ltAId, companyId: compAId, name: `CL A ${suffix}`, daysPerYear: 12, isActive: true },
        { id: ltBId, companyId: compBId, name: `CL B ${suffix}`, daysPerYear: 12, isActive: true },
      ],
    })

    await db.attendance.createMany({
      data: [
        { employeeId: empAEmpId, companyId: compAId, date: todayUtc, status: 'PRESENT', source: 'WEB' },
        { employeeId: empBEmpId, companyId: compBId, date: todayUtc, status: 'PRESENT', source: 'WEB' },
        { employeeId: legacyOwnerEmpId, companyId: compAId, date: todayUtc, status: 'PRESENT', source: 'WEB' },
      ],
    })

    await db.attendanceRegularisation.create({
      data: {
        id: regBId,
        employeeId: empBEmpId,
        companyId: compBId,
        date: todayUtc,
        requestedStatus: 'PRESENT',
        reason: 'Comp B regularisation',
        status: 'PENDING',
      },
    })

    await db.salaryStructure.create({
      data: {
        id: structAId,
        companyId: compAId,
        employeeId: empAEmpId,
        effectiveFrom: new Date('2026-04-01T00:00:00.000Z'),
        components: {
          create: [{ name: 'BASIC', code: 'BASIC', displayName: 'Basic', type: 'EARNING', amount: new Prisma.Decimal('30000.00') }],
        },
      },
    })
    await db.salaryStructure.create({
      data: {
        id: structBId,
        companyId: compBId,
        employeeId: empBEmpId,
        effectiveFrom: new Date('2026-04-01T00:00:00.000Z'),
        components: {
          create: [{ name: 'BASIC', code: 'BASIC', displayName: 'Basic', type: 'EARNING', amount: new Prisma.Decimal('40000.00') }],
        },
      },
    })
    await db.salaryStructureProposal.create({
      data: {
        id: proposalAId,
        companyId: compAId,
        employeeId: empAEmpId,
        status: 'DRAFT',
        effectiveFrom: new Date('2026-08-01T00:00:00.000Z'),
        isInitialSetup: false,
      },
    })

    await db.payrollRun.createMany({
      data: [
        { id: runAPaidId, companyId: compAId, month: 4, year: 2026, status: PAYROLL_STATUS.PAID, paidAt: new Date('2026-05-01T00:00:00.000Z') },
        { id: runAProcId, companyId: compAId, month: 5, year: 2026, status: PAYROLL_STATUS.PROCESSED },
        { id: runBPaidId, companyId: compBId, month: 4, year: 2026, status: PAYROLL_STATUS.PAID, paidAt: new Date('2026-05-01T00:00:00.000Z') },
      ],
    })

    await db.payrollLine.createMany({
      data: [
        {
          id: lineAPaidId,
          runId: runAPaidId,
          employeeId: empAEmpId,
          gross: new Prisma.Decimal('51234.56'),
          deductions: new Prisma.Decimal('1000.00'),
          statutory: new Prisma.Decimal('200.00'),
          net: new Prisma.Decimal('50034.56'),
          daysPaid: new Prisma.Decimal('30.00'),
          lopDays: new Prisma.Decimal('0.00'),
        },
        {
          id: lineAProcId,
          runId: runAProcId,
          employeeId: empAEmpId,
          gross: new Prisma.Decimal('51234.56'),
          deductions: new Prisma.Decimal('1000.00'),
          statutory: new Prisma.Decimal('200.00'),
          net: new Prisma.Decimal('50034.56'),
          daysPaid: new Prisma.Decimal('30.00'),
          lopDays: new Prisma.Decimal('0.00'),
        },
        {
          id: lineBPaidId,
          runId: runBPaidId,
          employeeId: empBEmpId,
          gross: new Prisma.Decimal('62345.67'),
          deductions: new Prisma.Decimal('1000.00'),
          statutory: new Prisma.Decimal('200.00'),
          net: new Prisma.Decimal('61145.67'),
          daysPaid: new Prisma.Decimal('30.00'),
          lopDays: new Prisma.Decimal('0.00'),
        },
      ],
    })

    await db.fullAndFinalCase.create({
      data: {
        id: fnfCaseId,
        companyId: compAId,
        employeeId: empAEmpId,
        exitDate: todayUtc,
        status: 'PAID',
        finalNet: new Prisma.Decimal('50000.00'),
        createdById: saUserId,
      },
    })

    const pdfBytes = new Uint8Array(Buffer.from('%PDF-1.4\n%OPT3F\n%%EOF'))
    writeMockObject(docKeyA, pdfBytes)
    writeMockObject(docKeyB, pdfBytes)
    writeMockObject(docKeyHrSelf, pdfBytes)

    await db.document.createMany({
      data: [
        { id: docAId, ownerType: 'EMPLOYEE', ownerId: empAEmpId, type: 'ID_PROOF', fileKey: docKeyA, fileName: 'empA.pdf', mime: 'application/pdf', size: pdfBytes.length, uploadedBy: empAUserId },
        { id: docBId, ownerType: 'EMPLOYEE', ownerId: empBEmpId, type: 'ID_PROOF', fileKey: docKeyB, fileName: 'empB.pdf', mime: 'application/pdf', size: pdfBytes.length, uploadedBy: empBUserId },
        { id: docHrSelfId, ownerType: 'EMPLOYEE', ownerId: hrSelfCompBEmpId, type: 'ID_PROOF', fileKey: docKeyHrSelf, fileName: 'hrSelf.pdf', mime: 'application/pdf', size: pdfBytes.length, uploadedBy: hrSelfCompBUserId },
      ],
    })

    await db.student.create({
      data: { id: studentId, companyId: instCId, code: `STU3F-${suffix}`, name: `Student 3F ${suffix}`, status: 'ENROLLED' },
    })
    await db.feePayment.create({
      data: {
        id: feeId,
        companyId: instCId,
        studentId,
        amount: new Prisma.Decimal('15500.25'),
        invoiceNo,
        status: 'CONFIRMED',
        paidAt: todayUtc,
      },
    })
    await db.placementReferral.create({
      data: {
        id: referralId,
        companyId: instCId,
        studentId,
        companyName: `Acme Hire ${suffix}`,
        role: 'QA Engineer',
        status: 'OFFER_ACCEPTED',
      },
    })
    await db.placementOffer.create({
      data: {
        id: offerId,
        companyId: instCId,
        referralId,
        studentId,
        annualCtcInr: new Prisma.Decimal('650000.00'),
        status: 'OFFER_ACCEPTED',
      },
    })
  })

  afterAll(async () => {
    const userIds = [
      saUserId, legacyOwnerUserId, caAUserId, caInstUserId,
      hrAUserId, hrSelfCompBUserId, hrInstUserId, empAUserId, empBUserId, sharedUserId,
    ]
    const employeeIds = [
      legacyOwnerEmpId, caAEmpId, caInstEmpId, hrAEmpId,
      hrSelfCompBEmpId, hrInstEmpId, empAEmpId, empBEmpId, sharedEmpId,
    ]
    const companyIds = [compAId, compBId, compOldId, instCId]

    await db.auditLog.deleteMany({ where: { userId: { in: userIds } } })
    await db.document.deleteMany({
      where: { OR: [{ ownerId: { in: employeeIds } }, { uploadedBy: { in: userIds } }] },
    })
    await db.placementOffer.deleteMany({ where: { companyId: { in: companyIds } } })
    await db.placementReferral.deleteMany({ where: { companyId: { in: companyIds } } })
    await db.feePayment.deleteMany({ where: { companyId: { in: companyIds } } })
    await db.student.deleteMany({ where: { companyId: { in: companyIds } } })
    await db.fullAndFinalCase.deleteMany({ where: { employeeId: { in: employeeIds } } })
    await db.payrollLine.deleteMany({ where: { runId: { in: [runAPaidId, runAProcId, runBPaidId] } } })
    await db.payrollRun.deleteMany({ where: { id: { in: [runAPaidId, runAProcId, runBPaidId] } } })
    await db.salaryStructureProposal.deleteMany({ where: { employeeId: { in: employeeIds } } })
    await db.salaryComponent.deleteMany({ where: { structureId: { in: [structAId, structBId] } } })
    await db.salaryStructure.deleteMany({ where: { id: { in: [structAId, structBId] } } })
    await db.attendanceRegularisation.deleteMany({ where: { employeeId: { in: employeeIds } } })
    await db.attendance.deleteMany({ where: { employeeId: { in: employeeIds } } })
    await db.leaveType.deleteMany({ where: { companyId: { in: companyIds } } })
    await db.employeeCompanyAssignment.deleteMany({ where: { companyId: { in: companyIds } } })
    await db.userCompanyScope.deleteMany({ where: { companyId: { in: companyIds } } })
    await db.employee.deleteMany({ where: { id: { in: employeeIds } } })
    await db.user.deleteMany({ where: { id: { in: userIds } } })
    await db.company.deleteMany({ where: { id: { in: companyIds } } })

    fs.rmSync(mockDir, { recursive: true, force: true })
    process.env.S3_ACCESS_KEY_ID = origEnv.S3_ACCESS_KEY_ID
    process.env.S3_SECRET_ACCESS_KEY = origEnv.S3_SECRET_ACCESS_KEY
    process.env.MOCK_STORAGE_DIR = origEnv.MOCK_STORAGE_DIR
    process.env.ENABLE_PAYROLL = origEnv.ENABLE_PAYROLL
    process.env.ENABLE_INSTITUTE = origEnv.ENABLE_INSTITUTE
    process.env.ENABLE_DEMO_MODULES = origEnv.ENABLE_DEMO_MODULES
  })

  it('enforces self-service boundaries across profile, attendance, leave, salary, payslips, and documents with zero side effects on denials', async () => {
    // 1. Profile & Employee endpoints
    currentSession = { user: { id: empAUserId } }
    const namePatchDenied = await profilePATCH(makeReq('http://localhost/api/profile', 'PATCH', { name: 'Hacked Name' }))
    expect(namePatchDenied.status).toBe(403)
    const userAfterDeniedName = await db.user.findUnique({ where: { id: empAUserId }, select: { name: true } })
    expect(userAfterDeniedName?.name).toBe(`Emp Alpha ${suffix}`)

    expect((await empProfileGET(makeReq(`http://localhost/api/employees/${empAEmpId}/profile`), { params: Promise.resolve({ id: empAEmpId }) })).status).toBe(200)
    expect((await empProfileGET(makeReq(`http://localhost/api/employees/${empBEmpId}/profile`), { params: Promise.resolve({ id: empBEmpId }) })).status).toBe(403)
    expect((await empEmploymentGET(makeReq(`http://localhost/api/employees/${empBEmpId}/employment`), { params: Promise.resolve({ id: empBEmpId }) })).status).toBe(403)
    expect((await empEducationGET(makeReq(`http://localhost/api/employees/${empBEmpId}/education`), { params: Promise.resolve({ id: empBEmpId }) })).status).toBe(403)
    expect((await empQuickProfileGET(makeReq(`http://localhost/api/employees/${empAEmpId}/quick-profile`), { params: Promise.resolve({ id: empAEmpId }) })).status).toBe(403)
    expect((await empHistoryGET(makeReq(`http://localhost/api/employees/${empAEmpId}/history`), { params: Promise.resolve({ id: empAEmpId }) })).status).toBe(403)

    // GET /api/employees: EMPLOYEE gets []; HR gets CompA without Owner or salary fields
    const empDirRes = await employeesGET(makeReq('http://localhost/api/employees'))
    expect(empDirRes.status).toBe(200)
    expect(((await empDirRes.json()) as { data: unknown[] }).data).toEqual([])

    currentSession = { user: { id: hrAUserId } }
    const hrDirRes = await employeesGET(makeReq('http://localhost/api/employees?limit=100'))
    expect(hrDirRes.status).toBe(200)
    const hrRows = ((await hrDirRes.json()) as { data: Array<Record<string, unknown>> }).data
    expect(hrRows.some((r) => r.id === empAEmpId)).toBe(true)
    expect(hrRows.some((r) => r.id === empBEmpId)).toBe(false)
    expect(hrRows.some((r) => r.id === legacyOwnerEmpId)).toBe(false)
    for (const row of hrRows) {
      expect('baseSalary' in row).toBe(false)
      expect('baseSalaryFormatted' in row).toBe(false)
    }

    // 2. Attendance & Inactive Assignment regularisation block
    currentSession = { user: { id: empAUserId } }
    const empAttRes = await attendanceGET(makeReq(`http://localhost/api/attendance?employeeId=${empBEmpId}`))
    expect(empAttRes.status).toBe(200)
    const empAttIds = ((await empAttRes.json()) as { data: Array<{ employeeId: string }> }).data.map((r) => r.employeeId)
    expect(empAttIds.every((id) => id === empAEmpId)).toBe(true)
    expect((await regularisationDetailGET(makeReq(`http://localhost/api/attendance/regularisation/${regBId}`), { params: Promise.resolve({ id: regBId }) })).status).toBe(403)

    currentSession = { user: { id: sharedUserId } }
    const inactiveRegRes = await regularisationPOST(
      makeReq('http://localhost/api/attendance/regularisation', 'POST', {
        companyId: compOldId,
        date: '2026-06-15',
        reason: 'Inactive company must be blocked',
      })
    )
    expect(inactiveRegRes.status).toBe(403)
    const inactiveRegsCreated = await db.attendanceRegularisation.count({
      where: { employeeId: sharedEmpId, companyId: compOldId },
    })
    expect(inactiveRegsCreated).toBe(0)

    // 3. Leave self-service isolation
    currentSession = { user: { id: empAUserId } }
    expect((await leaveBalanceGET(makeReq(`http://localhost/api/leaves/balance?employeeId=${empBEmpId}`))).status).toBe(403)
    expect((await leaveBalanceGET(makeReq(`http://localhost/api/leaves/balance?employeeId=${legacyOwnerEmpId}`))).status).toBe(403)

    // 4. Salary, SalaryZone, Salary Structures & Payslips
    expect((await salaryZoneGET(makeReq(`http://localhost/api/salary-zone?employeeId=${empBEmpId}`))).status).toBe(403)
    expect((await salaryZoneHistoryGET(makeReq(`http://localhost/api/salary-zone/history?employeeId=${empBEmpId}`))).status).toBe(403)
    expect((await salaryZonePayslipsGET(makeReq(`http://localhost/api/salary-zone/payslips?employeeId=${empBEmpId}`))).status).toBe(403)
    expect((await salaryZoneStructurePdfGET(makeReq(`http://localhost/api/salary-zone/structure/pdf?employeeId=${empBEmpId}`))).status).toBe(403)

    const selfPayslipsRes = await salaryZonePayslipsGET(makeReq('http://localhost/api/salary-zone/payslips'))
    expect(selfPayslipsRes.status).toBe(200)
    const selfPayslipIds = ((await selfPayslipsRes.json()) as { data: { payslips: Array<{ id: string }> } }).data.payslips.map((p) => p.id)
    expect(selfPayslipIds).toContain(lineAPaidId)
    expect(selfPayslipIds).not.toContain(lineAProcId)
    expect(selfPayslipIds).not.toContain(lineBPaidId)

    expect((await salaryZonePayslipPdfGET(makeReq(`http://localhost/api/salary-zone/payslips/${lineAPaidId}/pdf`), { params: Promise.resolve({ id: lineAPaidId }) })).status).toBe(200)
    expect((await salaryZonePayslipPdfGET(makeReq(`http://localhost/api/salary-zone/payslips/${lineAProcId}/pdf`), { params: Promise.resolve({ id: lineAProcId }) })).status).toBe(404)
    expect((await salaryZonePayslipPdfGET(makeReq(`http://localhost/api/salary-zone/payslips/${lineBPaidId}/pdf`), { params: Promise.resolve({ id: lineBPaidId }) })).status).toBe(404)

    expect((await payrollPdfGET(makeReq(`http://localhost/api/payroll/${lineAPaidId}/pdf`), { params: Promise.resolve({ id: lineAPaidId }) })).status).toBe(200)
    expect((await payrollPdfGET(makeReq(`http://localhost/api/payroll/${lineAProcId}/pdf`), { params: Promise.resolve({ id: lineAProcId }) })).status).toBe(404)
    expect((await payrollPdfGET(makeReq(`http://localhost/api/payroll/${lineBPaidId}/pdf`), { params: Promise.resolve({ id: lineBPaidId }) })).status).toBe(404)

    const selfPayrollList = await payrollGET(makeReq(`http://localhost/api/payroll?runId=${runBPaidId}`))
    expect(selfPayrollList.status).toBe(200)
    expect(((await selfPayrollList.json()) as { data: unknown[] }).data).toEqual([])

    expect((await salaryStructuresGET(makeReq(`http://localhost/api/salary-structures?employeeId=${empBEmpId}`))).status).toBe(403)
    expect((await salaryStructureDetailGET(makeReq(`http://localhost/api/salary-structures/${proposalAId}`), { params: Promise.resolve({ id: proposalAId }) })).status).toBe(403)
    expect((await settlementStatementGET(makeReq(`http://localhost/api/payroll/settlement/${fnfCaseId}/statement`), { params: Promise.resolve({ id: fnfCaseId }) })).status).toBe(403)

    currentSession = { user: { id: hrAUserId } }
    expect((await salaryStructuresGET(makeReq('http://localhost/api/salary-structures'))).status).toBe(403)
    expect((await salaryStructureDetailGET(makeReq(`http://localhost/api/salary-structures/${proposalAId}`), { params: Promise.resolve({ id: proposalAId }) })).status).toBe(403)
    expect((await payrollPdfGET(makeReq(`http://localhost/api/payroll/${lineAPaidId}/pdf`), { params: Promise.resolve({ id: lineAPaidId }) })).status).toBe(404)
    expect((await settlementStatementGET(makeReq(`http://localhost/api/payroll/settlement/${fnfCaseId}/statement`), { params: Promise.resolve({ id: fnfCaseId }) })).status).toBe(403)

    currentSession = { user: { id: caAUserId } }
    expect((await payrollPdfGET(makeReq(`http://localhost/api/payroll/${lineAPaidId}/pdf`), { params: Promise.resolve({ id: lineAPaidId }) })).status).toBe(200)
    expect((await payrollPdfGET(makeReq(`http://localhost/api/payroll/${lineBPaidId}/pdf`), { params: Promise.resolve({ id: lineBPaidId }) })).status).toBe(404)
    expect((await salaryZonePayslipPdfGET(makeReq(`http://localhost/api/salary-zone/payslips/${lineAPaidId}/pdf`), { params: Promise.resolve({ id: lineAPaidId }) })).status).toBe(404)
    expect((await settlementStatementGET(makeReq(`http://localhost/api/payroll/settlement/${fnfCaseId}/statement`), { params: Promise.resolve({ id: fnfCaseId }) })).status).toBe(403)

    // 5. Documents self-service & cross-employee/shared protection
    currentSession = { user: { id: empAUserId } }
    expect((await documentsGET(makeReq(`http://localhost/api/documents?ownerType=EMPLOYEE&ownerId=${empBEmpId}`))).status).toBe(403)
    expect((await documentsGET(makeReq(`http://localhost/api/documents?ownerType=COMPANY&ownerId=${compAId}`))).status).toBe(403)
    expect((await documentDownloadGET(makeReq(`http://localhost/api/documents/${docBId}/download`), { params: Promise.resolve({ id: docBId }) })).status).toBe(404)
    expect((await documentDownloadGET(makeReq(`http://localhost/api/documents/${docAId}/download`), { params: Promise.resolve({ id: docAId }) })).status).toBe(200)

    const deniedPresignRes = await documentPresignPOST(
      makeReq('http://localhost/api/documents/presign', 'POST', {
        ownerType: 'EMPLOYEE',
        ownerId: empBEmpId,
        type: 'ID_PROOF',
        mime: 'application/pdf',
        size: 1024,
        fileName: 'denied.pdf',
      })
    )
    expect(deniedPresignRes.status).toBe(403)
    expect(await db.document.count({ where: { ownerId: empBEmpId, fileName: 'denied.pdf' } })).toBe(0)

    const empADocList = ((await (await documentsGET(makeReq('http://localhost/api/documents'))).json()) as { data: Array<{ id: string }> }).data.map((d) => d.id)
    expect(empADocList).toEqual([docAId])

    // HR employed in Comp B & administering Comp A: own docs allowed, coworker in Comp B blocked
    currentSession = { user: { id: hrSelfCompBUserId } }
    expect((await documentsGET(makeReq(`http://localhost/api/documents?ownerType=EMPLOYEE&ownerId=${hrSelfCompBEmpId}`))).status).toBe(200)
    expect((await documentDownloadGET(makeReq(`http://localhost/api/documents/${docHrSelfId}/download`), { params: Promise.resolve({ id: docHrSelfId }) })).status).toBe(200)
    expect((await documentsExpiringGET(makeReq('http://localhost/api/documents/expiring?days=30'))).status).toBe(200)
    expect((await documentsGET(makeReq(`http://localhost/api/documents?ownerType=EMPLOYEE&ownerId=${empBEmpId}`))).status).toBe(403)
    expect((await documentDownloadGET(makeReq(`http://localhost/api/documents/${docBId}/download`), { params: Promise.resolve({ id: docBId }) })).status).toBe(404)

    const hrSelfPresignRes = await documentPresignPOST(
      makeReq('http://localhost/api/documents/presign', 'POST', {
        ownerType: 'EMPLOYEE',
        ownerId: hrSelfCompBEmpId,
        type: 'ID_PROOF',
        mime: 'application/pdf',
        size: 1024,
        fileName: 'hr-self-upload.pdf',
      })
    )
    expect(hrSelfPresignRes.status).toBe(200)

    const hrSelfGeneralDocs = ((await (await documentsGET(makeReq('http://localhost/api/documents'))).json()) as { data: Array<{ id: string }> }).data.map((d) => d.id)
    expect(hrSelfGeneralDocs).toContain(docHrSelfId)
    expect(hrSelfGeneralDocs).toContain(docAId)
    expect(hrSelfGeneralDocs).not.toContain(docBId)
  })

  it('enforces server-side export permission matrix across employees, payroll, fees, placements, attendance, and salary structures', async () => {
    // 1. Employees XLSX export
    for (const deniedId of [empAUserId, hrAUserId, hrInstUserId]) {
      currentSession = { user: { id: deniedId } }
      expect((await employeesExportGET(makeReq('http://localhost/api/employees/export'))).status).toBe(403)
    }

    currentSession = { user: { id: caAUserId } }
    expect((await employeesExportGET(makeReq(`http://localhost/api/employees/export?companyId=${compBId}`))).status).toBe(403)
    const caEmpExp = await employeesExportGET(makeReq('http://localhost/api/employees/export'))
    expect(caEmpExp.status).toBe(200)
    const caEmpXml = extractZipText(Buffer.from(await caEmpExp.arrayBuffer()))
    expect(caEmpXml).toContain(`EMPA-${suffix}`)
    expect(caEmpXml).toContain(`SH-${suffix}`)
    expect(caEmpXml).toContain('Shared Lead A')
    expect(caEmpXml).not.toContain('Shared Lead B')
    expect(caEmpXml).not.toContain(`EMPB-${suffix}`)
    expect(caEmpXml).not.toContain(`LEG-${suffix}`)
    expect(caEmpXml).not.toContain('51234.56')

    currentSession = { user: { id: saUserId } }
    const saEmpExp = await employeesExportGET(makeReq(`http://localhost/api/employees/export?companyId=${compAId}`))
    expect(saEmpExp.status).toBe(200)
    const saEmpXml = extractZipText(Buffer.from(await saEmpExp.arrayBuffer()))
    expect(saEmpXml).toContain(`EMPA-${suffix}`)
    expect(saEmpXml).not.toContain(`LEG-${suffix}`)

    // 2. Payroll CSV export (/api/export/payroll)
    for (const deniedId of [empAUserId, hrAUserId]) {
      currentSession = { user: { id: deniedId } }
      expect((await domainExportGET(makeReq('http://localhost/api/export/payroll'), { params: Promise.resolve({ type: 'payroll' }) })).status).toBe(403)
    }

    currentSession = { user: { id: caAUserId } }
    expect((await domainExportGET(makeReq(`http://localhost/api/export/payroll?companyId=${compBId}`), { params: Promise.resolve({ type: 'payroll' }) })).status).toBe(403)
    const caPayCsvRes = await domainExportGET(makeReq('http://localhost/api/export/payroll'), { params: Promise.resolve({ type: 'payroll' }) })
    expect(caPayCsvRes.status).toBe(200)
    const caPayCsv = await caPayCsvRes.text()
    expect(caPayCsv).toContain(`EMPA-${suffix}`)
    expect(caPayCsv).not.toContain(`EMPB-${suffix}`)

    // 3. Salary structure export (/api/salary-structures/export)
    for (const deniedId of [empAUserId, hrAUserId]) {
      currentSession = { user: { id: deniedId } }
      expect(
        (
          await salaryStructureExportPOST(
            makeReq('http://localhost/api/salary-structures/export', 'POST', {
              companyId: compAId,
              format: 'csv',
              version: 'ACTIVE',
              mode: 'download',
            })
          )
        ).status
      ).toBe(403)
    }

    currentSession = { user: { id: caAUserId } }
    expect(
      (
        await salaryStructureExportPOST(
          makeReq('http://localhost/api/salary-structures/export', 'POST', {
            companyId: compBId,
            format: 'csv',
            version: 'ACTIVE',
            mode: 'download',
          })
        )
      ).status
    ).toBe(403)

    const caHistoricalDenied = await salaryStructureExportPOST(
      makeReq('http://localhost/api/salary-structures/export', 'POST', {
        companyId: compAId,
        format: 'csv',
        version: 'HISTORICAL',
        mode: 'download',
      })
    )
    expect(caHistoricalDenied.status).toBe(403)
    const deniedAudit = await db.auditLog.findFirst({
      where: { userId: caAUserId, action: AUDIT_ACTIONS.SALARY_STRUCTURE_EXPORT },
      orderBy: { createdAt: 'desc' },
    })
    expect(deniedAudit?.meta).toContain('DENIED_ROLE')

    const caActiveExport = await salaryStructureExportPOST(
      makeReq('http://localhost/api/salary-structures/export', 'POST', {
        companyId: compAId,
        format: 'csv',
        version: 'ACTIVE',
        mode: 'download',
      })
    )
    expect(caActiveExport.status).toBe(200)
    const caStructCsv = await caActiveExport.text()
    expect(caStructCsv).toContain(`EMPA-${suffix}`)
    expect(caStructCsv).not.toContain(`LEG-${suffix}`)

    // 4. Student Fees exports (/api/fees/export/xlsx & /api/export/fees)
    for (const deniedId of [empAUserId, hrAUserId, hrInstUserId]) {
      currentSession = { user: { id: deniedId } }
      expect((await feesExportXlsxGET(makeReq('http://localhost/api/fees/export/xlsx'))).status).toBe(403)
      expect((await domainExportGET(makeReq('http://localhost/api/export/fees?from=2026-06-01&to=2026-06-30'), { params: Promise.resolve({ type: 'fees' }) })).status).toBe(403)
    }

    currentSession = { user: { id: caAUserId } }
    expect((await feesExportXlsxGET(makeReq('http://localhost/api/fees/export/xlsx'))).status).toBe(403)
    const caANonInstFeesCsv = await domainExportGET(
      makeReq('http://localhost/api/export/fees?from=2026-06-01&to=2026-06-30'),
      { params: Promise.resolve({ type: 'fees' }) }
    )
    expect(caANonInstFeesCsv.status).toBe(200)
    expect(await caANonInstFeesCsv.text()).not.toContain(invoiceNo)

    currentSession = { user: { id: caInstUserId } }
    const caInstFeesRes = await feesExportXlsxGET(makeReq('http://localhost/api/fees/export/xlsx'))
    expect(caInstFeesRes.status).toBe(200)
    expect(extractZipText(Buffer.from(await caInstFeesRes.arrayBuffer()))).toContain(invoiceNo)

    // 5. Placements XLSX export (/api/placements/export)
    for (const deniedId of [empAUserId, hrAUserId, hrInstUserId, caAUserId]) {
      currentSession = { user: { id: deniedId } }
      expect((await placementsExportGET(makeReq('http://localhost/api/placements/export'))).status).toBe(403)
    }

    currentSession = { user: { id: caInstUserId } }
    const caInstPlaceRes = await placementsExportGET(makeReq('http://localhost/api/placements/export'))
    expect(caInstPlaceRes.status).toBe(200)
    const caInstPlaceXml = extractZipText(Buffer.from(await caInstPlaceRes.arrayBuffer()))
    expect(caInstPlaceXml).toContain(`Acme Hire ${suffix}`)
    expect(caInstPlaceXml).toContain('650000.00')

    // 6. Attendance CSV export (/api/export/attendance): HR/CA see scoped non-owner rows; EMPLOYEE blocked
    currentSession = { user: { id: empAUserId } }
    expect((await domainExportGET(makeReq('http://localhost/api/export/attendance?from=2026-06-01&to=2026-06-30'), { params: Promise.resolve({ type: 'attendance' }) })).status).toBe(403)

    currentSession = { user: { id: hrAUserId } }
    const hrAttExp = await domainExportGET(
      makeReq('http://localhost/api/export/attendance?from=2026-06-01&to=2026-06-30'),
      { params: Promise.resolve({ type: 'attendance' }) }
    )
    expect(hrAttExp.status).toBe(200)
    const hrAttCsv = await hrAttExp.text()
    expect(hrAttCsv).toContain(`EMPA-${suffix}`)
    expect(hrAttCsv).not.toContain(`EMPB-${suffix}`)
    expect(hrAttCsv).not.toContain(`LEG-${suffix}`)

    // 7. Student export (/api/students/export): EMPLOYEE & non-institute CA blocked; institute CA allowed
    currentSession = { user: { id: empAUserId } }
    expect((await studentsExportGET(makeReq('http://localhost/api/students/export?format=csv'))).status).toBe(403)
    currentSession = { user: { id: caAUserId } }
    expect((await studentsExportGET(makeReq('http://localhost/api/students/export?format=csv'))).status).toBe(403)
    currentSession = { user: { id: caInstUserId } }
    const caInstStuRes = await studentsExportGET(makeReq('http://localhost/api/students/export?format=csv'))
    expect(caInstStuRes.status).toBe(200)
    expect(await caInstStuRes.text()).toContain(`STU3F-${suffix}`)
  })
})
