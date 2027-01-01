import crypto from 'node:crypto'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

let currentSessionUserId = ''

vi.mock('next-auth', () => ({
  getServerSession: vi.fn(async () =>
    currentSessionUserId ? { user: { id: currentSessionUserId } } : null
  ),
}))

import { db } from '@/lib/db'
import { AUDIT_ACTIONS, COMPANY_MAIL_STATUS, ROLES } from '@/lib/constants'
import { decryptMailToken, encryptMailToken, hashOAuthState } from '@/lib/company-mail/crypto'
import { ensureValidZohoAccessToken, syncCompanyMailAccount } from '@/lib/company-mail/sync'
import { runDueCompanyMailSyncs } from '@/lib/company-mail/background-sync'
import { GET as statusGET } from '@/app/api/company-mail/status/route'
import { POST as connectPOST } from '@/app/api/company-mail/connect/route'
import { GET as callbackGET } from '@/app/api/company-mail/callback/route'
import { POST as disconnectPOST } from '@/app/api/company-mail/disconnect/route'
import { POST as syncPOST } from '@/app/api/company-mail/sync/route'
import { GET as messagesGET } from '@/app/api/company-mail/messages/route'
import { GET as messageDetailGET } from '@/app/api/company-mail/messages/[id]/route'
import { GET as attachmentGET } from '@/app/api/company-mail/messages/[id]/attachments/[attachmentId]/route'
import { POST as sendPOST } from '@/app/api/company-mail/send/route'

interface StatusResponse {
  ok: boolean
  data: {
    disclosureText: string
    canViewGlobal: boolean
    assignedCompanies: Array<{ id: string; code: string; name: string }>
    accounts: Array<{
      id: string
      status: string
      unreadCount: number
      mailboxEmail: string
    }>
    allCompanies: Array<{ id: string; code: string; name: string }>
    totalUnread: number
    backgroundSync: { enabled: boolean; intervalSeconds: number }
  }
}

interface MessageListResponse {
  ok: boolean
  total: number
  data: Array<{
    id: string
    companyId: string
    employeeId: string | null
    subject: string
    isRead: boolean
    folder: string
  }>
}

interface MessageDetailResponse {
  ok: boolean
  data: {
    message: {
      id: string
      employeeId: string | null
      isRead: boolean
    }
    liveBodyAvailable: boolean
    liveContent: {
      htmlContent: string | null
      textContent: string | null
      attachments: Array<{ attachmentId: string; attachmentName: string }>
    } | null
  }
}

