import crypto from 'node:crypto'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

let currentSessionUserId = ''

vi.mock('next-auth', () => ({
  getServerSession: vi.fn(async () =>
    currentSessionUserId ? { user: { id: currentSessionUserId } } : null
  ),
}))

import { db } from '@/lib/db'
import { COMPANY_MAIL_FOLDER, COMPANY_MAIL_STATUS, ROLES } from '@/lib/constants'
import { isCompanyMailEnabled } from '@/lib/feature-gates'
import { getVisibleNavItems } from '@/lib/nav'
import { checkPageAccess } from '@/lib/page-guard'
import { encryptMailToken } from '@/lib/company-mail/crypto'
import {
  isCompanyMailBackgroundSyncEnabled,
} from '@/lib/company-mail/sync-schedule'
import {
  runDueCompanyMailSyncs,
  startCompanyMailBackgroundSync,
  stopCompanyMailBackgroundSync,
} from '@/lib/company-mail/background-sync'
import { ensureValidZohoAccessToken, syncCompanyMailAccount } from '@/lib/company-mail/sync'
import {
  assertValidProductionStartupEnv,
  validateProductionStartupEnv,
} from '@/lib/security/startup-env'
import { GET as statusGET } from '@/app/api/company-mail/status/route'
import { POST as connectPOST } from '@/app/api/company-mail/connect/route'
import { GET as callbackGET } from '@/app/api/company-mail/callback/route'
import { POST as disconnectPOST } from '@/app/api/company-mail/disconnect/route'
import { POST as syncPOST } from '@/app/api/company-mail/sync/route'
import { POST as sendPOST } from '@/app/api/company-mail/send/route'
import { GET as messagesGET } from '@/app/api/company-mail/messages/route'
import { GET as messageDetailGET } from '@/app/api/company-mail/messages/[id]/route'
import { GET as attachmentGET } from '@/app/api/company-mail/messages/[id]/attachments/[attachmentId]/route'
import CompanyMailPage from '@/app/(app)/company-mail/page'

function validBaseProdEnv(
  overrides: Record<string, string | undefined> = {}
): Record<string, string | undefined> {
  return {
    NODE_ENV: 'production',
    APP_ENV: 'production',
    NEXTAUTH_URL: 'https://hrms.example.com',
    NEXTAUTH_SECRET: crypto.randomBytes(32).toString('hex'),
    MFA_ENCRYPTION_KEY: crypto.randomBytes(32).toString('hex'),
    OFFICE_ALLOWED_CIDRS: '203.0.113.10/32',
    TRUSTED_PROXY_MODE: 'X_REAL_IP',
    EMAIL_ENABLED: 'false',
    ...overrides,
  }
}

