import fs from 'node:fs'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { Prisma } from '@prisma/client'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { AUDIT_ACTIONS } from '@/lib/constants'
import { EXPECTED, type AuthzExpectation, type HttpMethod } from '../lib/authz-matrix-manifest.data'
import {
  compareContractEntry,
  shapeOf,
  type ContractEntry,
  type ContractSnapshot,
} from './api-contract.helper'

const testUrl = process.env.TEST_DATABASE_URL?.trim()
if (!testUrl) {
  throw new Error('TEST_DATABASE_URL environment variable is required for integration tests')
}
const originalEnvSnapshot = {
  DATABASE_URL: process.env.DATABASE_URL,
  ENABLE_DEMO_MODULES: process.env.ENABLE_DEMO_MODULES,
  ENABLE_COMPANY_MAIL: process.env.ENABLE_COMPANY_MAIL,
  COMPANY_MAIL_BACKGROUND_SYNC: process.env.COMPANY_MAIL_BACKGROUND_SYNC,
  EMAIL_ENABLED: process.env.EMAIL_ENABLED,
}
process.env.DATABASE_URL = testUrl
process.env.ENABLE_DEMO_MODULES = 'true'
process.env.ENABLE_COMPANY_MAIL = 'true'
process.env.COMPANY_MAIL_BACKGROUND_SYNC = 'false'
process.env.EMAIL_ENABLED = 'false'

let currentAuthUser = { id: '', role: 'SUPER_ADMIN', employeeId: null as string | null }
vi.mock('next-auth', () => ({
  default: vi.fn(() => vi.fn()),
  getServerSession: vi.fn(async () => ({ user: currentAuthUser })),
}))

import { db } from '@/lib/db'

type RouteHandler = (
  req: Request,
  context: { params: Promise<Record<string, string>> }
) => Promise<Response>

type RouteModule = Partial<Record<HttpMethod, RouteHandler>>

const SNAPSHOT_PATH = path.resolve(process.cwd(), 'tests/integration/api-contract.snapshot.json')
const PREFIX = 'contract_probe_'

function resolveTargetRole(expectation: AuthzExpectation): string {
  if (expectation === 'SESSION_ONLY') return 'EMPLOYEE'
  if (Array.isArray(expectation) && expectation.length > 0) return expectation[0]
  return 'SUPER_ADMIN'
}

async function cleanupContractFixtures(): Promise<void> {
  await db.payrollAdjustment.deleteMany({ where: { id: { startsWith: PREFIX } } })
  await db.attendanceRegularisation.deleteMany({ where: { id: { startsWith: PREFIX } } })
  await db.attendance.deleteMany({ where: { id: { startsWith: PREFIX } } })
  await db.workReportComment.deleteMany({ where: { reportId: { startsWith: PREFIX } } })
  await db.dailyWorkReport.deleteMany({ where: { id: { startsWith: PREFIX } } })
  await db.leaveRequest.deleteMany({ where: { id: { startsWith: PREFIX } } })
  await db.leaveType.deleteMany({ where: { id: { startsWith: PREFIX } } })
  await db.payroll.deleteMany({ where: { id: { startsWith: PREFIX } } })
  await db.assetAssignment.deleteMany({ where: { assetId: { startsWith: PREFIX } } })
  await db.asset.deleteMany({ where: { id: { startsWith: PREFIX } } })
  await db.jobApplication.deleteMany({ where: { id: { startsWith: PREFIX } } })
  await db.jobOpening.deleteMany({ where: { id: { startsWith: PREFIX } } })
  await db.assessmentResult.deleteMany({ where: { assessmentId: { startsWith: PREFIX } } })
  await db.assessment.deleteMany({ where: { id: { startsWith: PREFIX } } })
  await db.placement.deleteMany({ where: { id: { startsWith: PREFIX } } })
  await db.feePayment.deleteMany({ where: { id: { startsWith: PREFIX } } })
  await db.studentEnrollment.deleteMany({ where: { id: { startsWith: PREFIX } } })
  await db.studentDraft.deleteMany({ where: { id: { startsWith: PREFIX } } })
  await db.batch.deleteMany({ where: { id: { startsWith: PREFIX } } })
  await db.course.deleteMany({ where: { id: { startsWith: PREFIX } } })
  await db.student.deleteMany({ where: { id: { startsWith: PREFIX } } })
  await db.document.deleteMany({ where: { id: { startsWith: PREFIX } } })
  await db.notification.deleteMany({ where: { id: { startsWith: PREFIX } } })
  await db.announcement.deleteMany({ where: { id: { startsWith: PREFIX } } })
  await db.auditLog.deleteMany({ where: { id: { startsWith: PREFIX } } })
  await db.employeeRegistrationDraft.deleteMany({ where: { id: { startsWith: PREFIX } } })
  await db.holiday.deleteMany({ where: { id: { startsWith: PREFIX } } })
  await db.employeeShiftAssignment.deleteMany({ where: { employeeId: { startsWith: PREFIX } } })
  await db.shift.deleteMany({ where: { id: { startsWith: PREFIX } } })
  await db.employeeCompanyAssignment.deleteMany({ where: { employeeId: { startsWith: PREFIX } } })
  await db.department.deleteMany({ where: { id: { startsWith: PREFIX } } })
  await db.designation.deleteMany({ where: { id: { startsWith: PREFIX } } })
  await db.officeLocation.deleteMany({ where: { id: { startsWith: PREFIX } } })
  await db.employee.deleteMany({ where: { id: { startsWith: PREFIX } } })
  await db.user.deleteMany({ where: { id: { startsWith: PREFIX } } })
  await db.company.deleteMany({ where: { id: { startsWith: PREFIX } } })
}

