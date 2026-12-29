import { renderToStaticMarkup } from 'react-dom/server'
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

vi.mock('next/headers', () => ({
  headers: vi.fn(async () => new Headers()),
}))

vi.mock('next/navigation', () => ({
  redirect: vi.fn((url: string) => {
    throw new Error(`REDIRECT:${url}`)
  }),
  useRouter: vi.fn(() => ({
    refresh: vi.fn(),
    push: vi.fn(),
    replace: vi.fn(),
    back: vi.fn(),
  })),
  useSearchParams: vi.fn(() => new URLSearchParams()),
  usePathname: vi.fn(() => '/leaves/approvals'),
}))

import { db } from '@/lib/db'
import { AUDIT_ACTIONS, LEAVE_STATUS, ROLES } from '@/lib/constants'
import { getLeaveYear } from '@/lib/leave'
import { hashPassword } from '@/lib/password'
import { GET as leavesGET, POST as leavesPOST } from '@/app/api/leaves/route'
import { PATCH as leavePATCH } from '@/app/api/leaves/[id]/route'
import { POST as cancelPOST, PATCH as cancelPATCH } from '@/app/api/leaves/[id]/cancel/route'
import LeaveApprovalsPage from '@/app/(app)/leaves/approvals/page'

const makeReq = (url: string, method: string, body?: unknown) =>
  new Request(url, {
    method,
    headers: { 'Content-Type': 'application/json' },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  })