describe('SA-05 independent SUPER_ADMIN Company Mail support and owner monitoring', () => {
  const runId = crypto.randomBytes(4).toString('hex')
  const testEncryptionKey = crypto.randomBytes(32).toString('hex')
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
    throw new Error(`Unexpected outbound fetch in sa05-company-mail-owner.test.ts: ${target}`)
  }

  const ownerZohoAccountId = `zacc-owner-${runId}`
  const staffZohoAccountId = `zacc-staff-${runId}`
  const ownerMailbox = `owner-${runId}@company-a.example`
  const staffMailbox = `staff-${runId}@company-b.example`
  const ownerAccessToken = `zoho-owner-access-${runId}`
  const ownerRefreshToken = `zoho-owner-refresh-${runId}`
  const staffAccessToken = `zoho-staff-access-${runId}`
  const staffRefreshToken = `zoho-staff-refresh-${runId}`
  const disclosureScopes =
    'ZohoMail.accounts.READ,ZohoMail.folders.READ,ZohoMail.messages.READ,ZohoMail.messages.CREATE'

  let companyAId = ''
  let companyBId = ''
  let ownerUserId = ''
  let owner2UserId = ''
  let staffUserId = ''
  let staffEmployeeId = ''
  let ownerAccountId = ''
  let staffAccountId = ''

  async function connectMailbox(params: {
    userId: string
    companyId: string
    zohoAccountId: string
    mailboxEmail: string
    accessToken: string
    refreshToken: string
  }): Promise<{ rawState: string; accountId: string }> {
    currentSessionUserId = params.userId
    const connectRes = await connectPOST(
      new Request('http://localhost:3001/api/company-mail/connect', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ companyId: params.companyId, disclosureAccepted: true }),
      })
    )
    expect(connectRes.status).toBe(200)
    const connectJson = (await connectRes.json()) as { data: { authUrl: string } }
    const rawState = new URL(connectJson.data.authUrl).searchParams.get('state') ?? ''
    expect(rawState).not.toBe('')

    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input)
        if (url.includes('/oauth/v2/token')) {
          return Response.json({
            access_token: params.accessToken,
            refresh_token: params.refreshToken,
            expires_in: 3600,
            scope: disclosureScopes,
          })
        }
        if (url.includes('/api/accounts')) {
          return Response.json({
            data: [
              {
                accountId: params.zohoAccountId,
                primaryEmailAddress: params.mailboxEmail,
              },
            ],
          })
        }
        return new Response('Not found', { status: 404 })
      })
    )

    const callbackRes = await callbackGET(
      new Request(
        `http://localhost:3001/api/company-mail/callback?code=zcode&state=${encodeURIComponent(rawState)}`
      )
    )
    expect(callbackRes.status).toBe(307)

    const account = await db.companyMailAccount.findFirstOrThrow({
      where: { userId: params.userId, companyId: params.companyId },
      select: { id: true },
    })
    return { rawState, accountId: account.id }
  }

  beforeAll(async () => {
    if (!process.env.DATABASE_URL?.includes(':5433/unihr_test')) {
      throw new Error('SA-05 Company Mail test must run against TEST_DATABASE_URL (:5433/unihr_test)')
    }
    vi.stubGlobal('fetch', vi.fn(failClosedFetch))
    process.env.EMAIL_ENABLED = 'false'
    process.env.ENABLE_COMPANY_MAIL = 'true'
    process.env.COMPANY_MAIL_ENCRYPTION_KEY = testEncryptionKey
    process.env.ZOHO_REGION = 'in'
    process.env.ZOHO_CLIENT_ID = 'test-zoho-client-id'
    process.env.ZOHO_CLIENT_SECRET = 'test-zoho-client-secret'
    process.env.ZOHO_REDIRECT_URI = 'http://localhost:3001/api/company-mail/callback'
    process.env.COMPANY_MAIL_BACKGROUND_SYNC = 'true'
    process.env.COMPANY_MAIL_SYNC_INTERVAL_MS = '300000'

    const companyA = await db.company.create({
      data: { name: `SA05 Co A ${runId}`, code: `S5A${runId}`.slice(0, 10), type: 'NORMAL' },
    })
    const companyB = await db.company.create({
      data: { name: `SA05 Co B ${runId}`, code: `S5B${runId}`.slice(0, 10), type: 'NORMAL' },
    })
    companyAId = companyA.id
    companyBId = companyB.id
    process.env.COMPANY_MAIL_ALLOWED_DOMAINS = JSON.stringify({
      [companyA.code]: ['company-a.example'],
      [companyB.code]: ['company-b.example'],
    })

    const owner = await db.user.create({
      data: {
        email: `sa05-owner-${runId}@test.local`,
        passwordHash: 'hash',
        name: 'SA05 Independent Owner',
        role: ROLES.SUPER_ADMIN,
        isActive: true,
      },
    })
    ownerUserId = owner.id

    const owner2 = await db.user.create({
      data: {
        email: `sa05-owner2-${runId}@test.local`,
        passwordHash: 'hash',
        name: 'SA05 Second Owner',
        role: ROLES.SUPER_ADMIN,
        isActive: true,
      },
    })
    owner2UserId = owner2.id

    const staffUser = await db.user.create({
      data: {
        email: `sa05-staff-${runId}@test.local`,
        passwordHash: 'hash',
        name: 'SA05 Staff',
        role: ROLES.EMPLOYEE,
        isActive: true,
      },
    })
    staffUserId = staffUser.id
    const staff = await db.employee.create({
      data: {
        userId: staffUser.id,
        employeeCode: `S5E${runId}`.slice(0, 16),
        status: 'ACTIVE',
      },
    })
    staffEmployeeId = staff.id
    await db.employeeCompanyAssignment.create({
      data: { employeeId: staff.id, companyId: companyBId, isPrimary: true },
    })
  })

  beforeEach(() => {
    unexpectedFetchCalls.length = 0
    vi.unstubAllGlobals()
    vi.stubGlobal('fetch', vi.fn(failClosedFetch))
    process.env.EMAIL_ENABLED = 'false'
    process.env.ENABLE_COMPANY_MAIL = 'true'
    process.env.COMPANY_MAIL_ENCRYPTION_KEY = testEncryptionKey
    process.env.ZOHO_REGION = 'in'
    process.env.ZOHO_CLIENT_ID = 'test-zoho-client-id'
    process.env.ZOHO_CLIENT_SECRET = 'test-zoho-client-secret'
    process.env.ZOHO_REDIRECT_URI = 'http://localhost:3001/api/company-mail/callback'
    process.env.COMPANY_MAIL_BACKGROUND_SYNC = 'true'
    process.env.COMPANY_MAIL_SYNC_INTERVAL_MS = '300000'
    currentSessionUserId = ownerUserId
  })

  afterEach(() => {
    const calls = [...unexpectedFetchCalls]
    unexpectedFetchCalls.length = 0
    vi.unstubAllGlobals()
    expect(calls, `Unexpected outbound fetch calls: ${calls.join(', ')}`).toEqual([])
  })

  afterAll(async () => {
    const companyIds = [companyAId, companyBId]
    const userIds = [ownerUserId, owner2UserId, staffUserId]
    try {
      await db.companyMailMessage.deleteMany({ where: { companyId: { in: companyIds } } })
      await db.companyMailOAuthState.deleteMany({ where: { companyId: { in: companyIds } } })
      await db.companyMailAccount.deleteMany({ where: { companyId: { in: companyIds } } })
      await db.auditLog.deleteMany({ where: { userId: { in: userIds } } })
      await db.employeeCompanyAssignment.deleteMany({ where: { companyId: { in: companyIds } } })
      await db.userCompanyScope.deleteMany({ where: { companyId: { in: companyIds } } })
      if (staffEmployeeId) {
        await db.employee.deleteMany({ where: { id: staffEmployeeId } })
      }
      await db.user.deleteMany({ where: { id: { in: userIds } } })
      await db.company.deleteMany({ where: { id: { in: companyIds } } })
    } finally {
      vi.unstubAllGlobals()
      process.env = originalEnv
      expect(unexpectedFetchCalls, `Unexpected outbound fetch calls: ${unexpectedFetchCalls.join(', ')}`).toEqual([])
    }
  })

  it('connects an independent SUPER_ADMIN without an Employee, preserves staff mailbox connect, and blocks shared/unassigned mailboxes', async () => {
    const ownerConnection = await connectMailbox({
      userId: ownerUserId,
      companyId: companyAId,
      zohoAccountId: ownerZohoAccountId,
      mailboxEmail: ownerMailbox,
      accessToken: ownerAccessToken,
      refreshToken: ownerRefreshToken,
    })
    ownerAccountId = ownerConnection.accountId

    const ownerState = await db.companyMailOAuthState.findUniqueOrThrow({
      where: { stateHash: hashOAuthState(ownerConnection.rawState) },
    })
    expect(ownerState.userId).toBe(ownerUserId)
    expect(ownerState.employeeId).toBeNull()
    expect(ownerState.companyId).toBe(companyAId)
    expect(ownerState.consumedAt).not.toBeNull()

    const ownerAccount = await db.companyMailAccount.findUniqueOrThrow({
      where: { id: ownerAccountId },
    })
    expect(ownerAccount.employeeId).toBeNull()
    expect(ownerAccount.userId).toBe(ownerUserId)
    expect(ownerAccount.companyId).toBe(companyAId)
    expect(ownerAccount.zohoAccountId).toBe(ownerZohoAccountId)
    expect(ownerAccount.mailboxEmail).toBe(ownerMailbox)
    expect(ownerAccount.status).toBe(COMPANY_MAIL_STATUS.CONNECTED)
    expect(ownerAccount.accessTokenEnc).not.toBeNull()
    expect(ownerAccount.accessTokenEnc).not.toContain(ownerAccessToken)
    expect(ownerAccount.refreshTokenEnc).not.toBeNull()
    expect(ownerAccount.refreshTokenEnc).not.toContain(ownerRefreshToken)
    expect(decryptMailToken(ownerAccount.accessTokenEnc ?? '')).toBe(ownerAccessToken)
    expect(decryptMailToken(ownerAccount.refreshTokenEnc ?? '')).toBe(ownerRefreshToken)

    // Replay of a consumed OAuth state is rejected.
    currentSessionUserId = ownerUserId
    const replayRes = await callbackGET(
      new Request(
        `http://localhost:3001/api/company-mail/callback?code=zcode&state=${encodeURIComponent(ownerConnection.rawState)}`
      )
    )
    expect(replayRes.status).toBe(400)

    // Independent owner gets all active companies for authorized connections and only own mailboxes.
    const ownerStatusRes = await statusGET()
    expect(ownerStatusRes.status).toBe(200)
    const ownerStatus = (await ownerStatusRes.json()) as StatusResponse
    expect(ownerStatus.data.canViewGlobal).toBe(true)
    expect(ownerStatus.data.disclosureText).toContain('SUPER_ADMIN may search and view')
    expect(ownerStatus.data.assignedCompanies.some((c) => c.id === companyAId)).toBe(true)
    expect(ownerStatus.data.assignedCompanies.some((c) => c.id === companyBId)).toBe(true)
    expect(ownerStatus.data.accounts.map((a) => a.id)).toContain(ownerAccountId)
    expect(ownerStatus.data.accounts.find((a) => a.id === ownerAccountId)?.unreadCount).toBe(0)
    expect(ownerStatus.data.totalUnread).toBe(0)
    expect(ownerStatus.data.backgroundSync).toEqual({ enabled: true, intervalSeconds: 300 })

    // Existing employee-linked mailbox connection remains supported.
    const staffConnection = await connectMailbox({
      userId: staffUserId,
      companyId: companyBId,
      zohoAccountId: staffZohoAccountId,
      mailboxEmail: staffMailbox,
      accessToken: staffAccessToken,
      refreshToken: staffRefreshToken,
    })
    staffAccountId = staffConnection.accountId
    const staffAccount = await db.companyMailAccount.findUniqueOrThrow({
      where: { id: staffAccountId },
    })
    expect(staffAccount.employeeId).toBe(staffEmployeeId)
    expect(staffAccount.userId).toBe(staffUserId)
    expect(staffAccount.companyId).toBe(companyBId)
    expect(staffAccount.mailboxEmail).toBe(staffMailbox)
    expect(decryptMailToken(staffAccount.accessTokenEnc ?? '')).toBe(staffAccessToken)

    const staffStatusRes = await statusGET()
    expect(staffStatusRes.status).toBe(200)
    const staffStatus = (await staffStatusRes.json()) as StatusResponse
    expect(staffStatus.data.canViewGlobal).toBe(false)
    expect(staffStatus.data.assignedCompanies.map((c) => c.id)).toEqual([companyBId])
    expect(staffStatus.data.accounts.map((a) => a.id)).toEqual([staffAccountId])

    // Staff cannot initiate connect for an unassigned company.
    const unassignedRes = await connectPOST(
      new Request('http://localhost:3001/api/company-mail/connect', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ companyId: companyAId, disclosureAccepted: true }),
      })
    )
    expect(unassignedRes.status).toBe(403)

    // Shared mailbox prevention also catches cross-type (owner vs employee) conflicts.
    currentSessionUserId = ownerUserId
    const conflictConnect = await connectPOST(
      new Request('http://localhost:3001/api/company-mail/connect', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ companyId: companyBId, disclosureAccepted: true }),
      })
    )
    expect(conflictConnect.status).toBe(200)
    const conflictJson = (await conflictConnect.json()) as { data: { authUrl: string } }
    const conflictState = new URL(conflictJson.data.authUrl).searchParams.get('state') ?? ''
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input)
        if (url.includes('/oauth/v2/token')) {
          return Response.json({
            access_token: 'conflict-token',
            refresh_token: 'conflict-refresh',
            expires_in: 3600,
            scope: disclosureScopes,
          })
        }
        if (url.includes('/api/accounts')) {
          return Response.json({
            data: [{ accountId: staffZohoAccountId, primaryEmailAddress: staffMailbox }],
          })
        }
        return new Response('Not found', { status: 404 })
      })
    )
    const conflictRes = await callbackGET(
      new Request(
        `http://localhost:3001/api/company-mail/callback?code=zcode&state=${encodeURIComponent(conflictState)}`
      )
    )
    expect(conflictRes.status).toBe(409)
  })

  it('syncs independent owner metadata forward-only, duplicate-safe, with unread counts and monitoring search', async () => {
    const ownerAccount = await db.companyMailAccount.findUniqueOrThrow({
      where: { id: ownerAccountId },
    })
    const afterConnectMs = ownerAccount.connectedAt.getTime() + 10_000
    const beforeConnectMs = ownerAccount.connectedAt.getTime() - 60_000

    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input)
      if (url.includes(`/accounts/${ownerZohoAccountId}/folders`)) {
        return Response.json({
          data: [
            { folderId: 'f-owner-inbox', folderName: 'Inbox', folderType: 'INBOX' },
            { folderId: 'f-owner-sent', folderName: 'Sent', folderType: 'SENT' },
            { folderId: 'f-owner-drafts', folderName: 'Drafts', folderType: 'DRAFTS' },
            { folderId: 'f-owner-trash', folderName: 'Trash', folderType: 'TRASH' },
          ],
        })
      }
      if (url.includes('folderId=f-owner-inbox')) {
        return Response.json({
          data: [
            {
              messageId: 'zmsg-owner-historic',
              fromAddress: 'old@external.example',
              toAddress: ownerMailbox,
              subject: 'Historic Owner Message',
              receivedTime: beforeConnectMs,
              hasAttachment: false,
            },
            {
              messageId: 'zmsg-owner-inbox-unread',
              fromAddress: 'client@external.example',
              toAddress: ownerMailbox,
              subject: 'Owner Unread Inquiry',
              receivedTime: afterConnectMs,
              hasAttachment: true,
            },
            {
              messageId: 'zmsg-owner-inbox-read',
              fromAddress: 'client2@external.example',
              toAddress: ownerMailbox,
              subject: 'Owner Read Update',
              receivedTime: afterConnectMs + 1000,
              hasAttachment: false,
              isRead: true,
            },
          ],
        })
      }
      if (url.includes('folderId=f-owner-sent')) {
        return Response.json({
          data: [
            {
              messageId: 'zmsg-owner-sent',
              fromAddress: ownerMailbox,
              toAddress: 'partner@external.example',
              subject: 'Owner Sent Proposal',
              sentDateInGMT: afterConnectMs + 2000,
              hasAttachment: false,
            },
          ],
        })
      }
      throw new Error(`Unexpected fetch during owner sync: ${url}`)
    })
    vi.stubGlobal('fetch', fetchMock)
    currentSessionUserId = ownerUserId

    const syncRes1 = await syncPOST(
      new Request('http://localhost:3001/api/company-mail/sync', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ mailAccountId: ownerAccountId }),
      })
    )
    expect(syncRes1.status).toBe(200)
    const syncJson1 = (await syncRes1.json()) as {
      data: { syncedCount: number; skippedHistoricCount: number }
    }
    expect(syncJson1.data).toEqual({ syncedCount: 3, skippedHistoricCount: 1 })

    const fetchedUrls = fetchMock.mock.calls.map((call) => String(call[0]))
    expect(fetchedUrls.some((url) => url.includes('f-owner-drafts'))).toBe(false)
    expect(fetchedUrls.some((url) => url.includes('f-owner-trash'))).toBe(false)

    const stored = await db.companyMailMessage.findMany({
      where: { mailAccountId: ownerAccountId },
      orderBy: { messageDate: 'asc' },
    })
    expect(stored).toHaveLength(3)
    for (const message of stored) {
      expect(message.employeeId).toBeNull()
      expect(message.companyId).toBe(companyAId)
    }
    expect(stored.find((m) => m.zohoMessageId === 'zmsg-owner-inbox-unread')?.isRead).toBe(false)
    expect(stored.find((m) => m.zohoMessageId === 'zmsg-owner-inbox-read')?.isRead).toBe(true)
    expect(stored.find((m) => m.zohoMessageId === 'zmsg-owner-sent')?.isRead).toBe(true)
    expect(stored.find((m) => m.zohoMessageId === 'zmsg-owner-sent')?.folder).toBe('SENT')

    // Duplicate manual sync is idempotent: same rows, no duplicates.
    const syncRes2 = await syncPOST(
      new Request('http://localhost:3001/api/company-mail/sync', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ mailAccountId: ownerAccountId }),
      })
    )
    expect(syncRes2.status).toBe(200)
    expect(await db.companyMailMessage.count({ where: { mailAccountId: ownerAccountId } })).toBe(3)

    const statusRes = await statusGET()
    const statusJson = (await statusRes.json()) as StatusResponse
    expect(statusJson.data.accounts.map((a) => a.id)).toEqual([ownerAccountId])
    expect(statusJson.data.accounts.find((a) => a.id === ownerAccountId)?.unreadCount).toBe(1)
    expect(statusJson.data.totalUnread).toBe(1)

    // Owner monitoring search returns own Inbox metadata including unread state.
    const searchRes = await messagesGET(
      new Request(
        `http://localhost:3001/api/company-mail/messages?companyId=${companyAId}&folder=INBOX&q=${encodeURIComponent('Owner Unread')}`
      )
    )
    expect(searchRes.status).toBe(200)
    const searchJson = (await searchRes.json()) as MessageListResponse
    expect(searchJson.total).toBe(1)
    expect(searchJson.data).toHaveLength(1)
    expect(searchJson.data[0].employeeId).toBeNull()
    expect(searchJson.data[0].companyId).toBe(companyAId)
    expect(searchJson.data[0].isRead).toBe(false)
  })

  it('runs configurable background refresh on cadence with per-mailbox lease, stale-lock recovery, and dedupe', async () => {
    const ownerAccount = await db.companyMailAccount.findUniqueOrThrow({
      where: { id: ownerAccountId },
    })

    // Fresh lease blocks concurrent manual sync and excludes account from background pass.
    await db.companyMailAccount.update({
      where: { id: ownerAccountId },
      data: {
        syncLockToken: 'lease-active',
        syncLockedAt: new Date(),
        lastSyncedAt: new Date(Date.now() - 10 * 60 * 1000),
      },
    })
    const blockedFetch = vi.fn(async (input: RequestInfo | URL) => {
      return new Response(`Unexpected provider fetch ${String(input)}`, { status: 500 })
    })
    vi.stubGlobal('fetch', blockedFetch)

    await expect(
      syncCompanyMailAccount(ownerAccountId, ownerUserId, { trigger: 'manual' })
    ).rejects.toMatchObject({ status: 409 })
    expect(blockedFetch).not.toHaveBeenCalled()

    const blockedPass = await runDueCompanyMailSyncs({
      now: new Date(),
      intervalMs: 300_000,
      limit: 50,
      accountIds: [ownerAccountId],
    })
    expect(blockedPass).toEqual({
      due: 0,
      attempted: 0,
      succeeded: 0,
      failed: 0,
      skippedLocked: 0,
    })
    expect(blockedFetch).not.toHaveBeenCalled()

    // Stale lease is reclaimed and background sync stores a new message without duplicates.
    await db.companyMailAccount.update({
      where: { id: ownerAccountId },
      data: {
        syncLockToken: 'lease-stale',
        syncLockedAt: new Date(Date.now() - 20 * 60 * 1000),
        lastSyncedAt: new Date(Date.now() - 10 * 60 * 1000),
      },
    })
    const afterConnectMs = ownerAccount.connectedAt.getTime() + 30_000
    const backgroundFetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input)
      if (url.includes(`/accounts/${ownerZohoAccountId}/folders`)) {
        return Response.json({
          data: [
            { folderId: 'f-owner-inbox', folderName: 'Inbox', folderType: 'INBOX' },
            { folderId: 'f-owner-sent', folderName: 'Sent', folderType: 'SENT' },
          ],
        })
      }
      if (url.includes('folderId=f-owner-inbox')) {
        return Response.json({
          data: [
            {
              messageId: 'zmsg-owner-background-new',
              fromAddress: 'background@external.example',
              toAddress: ownerMailbox,
              subject: 'Owner Background Refresh',
              receivedTime: afterConnectMs,
              hasAttachment: false,
            },
          ],
        })
      }
      if (url.includes('folderId=f-owner-sent')) {
        return Response.json({ data: [] })
      }
      return new Response('Not found', { status: 404 })
    })
    vi.stubGlobal('fetch', backgroundFetch)

    const backgroundPass = await runDueCompanyMailSyncs({
      now: new Date(),
      intervalMs: 300_000,
      limit: 50,
      accountIds: [ownerAccountId],
    })
    expect(backgroundPass.due).toBe(1)
    expect(backgroundPass.attempted).toBe(1)
    expect(backgroundPass.succeeded).toBe(1)
    expect(backgroundPass.failed).toBe(0)

    const backgroundMessage = await db.companyMailMessage.findUnique({
      where: {
        mailAccountId_zohoMessageId: {
          mailAccountId: ownerAccountId,
          zohoMessageId: 'zmsg-owner-background-new',
        },
      },
    })
    expect(backgroundMessage).toBeTruthy()
    expect(backgroundMessage?.employeeId).toBeNull()
    expect(backgroundMessage?.isRead).toBe(false)
    expect(await db.companyMailMessage.count({ where: { mailAccountId: ownerAccountId } })).toBe(4)

    const refreshedAccount = await db.companyMailAccount.findUniqueOrThrow({
      where: { id: ownerAccountId },
    })
    expect(refreshedAccount.syncLockToken).toBeNull()
    expect(refreshedAccount.syncLockedAt).toBeNull()
    expect(refreshedAccount.lastSyncStatus).toBe('SUCCESS')

    const syncAudits = await db.auditLog.findMany({
      where: { action: AUDIT_ACTIONS.COMPANY_MAIL_SYNC, entityId: ownerAccountId },
      orderBy: { createdAt: 'desc' },
    })
    const backgroundAudit = syncAudits.find((audit) => audit.meta?.includes('"trigger":"background"'))
    expect(backgroundAudit).toBeTruthy()
  })

  it('preserves global owner monitoring of employee mailboxes, owner-only unread clearing, strict staff isolation, and attachment-safe sending', async () => {
    const staffAccount = await db.companyMailAccount.findUniqueOrThrow({
      where: { id: staffAccountId },
    })
    const staffAfterConnectMs = staffAccount.connectedAt.getTime() + 10_000

    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input)
        if (url.includes(`/accounts/${staffZohoAccountId}/folders`)) {
          return Response.json({
            data: [
              { folderId: 'f-staff-inbox', folderName: 'Inbox', folderType: 'INBOX' },
              { folderId: 'f-staff-sent', folderName: 'Sent', folderType: 'SENT' },
            ],
          })
        }
        if (url.includes('folderId=f-staff-inbox')) {
          return Response.json({
            data: [
              {
                messageId: 'zmsg-staff-inbox-1',
                fromAddress: 'staffclient@external.example',
                toAddress: staffMailbox,
                subject: 'Staff Inbox Inquiry',
                receivedTime: staffAfterConnectMs,
                hasAttachment: true,
                isRead: false,
              },
            ],
          })
        }
        if (url.includes('folderId=f-staff-sent')) {
          return Response.json({ data: [] })
        }
        throw new Error(`Unexpected fetch during staff sync: ${url}`)
      })
    )
    currentSessionUserId = staffUserId
    const staffSyncRes = await syncPOST(
      new Request('http://localhost:3001/api/company-mail/sync', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ mailAccountId: staffAccountId }),
      })
    )
    expect(staffSyncRes.status).toBe(200)

    const staffMessage = await db.companyMailMessage.findUniqueOrThrow({
      where: {
        mailAccountId_zohoMessageId: {
          mailAccountId: staffAccountId,
          zohoMessageId: 'zmsg-staff-inbox-1',
        },
      },
    })
    expect(staffMessage.employeeId).toBe(staffEmployeeId)
    expect(staffMessage.companyId).toBe(companyBId)
    expect(staffMessage.isRead).toBe(false)

    const ownerUnreadMessage = await db.companyMailMessage.findUniqueOrThrow({
      where: {
        mailAccountId_zohoMessageId: {
          mailAccountId: ownerAccountId,
          zohoMessageId: 'zmsg-owner-inbox-unread',
        },
      },
    })
    const pngBytes = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])

    // Independent owner globally monitors employee mailbox Inbox/Sent metadata across companies.
    currentSessionUserId = ownerUserId
    const monitoredInboxRes = await messagesGET(
      new Request(
        `http://localhost:3001/api/company-mail/messages?companyId=${companyBId}&folder=INBOX&q=Staff%20Inbox`
      )
    )
    expect(monitoredInboxRes.status).toBe(200)
    const monitoredInbox = (await monitoredInboxRes.json()) as MessageListResponse
    expect(monitoredInbox.data).toHaveLength(1)
    expect(monitoredInbox.data[0].id).toBe(staffMessage.id)
    expect(monitoredInbox.data[0].companyId).toBe(companyBId)

    const monitoredSentRes = await messagesGET(
      new Request(
        `http://localhost:3001/api/company-mail/messages?companyId=${companyAId}&folder=SENT&q=Owner%20Sent`
      )
    )
    expect(monitoredSentRes.status).toBe(200)
    const monitoredSent = (await monitoredSentRes.json()) as MessageListResponse
    expect(monitoredSent.data).toHaveLength(1)
    expect(monitoredSent.data[0].subject).toBe('Owner Sent Proposal')

    // Live content and attachment access, plus owner read state isolation.
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input)
        if (url.endsWith('/messages/zmsg-staff-inbox-1/content')) {
          return Response.json({ data: { htmlContent: '<p>STAFF_CONFIDENTIAL_BODY</p>' } })
        }
        if (url.endsWith('/attachmentinfo')) {
          return Response.json({
            data: {
              attachments: [
                {
                  attachmentId: 'att-staff-1',
                  attachmentName: 'staff-secret.png',
                  attachmentSize: pngBytes.length,
                  contentType: 'image/png',
                },
              ],
            },
          })
        }
        if (url.endsWith('/attachments/att-staff-1')) {
          return new Response(pngBytes, {
            status: 200,
            headers: {
              'Content-Type': 'image/png',
              'Content-Disposition': 'inline; filename="staff-secret.png"',
            },
          })
        }
        if (url.endsWith('/messages/zmsg-owner-inbox-unread/content')) {
          return Response.json({ data: { htmlContent: '<p>CONFIDENTIAL_OWNER_BODY</p>' } })
        }
        if (url.endsWith('/attachmentinfo')) {
          return Response.json({ data: { attachments: [] } })
        }
        return new Response('Not found', { status: 404 })
      })
    )

    const monitoredDetailRes = await messageDetailGET(
      new Request(`http://localhost:3001/api/company-mail/messages/${staffMessage.id}`),
      { params: Promise.resolve({ id: staffMessage.id }) }
    )
    expect(monitoredDetailRes.status).toBe(200)
    const monitoredDetail = (await monitoredDetailRes.json()) as MessageDetailResponse
    expect(monitoredDetail.data.liveBodyAvailable).toBe(true)
    expect(monitoredDetail.data.liveContent?.htmlContent).toContain('STAFF_CONFIDENTIAL_BODY')
    expect(monitoredDetail.data.liveContent?.attachments[0]?.attachmentId).toBe('att-staff-1')
    expect(monitoredDetail.data.message.isRead).toBe(false)

    const staffStillUnread = await db.companyMailMessage.findUniqueOrThrow({
      where: { id: staffMessage.id },
    })
    expect(staffStillUnread.isRead).toBe(false)

    const attachmentRes = await attachmentGET(
      new Request(
        `http://localhost:3001/api/company-mail/messages/${staffMessage.id}/attachments/att-staff-1`
      ),
      { params: Promise.resolve({ id: staffMessage.id, attachmentId: 'att-staff-1' }) }
    )
    expect(attachmentRes.status).toBe(200)
    expect(attachmentRes.headers.get('Content-Type')).toBe('image/png')
    expect(attachmentRes.headers.get('X-Content-Type-Options')).toBe('nosniff')
    expect(attachmentRes.headers.get('Cache-Control')).toBe('no-store')
    expect((await attachmentRes.arrayBuffer()).byteLength).toBe(pngBytes.length)

    // Owner opening own unread message clears only the owner mailbox unread state.
    const ownerDetailRes = await messageDetailGET(
      new Request(`http://localhost:3001/api/company-mail/messages/${ownerUnreadMessage.id}`),
      { params: Promise.resolve({ id: ownerUnreadMessage.id }) }
    )
    expect(ownerDetailRes.status).toBe(200)
    const ownerDetail = (await ownerDetailRes.json()) as MessageDetailResponse
    expect(ownerDetail.data.message.isRead).toBe(true)
    expect(
      (await db.companyMailMessage.findUniqueOrThrow({ where: { id: ownerUnreadMessage.id } }))
        .isRead
    ).toBe(true)

    const ownerStatusAfterRead = (await (await statusGET()).json()) as StatusResponse
    // The background-refresh message from the prior test remains unread; only opened message clears.
    expect(ownerStatusAfterRead.data.totalUnread).toBe(1)
    expect(
      await db.companyMailMessage.count({
        where: { mailAccountId: ownerAccountId, isRead: false },
      })
    ).toBe(1)

    // Staff opening own unread message clears their own badge.
    currentSessionUserId = staffUserId
    const staffDetailRes = await messageDetailGET(
      new Request(`http://localhost:3001/api/company-mail/messages/${staffMessage.id}`),
      { params: Promise.resolve({ id: staffMessage.id }) }
    )
    expect(staffDetailRes.status).toBe(200)
    expect(
      (await db.companyMailMessage.findUniqueOrThrow({ where: { id: staffMessage.id } })).isRead
    ).toBe(true)
    const staffStatusAfterRead = (await (await statusGET()).json()) as StatusResponse
    expect(staffStatusAfterRead.data.totalUnread).toBe(0)

    // Strict staff isolation: only own mailbox messages, details, and management routes.
    const staffMessagesRes = await messagesGET(
      new Request('http://localhost:3001/api/company-mail/messages?pageSize=100')
    )
    expect(staffMessagesRes.status).toBe(200)
    const staffMessages = (await staffMessagesRes.json()) as MessageListResponse
    expect(staffMessages.data.length).toBeGreaterThan(0)
    expect(staffMessages.data.every((m) => m.companyId === companyBId)).toBe(true)
    expect(staffMessages.data.some((m) => m.id === staffMessage.id)).toBe(true)
    expect(staffMessages.data.some((m) => m.id === ownerUnreadMessage.id)).toBe(false)

    const staffOwnerDetailRes = await messageDetailGET(
      new Request(`http://localhost:3001/api/company-mail/messages/${ownerUnreadMessage.id}`),
      { params: Promise.resolve({ id: ownerUnreadMessage.id }) }
    )
    expect(staffOwnerDetailRes.status).toBe(403)

    const ownerAccountBefore = await db.companyMailAccount.findUniqueOrThrow({
      where: { id: ownerAccountId },
    })
    const staffAuditCountBefore = await db.auditLog.count({ where: { userId: staffUserId } })

    const staffDisconnectRes = await disconnectPOST(
      new Request('http://localhost:3001/api/company-mail/disconnect', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ mailAccountId: ownerAccountId }),
      })
    )
    expect(staffDisconnectRes.status).toBe(403)

    const staffBlockedSyncRes = await syncPOST(
      new Request('http://localhost:3001/api/company-mail/sync', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ mailAccountId: ownerAccountId }),
      })
    )
    expect(staffBlockedSyncRes.status).toBe(403)

    const staffSendRes = await sendPOST(
      new Request('http://localhost:3001/api/company-mail/send', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          mailAccountId: ownerAccountId,
          to: ['blocked@external.example'],
          subject: 'Unauthorized owner-mailbox send',
          content: 'Should not send',
        }),
      })
    )
    expect(staffSendRes.status).toBe(403)
    expect(await db.auditLog.count({ where: { userId: staffUserId } })).toBe(staffAuditCountBefore)
    expect(
      (await db.companyMailAccount.findUniqueOrThrow({ where: { id: ownerAccountId } })).updatedAt.getTime()
    ).toBe(ownerAccountBefore.updatedAt.getTime())

    // Another SUPER_ADMIN can monitor but cannot manage another mailbox.
    currentSessionUserId = owner2UserId
    const owner2Status = (await (await statusGET()).json()) as StatusResponse
    expect(owner2Status.data.accounts).toHaveLength(0)
    for (const route of ['disconnect', 'sync'] as const) {
      const res =
        route === 'disconnect'
          ? await disconnectPOST(
              new Request('http://localhost:3001/api/company-mail/disconnect', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ mailAccountId: ownerAccountId }),
              })
            )
          : await syncPOST(
              new Request('http://localhost:3001/api/company-mail/sync', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ mailAccountId: ownerAccountId }),
              })
            )
      expect(res.status).toBe(403)
    }
    const owner2SendRes = await sendPOST(
      new Request('http://localhost:3001/api/company-mail/send', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          mailAccountId: ownerAccountId,
          to: ['blocked@external.example'],
          subject: 'Unauthorized owner send',
          content: 'Should not send',
        }),
      })
    )
    expect(owner2SendRes.status).toBe(403)
    expect(await db.auditLog.count({ where: { userId: owner2UserId } })).toBe(0)

    // Owner sends via own mailbox with attachment; no HRMS user is created and body/attachment name are not stored.
    currentSessionUserId = ownerUserId
    const externalRecipient = `external-owner-${runId}@example.com`
    const recipientUsersBefore = await db.user.count({ where: { email: externalRecipient } })
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input)
        if (url.includes('/messages/attachments?uploadType=multipart')) {
          return Response.json({
            data: {
              storeName: 'store-owner-1',
              attachmentName: 'owner-secret.png',
              attachmentPath: '/attach/owner-1',
            },
          })
        }
        if (url.endsWith(`/accounts/${ownerZohoAccountId}/messages`)) {
          return Response.json({
            data: { messageId: 'zmsg-owner-sent-via-hrms', folderId: 'f-owner-sent' },
          })
        }
        return new Response('Not found', { status: 404 })
      })
    )
    const sendForm = new FormData()
    sendForm.set('mailAccountId', ownerAccountId)
    sendForm.set('to', externalRecipient)
    sendForm.set('subject', 'Owner Mailbox Send')
    sendForm.set('content', 'OWNER_SECRET_BODY_MUST_NOT_PERSIST')
    sendForm.set('mailFormat', 'plaintext')
    sendForm.append(
      'attachments',
      new File([pngBytes], 'owner-secret.png', { type: 'image/png' })
    )
    const ownerSendRes = await sendPOST(
      new Request('http://localhost:3001/api/company-mail/send', {
        method: 'POST',
        body: sendForm,
      })
    )
    expect(ownerSendRes.status).toBe(200)
    const sentMessage = await db.companyMailMessage.findUniqueOrThrow({
      where: {
        mailAccountId_zohoMessageId: {
          mailAccountId: ownerAccountId,
          zohoMessageId: 'zmsg-owner-sent-via-hrms',
        },
      },
    })
    expect(sentMessage.employeeId).toBeNull()
    expect(sentMessage.companyId).toBe(companyAId)
    expect(sentMessage.folder).toBe('SENT')
    expect(sentMessage.syncStatus).toBe('SENT_VIA_HRMS')
    expect(sentMessage.hasAttachments).toBe(true)
    expect(sentMessage.isRead).toBe(true)
    expect(await db.user.count({ where: { email: externalRecipient } })).toBe(recipientUsersBefore)
  })

  it('refreshes owner tokens, transitions revoked tokens to REAUTH_REQUIRED, disconnects cleanly, and keeps audits sanitized', async () => {
    // Expired access token refreshes transparently and stores the new token encrypted.
    await db.companyMailAccount.update({
      where: { id: ownerAccountId },
      data: {
        status: COMPANY_MAIL_STATUS.CONNECTED,
        accessTokenEnc: encryptMailToken(ownerAccessToken),
        refreshTokenEnc: encryptMailToken(ownerRefreshToken),
        tokenExpiresAt: new Date(Date.now() - 60_000),
      },
    })
    const refreshFetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input)
      if (url.endsWith('/oauth/v2/token')) {
        return Response.json({
          access_token: 'zoho-owner-refreshed-token',
          expires_in: 3600,
        })
      }
      if (url.includes(`/accounts/${ownerZohoAccountId}/folders`)) {
        return Response.json({
          data: [
            { folderId: 'f-owner-inbox', folderName: 'Inbox', folderType: 'INBOX' },
            { folderId: 'f-owner-sent', folderName: 'Sent', folderType: 'SENT' },
          ],
        })
      }
      if (url.includes('folderId=f-owner-inbox') || url.includes('folderId=f-owner-sent')) {
        return Response.json({ data: [] })
      }
      return new Response('Not found', { status: 404 })
    })
    vi.stubGlobal('fetch', refreshFetch)
    currentSessionUserId = ownerUserId

    const refreshSyncRes = await syncPOST(
      new Request('http://localhost:3001/api/company-mail/sync', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ mailAccountId: ownerAccountId }),
      })
    )
    expect(refreshSyncRes.status).toBe(200)
    const refreshedAccount = await db.companyMailAccount.findUniqueOrThrow({
      where: { id: ownerAccountId },
    })
    expect(refreshedAccount.accessTokenEnc).not.toBeNull()
    expect(refreshedAccount.accessTokenEnc).not.toContain('zoho-owner-refreshed-token')
    expect(decryptMailToken(refreshedAccount.accessTokenEnc ?? '')).toBe(
      'zoho-owner-refreshed-token'
    )
    expect(refreshedAccount.tokenExpiresAt?.getTime()).toBeGreaterThan(Date.now())

    // Revoked/invalid refresh token marks REAUTH_REQUIRED and clears tokens.
    await db.companyMailAccount.update({
      where: { id: ownerAccountId },
      data: {
        status: COMPANY_MAIL_STATUS.CONNECTED,
        accessTokenEnc: encryptMailToken(ownerAccessToken),
        refreshTokenEnc: encryptMailToken(ownerRefreshToken),
        tokenExpiresAt: new Date(Date.now() - 60_000),
      },
    })
    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        Response.json({ error: 'invalid_grant' }, { status: 401 })
      )
    )
    const revokedSyncRes = await syncPOST(
      new Request('http://localhost:3001/api/company-mail/sync', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ mailAccountId: ownerAccountId }),
      })
    )
    expect(revokedSyncRes.status).toBe(401)
    const reauthAccount = await db.companyMailAccount.findUniqueOrThrow({
      where: { id: ownerAccountId },
    })
    expect(reauthAccount.status).toBe(COMPANY_MAIL_STATUS.REAUTH_REQUIRED)
    expect(reauthAccount.accessTokenEnc).toBeNull()
    expect(reauthAccount.refreshTokenEnc).toBeNull()
    expect(reauthAccount.tokenExpiresAt).toBeNull()
    expect(reauthAccount.lastSyncError).toBeTruthy()
    expect(reauthAccount.lastSyncError).not.toContain(ownerRefreshToken)

    const syncAfterRevokeRes = await syncPOST(
      new Request('http://localhost:3001/api/company-mail/sync', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ mailAccountId: ownerAccountId }),
      })
    )
    expect(syncAfterRevokeRes.status).toBe(409)

    // Reconnect state for disconnect verification: connected tokens are revoked best-effort and cleared.
    await db.companyMailAccount.update({
      where: { id: ownerAccountId },
      data: {
        status: COMPANY_MAIL_STATUS.CONNECTED,
        accessTokenEnc: encryptMailToken('owner-disconnect-access'),
        refreshTokenEnc: encryptMailToken('owner-disconnect-refresh'),
        tokenExpiresAt: new Date(Date.now() + 3600_000),
        disconnectedAt: null,
        lastSyncError: null,
      },
    })
    const revokeBodies: string[] = []
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        revokeBodies.push(
          `${String(input)} ${typeof init?.body === 'string' ? init.body : ''}`
        )
        return Response.json({ ok: true })
      })
    )
    currentSessionUserId = ownerUserId
    const disconnectRes = await disconnectPOST(
      new Request('http://localhost:3001/api/company-mail/disconnect', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ mailAccountId: ownerAccountId }),
      })
    )
    expect(disconnectRes.status).toBe(200)
    expect(
      revokeBodies.some(
        (body) =>
          body.includes('/oauth/v2/token/revoke') &&
          body.includes('owner-disconnect-refresh')
      )
    ).toBe(true)
    const disconnectedAccount = await db.companyMailAccount.findUniqueOrThrow({
      where: { id: ownerAccountId },
    })
    expect(disconnectedAccount.status).toBe(COMPANY_MAIL_STATUS.DISCONNECTED)
    expect(disconnectedAccount.accessTokenEnc).toBeNull()
    expect(disconnectedAccount.refreshTokenEnc).toBeNull()
    expect(disconnectedAccount.tokenExpiresAt).toBeNull()
    expect(disconnectedAccount.syncLockToken).toBeNull()
    expect(disconnectedAccount.disconnectedAt).toBeTruthy()

    // SUPER_ADMIN still sees retained metadata history after owner disconnect.
    const retainedRes = await messagesGET(
      new Request(
        `http://localhost:3001/api/company-mail/messages?companyId=${companyAId}&pageSize=100`
      )
    )
    expect(retainedRes.status).toBe(200)
    const retained = (await retainedRes.json()) as MessageListResponse
    expect(retained.data.some((m) => m.id === ownerUnreadMessageId(retained))).toBe(true)

    // Sanitized metadata-only audit trail across owner and staff flows.
    const ownerAudits = await db.auditLog.findMany({
      where: { userId: ownerUserId },
      orderBy: { createdAt: 'asc' },
    })
    const actions = new Set(ownerAudits.map((audit) => audit.action))
    expect(actions.has(AUDIT_ACTIONS.COMPANY_MAIL_CONNECT_INITIATED)).toBe(true)
    expect(actions.has(AUDIT_ACTIONS.COMPANY_MAIL_CONNECTED)).toBe(true)
    expect(actions.has(AUDIT_ACTIONS.COMPANY_MAIL_SYNC)).toBe(true)
    expect(actions.has(AUDIT_ACTIONS.COMPANY_MAIL_SEND)).toBe(true)
    expect(actions.has(AUDIT_ACTIONS.COMPANY_MAIL_READ)).toBe(true)
    expect(actions.has(AUDIT_ACTIONS.COMPANY_MAIL_ATTACHMENT_DOWNLOAD)).toBe(true)
    expect(actions.has(AUDIT_ACTIONS.COMPANY_MAIL_DISCONNECTED)).toBe(true)

    const connectAudit = ownerAudits.find(
      (audit) => audit.action === AUDIT_ACTIONS.COMPANY_MAIL_CONNECTED
    )
    expect(connectAudit?.meta).toContain('INDEPENDENT_SUPER_ADMIN')

    const allMeta = ownerAudits.map((audit) => audit.meta ?? '').join('\n')
    expect(allMeta).not.toContain(ownerAccessToken)
    expect(allMeta).not.toContain(ownerRefreshToken)
    expect(allMeta).not.toContain('zoho-owner-refreshed-token')
    expect(allMeta).not.toContain('owner-disconnect-refresh')
    expect(allMeta).not.toContain(staffAccessToken)
    expect(allMeta).not.toContain(staffRefreshToken)
    expect(allMeta).not.toContain('CONFIDENTIAL_OWNER_BODY')
    expect(allMeta).not.toContain('OWNER_SECRET_BODY_MUST_NOT_PERSIST')
    expect(allMeta).not.toContain('owner-secret.png')
    expect(allMeta).not.toContain('staff-secret.png')
    expect(allMeta).not.toContain(testEncryptionKey)
    expect(allMeta).not.toContain('test-zoho-client-secret')
  })

  it('SA-05.1 rejects personal, mismatched, and unconfigured domains without overwriting tokens or history', async () => {
    const savedDomains = process.env.COMPANY_MAIL_ALLOWED_DOMAINS

    async function attemptCallback(email: string, zohoAccountId: string, companyId: string): Promise<number> {
      currentSessionUserId = owner2UserId
      const connectRes = await connectPOST(
        new Request('http://localhost:3001/api/company-mail/connect', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ companyId, disclosureAccepted: true }),
        })
      )
      expect(connectRes.status).toBe(200)
      const connectJson = (await connectRes.json()) as { data: { authUrl: string } }
      const rawState = new URL(connectJson.data.authUrl).searchParams.get('state') ?? ''

      vi.stubGlobal(
        'fetch',
        vi.fn(async (input: RequestInfo | URL) => {
          const url = String(input)
          if (url.includes('/oauth/v2/token')) {
            return Response.json({
              access_token: `rejected-access-${runId}`,
              refresh_token: `rejected-refresh-${runId}`,
              expires_in: 3600,
              scope: disclosureScopes,
            })
          }
          if (url.includes('/api/accounts')) {
            return Response.json({
              data: [{ accountId: zohoAccountId, primaryEmailAddress: email }],
            })
          }
          return new Response('Not found', { status: 404 })
        })
      )

      const res = await callbackGET(
        new Request(
          `http://localhost:3001/api/company-mail/callback?code=badcode&state=${encodeURIComponent(rawState)}`
        )
      )
      return res.status
    }

    try {
      // Personal email rejected
      expect(await attemptCallback(`owner2-${runId}@gmail.com`, `z-bad1-${runId}`, companyAId)).toBe(403)
      // Mismatched company domain rejected (company-b mailbox for company-a)
      expect(await attemptCallback(`owner2-${runId}@company-b.example`, `z-bad2-${runId}`, companyAId)).toBe(403)
      // Subdomain spoof rejected
      expect(await attemptCallback(`owner2-${runId}@sub.company-a.example`, `z-bad3-${runId}`, companyAId)).toBe(403)
      // Missing domain config fails closed
      delete process.env.COMPANY_MAIL_ALLOWED_DOMAINS
      expect(await attemptCallback(`owner2-${runId}@company-a.example`, `z-bad4-${runId}`, companyAId)).toBe(403)

      // Zero unauthorized CompanyMailAccount rows were created for owner2
      const badAccounts = await db.companyMailAccount.count({ where: { userId: owner2UserId } })
      expect(badAccounts).toBe(0)
    } finally {
      if (savedDomains !== undefined) {
        process.env.COMPANY_MAIL_ALLOWED_DOMAINS = savedDomains
      }
    }
  })

  it('SA-07 revalidates approved mailbox domains on send, manual sync, background sync, and token refresh without deleting history', async () => {
    const savedDomains = process.env.COMPANY_MAIL_ALLOWED_DOMAINS
    const savedAccount = await db.companyMailAccount.findUniqueOrThrow({
      where: { id: staffAccountId },
      select: {
        status: true,
        accessTokenEnc: true,
        refreshTokenEnc: true,
        tokenExpiresAt: true,
        lastSyncedAt: true,
        lastSyncStatus: true,
        lastSyncError: true,
      },
    })
    const messageCountBefore = await db.companyMailMessage.count({
      where: { mailAccountId: staffAccountId },
    })
    expect(messageCountBefore).toBeGreaterThan(0)

    const companyB = await db.company.findUniqueOrThrow({
      where: { id: companyBId },
      select: { code: true },
    })

    const fetchSpy = vi.fn(async (input: RequestInfo | URL) => {
      throw new Error(`Unexpected Zoho fetch after domain revocation: ${String(input)}`)
    })
    vi.stubGlobal('fetch', fetchSpy)

    try {
      // Revoke company B's previously approved domain (replace with a different domain).
      process.env.COMPANY_MAIL_ALLOWED_DOMAINS = JSON.stringify({
        [companyB.code]: ['revoked-replacement.example'],
      })

      // Ensure staff account is due for background sync and has an expired access token.
      await db.companyMailAccount.update({
        where: { id: staffAccountId },
        data: {
          status: COMPANY_MAIL_STATUS.CONNECTED,
          accessTokenEnc: encryptMailToken(staffAccessToken),
          refreshTokenEnc: encryptMailToken(staffRefreshToken),
          tokenExpiresAt: new Date(Date.now() - 60_000),
          lastSyncedAt: new Date(Date.now() - 10 * 60 * 1000),
          syncLockToken: null,
          syncLockedAt: null,
        },
      })

      // 1. Token refresh is blocked BEFORE calling Zoho.
      await expect(ensureValidZohoAccessToken(staffAccountId)).rejects.toMatchObject({
        status: 403,
        details: { domainPolicyBlocked: true },
      })
      expect(fetchSpy).not.toHaveBeenCalled()

      // 2. Send is blocked BEFORE uploading attachments or calling Zoho.
      currentSessionUserId = staffUserId
      const sendRes = await sendPOST(
        new Request('http://localhost:3001/api/company-mail/send', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            mailAccountId: staffAccountId,
            to: ['recipient@external.example'],
            subject: 'Should be blocked',
            content: 'Domain revoked test body',
            mailFormat: 'plaintext',
          }),
        })
      )
      expect(sendRes.status).toBe(403)
      expect(fetchSpy).not.toHaveBeenCalled()

      // 3. Manual sync is blocked and records sanitized domain_policy_rejected error.
      const manualSyncRes = await syncPOST(
        new Request('http://localhost:3001/api/company-mail/sync', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ mailAccountId: staffAccountId }),
        })
      )
      expect(manualSyncRes.status).toBe(403)
      expect(fetchSpy).not.toHaveBeenCalled()

      const afterManualSync = await db.companyMailAccount.findUniqueOrThrow({
        where: { id: staffAccountId },
        select: { lastSyncStatus: true, lastSyncError: true },
      })
      expect(afterManualSync.lastSyncStatus).toBe('FAILED')
      expect(afterManualSync.lastSyncError).toBe('domain_policy_rejected')

      // 4. Background sync is blocked without calling Zoho.
      const bgPass = await runDueCompanyMailSyncs({
        now: new Date(),
        intervalMs: 300_000,
        limit: 50,
        accountIds: [staffAccountId],
      })
      expect(bgPass).toEqual({
        due: 1,
        attempted: 1,
        succeeded: 0,
        failed: 1,
        skippedLocked: 0,
      })
      expect(fetchSpy).not.toHaveBeenCalled()

      // 5. Historical messages remain intact and visible to authorized Owner monitoring.
      expect(
        await db.companyMailMessage.count({ where: { mailAccountId: staffAccountId } })
      ).toBe(messageCountBefore)

      currentSessionUserId = ownerUserId
      const ownerReadRes = await messagesGET(
        new Request(
          `http://localhost:3001/api/company-mail/messages?companyId=${companyBId}&folder=INBOX`
        )
      )
      expect(ownerReadRes.status).toBe(200)
      const ownerReadJson = (await ownerReadRes.json()) as MessageListResponse
      expect(ownerReadJson.data.length).toBeGreaterThan(0)
    } finally {
      if (savedDomains !== undefined) {
        process.env.COMPANY_MAIL_ALLOWED_DOMAINS = savedDomains
      }
      await db.companyMailAccount.update({
        where: { id: staffAccountId },
        data: savedAccount,
      })
    }
  })

  function ownerUnreadMessageId(retained: MessageListResponse): string {
    const match = retained.data.find((m) => m.companyId === companyAId)
    return match?.id ?? ''
  }
})