function sanitizeFetchTarget(input: RequestInfo | URL): string {
  try {
    const raw =
      typeof input === 'string'
        ? input
        : input instanceof URL
          ? input.href
          : input.url
    const parsed = new URL(raw)
    return `${parsed.origin}${parsed.pathname}`
  } catch {
    return '<invalid-url>'
  }
}

describe('API Response Shape Contract Guard (unihr_test)', () => {
  const compId = `${PREFIX}comp`
  const userId = `${PREFIX}user`
  const empId = `${PREFIX}emp`
  let currentDbRole = 'SUPER_ADMIN'
  const unexpectedFetchCalls: string[] = []

  beforeAll(async () => {
    unexpectedFetchCalls.length = 0
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const target = sanitizeFetchTarget(input)
        unexpectedFetchCalls.push(target)
        throw new Error(`Unexpected outbound fetch in api-contract.test.ts: ${target}`)
      })
    )
    const rows = (await db.$queryRawUnsafe(
      'SELECT current_database() AS db, current_user AS usr'
    )) as Array<{ db: string; usr: string }>
    expect(rows[0].db).toBe('unihr_test')
    expect(rows[0].usr).toBe('unihr_tester')

    await cleanupContractFixtures()

    const fixedDate = new Date('2025-01-15T00:00:00.000Z')

    await db.company.create({
      data: {
        id: compId,
        name: `${PREFIX}Company`,
        code: `${PREFIX}CO`,
        type: 'INSTITUTE',
        timezone: 'Asia/Kolkata',
        weeklyOffDays: [0],
      },
    })

    await db.department.create({
      data: {
        id: `${PREFIX}department`,
        companyId: compId,
        name: `${PREFIX}Engineering`,
        normalizedName: `${PREFIX}engineering`,
        code: 'ENG',
        isActive: true,
      },
    })

    await db.designation.create({
      data: {
        id: `${PREFIX}designation`,
        companyId: compId,
        name: `${PREFIX}Engineer`,
        normalizedName: `${PREFIX}engineer`,
        code: 'SE',
        isActive: true,
      },
    })

    await db.officeLocation.create({
      data: {
        id: `${PREFIX}officelocation`,
        companyId: compId,
        name: `${PREFIX}HQ`,
        normalizedName: `${PREFIX}hq`,
        code: 'HQ',
        city: 'Pune',
        state: 'Maharashtra',
        country: 'India',
        isActive: true,
      },
    })

    await db.user.create({
      data: {
        id: userId,
        email: `${PREFIX}user@unihr.test`,
        name: `${PREFIX}Admin`,
        role: 'SUPER_ADMIN',
        passwordHash: 'x',
        isActive: true,
      },
    })

    await db.employee.create({
      data: {
        id: empId,
        userId,
        employeeCode: `${PREFIX}EMP`,
        status: 'ACTIVE',
        joinedAt: new Date('2025-01-01T00:00:00.000Z'),
        baseSalary: new Prisma.Decimal('30000.00'),
        assignments: {
          create: {
            companyId: compId,
            isPrimary: true,
          },
        },
      },
    })

    // Seed an active non-owner EMPLOYEE so directory/manager routes remain non-empty on an unseeded CI DB
    // even when userId is acting as SUPER_ADMIN (filtered out by EXCLUDE_OWNER_EMPLOYEE_WHERE).
    const staffUserId = `${PREFIX}staff_user`
    await db.user.create({
      data: {
        id: staffUserId,
        email: `${PREFIX}staff@unihr.test`,
        name: `${PREFIX}Staff`,
        role: 'EMPLOYEE',
        passwordHash: 'x',
        isActive: true,
      },
    })

    await db.employee.create({
      data: {
        id: `${PREFIX}staff_emp`,
        userId: staffUserId,
        employeeCode: `${PREFIX}STAFF`,
        status: 'ACTIVE',
        joinedAt: new Date('2025-01-01T00:00:00.000Z'),
        baseSalary: new Prisma.Decimal('25000.00'),
        assignments: {
          create: {
            companyId: compId,
            isPrimary: true,
            isActive: true,
          },
        },
      },
    })

    await db.employeeRegistrationDraft.create({
      data: {
        id: `${PREFIX}employee_draft`,
        status: 'DRAFT',
        currentStep: 1,
        reservedCode: null,
        officialEmail: null,
        primaryMobile: null,
        displayName: null,
        payload: {},
        version: 1,
        createdById: userId,
        updatedById: userId,
      },
    })

    await db.announcement.create({
      data: {
        id: `${PREFIX}announcement`,
        title: `${PREFIX}Announcement`,
        content: 'Deterministic contract probe announcement',
        createdById: userId,
      },
    })

    await db.asset.create({
      data: {
        id: `${PREFIX}asset`,
        companyId: compId,
        assetTag: `${PREFIX}ASSET`,
        category: 'LAPTOP',
        model: 'ProbeBook',
      },
    })

    await db.leaveType.create({
      data: {
        id: `${PREFIX}leavetype`,
        companyId: compId,
        name: `${PREFIX}Casual`,
        daysPerYear: 12,
      },
    })

    await db.leaveRequest.create({
      data: {
        id: `${PREFIX}leaverequest`,
        employeeId: empId,
        leaveTypeId: `${PREFIX}leavetype`,
        startDate: fixedDate,
        endDate: fixedDate,
        deductibleDays: 1,
        reason: 'Contract probe leave',
      },
    })

    await db.holiday.create({
      data: {
        id: `${PREFIX}holiday`,
        companyId: compId,
        date: fixedDate,
        name: `${PREFIX}Holiday`,
      },
    })

    await db.shift.create({
      data: {
        id: `${PREFIX}shift`,
        companyId: compId,
        name: `${PREFIX}Shift`,
        startTime: '09:30',
        endTime: '18:30',
      },
    })

    const now = new Date()
    await db.payroll.create({
      data: {
        id: `${PREFIX}payroll`,
        employeeId: empId,
        month: now.getUTCMonth() + 1,
        year: now.getUTCFullYear(),
        basic: new Prisma.Decimal('30000.00'),
        netPay: new Prisma.Decimal('30000.00'),
        status: 'DRAFT',
        generatedById: userId,
      },
    })

    await db.dailyWorkReport.create({
      data: {
        id: `${PREFIX}workreport`,
        employeeId: empId,
        companyId: compId,
        date: fixedDate,
        tasks: 'Contract probe tasks',
      },
    })

    await db.notification.create({
      data: {
        id: `${PREFIX}notification`,
        userId,
        title: `${PREFIX}Notification`,
        message: 'Contract probe notification',
      },
    })

    await db.course.create({
      data: {
        id: `${PREFIX}course`,
        companyId: compId,
        name: `${PREFIX}Course`,
        code: `${PREFIX}CRS`,
      },
    })

    await db.student.create({
      data: {
        id: `${PREFIX}student`,
        companyId: compId,
        code: `${PREFIX}STU`,
        name: `${PREFIX}Student`,
      },
    })

    await db.studentDraft.create({
      data: {
        id: `${PREFIX}student_draft`,
        companyId: compId,
        status: 'DRAFT',
        currentStep: 'PERSONAL',
        reservedCode: null,
        fullName: null,
        primaryMobile: null,
        email: null,
        payload: {},
        version: 1,
        createdById: userId,
        updatedById: userId,
      },
    })

    await db.batch.create({
      data: {
        id: `${PREFIX}batch`,
        companyId: compId,
        courseId: `${PREFIX}course`,
        name: `${PREFIX}Batch`,
        startDate: fixedDate,
      },
    })

    await db.studentEnrollment.create({
      data: {
        id: `${PREFIX}enrollment`,
        companyId: compId,
        studentId: `${PREFIX}student`,
        batchId: `${PREFIX}batch`,
      },
    })

    await db.feePayment.create({
      data: {
        id: `${PREFIX}fee`,
        companyId: compId,
        studentId: `${PREFIX}student`,
        courseId: `${PREFIX}course`,
        amount: new Prisma.Decimal('5000.00'),
        invoiceNo: `${PREFIX}INV`,
        receivedById: userId,
      },
    })

    await db.assessment.create({
      data: {
        id: `${PREFIX}assessment`,
        companyId: compId,
        batchId: `${PREFIX}batch`,
        title: `${PREFIX}Assessment`,
        date: fixedDate,
      },
    })

    await db.assessmentResult.create({
      data: {
        id: `${PREFIX}assessmentresult`,
        companyId: compId,
        assessmentId: `${PREFIX}assessment`,
        studentId: `${PREFIX}student`,
        score: 42,
        remarks: `${PREFIX}remark`,
      },
    })

    await db.placement.create({
      data: {
        id: `${PREFIX}placement`,
        companyId: compId,
        studentId: `${PREFIX}student`,
        companyName: `${PREFIX}Partner`,
        role: 'Engineer',
        placedAt: fixedDate,
      },
    })

    await db.document.create({
      data: {
        id: `${PREFIX}document`,
        ownerType: 'EMPLOYEE',
        ownerId: empId,
        type: 'CONTRACT',
        expiryDate: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000),
        fileKey: `${PREFIX}doc_key`,
        fileName: 'contract_probe.pdf',
        mime: 'application/pdf',
        size: 128,
        uploadedBy: userId,
      },
    })

    await db.auditLog.create({
      data: {
        id: `${PREFIX}audit`,
        userId,
        action: 'CONTRACT_PROBE',
        entity: 'Company',
        entityId: compId,
      },
    })

    await db.auditLog.create({
      data: {
        id: `${PREFIX}auditsync`,
        userId,
        action: AUDIT_ACTIONS.ATTENDANCE_SYNC,
        entity: 'Attendance',
        entityId: `${PREFIX}attendance`,
      },
    })

    await db.jobOpening.create({
      data: {
        id: `${PREFIX}job`,
        companyId: compId,
        title: `${PREFIX}Role`,
      },
    })

    await db.jobApplication.create({
      data: {
        id: `${PREFIX}app`,
        jobOpeningId: `${PREFIX}job`,
        name: `${PREFIX}Applicant`,
        email: `${PREFIX}applicant@unihr.test`,
      },
    })

    await db.attendance.create({
      data: {
        id: `${PREFIX}attendance`,
        employeeId: empId,
        companyId: compId,
        date: fixedDate,
        status: 'PRESENT',
        source: 'BIOMETRIC',
      },
    })

    await db.attendanceRegularisation.create({
      data: {
        id: `${PREFIX}reg`,
        employeeId: empId,
        companyId: compId,
        date: fixedDate,
        requestedStatus: 'PRESENT',
        reason: 'Contract probe regularisation',
      },
    })

    await db.payrollAdjustment.create({
      data: {
        id: `${PREFIX}adj`,
        companyId: compId,
        employeeId: empId,
        amount: new Prisma.Decimal('500.00'),
        type: 'ADDITION',
        reason: 'Contract probe adjustment',
        targetMonth: 1,
        targetYear: 2025,
      },
    })

    currentAuthUser = { id: userId, role: 'SUPER_ADMIN', employeeId: empId }
  })

  afterAll(async () => {
    try {
      await cleanupContractFixtures()
    } finally {
      vi.unstubAllGlobals()
      for (const [key, val] of Object.entries(originalEnvSnapshot)) {
        if (val === undefined) delete process.env[key]
        else process.env[key] = val
      }
      expect(
        unexpectedFetchCalls,
        `Unexpected outbound fetch calls during api-contract.test.ts: ${unexpectedFetchCalls.join(', ')}`
      ).toEqual([])
    }
  })

  it('guards all authenticated GET route response shapes against breaking drift', async () => {
    const regenerate = process.env.CONTRACT_REGENERATE === 'true'
    if (regenerate) {
      console.log('[api-contract] REGENERATE MODE - existing snapshot ignored')
    }
    const rawSnapshot =
      regenerate || !fs.existsSync(SNAPSHOT_PATH)
        ? '{}'
        : fs.readFileSync(SNAPSHOT_PATH, 'utf8')
    const snapshot = JSON.parse(rawSnapshot) as ContractSnapshot
    const nextSnapshot: ContractSnapshot = { ...snapshot }

    const allFailures: string[] = []
    let routesProbed = 0
    let totalAssertions = 0
    let snapshotUpdated = false

    for (const [routePath, methods] of Object.entries(EXPECTED)) {
      const expectation = methods.GET
      if (
        !expectation ||
        expectation === 'PUBLIC' ||
        expectation === 'HMAC' ||
        expectation === 'UNREVIEWED'
      ) {
        continue
      }

      const PERSONAL_SELF_SERVICE_ROUTES = new Set([
        '/api/attendance/late-marks',
        '/api/salary-zone',
      ])
      const targetRole = PERSONAL_SELF_SERVICE_ROUTES.has(routePath)
        ? 'EMPLOYEE'
        : resolveTargetRole(expectation)
      if (currentDbRole !== targetRole) {
        await db.user.update({
          where: { id: userId },
          data: { role: targetRole },
        })
        currentDbRole = targetRole
      }
      currentAuthUser = { id: userId, role: targetRole, employeeId: empId }

      const absPath = path.resolve(process.cwd(), `src/app${routePath}/route.ts`)
      const mod = (await import(pathToFileURL(absPath).href)) as RouteModule
      const handler = mod.GET
      expect(handler, `Missing GET handler for ${routePath}`).toBeTypeOf('function')

      const req = new Request(`http://localhost${routePath}`, { method: 'GET' })
      const res = await handler!(req, {
        params: Promise.resolve({ id: 'contract_probe_id' }),
      })

      let lines: string[] = []
      const contentType = res.headers.get('content-type') ?? ''
      if (contentType.includes('application/json')) {
        const body = (await res.clone().json()) as unknown
        lines = shapeOf(body)
      }

      if (lines.includes('data[] :: <empty>')) {
        console.log(
          `[api-contract] ${routePath} returned an empty list - seed a fixture for this route`
        )
      }

      const routeKey = `${routePath} GET`
      const observed: ContractEntry = { status: res.status, lines }
      const result = compareContractEntry(routeKey, snapshot[routeKey], observed)

      routesProbed++
      totalAssertions += result.assertionCount

      if (result.failures.length > 0) {
        allFailures.push(...result.failures)
      } else if (result.updated) {
        nextSnapshot[routeKey] = result.mergedEntry
        snapshotUpdated = true
      }
    }

    if (allFailures.length > 0) {
      console.error(`[api-contract] FAILURES (${allFailures.length}):\n${allFailures.join('\n')}`)
      expect(allFailures, allFailures.join('\n')).toEqual([])
    }

    if (snapshotUpdated && (regenerate || !fs.existsSync(SNAPSHOT_PATH))) {
      const sortedSnapshot: ContractSnapshot = {}
      for (const key of Object.keys(nextSnapshot).sort()) {
        sortedSnapshot[key] = nextSnapshot[key]
      }
      fs.writeFileSync(SNAPSHOT_PATH, JSON.stringify(sortedSnapshot, null, 2) + '\n', 'utf8')
      console.log(
        '[api-contract] snapshot updated - commit tests/integration/api-contract.snapshot.json'
      )
    }

    const snapshotEntries = Object.keys(nextSnapshot).length
    console.log(
      `[api-contract] routesProbed=${routesProbed} assertions=${totalAssertions} snapshotEntries=${snapshotEntries}`
    )
    expect(routesProbed).toBeGreaterThan(0)
  }, 60_000)
})
