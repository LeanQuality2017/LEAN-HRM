import crypto from 'node:crypto'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

let currentSessionUserId = ''

vi.mock('next-auth', () => ({
  getServerSession: vi.fn(async () =>
    currentSessionUserId ? { user: { id: currentSessionUserId } } : null
  ),
}))

import { db } from '@/lib/db'
import { ROLES } from '@/lib/constants'
import { isCompanyMailEnabled } from '@/lib/feature-gates'
import { checkPageAccess } from '@/lib/page-guard'
import { decryptMailToken, encryptMailToken, hashOAuthState } from '@/lib/company-mail/crypto'
import {
  ZOHO_MAIL_SCOPES,
  buildZohoAuthUrl,
  getZohoRegion,
  parseEmailAddressList,
} from '@/lib/company-mail/zoho'
import { syncCompanyMailAccount } from '@/lib/company-mail/sync'
import { GET as statusGET } from '@/app/api/company-mail/status/route'
import { POST as connectPOST } from '@/app/api/company-mail/connect/route'
import { GET as callbackGET } from '@/app/api/company-mail/callback/route'
import { POST as disconnectPOST } from '@/app/api/company-mail/disconnect/route'
import { POST as syncPOST } from '@/app/api/company-mail/sync/route'
import { GET as messagesGET } from '@/app/api/company-mail/messages/route'
import { GET as messageDetailGET } from '@/app/api/company-mail/messages/[id]/route'
import { GET as attachmentGET } from '@/app/api/company-mail/messages/[id]/attachments/[attachmentId]/route'
import { POST as sendPOST } from '@/app/api/company-mail/send/route'

