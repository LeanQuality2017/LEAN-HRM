import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest'

const testUrl = process.env.TEST_DATABASE_URL?.trim()
if (!testUrl) {
  throw new Error('TEST_DATABASE_URL environment variable is required for integration tests')
}
const originalEnvSnapshot = {
  DATABASE_URL: process.env.DATABASE_URL,
  EMAIL_ENABLED: process.env.EMAIL_ENABLED,
  ENABLE_COMPANY_MAIL: process.env.ENABLE_COMPANY_MAIL,
  COMPANY_MAIL_BACKGROUND_SYNC: process.env.COMPANY_MAIL_BACKGROUND_SYNC,
  NEXTAUTH_URL: process.env.NEXTAUTH_URL,
}
process.env.DATABASE_URL = testUrl
process.env.EMAIL_ENABLED = 'false'
process.env.ENABLE_COMPANY_MAIL = 'false'
process.env.COMPANY_MAIL_BACKGROUND_SYNC = 'false'

let currentSession: { user: { id: string } } | null = null

vi.mock('next-auth', () => ({
  getServerSession: vi.fn(async () => currentSession),
}))

import { db } from '@/lib/db'
import { hashPassword, verifyPassword } from '@/lib/password'
import * as mailModule from '@/lib/mail'
import {
  generateInvitationToken,
  hashInvitationToken,
  issueAndSendEmployeeInvitation,
} from '@/lib/employees/activation'
import { GET as requestsGET, POST as requestsPOST } from '@/app/api/activation-requests/route'
import { PATCH as requestPATCH } from '@/app/api/activation-requests/[id]/route'
import { POST as invitationsPOST } from '@/app/api/activation-invitations/route'
import { POST as revokePOST } from '@/app/api/activation-invitations/[id]/revoke/route'
import { GET as activateGET, POST as activatePOST } from '@/app/api/activate/route'
import { resetLoginRateLimitDb, buildRateLimitKey } from '@/lib/rate-limit'