describe('OPT-03B.1E: Company Admin Leave Approval Verification (unihr_test)', () => {
  const suffix = `opt3e_${Date.now().toString().slice(-6)}`
  const compAId = `${suffix}_compA`
  const compBId = `${suffix}_compB`

  const saUserId = `${suffix}_sa`
  const legacyOwnerUserId = `${suffix}_leg_sa`
  const legacyOwnerEmpId = `${suffix}_leg_emp`

  const caAUserId = `${suffix}_caa_u`
  const caAEmpId = `${suffix}_caa_e`
  const caA2UserId = `${suffix}_caa2_u`
  const caA2EmpId = `${suffix}_caa2_e`
  const caSharedUserId = `${suffix}_cash_u`
  const caSharedEmpId = `${suffix}_cash_e`
  const caBUserId = `${suffix}_cab_u`
  const caBEmpId = `${suffix}_cab_e`

  const hrAUserId = `${suffix}_hra_u`
  const hrAEmpId = `${suffix}_hra_e`
  const empAUserId = `${suffix}_empa_u`
  const empAEmpId = `${suffix}_empa_e`
  const empBUserId = `${suffix}_empb_u`
  const empBEmpId = `${suffix}_empb_e`

  const ltAId = `${suffix}_lta`
  const ltBId = `${suffix}_ltb`

  const caLeaveReason = `CA Personal Leave A ${suffix}`
  const caRejectReason = `CA Personal Leave Reject ${suffix}`
  const caSharedCompBReason = `CA Shared CompB Leave ${suffix}`
  const empALeaveReason = `Employee Alpha Leave ${suffix}`
  const empBLeaveReason = `Employee Beta Leave ${suffix}`
  const ownerOnBehalfReason = `Owner Emergency Leave ${suffix}`

  // Safe future Monday-Thursday weekdays in June 2027
  const dateCaApprove = '2027-06-14'
  const dateCaReject = '2027-06-15'
  const dateEmpA = '2027-06-16'
  const dateEmpB = '2027-06-17'
  const dateSharedCompB = '2027-06-21'
  const dateOwnerEmergency = '2027-06-22'
  const leaveYear = getLeaveYear(new Date(`${dateCaApprove}T00:00:00.000Z`))

  beforeAll(async () => {
    const rows = (await db.$queryRawUnsafe(
      'SELECT current_database() AS db, current_user AS usr'
    )) as Array<{ db: string; usr: string }>
    expect(rows[0].db).toBe('unihr_test')
    expect(rows[0].usr).toBe('unihr_tester')

    const passwordHash = hashPassword('Opt3eStrongPass!1')

    await db.company.createMany({
      data: [
        {
          id: compAId,
          name: `OPT3E Comp A ${suffix}`,
          code: `3EA_${suffix}`,
          weeklyOffDays: [0],
          timezone: 'Asia/Kolkata',
        },
        {
          id: compBId,
          name: `OPT3E Comp B ${suffix}`,
          code: `3EB_${suffix}`,
          weeklyOffDays: [0],
          timezone: 'Asia/Kolkata',
        },
      ],
    })

    await db.user.createMany({
      data: [
        {
          id: saUserId,
          email: `sa_${suffix}@unihr.test`,
          name: `SA Owner ${suffix}`,
          passwordHash,
          role: ROLES.SUPER_ADMIN,
          isActive: true,
        },
        {
          id: legacyOwnerUserId,
          email: `leg_sa_${suffix}@unihr.test`,
          name: `Legacy Owner ${suffix}`,
          passwordHash,
          role: ROLES.SUPER_ADMIN,
          isActive: true,
        },
        {
          id: caAUserId,
          email: `caa_${suffix}@unihr.test`,
          name: `CA Alpha ${suffix}`,
          passwordHash,
          role: ROLES.COMPANY_ADMIN,
          isActive: true,
        },
        {
          id: caA2UserId,
          email: `caa2_${suffix}@unihr.test`,
          name: `CA Alpha Peer ${suffix}`,
          passwordHash,
          role: ROLES.COMPANY_ADMIN,
          isActive: true,
        },
        {
          id: caSharedUserId,
          email: `cash_${suffix}@unihr.test`,
          name: `CA Shared ${suffix}`,
          passwordHash,
          role: ROLES.COMPANY_ADMIN,
          isActive: true,
        },
        {
          id: caBUserId,
          email: `cab_${suffix}@unihr.test`,
          name: `CA Beta ${suffix}`,
          passwordHash,
          role: ROLES.COMPANY_ADMIN,
          isActive: true,
        },
        {
          id: hrAUserId,
          email: `hra_${suffix}@unihr.test`,
          name: `HR Alpha ${suffix}`,
          passwordHash,
          role: ROLES.HR,
          isActive: true,
        },
        {
          id: empAUserId,
          email: `empa_${suffix}@unihr.test`,
          name: `Emp Alpha ${suffix}`,
          passwordHash,
          role: ROLES.EMPLOYEE,
          isActive: true,
        },
        {
          id: empBUserId,
          email: `empb_${suffix}@unihr.test`,
          name: `Emp Beta ${suffix}`,
          passwordHash,
          role: ROLES.EMPLOYEE,
          isActive: true,
        },
      ],
    })

    await db.userCompanyScope.createMany({
      data: [
        { userId: caAUserId, companyId: compAId },
        { userId: caA2UserId, companyId: compAId },
        { userId: caSharedUserId, companyId: compAId },
        { userId: caBUserId, companyId: compBId },
        { userId: hrAUserId, companyId: compAId },
      ],
    })

    await db.employee.createMany({
      data: [
        {
          id: legacyOwnerEmpId,
          userId: legacyOwnerUserId,
          employeeCode: `LEG-${suffix}`,
          designation: 'Owner',
          status: 'ACTIVE',
        },
        {
          id: caAEmpId,
          userId: caAUserId,
          employeeCode: `CAA-${suffix}`,
          designation: 'Director A',
          status: 'ACTIVE',
        },
        {
          id: caA2EmpId,
          userId: caA2UserId,
          employeeCode: `CAA2-${suffix}`,
          designation: 'Co-Director A',
          status: 'ACTIVE',
        },
        {
          id: caSharedEmpId,
          userId: caSharedUserId,
          employeeCode: `CASH-${suffix}`,
          designation: 'Group Lead',
          status: 'ACTIVE',
        },
        {
          id: caBEmpId,
          userId: caBUserId,
          employeeCode: `CAB-${suffix}`,
          designation: 'Director B',
          status: 'ACTIVE',
        },
        {
          id: hrAEmpId,
          userId: hrAUserId,
          employeeCode: `HRA-${suffix}`,
          designation: 'HR Manager',
          status: 'ACTIVE',
        },
        {
          id: empAEmpId,
          userId: empAUserId,
          employeeCode: `EMPA-${suffix}`,
          designation: 'Engineer A',
          status: 'ACTIVE',
        },
        {
          id: empBEmpId,
          userId: empBUserId,
          employeeCode: `EMPB-${suffix}`,
          designation: 'Engineer B',
          status: 'ACTIVE',
        },
      ],
    })

    await db.employeeCompanyAssignment.createMany({
      data: [
        { employeeId: legacyOwnerEmpId, companyId: compAId, isPrimary: true, isActive: true },
        { employeeId: caAEmpId, companyId: compAId, isPrimary: true, isActive: true },
        { employeeId: caA2EmpId, companyId: compAId, isPrimary: true, isActive: true },
        { employeeId: caSharedEmpId, companyId: compAId, isPrimary: true, isActive: true },
        { employeeId: caSharedEmpId, companyId: compBId, isPrimary: false, isActive: true },
        { employeeId: caBEmpId, companyId: compBId, isPrimary: true, isActive: true },
        { employeeId: hrAEmpId, companyId: compAId, isPrimary: true, isActive: true },
        { employeeId: empAEmpId, companyId: compAId, isPrimary: true, isActive: true },
        { employeeId: empBEmpId, companyId: compBId, isPrimary: true, isActive: true },
      ],
    })

    await db.leaveType.createMany({
      data: [
        { id: ltAId, companyId: compAId, name: `CL A ${suffix}`, daysPerYear: 12, isUnpaid: false, isActive: true },
        { id: ltBId, companyId: compBId, name: `CL B ${suffix}`, daysPerYear: 12, isUnpaid: false, isActive: true },
      ],
    })

    await db.leaveBalance.createMany({
      data: [
        {
          employeeId: caAEmpId,
          leaveTypeId: ltAId,
          year: leaveYear,
          credited: new Prisma.Decimal('12.00'),
          used: new Prisma.Decimal('0.00'),
        },
        {
          employeeId: caSharedEmpId,
          leaveTypeId: ltAId,
          year: leaveYear,
          credited: new Prisma.Decimal('12.00'),
          used: new Prisma.Decimal('0.00'),
        },
        {
          employeeId: caSharedEmpId,
          leaveTypeId: ltBId,
          year: leaveYear,
          credited: new Prisma.Decimal('12.00'),
          used: new Prisma.Decimal('0.00'),
        },
        {
          employeeId: empAEmpId,
          leaveTypeId: ltAId,
          year: leaveYear,
          credited: new Prisma.Decimal('12.00'),
          used: new Prisma.Decimal('0.00'),
        },
        {
          employeeId: empBEmpId,
          leaveTypeId: ltBId,
          year: leaveYear,
          credited: new Prisma.Decimal('12.00'),
          used: new Prisma.Decimal('0.00'),
        },
      ],
    })
  })

  afterAll(async () => {
    const userIds = [
      saUserId,
      legacyOwnerUserId,
      caAUserId,
      caA2UserId,
      caSharedUserId,
      caBUserId,
      hrAUserId,
      empAUserId,
      empBUserId,
    ]
    const employeeIds = [
      legacyOwnerEmpId,
      caAEmpId,
      caA2EmpId,
      caSharedEmpId,
      caBEmpId,
      hrAEmpId,
      empAEmpId,
      empBEmpId,
    ]
    const companyIds = [compAId, compBId]

    await db.auditLog.deleteMany({ where: { userId: { in: userIds } } })
    await db.notification.deleteMany({ where: { userId: { in: userIds } } })
    await db.attendance.deleteMany({ where: { employeeId: { in: employeeIds } } })
    await db.leaveBalance.deleteMany({ where: { employeeId: { in: employeeIds } } })
    await db.leaveRequest.deleteMany({ where: { employeeId: { in: employeeIds } } })
    await db.leaveType.deleteMany({ where: { companyId: { in: companyIds } } })
    await db.employeeCompanyAssignment.deleteMany({ where: { companyId: { in: companyIds } } })
    await db.userCompanyScope.deleteMany({ where: { companyId: { in: companyIds } } })
    await db.employee.deleteMany({ where: { id: { in: employeeIds } } })
    await db.user.deleteMany({ where: { id: { in: userIds } } })
    await db.company.deleteMany({ where: { id: { in: companyIds } } })
  })

  it('routes Company Admin personal leave strictly to SUPER_ADMIN queues and denies unauthorized reviewers with zero side effects', async () => {
    // 1. CA Alpha submits personal leave in Comp A
    currentSession = { user: { id: caAUserId } }
    const caSubmitRes = await leavesPOST(
      makeReq('http://localhost/api/leaves', 'POST', {
        leaveTypeId: ltAId,
        startDate: dateCaApprove,
        endDate: dateCaApprove,
        reason: caLeaveReason,
      })
    )
    expect(caSubmitRes.status).toBe(201)
    const caSubmitJson = (await caSubmitRes.json()) as { data: { id: string; status: string } }
    expect(caSubmitJson.data.status).toBe(LEAVE_STATUS.PENDING)
    const caLeaveId = caSubmitJson.data.id

    // 2. Employee Alpha submits regular leave in Comp A for contrast
    currentSession = { user: { id: empAUserId } }
    const empSubmitRes = await leavesPOST(
      makeReq('http://localhost/api/leaves', 'POST', {
        leaveTypeId: ltAId,
        startDate: dateEmpA,
        endDate: dateEmpA,
        reason: empALeaveReason,
      })
    )
    expect(empSubmitRes.status).toBe(201)
    const empSubmitJson = (await empSubmitRes.json()) as { data: { id: string } }
    const empALeaveId = empSubmitJson.data.id

    // 3. Approval queue routing: GET /api/leaves?scope=all
    currentSession = { user: { id: saUserId } }
    const saQueueRes = await leavesGET(makeReq('http://localhost/api/leaves?scope=all&limit=50', 'GET'))
    expect(saQueueRes.status).toBe(200)
    const saQueueIds = ((await saQueueRes.json()) as { data: Array<{ id: string }> }).data.map((r) => r.id)
    expect(saQueueIds).toContain(caLeaveId)
    expect(saQueueIds).toContain(empALeaveId)

    currentSession = { user: { id: caA2UserId } }
    const caA2QueueRes = await leavesGET(makeReq('http://localhost/api/leaves?scope=all&limit=50', 'GET'))
    expect(caA2QueueRes.status).toBe(200)
    const caA2QueueIds = ((await caA2QueueRes.json()) as { data: Array<{ id: string }> }).data.map((r) => r.id)
    expect(caA2QueueIds).not.toContain(caLeaveId)
    expect(caA2QueueIds).toContain(empALeaveId)

    currentSession = { user: { id: caBUserId } }
    const caBQueueRes = await leavesGET(makeReq('http://localhost/api/leaves?scope=all&limit=50', 'GET'))
    expect(caBQueueRes.status).toBe(200)
    const caBQueueIds = ((await caBQueueRes.json()) as { data: Array<{ id: string }> }).data.map((r) => r.id)
    expect(caBQueueIds).not.toContain(caLeaveId)
    expect(caBQueueIds).not.toContain(empALeaveId)

    for (const deniedUser of [hrAUserId, empAUserId]) {
      currentSession = { user: { id: deniedUser } }
      const res = await leavesGET(makeReq('http://localhost/api/leaves?scope=all', 'GET'))
      expect(res.status).toBe(403)
    }

    // 4. Approval queue routing: /leaves/approvals RSC page
    currentSession = { user: { id: saUserId } }
    const saHtml = renderToStaticMarkup(await LeaveApprovalsPage({}))
    expect(saHtml).toContain(caLeaveReason)
    expect(saHtml).toContain(empALeaveReason)

    currentSession = { user: { id: caA2UserId } }
    const caA2Html = renderToStaticMarkup(await LeaveApprovalsPage({}))
    expect(caA2Html).not.toContain(caLeaveReason)
    expect(caA2Html).toContain(empALeaveReason)

    for (const blockedPageUser of [hrAUserId, empAUserId]) {
      currentSession = { user: { id: blockedPageUser } }
      await expect(LeaveApprovalsPage({})).rejects.toThrow('REDIRECT:/dashboard')
    }

    // 5. Denied reviewers cannot approve or reject CA leave (self, same-company CA, cross-company CA, HR, EMPLOYEE)
    const unauthorizedActors = [caAUserId, caA2UserId, caBUserId, hrAUserId, empAUserId]
    for (const actorId of unauthorizedActors) {
      currentSession = { user: { id: actorId } }
      for (const attemptedStatus of [LEAVE_STATUS.APPROVED, LEAVE_STATUS.REJECTED] as const) {
        const res = await leavePATCH(
          makeReq(`http://localhost/api/leaves/${caLeaveId}`, 'PATCH', { status: attemptedStatus }),
          { params: Promise.resolve({ id: caLeaveId }) }
        )
        expect(res.status).toBe(403)
      }
    }

    // Assert zero side effects after all denied operations
    const leaveAfterDenied = await db.leaveRequest.findUnique({ where: { id: caLeaveId } })
    expect(leaveAfterDenied?.status).toBe(LEAVE_STATUS.PENDING)
    expect(leaveAfterDenied?.reviewedById).toBeNull()

    const balanceAfterDenied = await db.leaveBalance.findUnique({
      where: { employeeId_leaveTypeId_year: { employeeId: caAEmpId, leaveTypeId: ltAId, year: leaveYear } },
    })
    expect(balanceAfterDenied?.used.toFixed(2)).toBe('0.00')

    const attendanceAfterDenied = await db.attendance.count({
      where: { employeeId: caAEmpId, date: new Date(`${dateCaApprove}T00:00:00.000Z`) },
    })
    expect(attendanceAfterDenied).toBe(0)

    const notifsAfterDenied = await db.notification.count({ where: { userId: caAUserId } })
    expect(notifsAfterDenied).toBe(0)

    const auditsAfterDenied = await db.auditLog.count({
      where: {
        entityId: caLeaveId,
        action: { in: [AUDIT_ACTIONS.LEAVE_APPROVE, AUDIT_ACTIONS.LEAVE_REJECT] },
      },
    })
    expect(auditsAfterDenied).toBe(0)

    // 6. SUPER_ADMIN approves CA leave -> balance, attendance, notification, and audit updated
    currentSession = { user: { id: saUserId } }
    const approveRes = await leavePATCH(
      makeReq(`http://localhost/api/leaves/${caLeaveId}`, 'PATCH', {
        status: LEAVE_STATUS.APPROVED,
        comment: 'Owner approved',
      }),
      { params: Promise.resolve({ id: caLeaveId }) }
    )
    expect(approveRes.status).toBe(200)
    const approveJson = (await approveRes.json()) as { data: { status: string; reviewedById: string } }
    expect(approveJson.data.status).toBe(LEAVE_STATUS.APPROVED)
    expect(approveJson.data.reviewedById).toBe(saUserId)

    const balanceAfterApprove = await db.leaveBalance.findUnique({
      where: { employeeId_leaveTypeId_year: { employeeId: caAEmpId, leaveTypeId: ltAId, year: leaveYear } },
    })
    expect(balanceAfterApprove?.used.toFixed(2)).toBe('1.00')

    const attendanceAfterApprove = await db.attendance.findFirst({
      where: { employeeId: caAEmpId, date: new Date(`${dateCaApprove}T00:00:00.000Z`) },
    })
    expect(attendanceAfterApprove?.status).toBe('LEAVE')
    expect(attendanceAfterApprove?.companyId).toBe(compAId)

    const approveNotif = await db.notification.findFirst({
      where: { userId: caAUserId, title: 'Leave approved' },
    })
    expect(approveNotif).not.toBeNull()

    const approveAudit = await db.auditLog.findFirst({
      where: { userId: saUserId, action: AUDIT_ACTIONS.LEAVE_APPROVE, entityId: caLeaveId },
    })
    expect(approveAudit).not.toBeNull()

    // 7. Cancellation review for an APPROVED CA leave also requires SUPER_ADMIN
    currentSession = { user: { id: caAUserId } }
    const cancelReqRes = await cancelPOST(
      makeReq(`http://localhost/api/leaves/${caLeaveId}/cancel`, 'POST', {
        reason: 'Plans changed for schedule',
      }),
      { params: Promise.resolve({ id: caLeaveId }) }
    )
    expect(cancelReqRes.status).toBe(200)

    for (const actorId of unauthorizedActors) {
      currentSession = { user: { id: actorId } }
      for (const action of ['APPROVE', 'REJECT'] as const) {
        const res = await cancelPATCH(
          makeReq(`http://localhost/api/leaves/${caLeaveId}/cancel`, 'PATCH', { action }),
          { params: Promise.resolve({ id: caLeaveId }) }
        )
        expect(res.status).toBe(403)
      }
    }

    currentSession = { user: { id: caA2UserId } }
    const caA2CancelHtml = renderToStaticMarkup(await LeaveApprovalsPage({}))
    expect(caA2CancelHtml).not.toContain('Plans changed for schedule')

    currentSession = { user: { id: saUserId } }
    const saCancelHtml = renderToStaticMarkup(await LeaveApprovalsPage({}))
    expect(saCancelHtml).toContain('Plans changed for schedule')

    const saCancelApproveRes = await cancelPATCH(
      makeReq(`http://localhost/api/leaves/${caLeaveId}/cancel`, 'PATCH', {
        action: 'APPROVE',
        comment: 'Cancellation cleared by Owner',
      }),
      { params: Promise.resolve({ id: caLeaveId }) }
    )
    expect(saCancelApproveRes.status).toBe(200)

    const balanceAfterCancel = await db.leaveBalance.findUnique({
      where: { employeeId_leaveTypeId_year: { employeeId: caAEmpId, leaveTypeId: ltAId, year: leaveYear } },
    })
    expect(balanceAfterCancel?.used.toFixed(2)).toBe('0.00')

    // 8. SUPER_ADMIN can also reject Company Admin leave cleanly
    currentSession = { user: { id: caAUserId } }
    const caRejectSubmit = await leavesPOST(
      makeReq('http://localhost/api/leaves', 'POST', {
        leaveTypeId: ltAId,
        startDate: dateCaReject,
        endDate: dateCaReject,
        reason: caRejectReason,
      })
    )
    expect(caRejectSubmit.status).toBe(201)
    const caRejectId = ((await caRejectSubmit.json()) as { data: { id: string } }).data.id

    currentSession = { user: { id: saUserId } }
    const saRejectRes = await leavePATCH(
      makeReq(`http://localhost/api/leaves/${caRejectId}`, 'PATCH', {
        status: LEAVE_STATUS.REJECTED,
        comment: 'Critical board meeting',
      }),
      { params: Promise.resolve({ id: caRejectId }) }
    )
    expect(saRejectRes.status).toBe(200)
    expect(((await saRejectRes.json()) as { data: { status: string } }).data.status).toBe(
      LEAVE_STATUS.REJECTED
    )

    const rejectNotif = await db.notification.findFirst({
      where: { userId: caAUserId, title: 'Leave rejected' },
    })
    expect(rejectNotif).not.toBeNull()

    const rejectAudit = await db.auditLog.findFirst({
      where: { userId: saUserId, action: AUDIT_ACTIONS.LEAVE_REJECT, entityId: caRejectId },
    })
    expect(rejectAudit).not.toBeNull()
  })

  it('preserves shared-company isolation, standard employee workflow, and emergency Owner on-behalf submission', async () => {
    // 1. Shared CA (UserCompanyScope: Comp A only; EmployeeCompanyAssignment: Comp A & Comp B)
    //    can apply for OWN personal leave in Comp B using Comp B leaveType
    currentSession = { user: { id: caSharedUserId } }
    const sharedPersonalRes = await leavesPOST(
      makeReq('http://localhost/api/leaves', 'POST', {
        leaveTypeId: ltBId,
        startDate: dateSharedCompB,
        endDate: dateSharedCompB,
        reason: caSharedCompBReason,
      })
    )
    expect(sharedPersonalRes.status).toBe(201)
    const sharedLeaveId = ((await sharedPersonalRes.json()) as { data: { id: string } }).data.id

    // Cannot submit on-behalf leave for a Comp B employee without Comp B administrative scope
    const deniedOnBehalfRes = await leavesPOST(
      makeReq('http://localhost/api/leaves', 'POST', {
        employeeId: empBEmpId,
        leaveTypeId: ltBId,
        startDate: dateEmpB,
        endDate: dateEmpB,
        reason: 'Cross-company on behalf should fail',
      })
    )
    expect(deniedOnBehalfRes.status).toBe(403)

    // Neither Comp A CA nor Comp B CA can see or approve caShared's Comp B leave
    for (const otherCaId of [caAUserId, caBUserId]) {
      currentSession = { user: { id: otherCaId } }
      const qRes = await leavesGET(makeReq('http://localhost/api/leaves?scope=all&limit=50', 'GET'))
      expect(qRes.status).toBe(200)
      const ids = ((await qRes.json()) as { data: Array<{ id: string }> }).data.map((r) => r.id)
      expect(ids).not.toContain(sharedLeaveId)

      const pRes = await leavePATCH(
        makeReq(`http://localhost/api/leaves/${sharedLeaveId}`, 'PATCH', { status: LEAVE_STATUS.APPROVED }),
        { params: Promise.resolve({ id: sharedLeaveId }) }
      )
      expect(pRes.status).toBe(403)
    }

    // SUPER_ADMIN approves shared CA Comp B leave -> isolated to Comp B only
    currentSession = { user: { id: saUserId } }
    const approveSharedRes = await leavePATCH(
      makeReq(`http://localhost/api/leaves/${sharedLeaveId}`, 'PATCH', { status: LEAVE_STATUS.APPROVED }),
      { params: Promise.resolve({ id: sharedLeaveId }) }
    )
    expect(approveSharedRes.status).toBe(200)

    const sharedBalB = await db.leaveBalance.findUnique({
      where: { employeeId_leaveTypeId_year: { employeeId: caSharedEmpId, leaveTypeId: ltBId, year: leaveYear } },
    })
    const sharedBalA = await db.leaveBalance.findUnique({
      where: { employeeId_leaveTypeId_year: { employeeId: caSharedEmpId, leaveTypeId: ltAId, year: leaveYear } },
    })
    expect(sharedBalB?.used.toFixed(2)).toBe('1.00')
    expect(sharedBalA?.used.toFixed(2)).toBe('0.00')

    const sharedAttendance = await db.attendance.findFirst({
      where: { employeeId: caSharedEmpId, date: new Date(`${dateSharedCompB}T00:00:00.000Z`) },
    })
    expect(sharedAttendance?.companyId).toBe(compBId)

    // 2. Existing Employee workflow & cross-company isolation remain unchanged
    currentSession = { user: { id: empBUserId } }
    const empBCreate = await leavesPOST(
      makeReq('http://localhost/api/leaves', 'POST', {
        leaveTypeId: ltBId,
        startDate: dateEmpB,
        endDate: dateEmpB,
        reason: empBLeaveReason,
      })
    )
    expect(empBCreate.status).toBe(201)
    const empBLeaveId = ((await empBCreate.json()) as { data: { id: string } }).data.id

    // Comp A CA still cannot approve Comp B employee leave (403)
    currentSession = { user: { id: caAUserId } }
    const crossEmpPatch = await leavePATCH(
      makeReq(`http://localhost/api/leaves/${empBLeaveId}`, 'PATCH', { status: LEAVE_STATUS.APPROVED }),
      { params: Promise.resolve({ id: empBLeaveId }) }
    )
    expect(crossEmpPatch.status).toBe(403)

    // Comp A CA CAN approve own Comp A employee's pending leave (created in previous test)
    const pendingEmpA = await db.leaveRequest.findFirst({
      where: { employeeId: empAEmpId, reason: empALeaveReason, status: LEAVE_STATUS.PENDING },
    })
    expect(pendingEmpA).not.toBeNull()
    const caApproveEmpA = await leavePATCH(
      makeReq(`http://localhost/api/leaves/${pendingEmpA!.id}`, 'PATCH', { status: LEAVE_STATUS.APPROVED }),
      { params: Promise.resolve({ id: pendingEmpA!.id }) }
    )
    expect(caApproveEmpA.status).toBe(200)

    // 3. Emergency Owner on-behalf leave submission remains intact while Owner personal leave stays blocked
    currentSession = { user: { id: legacyOwnerUserId } }
    const ownerSelfDenied = await leavesPOST(
      makeReq('http://localhost/api/leaves', 'POST', {
        leaveTypeId: ltAId,
        startDate: dateOwnerEmergency,
        endDate: dateOwnerEmergency,
        reason: 'Owner personal leave must fail',
      })
    )
    expect(ownerSelfDenied.status).toBe(403)

    currentSession = { user: { id: saUserId } }
    const ownerForLegacyDenied = await leavesPOST(
      makeReq('http://localhost/api/leaves', 'POST', {
        employeeId: legacyOwnerEmpId,
        leaveTypeId: ltAId,
        startDate: dateOwnerEmergency,
        endDate: dateOwnerEmergency,
        reason: 'Owner target must fail',
      })
    )
    expect(ownerForLegacyDenied.status).toBe(403)

    const ownerOnBehalfEmpA = await leavesPOST(
      makeReq('http://localhost/api/leaves', 'POST', {
        employeeId: empAEmpId,
        leaveTypeId: ltAId,
        startDate: dateOwnerEmergency,
        endDate: dateOwnerEmergency,
        reason: ownerOnBehalfReason,
      })
    )
    expect(ownerOnBehalfEmpA.status).toBe(201)
    const ownerCreatedLeave = (await ownerOnBehalfEmpA.json()) as { data: { id: string; status: string } }
    expect(ownerCreatedLeave.data.status).toBe(LEAVE_STATUS.PENDING)

    currentSession = { user: { id: caAUserId } }
    const caApproveOnBehalf = await leavePATCH(
      makeReq(`http://localhost/api/leaves/${ownerCreatedLeave.data.id}`, 'PATCH', {
        status: LEAVE_STATUS.APPROVED,
      }),
      { params: Promise.resolve({ id: ownerCreatedLeave.data.id }) }
    )
    expect(caApproveOnBehalf.status).toBe(200)
  })
})