describe('Company Mail (Zoho OAuth, Metadata-Only, RBAC & Isolation)', () => {
  const runId = crypto.randomBytes(4).toString('hex')
  const testEncryptionKey = crypto.randomBytes(32).toString('hex')

  let companyAId = ''
  let companyBId = ''
  let superAdminUserId = ''
  let hrUserId = ''
  let hrEmployeeId = ''
  let emp1UserId = ''
  let emp1Id = ''
  let emp2UserId = ''
  let emp2Id = ''
  let studentUserId = ''

  const originalEnv = { ...process.env }
  const unexpectedFetchCalls: string[] = []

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

  const failClosedFetch = async (input: RequestInfo | URL): Promise<Response> => {
    const target = sanitizeFetchTarget(input)
    unexpectedFetchCalls.push(target)
    throw new Error(`Unexpected outbound fetch in company-mail.test.ts: ${target}`)
  }

  beforeAll(async () => {
    if (!process.env.DATABASE_URL?.includes(':5433/unihr_test')) {
      throw new Error('Company Mail test must run against TEST_DATABASE_URL (:5433/unihr_test)')
    }
    vi.stubGlobal('fetch', vi.fn(failClosedFetch))
    process.env.EMAIL_ENABLED = 'false'
    process.env.COMPANY_MAIL_BACKGROUND_SYNC = 'false'
    process.env.ENABLE_COMPANY_MAIL = 'true'
    process.env.COMPANY_MAIL_ENCRYPTION_KEY = testEncryptionKey
    process.env.ZOHO_REGION = 'in'
    process.env.ZOHO_CLIENT_ID = 'test-zoho-client-id'
    process.env.ZOHO_CLIENT_SECRET = 'test-zoho-client-secret'
    process.env.ZOHO_REDIRECT_URI = 'http://localhost:3001/api/company-mail/callback'

    const cA = await db.company.create({
      data: { name: `CM Test Co A ${runId}`, code: `CMA${runId}`.slice(0, 10), type: 'NORMAL' },
    })
    const cB = await db.company.create({
      data: { name: `CM Test Co B ${runId}`, code: `CMB${runId}`.slice(0, 10), type: 'NORMAL' },
    })
    companyAId = cA.id
    companyBId = cB.id
    process.env.COMPANY_MAIL_ALLOWED_DOMAINS = JSON.stringify({
      [cA.code]: ['company-a.example'],
      [cB.code]: ['company-b.example'],
    })

    const sa = await db.user.create({
      data: {
        email: `sa-${runId}@test.local`,
        passwordHash: 'hash',
        name: 'Super Admin',
        role: ROLES.SUPER_ADMIN,
        isActive: true,
      },
    })
    superAdminUserId = sa.id

    const hrU = await db.user.create({
      data: {
        email: `hr-${runId}@test.local`,
        passwordHash: 'hash',
        name: 'HR User',
        role: ROLES.HR,
        isActive: true,
      },
    })
    hrUserId = hrU.id
    const hrE = await db.employee.create({
      data: { userId: hrU.id, employeeCode: `CMHR${runId}`, status: 'ACTIVE' },
    })
    hrEmployeeId = hrE.id
    await db.userCompanyScope.create({ data: { userId: hrU.id, companyId: companyAId } })
    await db.employeeCompanyAssignment.create({
      data: { employeeId: hrE.id, companyId: companyAId, isPrimary: true },
    })

    const e1U = await db.user.create({
      data: {
        email: `emp1-${runId}@test.local`,
        passwordHash: 'hash',
        name: 'Emp One',
        role: ROLES.EMPLOYEE,
        isActive: true,
      },
    })
    emp1UserId = e1U.id
    const e1 = await db.employee.create({
      data: { userId: e1U.id, employeeCode: `CME1${runId}`, status: 'ACTIVE' },
    })
    emp1Id = e1.id
    // Emp1 is assigned to BOTH companyA and companyB (shared employee test)
    await db.employeeCompanyAssignment.create({
      data: { employeeId: e1.id, companyId: companyAId, isPrimary: true },
    })
    await db.employeeCompanyAssignment.create({
      data: { employeeId: e1.id, companyId: companyBId, isPrimary: false },
    })

    const e2U = await db.user.create({
      data: {
        email: `emp2-${runId}@test.local`,
        passwordHash: 'hash',
        name: 'Emp Two',
        role: ROLES.EMPLOYEE,
        isActive: true,
      },
    })
    emp2UserId = e2U.id
    const e2 = await db.employee.create({
      data: { userId: e2U.id, employeeCode: `CME2${runId}`, status: 'ACTIVE' },
    })
    emp2Id = e2.id
    await db.employeeCompanyAssignment.create({
      data: { employeeId: e2.id, companyId: companyBId, isPrimary: true },
    })

    const stU = await db.user.create({
      data: {
        email: `student-${runId}@test.local`,
        passwordHash: 'hash',
        name: 'Student User',
        role: 'STUDENT',
        isActive: true,
      },
    })
    studentUserId = stU.id
  })

  afterEach(() => {
    const calls = [...unexpectedFetchCalls]
    unexpectedFetchCalls.length = 0
    vi.unstubAllGlobals()
    expect(calls, `Unexpected outbound fetch calls: ${calls.join(', ')}`).toEqual([])
  })

  afterAll(async () => {
    try {
      await db.companyMailMessage.deleteMany({
        where: { companyId: { in: [companyAId, companyBId] } },
      })
      await db.companyMailOAuthState.deleteMany({
        where: { companyId: { in: [companyAId, companyBId] } },
      })
      await db.companyMailAccount.deleteMany({
        where: { companyId: { in: [companyAId, companyBId] } },
      })
      await db.auditLog.deleteMany({
        where: { userId: { in: [superAdminUserId, hrUserId, emp1UserId, emp2UserId, studentUserId] } },
      })
      await db.employeeCompanyAssignment.deleteMany({
        where: { companyId: { in: [companyAId, companyBId] } },
      })
      await db.userCompanyScope.deleteMany({
        where: { companyId: { in: [companyAId, companyBId] } },
      })
      await db.employee.deleteMany({
        where: { id: { in: [hrEmployeeId, emp1Id, emp2Id] } },
      })
      await db.user.deleteMany({
        where: { id: { in: [superAdminUserId, hrUserId, emp1UserId, emp2UserId, studentUserId] } },
      })
      await db.company.deleteMany({
        where: { id: { in: [companyAId, companyBId] } },
      })
    } finally {
      vi.unstubAllGlobals()
      process.env = originalEnv
      expect(unexpectedFetchCalls, `Unexpected outbound fetch calls: ${unexpectedFetchCalls.join(', ')}`).toEqual([])
    }
  })

  beforeEach(() => {
    unexpectedFetchCalls.length = 0
    vi.unstubAllGlobals()
    vi.stubGlobal('fetch', vi.fn(failClosedFetch))
    process.env.EMAIL_ENABLED = 'false'
    process.env.COMPANY_MAIL_BACKGROUND_SYNC = 'false'
    process.env.ENABLE_COMPANY_MAIL = 'true'
    process.env.COMPANY_MAIL_ENCRYPTION_KEY = testEncryptionKey
    process.env.ZOHO_REGION = 'in'
    currentSessionUserId = emp1UserId
  })

  it('keeps Company Mail gated OFF by default and blocks STUDENT access', async () => {
    delete process.env.ENABLE_COMPANY_MAIL
    expect(isCompanyMailEnabled()).toBe(false)
    expect(checkPageAccess(ROLES.EMPLOYEE, '/company-mail')).toBe('/dashboard')

    const gatedRes = await statusGET()
    expect(gatedRes.status).toBe(404)

    process.env.ENABLE_COMPANY_MAIL = 'true'
    expect(checkPageAccess('STUDENT', '/company-mail')).toBe('/login')
    expect(checkPageAccess(ROLES.EMPLOYEE, '/company-mail')).toBeNull()

    currentSessionUserId = studentUserId
    const studentRes = await statusGET()
    expect(studentRes.status).toBe(403)
  })

  it('uses narrowest Zoho OAuth scopes (no .ALL) and valid region endpoints', () => {
    expect(ZOHO_MAIL_SCOPES.some((s) => s.includes('.ALL'))).toBe(false)
    expect(ZOHO_MAIL_SCOPES).toEqual([
      'ZohoMail.accounts.READ',
      'ZohoMail.folders.READ',
      'ZohoMail.messages.READ',
      'ZohoMail.messages.CREATE',
    ])
    expect(getZohoRegion()).toBe('in')

    const authUrl = new URL(buildZohoAuthUrl('state-123', 'in'))
    expect(authUrl.origin).toBe('https://accounts.zoho.in')
    expect(authUrl.searchParams.get('scope')).toBe(ZOHO_MAIL_SCOPES.join(','))
    expect(authUrl.searchParams.get('access_type')).toBe('offline')
  })

  it('encrypts/decrypts tokens with AES-256-GCM and rejects tampered ciphertext', () => {
    const enc = encryptMailToken('secret-refresh-token')
    expect(enc).not.toContain('secret-refresh-token')
    expect(decryptMailToken(enc)).toBe('secret-refresh-token')

    const tampered = enc.slice(0, -4) + 'AAAA'
    expect(() => decryptMailToken(tampered)).toThrow()
  })

  it('requires disclosure acknowledgement and enforces OAuth state/CSRF + single-use + shared-mailbox prevention', async () => {
    currentSessionUserId = emp1UserId

    // Missing disclosure acknowledgement -> 400
    const noAckRes = await connectPOST(
      new Request('http://localhost:3001/api/company-mail/connect', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ companyId: companyAId, disclosureAccepted: false }),
      })
    )
    expect(noAckRes.status).toBe(400)

    // Valid connect -> generates state & Zoho URL
    const ackRes = await connectPOST(
      new Request('http://localhost:3001/api/company-mail/connect', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ companyId: companyAId, disclosureAccepted: true }),
      })
    )
    expect(ackRes.status).toBe(200)
    const ackJson = await ackRes.json()
    const authUrl = new URL(ackJson.data.authUrl)
    const rawState = authUrl.searchParams.get('state')!
    expect(rawState).toBeTruthy()

    // Cross-user state hijacking attempt -> 400
    currentSessionUserId = emp2UserId
    const hijackRes = await callbackGET(
      new Request(`http://localhost:3001/api/company-mail/callback?code=zcode&state=${encodeURIComponent(rawState)}`)
    )
    expect(hijackRes.status).toBe(400)

    // Valid callback by emp1
    currentSessionUserId = emp1UserId
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input)
      if (url.includes('/oauth/v2/token')) {
        return Response.json({
          access_token: 'zoho-access-tok-1',
          refresh_token: 'zoho-refresh-tok-1',
          expires_in: 3600,
          scope: ZOHO_MAIL_SCOPES.join(','),
        })
      }
      if (url.includes('/api/accounts')) {
        return Response.json({
          data: [{ accountId: 'zoho-acc-emp1', primaryEmailAddress: `emp1-${runId}@company-a.example` }],
        })
      }
      return new Response('Not found', { status: 404 })
    })
    vi.stubGlobal('fetch', fetchMock)

    const cbRes = await callbackGET(
      new Request(`http://localhost:3001/api/company-mail/callback?code=zcode&state=${encodeURIComponent(rawState)}`)
    )
    expect(cbRes.status).toBe(307)
    expect(cbRes.headers.get('location')).toContain('/company-mail?connected=1')

    // Replay same state -> 400
    const replayRes = await callbackGET(
      new Request(`http://localhost:3001/api/company-mail/callback?code=zcode&state=${encodeURIComponent(rawState)}`)
    )
    expect(replayRes.status).toBe(400)

    // Verify encrypted tokens stored (never plaintext)
    const storedAccount = await db.companyMailAccount.findUnique({
      where: { employeeId_companyId: { employeeId: emp1Id, companyId: companyAId } },
    })
    expect(storedAccount).toBeTruthy()
    expect(storedAccount!.accessTokenEnc).not.toContain('zoho-access-tok-1')
    expect(storedAccount!.refreshTokenEnc).not.toContain('zoho-refresh-tok-1')

    // Shared mailbox prevention: emp2 tries to connect same Zoho accountId -> 409
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input)
        if (url.includes('/oauth/v2/token')) {
          return Response.json({
            access_token: 'zoho-access-tok-2',
            refresh_token: 'zoho-refresh-tok-2',
            expires_in: 3600,
            scope: ZOHO_MAIL_SCOPES.join(','),
          })
        }
        if (url.includes('/api/accounts')) {
          return Response.json({
            data: [{ accountId: 'zoho-acc-emp1', primaryEmailAddress: `emp2-${runId}@company-b.example` }],
          })
        }
        return new Response('Not found', { status: 404 })
      })
    )
    currentSessionUserId = emp2UserId
    const e2Connect = await connectPOST(
      new Request('http://localhost:3001/api/company-mail/connect', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ companyId: companyBId, disclosureAccepted: true }),
      })
    )
    const e2State = new URL((await e2Connect.json()).data.authUrl).searchParams.get('state')!
    const sharedConflictRes = await callbackGET(
      new Request(`http://localhost:3001/api/company-mail/callback?code=zcode&state=${encodeURIComponent(e2State)}`)
    )
    expect(sharedConflictRes.status).toBe(409)
  })

  it('syncs Inbox & Sent metadata only from connection time forward, skips historic/Drafts/Trash, and is duplicate-safe', async () => {
    const account = await db.companyMailAccount.findUniqueOrThrow({
      where: { employeeId_companyId: { employeeId: emp1Id, companyId: companyAId } },
    })

    const afterConnectMs = account.connectedAt.getTime() + 10_000
    const beforeConnectMs = account.connectedAt.getTime() - 60_000

    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input)
      if (url.endsWith('/folders')) {
        return Response.json({
          data: [
            { folderId: 'f-inbox', folderName: 'Inbox', folderType: 'INBOX' },
            { folderId: 'f-sent', folderName: 'Sent', folderType: 'SENT' },
            { folderId: 'f-drafts', folderName: 'Drafts', folderType: 'DRAFTS' },
            { folderId: 'f-trash', folderName: 'Trash', folderType: 'TRASH' },
          ],
        })
      }
      if (url.includes('folderId=f-inbox')) {
        return Response.json({
          data: [
            {
              messageId: 'zmsg-old-1',
              fromAddress: 'boss@company-a.example',
              toAddress: account.mailboxEmail,
              subject: 'Historic Before Connect',
              summary: 'SECRET HISTORIC BODY SHOULD NEVER BE STORED',
              receivedTime: beforeConnectMs,
              hasAttachment: false,
            },
            {
              messageId: 'zmsg-new-1',
              fromAddress: 'client@external.example',
              toAddress: account.mailboxEmail,
              subject: 'New Inbound Inquiry',
              summary: 'CONFIDENTIAL BODY SNIPPET MUST NOT PERSIST',
              receivedTime: afterConnectMs,
              hasAttachment: true,
            },
          ],
        })
      }
      if (url.includes('folderId=f-sent')) {
        return Response.json({
          data: [
            {
              messageId: 'zmsg-sent-1',
              fromAddress: account.mailboxEmail,
              toAddress: 'partner@external.example',
              subject: 'Proposal Sent',
              summary: 'SENT BODY MUST NOT PERSIST',
              sentDateInGMT: afterConnectMs + 1000,
              hasAttachment: false,
            },
          ],
        })
      }
      throw new Error(`Unexpected folder fetch: ${url}`)
    })
    vi.stubGlobal('fetch', fetchMock)

    // First sync
    currentSessionUserId = emp1UserId
    const syncRes1 = await syncPOST(
      new Request('http://localhost:3001/api/company-mail/sync', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ mailAccountId: account.id }),
      })
    )
    expect(syncRes1.status).toBe(200)
    const syncJson1 = await syncRes1.json()
    expect(syncJson1.data.syncedCount).toBe(2)
    expect(syncJson1.data.skippedHistoricCount).toBe(1)

    // Verify Drafts and Trash were NEVER queried
    const fetchedUrls = fetchMock.mock.calls.map((c) => String(c[0]))
    expect(fetchedUrls.some((u) => u.includes('f-drafts') || u.includes('f-trash'))).toBe(false)

    // Duplicate sync: running again produces same 2 rows, no duplicates
    const syncRes2 = await syncPOST(
      new Request('http://localhost:3001/api/company-mail/sync', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ mailAccountId: account.id }),
      })
    )
    expect(syncRes2.status).toBe(200)
    const count = await db.companyMailMessage.count({ where: { mailAccountId: account.id } })
    expect(count).toBe(2)
  })

  it('enforces strict RBAC: employee own-mail only, HR denied global access, SUPER_ADMIN company-scoped global access, live body/attachment without persistence', async () => {
    const account = await db.companyMailAccount.findUniqueOrThrow({
      where: { employeeId_companyId: { employeeId: emp1Id, companyId: companyAId } },
    })
    const msg = await db.companyMailMessage.findFirstOrThrow({
      where: { mailAccountId: account.id, zohoMessageId: 'zmsg-new-1' },
    })

    // HR is denied global access (sees 0 messages because HR has no connected mailbox)
    currentSessionUserId = hrUserId
    const hrListRes = await messagesGET(new Request('http://localhost:3001/api/company-mail/messages'))
    expect(hrListRes.status).toBe(200)
    expect((await hrListRes.json()).data).toHaveLength(0)

    const hrDetailRes = await messageDetailGET(
      new Request(`http://localhost:3001/api/company-mail/messages/${msg.id}`),
      { params: Promise.resolve({ id: msg.id }) }
    )
    expect(hrDetailRes.status).toBe(403)

    // Emp2 is denied Emp1's message
    currentSessionUserId = emp2UserId
    const emp2DetailRes = await messageDetailGET(
      new Request(`http://localhost:3001/api/company-mail/messages/${msg.id}`),
      { params: Promise.resolve({ id: msg.id }) }
    )
    expect(emp2DetailRes.status).toBe(403)

    // Shared employee isolation: Emp1 is assigned to companyB too, but mailbox is only for companyA
    currentSessionUserId = emp1UserId
    const emp1CoBRes = await messagesGET(
      new Request(`http://localhost:3001/api/company-mail/messages?companyId=${companyBId}`)
    )
    expect(emp1CoBRes.status).toBe(200)
    expect((await emp1CoBRes.json()).data).toHaveLength(0)

    // SUPER_ADMIN sees Emp1's messages under companyA, and NOT under companyB
    currentSessionUserId = superAdminUserId
    const saCoBRes = await messagesGET(
      new Request(`http://localhost:3001/api/company-mail/messages?companyId=${companyBId}`)
    )
    expect((await saCoBRes.json()).data).toHaveLength(0)

    const saCoARes = await messagesGET(
      new Request(`http://localhost:3001/api/company-mail/messages?companyId=${companyAId}&q=Inquiry`)
    )
    expect((await saCoARes.json()).data).toHaveLength(1)

    // Live body & attachment fetch for SUPER_ADMIN
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input)
        if (url.endsWith('/content')) {
          return Response.json({ data: { htmlContent: '<p>Live Body Content</p>' } })
        }
        if (url.endsWith('/attachmentinfo')) {
          return Response.json({
            data: {
              attachments: [
                { attachmentId: 'att-1', attachmentName: 'quote.pdf', attachmentSize: 120, contentType: 'application/pdf' },
              ],
            },
          })
        }
        if (url.includes('/attachments/att-1')) {
          return new Response(new Uint8Array([1, 2, 3, 4]), {
            status: 200,
            headers: {
              'Content-Type': 'application/pdf',
              'Content-Disposition': 'attachment; filename="quote.pdf"',
            },
          })
        }
        return new Response('Not found', { status: 404 })
      })
    )

    const saDetailRes = await messageDetailGET(
      new Request(`http://localhost:3001/api/company-mail/messages/${msg.id}`),
      { params: Promise.resolve({ id: msg.id }) }
    )
    expect(saDetailRes.status).toBe(200)
    const saDetailJson = await saDetailRes.json()
    expect(saDetailJson.data.liveBodyAvailable).toBe(true)
    expect(saDetailJson.data.liveContent.htmlContent).toBe('<p>Live Body Content</p>')

    const attRes = await attachmentGET(
      new Request(`http://localhost:3001/api/company-mail/messages/${msg.id}/attachments/att-1`),
      { params: Promise.resolve({ id: msg.id, attachmentId: 'att-1' }) }
    )
    expect(attRes.status).toBe(200)
    expect(attRes.headers.get('content-disposition')).toContain('quote.pdf')

    // Ensure no body/token leaked into AuditLog
    const audits = await db.auditLog.findMany({
      where: { action: { startsWith: 'COMPANY_MAIL_' } },
      select: { meta: true },
    })
    const allMeta = audits.map((a) => a.meta || '').join('\n')
    expect(allMeta).not.toContain('Live Body Content')
    expect(allMeta).not.toContain('zoho-access-tok-1')
    expect(allMeta).not.toContain('zoho-refresh-tok-1')
  })

  it('sends email to external recipients via employee mailbox without creating HRMS users, and enforces attachment limits', async () => {
    currentSessionUserId = emp1UserId
    const account = await db.companyMailAccount.findUniqueOrThrow({
      where: { employeeId_companyId: { employeeId: emp1Id, companyId: companyAId } },
    })

    const externalRecipient = 'external.client@gmail.com'
    const recipientUsersBefore = await db.user.count({ where: { email: externalRecipient } })
    const senderBefore = await db.user.findUnique({ where: { id: emp1UserId }, select: { id: true, email: true, updatedAt: true } })

    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input)
        if (url.endsWith('/messages')) {
          return Response.json({ data: { messageId: 'zmsg-sent-ext-1', folderId: 'f-sent' } })
        }
        return new Response('Not found', { status: 404 })
      })
    )

    const sendRes = await sendPOST(
      new Request('http://localhost:3001/api/company-mail/send', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          mailAccountId: account.id,
          to: ['external.client@gmail.com'],
          subject: 'External Follow-up',
          content: 'Secret body text that must not be persisted or logged',
          mailFormat: 'plaintext',
        }),
      })
    )
    expect(sendRes.status).toBe(200)
    const recipientUsersAfter = await db.user.count({ where: { email: externalRecipient } })
    expect(recipientUsersAfter).toBe(recipientUsersBefore)
    expect(recipientUsersAfter).toBe(0)
    const senderAfter = await db.user.findUnique({ where: { id: emp1UserId }, select: { id: true, email: true, updatedAt: true } })
    expect(senderAfter).toEqual(senderBefore)

    // Reject disallowed MIME type via multipart
    const badForm = new FormData()
    badForm.set('mailAccountId', account.id)
    badForm.set('to', 'external.client@gmail.com')
    badForm.set('subject', 'Bad Attachment')
    badForm.set('content', 'Body')
    badForm.append('attachments', new File(['#!/bin/sh'], 'evil.sh', { type: 'application/x-sh' }))

    const badAttRes = await sendPOST(
      new Request('http://localhost:3001/api/company-mail/send', {
        method: 'POST',
        body: badForm,
      })
    )
    expect(badAttRes.status).toBe(400)
  })

  it('normalizes HTML-escaped, plain, and multi-recipient email addresses in parseEmailAddressList', () => {
    expect(parseEmailAddressList('&lt;Emp1@Example.COM&gt;')).toEqual(['emp1@example.com'])
    expect(parseEmailAddressList('&quot;Emp One&quot; &lt;Emp1@Example.COM&gt;')).toEqual([
      'emp1@example.com',
    ])
    expect(
      parseEmailAddressList('&#60;first@example.com&#62;, &#x3c;second@example.com&#x3e;')
    ).toEqual(['first@example.com', 'second@example.com'])
    expect(
      parseEmailAddressList('plain@example.com, <Second@Example.com>, &lt;PLAIN@example.com&gt;')
    ).toEqual(['plain@example.com', 'second@example.com'])
    expect(
      parseEmailAddressList([{ address: '&lt;obj@example.com&gt;' }, { mailId: 'mail@example.com' }])
    ).toEqual(['obj@example.com', 'mail@example.com'])
  })

  it('makes synced INBOX replies with HTML-escaped toAddress visible to the owning employee without broadening access', async () => {
    const account = await db.companyMailAccount.findUniqueOrThrow({
      where: { employeeId_companyId: { employeeId: emp1Id, companyId: companyAId } },
    })

    const afterConnectMs = account.connectedAt.getTime() + 20_000
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input)
        if (url.endsWith('/folders')) {
          return Response.json({
            data: [
              { folderId: 'f-inbox', folderName: 'Inbox', folderType: 'INBOX' },
              { folderId: 'f-sent', folderName: 'Sent', folderType: 'SENT' },
            ],
          })
        }
        if (url.includes('folderId=f-inbox')) {
          return Response.json({
            data: [
              {
                messageId: 'zmsg-html-escaped-reply-1',
                fromAddress: '&lt;external.replier@gmail.com&gt;',
                toAddress: `&quot;Emp One&quot; &lt;${account.mailboxEmail}&gt;, &lt;other@external.example&gt;`,
                subject: 'Reply With HTML Escaped Recipient',
                receivedTime: afterConnectMs,
                hasAttachment: false,
              },
            ],
          })
        }
        if (url.includes('folderId=f-sent')) {
          return Response.json({ data: [] })
        }
        throw new Error(`Unexpected fetch: ${url}`)
      })
    )

    currentSessionUserId = emp1UserId
    const syncRes = await syncPOST(
      new Request('http://localhost:3001/api/company-mail/sync', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ mailAccountId: account.id }),
      })
    )
    expect(syncRes.status).toBe(200)

    const stored = await db.companyMailMessage.findUniqueOrThrow({
      where: {
        mailAccountId_zohoMessageId: {
          mailAccountId: account.id,
          zohoMessageId: 'zmsg-html-escaped-reply-1',
        },
      },
    })
    expect(stored.fromAddress).toBe('external.replier@gmail.com')
    expect(stored.toAddresses).toEqual([
      account.mailboxEmail.toLowerCase(),
      'other@external.example',
    ])

    // Owning employee sees the synced INBOX reply
    const ownInboxRes = await messagesGET(
      new Request('http://localhost:3001/api/company-mail/messages?folder=INBOX')
    )
    expect(ownInboxRes.status).toBe(200)
    const ownInboxJson = (await ownInboxRes.json()) as {
      data: Array<{ id: string; zohoMessageId: string }>
    }
    expect(ownInboxJson.data.some((m) => m.zohoMessageId === 'zmsg-html-escaped-reply-1')).toBe(true)

    // Other employee (emp2) remains isolated
    currentSessionUserId = emp2UserId
    const otherInboxRes = await messagesGET(
      new Request('http://localhost:3001/api/company-mail/messages?folder=INBOX')
    )
    expect(otherInboxRes.status).toBe(200)
    expect((await otherInboxRes.json()).data).toHaveLength(0)

    const otherDetailRes = await messageDetailGET(
      new Request(`http://localhost:3001/api/company-mail/messages/${stored.id}`),
      { params: Promise.resolve({ id: stored.id }) }
    )
    expect(otherDetailRes.status).toBe(403)
  })

  it('resolves numeric Sent folder ID on send when folderId is omitted, and on detail/attachment GET for legacy SENT rows while enforcing scope', async () => {
    const account = await db.companyMailAccount.findUniqueOrThrow({
      where: { employeeId_companyId: { employeeId: emp1Id, companyId: companyAId } },
    })

    const numericSentFolderId = '1386139000000008012'
    const calledUrls: string[] = []

    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input)
        calledUrls.push(url)
        if (url.endsWith('/messages')) {
          // Zoho omits folderId in send response
          return Response.json({ data: { messageId: 'zmsg-sent-no-folder-1' } })
        }
        if (url.endsWith('/folders')) {
          return Response.json({
            data: [
              { folderId: '1386139000000008008', folderName: 'Inbox', folderType: 'INBOX' },
              { folderId: numericSentFolderId, folderName: 'Sent', folderType: 'SENT' },
            ],
          })
        }
        if (url.includes(`/folders/${numericSentFolderId}/messages/zmsg-legacy-sent-1/content`)) {
          return Response.json({ data: { content: 'Legacy sent body' } })
        }
        if (
          url.includes(`/folders/${numericSentFolderId}/messages/zmsg-legacy-sent-1/attachmentinfo`)
        ) {
          return Response.json({
            data: {
              attachments: [
                {
                  attachmentId: 'att-legacy-1',
                  attachmentName: 'test.png',
                  attachmentSize: 4,
                  contentType: 'image/png',
                },
              ],
            },
          })
        }
        if (
          url.includes(
            `/folders/${numericSentFolderId}/messages/zmsg-legacy-sent-1/attachments/att-legacy-1`
          )
        ) {
          return new Response(new Uint8Array([137, 80, 78, 71]), {
            status: 200,
            headers: { 'Content-Type': 'image/png' },
          })
        }
        return new Response('Not found', { status: 404 })
      })
    )

    // 1. Send when Zoho omits folderId -> resolves and stores numericSentFolderId
    currentSessionUserId = emp1UserId
    const sendRes = await sendPOST(
      new Request('http://localhost:3001/api/company-mail/send', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          mailAccountId: account.id,
          to: ['external.recipient@gmail.com'],
          subject: 'Sent Without FolderId',
          content: 'Body text',
          mailFormat: 'plaintext',
        }),
      })
    )
    expect(sendRes.status).toBe(200)
    const savedSent = await db.companyMailMessage.findUniqueOrThrow({
      where: {
        mailAccountId_zohoMessageId: {
          mailAccountId: account.id,
          zohoMessageId: 'zmsg-sent-no-folder-1',
        },
      },
    })
    expect(savedSent.zohoFolderId).toBe(numericSentFolderId)

    // 2. Legacy "SENT" row on detail GET and attachment GET resolves numericSentFolderId
    const legacyMsg = await db.companyMailMessage.create({
      data: {
        mailAccountId: account.id,
        companyId: companyAId,
        employeeId: emp1Id,
        zohoMessageId: 'zmsg-legacy-sent-1',
        zohoFolderId: 'SENT',
        folder: 'SENT',
        fromAddress: account.mailboxEmail.toLowerCase(),
        toAddresses: ['external.recipient@gmail.com'],
        ccAddresses: [],
        subject: 'Legacy Sent Attachment',
        hasAttachments: true,
        messageDate: new Date(),
        syncStatus: 'SENT_VIA_HRMS',
      },
    })

    const detailRes = await messageDetailGET(
      new Request(`http://localhost:3001/api/company-mail/messages/${legacyMsg.id}`),
      { params: Promise.resolve({ id: legacyMsg.id }) }
    )
    expect(detailRes.status).toBe(200)
    const detailJson = (await detailRes.json()) as {
      data: { liveBodyAvailable: boolean; liveContent: { attachments: Array<{ attachmentId: string }> } }
    }
    expect(detailJson.data.liveBodyAvailable).toBe(true)
    expect(detailJson.data.liveContent.attachments[0]?.attachmentId).toBe('att-legacy-1')

    const attRes = await attachmentGET(
      new Request(
        `http://localhost:3001/api/company-mail/messages/${legacyMsg.id}/attachments/att-legacy-1`
      ),
      { params: Promise.resolve({ id: legacyMsg.id, attachmentId: 'att-legacy-1' }) }
    )
    expect(attRes.status).toBe(200)
    expect(attRes.headers.get('Content-Type')).toBe('image/png')
    expect(calledUrls.some((u) => u.includes('/folders/SENT/'))).toBe(false)

    // 3. SUPER_ADMIN can view detail & attachment within scope
    currentSessionUserId = superAdminUserId
    const saDetailRes = await messageDetailGET(
      new Request(`http://localhost:3001/api/company-mail/messages/${legacyMsg.id}`),
      { params: Promise.resolve({ id: legacyMsg.id }) }
    )
    expect(saDetailRes.status).toBe(200)

    const saAttRes = await attachmentGET(
      new Request(
        `http://localhost:3001/api/company-mail/messages/${legacyMsg.id}/attachments/att-legacy-1`
      ),
      { params: Promise.resolve({ id: legacyMsg.id, attachmentId: 'att-legacy-1' }) }
    )
    expect(saAttRes.status).toBe(200)

    // 4. Cross-company / non-owner employee denial (emp2 in companyB and HR in companyA)
    for (const deniedUserId of [emp2UserId, hrUserId]) {
      currentSessionUserId = deniedUserId
      const deniedDetail = await messageDetailGET(
        new Request(`http://localhost:3001/api/company-mail/messages/${legacyMsg.id}`),
        { params: Promise.resolve({ id: legacyMsg.id }) }
      )
      expect(deniedDetail.status).toBe(403)

      const deniedAtt = await attachmentGET(
        new Request(
          `http://localhost:3001/api/company-mail/messages/${legacyMsg.id}/attachments/att-legacy-1`
        ),
        { params: Promise.resolve({ id: legacyMsg.id, attachmentId: 'att-legacy-1' }) }
      )
      expect(deniedAtt.status).toBe(403)
    }
  })

  it('sniffs WebP bytes on octet-stream and corrects conflicting .jpg filename, while keeping unknown bytes as attachment', async () => {
    const account = await db.companyMailAccount.findUniqueOrThrow({
      where: { employeeId_companyId: { employeeId: emp1Id, companyId: companyAId } },
    })

    const msg = await db.companyMailMessage.create({
      data: {
        mailAccountId: account.id,
        companyId: companyAId,
        employeeId: emp1Id,
        zohoMessageId: 'zmsg-webp-sniff-1',
        zohoFolderId: '1386139000000008012',
        folder: 'SENT',
        fromAddress: account.mailboxEmail.toLowerCase(),
        toAddresses: ['external.recipient@gmail.com'],
        ccAddresses: [],
        subject: 'WebP Sniff Test',
        hasAttachments: true,
        messageDate: new Date(),
        syncStatus: 'SENT_VIA_HRMS',
      },
    })

    // RIFF....WEBP magic bytes
    const webpBytes = new Uint8Array([
      0x52, 0x49, 0x46, 0x46, 0x24, 0x00, 0x00, 0x00, 0x57, 0x45, 0x42, 0x50,
    ])
    const unknownBytes = new Uint8Array([0x01, 0x02, 0x03, 0x04, 0x05, 0x06])

    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input)
        if (url.endsWith('/attachmentinfo')) {
          return Response.json({
            data: {
              attachments: [
                {
                  attachmentId: 'att-webp-1',
                  attachmentName: 'photo.jpg',
                  attachmentSize: webpBytes.length,
                  contentType: 'application/octet-stream',
                },
              ],
            },
          })
        }
        if (url.endsWith('/attachments/att-webp-1')) {
          return new Response(webpBytes, {
            status: 200,
            headers: { 'Content-Type': 'application/octet-stream;charset=UTF-8' },
          })
        }
        if (url.endsWith('/attachments/att-unknown-1')) {
          return new Response(unknownBytes, {
            status: 200,
            headers: {
              'Content-Type': 'application/octet-stream;charset=UTF-8',
              'Content-Disposition': 'attachment; filename="fake.jpg"',
            },
          })
        }
        return new Response('Not found', { status: 404 })
      })
    )

    // 1. WebP bytes with conflicting .jpg name -> image/webp, inline, .webp extension, nosniff
    currentSessionUserId = emp1UserId
    const webpRes = await attachmentGET(
      new Request(
        `http://localhost:3001/api/company-mail/messages/${msg.id}/attachments/att-webp-1`
      ),
      { params: Promise.resolve({ id: msg.id, attachmentId: 'att-webp-1' }) }
    )
    expect(webpRes.status).toBe(200)
    expect(webpRes.headers.get('Content-Type')).toBe('image/webp')
    expect(webpRes.headers.get('Content-Disposition')).toBe('inline; filename="photo.webp"')
    expect(webpRes.headers.get('X-Content-Type-Options')).toBe('nosniff')

    // 2. Unknown bytes even with .jpg filename -> application/octet-stream + attachment (not inline)
    const unknownRes = await attachmentGET(
      new Request(
        `http://localhost:3001/api/company-mail/messages/${msg.id}/attachments/att-unknown-1`
      ),
      { params: Promise.resolve({ id: msg.id, attachmentId: 'att-unknown-1' }) }
    )
    expect(unknownRes.status).toBe(200)
    expect(unknownRes.headers.get('Content-Type')).toBe('application/octet-stream')
    expect(unknownRes.headers.get('Content-Disposition')).toBe('attachment; filename="fake.jpg"')
    expect(unknownRes.headers.get('X-Content-Type-Options')).toBe('nosniff')

    // 3. Owner/cross-company 403 checks retained
    for (const deniedUserId of [emp2UserId, hrUserId]) {
      currentSessionUserId = deniedUserId
      const deniedRes = await attachmentGET(
        new Request(
          `http://localhost:3001/api/company-mail/messages/${msg.id}/attachments/att-webp-1`
        ),
        { params: Promise.resolve({ id: msg.id, attachmentId: 'att-webp-1' }) }
      )
      expect(deniedRes.status).toBe(403)
    }
  })

  it('handles provider failures safely and revokes tokens on disconnect while retaining metadata for SUPER_ADMIN', async () => {
    const account = await db.companyMailAccount.findUniqueOrThrow({
      where: { employeeId_companyId: { employeeId: emp1Id, companyId: companyAId } },
    })

    // Simulate provider 502 failure during sync
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response(JSON.stringify({ error: 'upstream_down' }), { status: 502 }))
    )

    await expect(syncCompanyMailAccount(account.id, emp1UserId)).rejects.toThrow()
    const failedAcc = await db.companyMailAccount.findUniqueOrThrow({ where: { id: account.id } })
    expect(failedAcc.lastSyncStatus).toBe('FAILED')
    expect(failedAcc.lastSyncError).toBeTruthy()
    expect(failedAcc.lastSyncError).not.toContain('zoho-access-tok-1')

    // Disconnect revokes/clears tokens, blocks employee access, retains metadata for SUPER_ADMIN
    vi.stubGlobal('fetch', vi.fn(async () => new Response('ok', { status: 200 })))
    currentSessionUserId = emp1UserId
    const discRes = await disconnectPOST(
      new Request('http://localhost:3001/api/company-mail/disconnect', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ mailAccountId: account.id }),
      })
    )
    expect(discRes.status).toBe(200)

    const discAcc = await db.companyMailAccount.findUniqueOrThrow({ where: { id: account.id } })
    expect(discAcc.status).toBe('DISCONNECTED')
    expect(discAcc.accessTokenEnc).toBeNull()
    expect(discAcc.refreshTokenEnc).toBeNull()

    // Employee sees 0 messages after disconnect
    const empAfterDisc = await messagesGET(new Request('http://localhost:3001/api/company-mail/messages'))
    expect((await empAfterDisc.json()).data).toHaveLength(0)

    // SUPER_ADMIN still sees retained metadata history
    currentSessionUserId = superAdminUserId
    const saAfterDisc = await messagesGET(
      new Request(`http://localhost:3001/api/company-mail/messages?companyId=${companyAId}`)
    )
    expect((await saAfterDisc.json()).data.length).toBeGreaterThanOrEqual(2)
  })

  it('denies POST /api/company-mail/send with another employee mailAccountId (403, no DB write)', async () => {
    const emp1Account = await db.companyMailAccount.findUniqueOrThrow({
      where: { employeeId_companyId: { employeeId: emp1Id, companyId: companyAId } },
    })
    const [msgCountBefore, auditCountBefore] = await Promise.all([
      db.companyMailMessage.count({ where: { mailAccountId: emp1Account.id } }),
      db.auditLog.count({ where: { userId: emp2UserId } }),
    ])

    currentSessionUserId = emp2UserId
    const res = await sendPOST(
      new Request('http://localhost:3001/api/company-mail/send', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          mailAccountId: emp1Account.id,
          to: ['external@example.com'],
          subject: 'Unauthorized send attempt',
          content: 'Should not send',
        }),
      })
    )
    expect(res.status).toBe(403)

    const [msgCountAfter, auditCountAfter] = await Promise.all([
      db.companyMailMessage.count({ where: { mailAccountId: emp1Account.id } }),
      db.auditLog.count({ where: { userId: emp2UserId } }),
    ])
    expect(msgCountAfter).toBe(msgCountBefore)
    expect(auditCountAfter).toBe(auditCountBefore)
  })

  it('denies POST /api/company-mail/disconnect with another employee mailAccountId (403, no DB write)', async () => {
    const emp1Account = await db.companyMailAccount.findUniqueOrThrow({
      where: { employeeId_companyId: { employeeId: emp1Id, companyId: companyAId } },
    })
    const auditCountBefore = await db.auditLog.count({ where: { userId: emp2UserId } })

    currentSessionUserId = emp2UserId
    const res = await disconnectPOST(
      new Request('http://localhost:3001/api/company-mail/disconnect', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ mailAccountId: emp1Account.id }),
      })
    )
    expect(res.status).toBe(403)

    const [accountAfter, auditCountAfter] = await Promise.all([
      db.companyMailAccount.findUniqueOrThrow({ where: { id: emp1Account.id } }),
      db.auditLog.count({ where: { userId: emp2UserId } }),
    ])
    expect(accountAfter.status).toBe(emp1Account.status)
    expect(accountAfter.updatedAt.getTime()).toBe(emp1Account.updatedAt.getTime())
    expect(auditCountAfter).toBe(auditCountBefore)
  })

  it('denies POST /api/company-mail/sync with another employee mailAccountId (403, no DB write)', async () => {
    const emp1Account = await db.companyMailAccount.findUniqueOrThrow({
      where: { employeeId_companyId: { employeeId: emp1Id, companyId: companyAId } },
    })
    const [msgCountBefore, auditCountBefore] = await Promise.all([
      db.companyMailMessage.count({ where: { mailAccountId: emp1Account.id } }),
      db.auditLog.count({ where: { userId: emp2UserId } }),
    ])

    currentSessionUserId = emp2UserId
    const res = await syncPOST(
      new Request('http://localhost:3001/api/company-mail/sync', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ mailAccountId: emp1Account.id }),
      })
    )
    expect(res.status).toBe(403)

    const [accountAfter, msgCountAfter, auditCountAfter] = await Promise.all([
      db.companyMailAccount.findUniqueOrThrow({ where: { id: emp1Account.id } }),
      db.companyMailMessage.count({ where: { mailAccountId: emp1Account.id } }),
      db.auditLog.count({ where: { userId: emp2UserId } }),
    ])
    expect(accountAfter.updatedAt.getTime()).toBe(emp1Account.updatedAt.getTime())
    expect(msgCountAfter).toBe(msgCountBefore)
    expect(auditCountAfter).toBe(auditCountBefore)
  })

  it('denies POST /api/company-mail/connect for an unassigned companyId (403, no DB write)', async () => {
    const [stateCountBefore, auditCountBefore] = await Promise.all([
      db.companyMailOAuthState.count({ where: { employeeId: emp2Id, companyId: companyAId } }),
      db.auditLog.count({ where: { userId: emp2UserId } }),
    ])

    currentSessionUserId = emp2UserId
    const res = await connectPOST(
      new Request('http://localhost:3001/api/company-mail/connect', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          companyId: companyAId,
          disclosureAccepted: true,
        }),
      })
    )
    expect(res.status).toBe(403)

    const [stateCountAfter, auditCountAfter] = await Promise.all([
      db.companyMailOAuthState.count({ where: { employeeId: emp2Id, companyId: companyAId } }),
      db.auditLog.count({ where: { userId: emp2UserId } }),
    ])
    expect(stateCountAfter).toBe(stateCountBefore)
    expect(auditCountAfter).toBe(auditCountBefore)
  })
})