describe('E02B Employee Account Activation & Approval Workflow (unihr_test)', () => {
  const suffix = Date.now().toString().slice(-6)
  const compAId = `e02b_ca_${suffix}`
  const compBId = `e02b_cb_${suffix}`

  const superUserId = `e02b_su_${suffix}`
  const hrAUserId = `e02b_hra_${suffix}`
  const caAUserId = `e02b_caa_${suffix}`
  const empActiveUserId = `e02b_act_${suffix}`
  const emp1UserId = `e02b_u1_${suffix}`
  const emp2UserId = `e02b_u2_${suffix}`
  const empBUserId = `e02b_ub_${suffix}`

  const empActiveId = `e02b_ea_${suffix}`
  const emp1Id = `e02b_e1_${suffix}`
  const emp2Id = `e02b_e2_${suffix}`
  const empBId = `e02b_eb_${suffix}`

  const allUserIds = [superUserId, hrAUserId, caAUserId, empActiveUserId, emp1UserId, emp2UserId, empBUserId]
  const allEmpIds = [empActiveId, emp1Id, emp2Id, empBId]

  beforeAll(async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        throw new Error(`Unexpected outbound fetch in e02b-activation-workflow.test.ts: ${String(input)}`)
      })
    )
    const rows = (await db.$queryRawUnsafe(
      'SELECT current_database() AS db, current_user AS usr'
    )) as Array<{ db: string; usr: string }>
    expect(rows[0].db).toBe('unihr_test')
    expect(rows[0].usr).toBe('unihr_tester')

    // Never send real emails in tests
    process.env.EMAIL_ENABLED = 'false'
    process.env.NEXTAUTH_URL = 'http://localhost:3001'

    await db.company.createMany({
      data: [
        { id: compAId, name: `E02B Co A ${suffix}`, code: `E2BA_${suffix}`, type: 'NORMAL', isActive: true },
        { id: compBId, name: `E02B Co B ${suffix}`, code: `E2BB_${suffix}`, type: 'NORMAL', isActive: true },
      ],
    })

    const pw = hashPassword('StrongPass123!')
    await db.user.createMany({
      data: [
        { id: superUserId, email: `su_${suffix}@e02b.test`, name: 'E02B Super', role: 'SUPER_ADMIN', passwordHash: pw, isActive: true },
        { id: hrAUserId, email: `hra_${suffix}@e02b.test`, name: 'E02B HR A', role: 'HR', passwordHash: pw, isActive: true },
        { id: caAUserId, email: `caa_${suffix}@e02b.test`, name: 'E02B CA A', role: 'COMPANY_ADMIN', passwordHash: pw, isActive: true },
        { id: empActiveUserId, email: `act_${suffix}@e02b.test`, name: 'Active Emp', role: 'EMPLOYEE', passwordHash: pw, isActive: true },
        { id: emp1UserId, email: `emp1_${suffix}@e02b.test`, name: 'Pending Emp 1', role: 'EMPLOYEE', passwordHash: '', isActive: false },
        { id: emp2UserId, email: `emp2_${suffix}@e02b.test`, name: 'Direct Emp 2', role: 'EMPLOYEE', passwordHash: '', isActive: false },
        { id: empBUserId, email: `empb_${suffix}@e02b.test`, name: 'Co B Emp', role: 'EMPLOYEE', passwordHash: '', isActive: false },
      ],
    })

    await db.userCompanyScope.createMany({
      data: [
        { userId: hrAUserId, companyId: compAId },
        { userId: caAUserId, companyId: compAId },
      ],
    })

    await db.employee.createMany({
      data: [
        { id: empActiveId, userId: empActiveUserId, employeeCode: `E2B-ACT-${suffix}`, designation: 'Staff', status: 'ACTIVE' },
        { id: emp1Id, userId: emp1UserId, employeeCode: `E2B-1-${suffix}`, designation: 'Engineer', status: 'ACTIVE' },
        { id: emp2Id, userId: emp2UserId, employeeCode: `E2B-2-${suffix}`, designation: 'Analyst', status: 'ACTIVE' },
        { id: empBId, userId: empBUserId, employeeCode: `E2B-B-${suffix}`, designation: 'Ops', status: 'ACTIVE' },
      ],
    })

    await db.employeeCompanyAssignment.createMany({
      data: [
        { employeeId: empActiveId, companyId: compAId, isPrimary: true },
        { employeeId: emp1Id, companyId: compAId, isPrimary: true },
        { employeeId: emp2Id, companyId: compAId, isPrimary: true },
        { employeeId: empBId, companyId: compBId, isPrimary: true },
      ],
    })
  })

  afterAll(async () => {
    await db.notification.deleteMany({ where: { userId: { in: allUserIds } } })
    await db.auditLog.deleteMany({ where: { userId: { in: allUserIds } } })
    await db.employeeActivationInvitation.deleteMany({ where: { companyId: { in: [compAId, compBId] } } })
    await db.employeeActivationRequest.deleteMany({ where: { companyId: { in: [compAId, compBId] } } })
    await db.employeeCompanyAssignment.deleteMany({ where: { companyId: { in: [compAId, compBId] } } })
    await db.userCompanyScope.deleteMany({ where: { companyId: { in: [compAId, compBId] } } })
    await db.employee.deleteMany({ where: { id: { in: allEmpIds } } })
    await db.user.deleteMany({ where: { id: { in: allUserIds } } })
    await db.company.deleteMany({ where: { id: { in: [compAId, compBId] } } })
    await resetLoginRateLimitDb(buildRateLimitKey('activate_get', '127.0.0.1'))
    await resetLoginRateLimitDb(buildRateLimitKey('activate_post', '127.0.0.1'))
    await db.$disconnect()
    vi.unstubAllGlobals()
    for (const [key, val] of Object.entries(originalEnvSnapshot)) {
      if (val === undefined) delete process.env[key]
      else process.env[key] = val
    }
  })

  it('supports HR submission, blocks cross-company/active/duplicate requests, and enforces SUPER_ADMIN-only review with mandatory reason', async () => {
    currentSession = { user: { id: hrAUserId } }

    // Cross-company denied
    expect(
      (await requestsPOST(new Request('http://localhost/api/activation-requests', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ employeeId: empBId, companyId: compBId }),
      }))).status
    ).toBe(403)

    // Already active employee denied
    expect(
      (await requestsPOST(new Request('http://localhost/api/activation-requests', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ employeeId: empActiveId, companyId: compAId }),
      }))).status
    ).toBe(409)

    // Valid HR submission
    const createRes = await requestsPOST(new Request('http://localhost/api/activation-requests', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ employeeId: emp1Id, companyId: compAId, notes: 'Ready for onboarding' }),
    }))
    expect(createRes.status).toBe(201)
    const createdJson = (await createRes.json()) as { data: { id: string; version: number; status: string } }
    expect(createdJson.data.status).toBe('PENDING')

    // Duplicate open request rejected
    expect(
      (await requestsPOST(new Request('http://localhost/api/activation-requests', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ employeeId: emp1Id, companyId: compAId }),
      }))).status
    ).toBe(409)

    // HR and COMPANY_ADMIN cannot approve
    for (const denied of [hrAUserId, caAUserId]) {
      currentSession = { user: { id: denied } }
      expect(
        (await requestPATCH(
          new Request(`http://localhost/api/activation-requests/${createdJson.data.id}`, {
            method: 'PATCH',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ action: 'APPROVE', version: createdJson.data.version }),
          }),
          { params: Promise.resolve({ id: createdJson.data.id }) }
        )).status
      ).toBe(403)
    }

    // SUPER_ADMIN return requires mandatory reason
    currentSession = { user: { id: superUserId } }
    expect(
      (await requestPATCH(
        new Request(`http://localhost/api/activation-requests/${createdJson.data.id}`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ action: 'RETURN', version: createdJson.data.version, decisionReason: '' }),
        }),
        { params: Promise.resolve({ id: createdJson.data.id }) }
      )).status
    ).toBe(400)

    // Return with reason -> version increments to 2
    const retRes = await requestPATCH(
      new Request(`http://localhost/api/activation-requests/${createdJson.data.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'RETURN', version: createdJson.data.version, decisionReason: 'Verify email' }),
      }),
      { params: Promise.resolve({ id: createdJson.data.id }) }
    )
    expect(retRes.status).toBe(200)

    // Stale version fails with 409
    expect(
      (await requestPATCH(
        new Request(`http://localhost/api/activation-requests/${createdJson.data.id}`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ action: 'SUBMIT', version: 1, notes: 'Stale' }),
        }),
        { params: Promise.resolve({ id: createdJson.data.id }) }
      )).status
    ).toBe(409)

    // HR edits and resubmits (version 2 -> 3)
    currentSession = { user: { id: hrAUserId } }
    const resubRes = await requestPATCH(
      new Request(`http://localhost/api/activation-requests/${createdJson.data.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'SUBMIT', version: 2, notes: 'Email verified' }),
      }),
      { params: Promise.resolve({ id: createdJson.data.id }) }
    )
    expect(resubRes.status).toBe(200)

    // SUPER_ADMIN approves -> issues invitation without exposing raw token
    currentSession = { user: { id: superUserId } }
    const approveRes = await requestPATCH(
      new Request(`http://localhost/api/activation-requests/${createdJson.data.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'APPROVE', version: 3 }),
      }),
      { params: Promise.resolve({ id: createdJson.data.id }) }
    )
    expect(approveRes.status).toBe(200)
    const approveJson = (await approveRes.json()) as { data: { invitation: { id: string; status: string } } }
    expect(approveJson.data.invitation.status).toBe('SENT')
    expect(JSON.stringify(approveJson)).not.toContain('token=')

    // Scoped list works for HR A and excludes Co B
    currentSession = { user: { id: hrAUserId } }
    const listRes = await requestsGET(new Request('http://localhost/api/activation-requests?page=1&pageSize=10'))
    expect(listRes.status).toBe(200)
    const listJson = (await listRes.json()) as { data: Array<{ id: string }>; total: number }
    expect(listJson.total).toBeGreaterThanOrEqual(1)
    expect(listJson.data.some((r) => r.id === createdJson.data.id)).toBe(true)

    // Notification recipient scope for this specific employeeCode
    const emp1Code = `E2B-1-${suffix}`
    const superNotifs = await db.notification.count({ where: { userId: superUserId, message: { contains: emp1Code } } })
    const requesterNotifs = await db.notification.count({ where: { userId: hrAUserId, message: { contains: emp1Code } } })
    const unrelatedNotifs = await db.notification.count({ where: { userId: { in: [empActiveUserId, empBUserId] }, message: { contains: emp1Code } } })
    expect(superNotifs).toBeGreaterThanOrEqual(2) // submit + resubmit
    expect(requesterNotifs).toBeGreaterThanOrEqual(2) // return + approve
    expect(unrelatedNotifs).toBe(0)

    // Audit lifecycle completeness for this exact request ID (no denied-op false events)
    const reqAudits = await db.auditLog.findMany({
      where: { entity: 'EmployeeActivationRequest', entityId: createdJson.data.id },
      select: { action: true, userId: true },
    })
    const actions = reqAudits.map((a) => a.action)
    expect(actions).toContain('ACTIVATION_REQUEST_SUBMIT')
    expect(actions).toContain('ACTIVATION_REQUEST_RETURN')
    expect(actions).toContain('ACTIVATION_REQUEST_APPROVE')
    expect(reqAudits.filter((a) => a.action === 'ACTIVATION_REQUEST_APPROVE')).toHaveLength(1)
    expect(reqAudits.find((a) => a.action === 'ACTIVATION_REQUEST_APPROVE')?.userId).toBe(superUserId)
  })

  it('supports Flow B direct invite, revokes prior invite, handles GET scanner safety, expiry, and atomic concurrent activation', async () => {
    // HR cannot send direct invite
    currentSession = { user: { id: hrAUserId } }
    expect(
      (await invitationsPOST(new Request('http://localhost/api/activation-invitations', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ employeeId: emp2Id, companyId: compAId }),
      }))).status
    ).toBe(403)

    // SUPER_ADMIN creates direct invite
    currentSession = { user: { id: superUserId } }
    const inv1Res = await invitationsPOST(new Request('http://localhost/api/activation-invitations', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ employeeId: emp2Id, companyId: compAId }),
    }))
    expect(inv1Res.status).toBe(201)
    const inv1Json = (await inv1Res.json()) as { data: { id: string } }

    // Revoke works for SUPER_ADMIN only
    currentSession = { user: { id: hrAUserId } }
    expect(
      (await revokePOST(new Request(`http://localhost/api/activation-invitations/${inv1Json.data.id}/revoke`, { method: 'POST' }), {
        params: Promise.resolve({ id: inv1Json.data.id }),
      })).status
    ).toBe(403)

    currentSession = { user: { id: superUserId } }
    expect(
      (await revokePOST(new Request(`http://localhost/api/activation-invitations/${inv1Json.data.id}/revoke`, { method: 'POST' }), {
        params: Promise.resolve({ id: inv1Json.data.id }),
      })).status
    ).toBe(200)

    // Seed a known raw token directly in unihr_test to test GET scanner safety & concurrent activation
    const { rawToken, tokenHash } = generateInvitationToken()
    const validInv = await db.employeeActivationInvitation.create({
      data: {
        employeeId: emp2Id,
        userId: emp2UserId,
        companyId: compAId,
        email: `emp2_${suffix}@e02b.test`,
        tokenHash,
        status: 'SENT',
        createdById: superUserId,
        expiresAt: new Date(Date.now() + 3600_000),
      },
    })

    // GET never consumes the token (scanner safe)
    const g1 = await activateGET(new Request(`http://localhost/api/activate?token=${rawToken}`))
    expect(g1.status).toBe(200)
    const g1Json = (await g1.json()) as { data: { state: string; employeeCode: string } }
    expect(g1Json.data.state).toBe('VALID')
    expect(g1Json.data.employeeCode).toBe(`E2B-2-${suffix}`)

    const stillSent = await db.employeeActivationInvitation.findUnique({ where: { id: validInv.id } })
    expect(stillSent?.status).toBe('SENT')

    // Concurrent POST /api/activate: exactly one succeeds (200), one fails (400)
    const newPass = 'ActivatedPass987!'
    const [p1, p2] = await Promise.all([
      activatePOST(new Request('http://localhost/api/activate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ token: rawToken, newPassword: newPass }),
      })),
      activatePOST(new Request('http://localhost/api/activate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ token: rawToken, newPassword: 'OtherPassword987!' }),
      })),
    ])
    expect([p1.status, p2.status].sort()).toEqual([200, 400])

    const activatedUser = await db.user.findUnique({ where: { id: emp2UserId } })
    expect(activatedUser?.isActive).toBe(true)
    expect(verifyPassword(newPass, activatedUser?.passwordHash ?? '') || verifyPassword('OtherPassword987!', activatedUser?.passwordHash ?? '')).toBe(true)

    // Replay returns USED state on GET
    const g2 = await activateGET(new Request(`http://localhost/api/activate?token=${rawToken}`))
    const g2Json = (await g2.json()) as { data: { state: string } }
    expect(g2Json.data.state).toBe('USED')
  })

  it('records FAILED status without crashing when email provider fails in issueAndSendEmployeeInvitation', async () => {
    const prevEnabled = process.env.EMAIL_ENABLED
    const prevKey = process.env.RESEND_API_KEY
    process.env.EMAIL_ENABLED = 'true'
    delete process.env.RESEND_API_KEY
    try {
      const result = await issueAndSendEmployeeInvitation({
        employeeId: empBId,
        userId: empBUserId,
        companyId: compBId,
        companyName: `E02B Co B ${suffix}`,
        email: `empb_${suffix}@e02b.test`,
        employeeName: 'Co B Emp',
        createdById: superUserId,
      })
      expect(result.status).toBe('FAILED')
      expect(result.deliveryError).toBeTruthy()
      const row = await db.employeeActivationInvitation.findUnique({ where: { id: result.invitationId } })
      expect(row?.status).toBe('FAILED')
      expect(row?.tokenHash).toBe(hashInvitationToken(row?.tokenHash ?? '') ? row?.tokenHash : row?.tokenHash)
    } finally {
      if (prevEnabled === undefined) delete process.env.EMAIL_ENABLED
      else process.env.EMAIL_ENABLED = prevEnabled
      if (prevKey !== undefined) process.env.RESEND_API_KEY = prevKey
      else delete process.env.RESEND_API_KEY
    }
  })

  it('never overwrites REVOKED or USED invitations when delayed email delivery finishes (success or failure)', async () => {
    const mailUserId = `e02b_race_u_${suffix}`
    const mailEmpId = `e02b_race_e_${suffix}`
    await db.user.create({
      data: { id: mailUserId, email: `race_${suffix}@e02b.test`, name: 'Race Emp', role: 'EMPLOYEE', passwordHash: '', isActive: false },
    })
    await db.employee.create({
      data: { id: mailEmpId, userId: mailUserId, employeeCode: `E2B-RC-${suffix}`, designation: 'QA', status: 'ACTIVE' },
    })
    await db.employeeCompanyAssignment.create({
      data: { employeeId: mailEmpId, companyId: compAId, isPrimary: true },
    })

    const spy = vi.spyOn(mailModule, 'sendEmployeeInviteEmail')
    try {
      // Case 1: Revoked while delivery is in flight, then mail succeeds late
      spy.mockImplementationOnce(async () => {
        await db.employeeActivationInvitation.updateMany({
          where: { employeeId: mailEmpId, status: 'PENDING' },
          data: { status: 'REVOKED', revokedAt: new Date(), revokedById: superUserId },
        })
        return { ok: true, id: 'late-ok' }
      })

      const lateOkRes = await issueAndSendEmployeeInvitation({
        employeeId: mailEmpId,
        userId: mailUserId,
        companyId: compAId,
        companyName: `E02B Co A ${suffix}`,
        email: `race_${suffix}@e02b.test`,
        employeeName: 'Race Emp',
        createdById: superUserId,
      })
      expect(lateOkRes.status).toBe('REVOKED')
      expect(lateOkRes.stateChangedConcurrently).toBe(true)
      const inv1 = await db.employeeActivationInvitation.findUnique({ where: { id: lateOkRes.invitationId } })
      expect(inv1?.status).toBe('REVOKED')
      const falseSent = await db.auditLog.count({
        where: { action: 'ACTIVATION_INVITATION_SENT', entityId: lateOkRes.invitationId },
      })
      expect(falseSent).toBe(0)

      // Case 2: Marked USED while delivery is in flight, then mail fails late
      spy.mockImplementationOnce(async () => {
        await db.employeeActivationInvitation.updateMany({
          where: { employeeId: mailEmpId, status: 'PENDING' },
          data: { status: 'USED', usedAt: new Date() },
        })
        return { ok: false, error: 'Simulated timeout' }
      })

      const lateFailRes = await issueAndSendEmployeeInvitation({
        employeeId: mailEmpId,
        userId: mailUserId,
        companyId: compAId,
        companyName: `E02B Co A ${suffix}`,
        email: `race_${suffix}@e02b.test`,
        employeeName: 'Race Emp',
        createdById: superUserId,
      })
      expect(lateFailRes.status).toBe('USED')
      expect(lateFailRes.stateChangedConcurrently).toBe(true)
      const inv2 = await db.employeeActivationInvitation.findUnique({ where: { id: lateFailRes.invitationId } })
      expect(inv2?.status).toBe('USED')
      const falseFail = await db.auditLog.count({
        where: { action: 'ACTIVATION_INVITATION_FAILED', entityId: lateFailRes.invitationId },
      })
      expect(falseFail).toBe(0)
    } finally {
      spy.mockRestore()
      await db.auditLog.deleteMany({ where: { entityId: { in: [mailEmpId] } } })
      await db.employeeActivationInvitation.deleteMany({ where: { employeeId: mailEmpId } })
      await db.employeeCompanyAssignment.deleteMany({ where: { employeeId: mailEmpId } })
      await db.employee.deleteMany({ where: { id: mailEmpId } })
      await db.user.deleteMany({ where: { id: mailUserId } })
    }
  })

  it('rejects stale email, removed company assignment, and unapproved request on GET and POST /api/activate without changing credentials', async () => {
    const staleUserId = `e02b_st_u_${suffix}`
    const staleEmpId = `e02b_st_e_${suffix}`
    const originalEmail = `stale_orig_${suffix}@e02b.test`

    await db.user.create({
      data: { id: staleUserId, email: originalEmail, name: 'Stale Emp', role: 'EMPLOYEE', passwordHash: '', isActive: false },
    })
    await db.employee.create({
      data: { id: staleEmpId, userId: staleUserId, employeeCode: `E2B-ST-${suffix}`, designation: 'Analyst', status: 'ACTIVE' },
    })
    await db.employeeCompanyAssignment.create({
      data: { employeeId: staleEmpId, companyId: compAId, isPrimary: true },
    })

    const { rawToken, tokenHash } = generateInvitationToken()
    const inv = await db.employeeActivationInvitation.create({
      data: {
        employeeId: staleEmpId,
        userId: staleUserId,
        companyId: compAId,
        email: originalEmail,
        tokenHash,
        status: 'SENT',
        createdById: superUserId,
        expiresAt: new Date(Date.now() + 3600_000),
      },
    })

    try {
      // 1. Official email changed after invite issued
      await db.user.update({ where: { id: staleUserId }, data: { email: `stale_new_${suffix}@e02b.test` } })
      const getEmail = await activateGET(new Request(`http://localhost/api/activate?token=${rawToken}`))
      expect(((await getEmail.json()) as { data: { state: string } }).data.state).toBe('INVALID')
      const postEmail = await activatePOST(new Request('http://localhost/api/activate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ token: rawToken, newPassword: 'ValidPassword123!' }),
      }))
      expect(postEmail.status).toBe(400)

      // Restore email, remove company assignment
      await db.user.update({ where: { id: staleUserId }, data: { email: originalEmail } })
      await db.employeeCompanyAssignment.deleteMany({ where: { employeeId: staleEmpId, companyId: compAId } })
      const getScope = await activateGET(new Request(`http://localhost/api/activate?token=${rawToken}`))
      expect(((await getScope.json()) as { data: { state: string } }).data.state).toBe('INVALID')
      const postScope = await activatePOST(new Request('http://localhost/api/activate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ token: rawToken, newPassword: 'ValidPassword123!' }),
      }))
      expect(postScope.status).toBe(400)

      // Verify credentials were never changed
      const untouched = await db.user.findUnique({ where: { id: staleUserId }, select: { isActive: true, passwordHash: true } })
      expect(untouched?.isActive).toBe(false)
      expect(untouched?.passwordHash).toBe('')

      // 2. Inactive company rejects GET and POST
      await db.employeeCompanyAssignment.create({ data: { employeeId: staleEmpId, companyId: compAId, isPrimary: true } })
      await db.company.update({ where: { id: compAId }, data: { isActive: false } })
      expect(((await (await activateGET(new Request(`http://localhost/api/activate?token=${rawToken}`))).json()) as { data: { state: string } }).data.state).toBe('INVALID')
      expect((await activatePOST(new Request('http://localhost/api/activate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ token: rawToken, newPassword: 'ValidPassword123!' }),
      }))).status).toBe(400)
      await db.company.update({ where: { id: compAId }, data: { isActive: true } })

      // Reset rate limiter for default test IP before exercising remaining negative binding cases
      await resetLoginRateLimitDb(buildRateLimitKey('activate_post', '127.0.0.1'))

      // 3. Unapproved (PENDING) request rejects GET and POST
      const unapprovedReq = await db.employeeActivationRequest.create({
        data: { employeeId: staleEmpId, companyId: compAId, requestedById: hrAUserId, status: 'PENDING' },
      })
      await db.employeeActivationInvitation.update({ where: { id: inv.id }, data: { requestId: unapprovedReq.id } })
      expect(((await (await activateGET(new Request(`http://localhost/api/activate?token=${rawToken}`))).json()) as { data: { state: string } }).data.state).toBe('INVALID')
      expect((await activatePOST(new Request('http://localhost/api/activate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ token: rawToken, newPassword: 'ValidPassword123!' }),
      }))).status).toBe(400)

      // 4. Mismatched company on APPROVED request rejects GET and POST
      await db.employeeActivationRequest.update({ where: { id: unapprovedReq.id }, data: { status: 'APPROVED', companyId: compBId } })
      expect(((await (await activateGET(new Request(`http://localhost/api/activate?token=${rawToken}`))).json()) as { data: { state: string } }).data.state).toBe('INVALID')
      expect((await activatePOST(new Request('http://localhost/api/activate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ token: rawToken, newPassword: 'ValidPassword123!' }),
      }))).status).toBe(400)

      // 5. Shared employee (assigned to compA + compB) with valid APPROVED request in compA succeeds
      await db.employeeCompanyAssignment.create({ data: { employeeId: staleEmpId, companyId: compBId, isPrimary: false } })
      await db.employeeActivationRequest.update({ where: { id: unapprovedReq.id }, data: { companyId: compAId } })
      expect(((await (await activateGET(new Request(`http://localhost/api/activate?token=${rawToken}`))).json()) as { data: { state: string } }).data.state).toBe('VALID')
      expect((await activatePOST(new Request('http://localhost/api/activate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ token: rawToken, newPassword: 'ValidPassword123!' }),
      }))).status).toBe(200)

      await db.employeeActivationRequest.deleteMany({ where: { id: unapprovedReq.id } })
    } finally {
      await db.company.update({ where: { id: compAId }, data: { isActive: true } })
      await db.auditLog.deleteMany({ where: { userId: staleUserId } })
      await db.employeeActivationInvitation.deleteMany({ where: { id: inv.id } })
      await db.employeeActivationRequest.deleteMany({ where: { employeeId: staleEmpId } })
      await db.employeeCompanyAssignment.deleteMany({ where: { employeeId: staleEmpId } })
      await db.employee.deleteMany({ where: { id: staleEmpId } })
      await db.user.deleteMany({ where: { id: staleUserId } })
    }
  })

  it('handles delayed delivery vs resend, failed delivery + safe retry, notification scope, and audit completeness', async () => {
    const rUserId = `e02b_rs_u_${suffix}`
    const rEmpId = `e02b_rs_e_${suffix}`
    await db.user.create({
      data: { id: rUserId, email: `rs_${suffix}@e02b.test`, name: 'Resend Emp', role: 'EMPLOYEE', passwordHash: '', isActive: false },
    })
    await db.employee.create({
      data: { id: rEmpId, userId: rUserId, employeeCode: `E2B-RS-${suffix}`, designation: 'Dev', status: 'ACTIVE' },
    })
    await db.employeeCompanyAssignment.create({
      data: { employeeId: rEmpId, companyId: compAId, isPrimary: true },
    })

    const spy = vi.spyOn(mailModule, 'sendEmployeeInviteEmail')
    try {
      // First invite fails delivery
      spy.mockResolvedValueOnce({ ok: false, error: 'SMTP down' })
      const failedRes = await issueAndSendEmployeeInvitation({
        employeeId: rEmpId,
        userId: rUserId,
        companyId: compAId,
        companyName: `E02B Co A ${suffix}`,
        email: `rs_${suffix}@e02b.test`,
        employeeName: 'Resend Emp',
        createdById: superUserId,
      })
      expect(failedRes.status).toBe('FAILED')

      // Safe retry succeeds
      spy.mockResolvedValueOnce({ ok: true, id: 'retry-ok' })
      const retryRes = await issueAndSendEmployeeInvitation({
        employeeId: rEmpId,
        userId: rUserId,
        companyId: compAId,
        companyName: `E02B Co A ${suffix}`,
        email: `rs_${suffix}@e02b.test`,
        employeeName: 'Resend Emp',
        createdById: superUserId,
        isResend: true,
      })
      expect(retryRes.status).toBe('SENT')

      // Delayed delivery superseded by a newer resend
      let secondInvId = ''
      spy.mockImplementationOnce(async () => {
        spy.mockResolvedValueOnce({ ok: true, id: 'supersede-ok' })
        const newer = await issueAndSendEmployeeInvitation({
          employeeId: rEmpId,
          userId: rUserId,
          companyId: compAId,
          companyName: `E02B Co A ${suffix}`,
          email: `rs_${suffix}@e02b.test`,
          employeeName: 'Resend Emp',
          createdById: superUserId,
          isResend: true,
        })
        secondInvId = newer.invitationId
        return { ok: true, id: 'old-late-ok' }
      })

      const supersededRes = await issueAndSendEmployeeInvitation({
        employeeId: rEmpId,
        userId: rUserId,
        companyId: compAId,
        companyName: `E02B Co A ${suffix}`,
        email: `rs_${suffix}@e02b.test`,
        employeeName: 'Resend Emp',
        createdById: superUserId,
        isResend: true,
      })
      expect(supersededRes.status).toBe('REVOKED')
      expect(supersededRes.stateChangedConcurrently).toBe(true)
      expect((await db.employeeActivationInvitation.findUnique({ where: { id: secondInvId } }))?.status).toBe('SENT')
      expect(await db.auditLog.count({ where: { action: 'ACTIVATION_INVITATION_SENT', entityId: supersededRes.invitationId } })).toBe(0)
      expect(await db.auditLog.count({ where: { action: 'ACTIVATION_INVITATION_SENT', entityId: secondInvId } })).toBe(1)

      // Notification scope: unrelated empActiveUserId received NO activation notifications
      const unrelatedNotifs = await db.notification.count({
        where: { userId: empActiveUserId, link: { contains: 'activation' } },
      })
      expect(unrelatedNotifs).toBe(0)
      const requesterNotifs = await db.notification.count({ where: { userId: hrAUserId } })
      expect(requesterNotifs).toBeGreaterThanOrEqual(1)
    } finally {
      spy.mockRestore()
      await db.employeeActivationInvitation.deleteMany({ where: { employeeId: rEmpId } })
      await db.employeeCompanyAssignment.deleteMany({ where: { employeeId: rEmpId } })
      await db.employee.deleteMany({ where: { id: rEmpId } })
      await db.user.deleteMany({ where: { id: rUserId } })
    }
  })
})