describe('OPT-03B.2D Company Mail production feature gate (OPT03-A01f)', () => {
  const runId = crypto.randomBytes(4).toString('hex')
  const testEncKey = crypto.randomBytes(32).toString('hex')
  const originalEnv = { ...process.env }

  let companyId = ''
  let companyCode = ''
  let superAdminId = ''
  let empAUserId = ''
  let empAId = ''
  let empBUserId = ''
  let empBId = ''
  let mailAccountId = ''
  let messageId = ''

  const fetchSpy = vi.fn<typeof fetch>()

  beforeAll(async () => {
    const dbInfo = (await db.$queryRawUnsafe(
      'SELECT current_database() AS db, current_user AS usr'
    )) as Array<{ db: string; usr: string }>
    expect(dbInfo[0].db).toBe('unihr_test')
    expect(dbInfo[0].usr).toBe('unihr_tester')

    process.env.COMPANY_MAIL_ENCRYPTION_KEY = testEncKey
    const company = await db.company.create({
      data: {
        name: `OPT03B2D Synth Co ${runId}`,
        code: `M2D${runId}`.slice(0, 10),
        type: 'NORMAL',
        isActive: true,
      },
      select: { id: true, code: true },
    })
    companyId = company.id
    companyCode = company.code

    const [sa, uA, uB] = await Promise.all([
      db.user.create({
        data: {
          email: `opt03b2d_sa_${runId}@unihr.test`,
          name: 'OPT03B2D Owner',
          passwordHash: 'synth-hash',
          role: ROLES.SUPER_ADMIN,
          isActive: true,
        },
        select: { id: true },
      }),
      db.user.create({
        data: {
          email: `opt03b2d_empa_${runId}@unihr.test`,
          name: 'OPT03B2D Emp A',
          passwordHash: 'synth-hash',
          role: ROLES.EMPLOYEE,
          isActive: true,
        },
        select: { id: true },
      }),
      db.user.create({
        data: {
          email: `opt03b2d_empb_${runId}@unihr.test`,
          name: 'OPT03B2D Emp B',
          passwordHash: 'synth-hash',
          role: ROLES.EMPLOYEE,
          isActive: true,
        },
        select: { id: true },
      }),
    ])
    superAdminId = sa.id
    empAUserId = uA.id
    empBUserId = uB.id

    const [eA, eB] = await Promise.all([
      db.employee.create({
        data: { userId: empAUserId, employeeCode: `M2DA${runId}`, status: 'ACTIVE' },
        select: { id: true },
      }),
      db.employee.create({
        data: { userId: empBUserId, employeeCode: `M2DB${runId}`, status: 'ACTIVE' },
        select: { id: true },
      }),
    ])
    empAId = eA.id
    empBId = eB.id

    await db.employeeCompanyAssignment.createMany({
      data: [
        { employeeId: empAId, companyId, isPrimary: true, isActive: true },
        { employeeId: empBId, companyId, isPrimary: true, isActive: true },
      ],
    })

    const acc = await db.companyMailAccount.create({
      data: {
        companyId,
        employeeId: empAId,
        userId: empAUserId,
        zohoAccountId: `zacc-m2d-${runId}`,
        zohoRegion: 'in',
        mailboxEmail: `empa@${companyCode.toLowerCase()}.example`,
        status: COMPANY_MAIL_STATUS.CONNECTED,
        accessTokenEnc: encryptMailToken(`synth-access-${runId}`),
        refreshTokenEnc: encryptMailToken(`synth-refresh-${runId}`),
        tokenExpiresAt: new Date(Date.now() - 60_000), // expired to verify refresh never triggers when disabled
        scopes: 'ZohoMail.accounts.READ,ZohoMail.folders.READ,ZohoMail.messages.READ,ZohoMail.messages.CREATE',
        disclosureAcceptedAt: new Date(),
        connectedAt: new Date(Date.now() - 60 * 60 * 1000),
        lastSyncedAt: null,
      },
      select: { id: true },
    })
    mailAccountId = acc.id

    const msg = await db.companyMailMessage.create({
      data: {
        mailAccountId,
        companyId,
        employeeId: empAId,
        zohoMessageId: `zmsg-m2d-${runId}`,
        zohoFolderId: '1001',
        folder: COMPANY_MAIL_FOLDER.INBOX,
        fromAddress: 'client@external.example',
        toAddresses: [`empa@${companyCode.toLowerCase()}.example`],
        ccAddresses: [],
        subject: 'Historical Gate Test Message',
        hasAttachments: false,
        isRead: false,
        messageDate: new Date(),
        syncStatus: 'SYNCED',
      },
      select: { id: true },
    })
    messageId = msg.id
  })

  beforeEach(() => {
    fetchSpy.mockReset()
    vi.stubGlobal('fetch', fetchSpy)
    currentSessionUserId = superAdminId
    stopCompanyMailBackgroundSync()
  })

  afterEach(() => {
    stopCompanyMailBackgroundSync()
    vi.unstubAllGlobals()
    process.env = { ...originalEnv }
  })

  afterAll(async () => {
    stopCompanyMailBackgroundSync()
    const userIds = [superAdminId, empAUserId, empBUserId].filter(Boolean)
    if (userIds.length > 0) {
      await db.auditLog.deleteMany({ where: { userId: { in: userIds } } })
    }
    if (companyId) {
      await db.companyMailMessage.deleteMany({ where: { companyId } })
      await db.companyMailOAuthState.deleteMany({ where: { companyId } })
      await db.companyMailAccount.deleteMany({ where: { companyId } })
      await db.employeeCompanyAssignment.deleteMany({ where: { companyId } })
      await db.employee.deleteMany({ where: { id: { in: [empAId, empBId].filter(Boolean) } } })
      await db.user.deleteMany({ where: { id: { in: userIds } } })
      await db.company.deleteMany({ where: { id: companyId } })
    }
  })

  it('defaults ENABLE_COMPANY_MAIL to disabled across missing, false, and invalid values in UI, nav, guard, and scheduler', async () => {
    const disabledValues: Array<string | undefined> = [
      undefined,
      '',
      '   ',
      'false',
      'FALSE',
      '0',
      '1',
      'yes',
      'on',
      'no',
      'enabled',
      'invalid',
      'true1',
    ]

    for (const val of disabledValues) {
      if (val === undefined) delete process.env.ENABLE_COMPANY_MAIL
      else process.env.ENABLE_COMPANY_MAIL = val

      expect(isCompanyMailEnabled(), `value=${String(val)}`).toBe(false)
      expect(isCompanyMailBackgroundSyncEnabled(), `bg value=${String(val)}`).toBe(false)

      for (const role of [ROLES.SUPER_ADMIN, ROLES.COMPANY_ADMIN, ROLES.HR, ROLES.EMPLOYEE, 'STUDENT']) {
        const expectedRedirect = role === 'STUDENT' ? '/login' : '/dashboard'
        expect(checkPageAccess(role, '/company-mail')).toBe(expectedRedirect)
        expect(checkPageAccess(role, '/company-mail/nested')).toBe(expectedRedirect)
        const navItems = getVisibleNavItems(role, { companyMail: false })
        expect(navItems.some((item) => item.href === '/company-mail')).toBe(false)
      }
    }

    // CompanyMailPage Server Component redirects to /dashboard when disabled
    delete process.env.ENABLE_COMPANY_MAIL
    await expect(CompanyMailPage()).rejects.toThrow(/NEXT_REDIRECT/)

    // Nav shows /company-mail only when explicitly enabled for staff roles (never STUDENT)
    for (const role of [ROLES.SUPER_ADMIN, ROLES.COMPANY_ADMIN, ROLES.HR, ROLES.EMPLOYEE]) {
      expect(getVisibleNavItems(role, { companyMail: true }).some((item) => item.href === '/company-mail')).toBe(true)
    }
    expect(getVisibleNavItems('STUDENT', { companyMail: true }).some((item) => item.href === '/company-mail')).toBe(false)
  })

  it('blocks all 9 API routes, token refresh, manual/background sync, and scheduler when disabled with zero side effects', async () => {
    process.env.ENABLE_COMPANY_MAIL = 'false'
    process.env.EMAIL_ENABLED = 'false'
    process.env.COMPANY_MAIL_BACKGROUND_SYNC = 'true'
    process.env.COMPANY_MAIL_ENCRYPTION_KEY = testEncKey
    process.env.COMPANY_MAIL_ALLOWED_DOMAINS = JSON.stringify({
      [companyCode]: [`${companyCode.toLowerCase()}.example`],
    })

    const auditCountBefore = await db.auditLog.count({
      where: { userId: { in: [superAdminId, empAUserId, empBUserId] } },
    })
    const oauthStatesBefore = await db.companyMailOAuthState.count({ where: { companyId } })

    const calls = await Promise.all([
      statusGET(),
      connectPOST(
        new Request('http://localhost:3001/api/company-mail/connect', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ companyId, disclosureAccepted: true }),
        })
      ),
      callbackGET(new Request('http://localhost:3001/api/company-mail/callback?code=x&state=y')),
      disconnectPOST(
        new Request('http://localhost:3001/api/company-mail/disconnect', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ mailAccountId }),
        })
      ),
      syncPOST(
        new Request('http://localhost:3001/api/company-mail/sync', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ mailAccountId }),
        })
      ),
      sendPOST(
        new Request('http://localhost:3001/api/company-mail/send', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            mailAccountId,
            to: ['someone@external.example'],
            subject: 'Blocked Send',
            content: 'Should not send',
          }),
        })
      ),
      messagesGET(new Request('http://localhost:3001/api/company-mail/messages')),
      messageDetailGET(new Request(`http://localhost:3001/api/company-mail/messages/${messageId}`), {
        params: Promise.resolve({ id: messageId }),
      }),
      attachmentGET(
        new Request(`http://localhost:3001/api/company-mail/messages/${messageId}/attachments/att-1`),
        { params: Promise.resolve({ id: messageId, attachmentId: 'att-1' }) }
      ),
    ])

    for (const res of calls) {
      expect(res.status).toBe(404)
    }

    // Direct service calls must also fail closed when disabled
    await expect(ensureValidZohoAccessToken(mailAccountId)).rejects.toMatchObject({ status: 404 })
    await expect(
      syncCompanyMailAccount(mailAccountId, empAUserId, { trigger: 'manual' })
    ).rejects.toMatchObject({ status: 404 })

    // Background scheduler pass is a complete no-op when disabled
    const bgResult = await runDueCompanyMailSyncs({ accountIds: [mailAccountId] })
    expect(bgResult).toEqual({
      due: 0,
      attempted: 0,
      succeeded: 0,
      failed: 0,
      skippedLocked: 0,
    })

    // startCompanyMailBackgroundSync() must not start an interval timer when disabled
    startCompanyMailBackgroundSync()
    const globalState = globalThis as unknown as { __companyMailBackgroundTimer?: unknown }
    expect(globalState.__companyMailBackgroundTimer).toBeUndefined()

    expect(fetchSpy).not.toHaveBeenCalled()
    expect(await db.auditLog.count({ where: { userId: { in: [superAdminId, empAUserId, empBUserId] } } })).toBe(
      auditCountBefore
    )
    expect(await db.companyMailOAuthState.count({ where: { companyId } })).toBe(oauthStatesBefore)

    // Historical message & account stay completely intact
    const preserved = await db.companyMailMessage.findUnique({
      where: { id: messageId },
      select: { isRead: true, subject: true },
    })
    expect(preserved).toEqual({ isRead: false, subject: 'Historical Gate Test Message' })
  })

  it('validates Company Mail config safely in production startup without leaking secrets and prevents orphan OAuth states', async () => {
    // Disabled in production: no Company Mail vars required
    expect(validateProductionStartupEnv(validBaseProdEnv({ ENABLE_COMPANY_MAIL: 'false' })).valid).toBe(true)
    expect(validateProductionStartupEnv(validBaseProdEnv({ ENABLE_COMPANY_MAIL: undefined })).valid).toBe(true)

    // Enabled with valid synthetic config passes
    const validEnabled = validBaseProdEnv({
      ENABLE_COMPANY_MAIL: 'true',
      ZOHO_REGION: 'in',
      ZOHO_CLIENT_ID: '1000.SYNTHCLIENTID123456',
      ZOHO_CLIENT_SECRET: crypto.randomBytes(24).toString('hex'),
      ZOHO_REDIRECT_URI: 'https://hrms.example.com/api/company-mail/callback',
      COMPANY_MAIL_ENCRYPTION_KEY: crypto.randomBytes(32).toString('base64'),
      COMPANY_MAIL_ALLOWED_DOMAINS: JSON.stringify({ LQS: ['lqs.example'] }),
    })
    expect(validateProductionStartupEnv(validEnabled).valid).toBe(true)

    // Enabled with missing config fails closed
    const missingEnabled = validateProductionStartupEnv(validBaseProdEnv({ ENABLE_COMPANY_MAIL: 'true' }))
    expect(missingEnabled.valid).toBe(false)
    const missingKeys = missingEnabled.issues.map((i) => i.key)
    expect(missingKeys).toContain('ZOHO_CLIENT_ID')
    expect(missingKeys).toContain('ZOHO_CLIENT_SECRET')
    expect(missingKeys).toContain('COMPANY_MAIL_ENCRYPTION_KEY')
    expect(missingKeys).toContain('COMPANY_MAIL_ALLOWED_DOMAINS')

    // Secret values never leak into thrown startup errors
    const leakedSecret = 'placeholder-zoho-secret-sentinel-987654'
    const sharedKey = crypto.randomBytes(32).toString('hex')
    const badEnabled = validBaseProdEnv({
      ENABLE_COMPANY_MAIL: 'true',
      ZOHO_REGION: 'mars',
      ZOHO_CLIENT_ID: 'bad id with spaces',
      ZOHO_CLIENT_SECRET: leakedSecret,
      ZOHO_REDIRECT_URI: 'http://hrms.example.com/wrong-path',
      NEXTAUTH_SECRET: sharedKey,
      COMPANY_MAIL_ENCRYPTION_KEY: sharedKey,
      COMPANY_MAIL_ALLOWED_DOMAINS: JSON.stringify({ LQS: ['*.lqs.example'] }),
    })
    try {
      assertValidProductionStartupEnv(badEnabled)
      throw new Error('Expected startup validation failure')
    } catch (err) {
      const msg = err instanceof Error ? err.message : ''
      expect(msg).not.toContain(leakedSecret)
      expect(msg).not.toContain(sharedKey)
      expect(msg).toContain('ZOHO_REGION')
      expect(msg).toContain('ZOHO_CLIENT_ID')
      expect(msg).toContain('ZOHO_CLIENT_SECRET')
      expect(msg).toContain('ZOHO_REDIRECT_URI')
      expect(msg).toContain('COMPANY_MAIL_ENCRYPTION_KEY')
      expect(msg).toContain('COMPANY_MAIL_ALLOWED_DOMAINS')
    }

    // Non-canonical base64 encryption key rejected cleanly by crypto.ts
    process.env.ENABLE_COMPANY_MAIL = 'true'
    process.env.COMPANY_MAIL_ENCRYPTION_KEY = 'A'.repeat(42) + '!='
    expect(() => encryptMailToken('synth-token')).toThrow(/32 bytes/)

    // Incomplete OAuth config on POST /api/company-mail/connect leaves ZERO orphan OAuth state rows
    process.env.ENABLE_COMPANY_MAIL = 'true'
    process.env.COMPANY_MAIL_ENCRYPTION_KEY = testEncKey
    process.env.ZOHO_REGION = 'in'
    delete process.env.ZOHO_CLIENT_ID
    delete process.env.ZOHO_CLIENT_SECRET
    delete process.env.ZOHO_REDIRECT_URI
    currentSessionUserId = empAUserId

    const beforeStates = await db.companyMailOAuthState.count({ where: { companyId } })
    const connectRes = await connectPOST(
      new Request('http://localhost:3001/api/company-mail/connect', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ companyId, disclosureAccepted: true }),
      })
    )
    expect(connectRes.status).toBe(500)
    expect(await db.companyMailOAuthState.count({ where: { companyId } })).toBe(beforeStates)
  })

  it('preserves mocked enabled-mode monitoring, ownership isolation, and unread state semantics', async () => {
    process.env.ENABLE_COMPANY_MAIL = 'true'
    process.env.COMPANY_MAIL_ENCRYPTION_KEY = testEncKey
    process.env.ZOHO_REGION = 'in'
    process.env.ZOHO_CLIENT_ID = 'synth-client-id'
    process.env.ZOHO_CLIENT_SECRET = 'synth-client-secret'
    process.env.ZOHO_REDIRECT_URI = 'http://localhost:3001/api/company-mail/callback'
    process.env.COMPANY_MAIL_ALLOWED_DOMAINS = JSON.stringify({
      [companyCode]: [`${companyCode.toLowerCase()}.example`],
    })

    // Mock Zoho token refresh + live message content (zero external calls)
    fetchSpy.mockImplementation(async (input) => {
      const url = String(input)
      if (url.includes('/oauth/v2/token')) {
        return Response.json({ access_token: `refreshed-${runId}`, expires_in: 3600 })
      }
      if (url.endsWith('/content')) {
        return Response.json({ data: { textContent: 'Mocked live body content' } })
      }
      if (url.endsWith('/attachmentinfo')) {
        return Response.json({ data: { attachments: [] } })
      }
      throw new Error(`Unexpected mocked fetch URL: ${url}`)
    })

    // Other employee cannot read or sync empA's mailbox
    currentSessionUserId = empBUserId
    const empBList = await messagesGET(new Request('http://localhost:3001/api/company-mail/messages'))
    expect(empBList.status).toBe(200)
    expect(((await empBList.json()) as { total: number }).total).toBe(0)
    const empBDetail = await messageDetailGET(
      new Request(`http://localhost:3001/api/company-mail/messages/${messageId}`),
      { params: Promise.resolve({ id: messageId }) }
    )
    expect(empBDetail.status).toBe(403)
    const empBSync = await syncPOST(
      new Request('http://localhost:3001/api/company-mail/sync', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ mailAccountId }),
      })
    )
    expect(empBSync.status).toBe(403)

    // SUPER_ADMIN global read-only monitoring succeeds without clearing owner's unread badge
    currentSessionUserId = superAdminId
    const saDetail = await messageDetailGET(
      new Request(`http://localhost:3001/api/company-mail/messages/${messageId}`),
      { params: Promise.resolve({ id: messageId }) }
    )
    expect(saDetail.status).toBe(200)
    const saDetailJson = (await saDetail.json()) as {
      data: { message: { isRead: boolean }; liveBodyAvailable: boolean }
    }
    expect(saDetailJson.data.liveBodyAvailable).toBe(true)
    expect(saDetailJson.data.message.isRead).toBe(false)

    // Domain policy revocation blocks token refresh without deleting historical message
    process.env.COMPANY_MAIL_ALLOWED_DOMAINS = JSON.stringify({ [companyCode]: ['other.example'] })
    await expect(ensureValidZohoAccessToken(mailAccountId)).rejects.toMatchObject({ status: 403 })
    expect(await db.companyMailMessage.count({ where: { id: messageId } })).toBe(1)
  })
})
