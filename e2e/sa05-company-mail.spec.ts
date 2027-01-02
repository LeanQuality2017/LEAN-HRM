import fs from 'node:fs'
import { createFreshRoleSession, deleteOwnedTestSessions } from './role-auth'
import path from 'node:path'
import { test, expect, type BrowserContext, type Page } from '@playwright/test'

const EVIDENCE_DIR = path.resolve(process.cwd(), 'local-backup', 'sa05-evidence')

const VIEWPORTS = [
  { width: 1440, height: 900, label: 'desktop' },
  { width: 390, height: 844, label: 'mobile' },
] as const

const DISCLOSURE_TEXT =
  'Company Mail is for approved official work mailboxes only. SUPER_ADMIN may search and view message metadata, content, and attachments across official company mailboxes. Personal mailboxes and personal use are prohibited.'

interface MockMessage {
  id: string
  mailAccountId: string
  companyId: string
  folder: string
  fromAddress: string
  toAddresses: string[]
  ccAddresses: string[]
  subject: string
  hasAttachments: boolean
  isRead: boolean
  messageDate: string
  syncStatus: string
  company: { id: string; code: string; name: string }
  mailAccount: { id: string; mailboxEmail: string; status: string }
  mailboxEmail: string
  accountStatus: string
}

function buildMessages(
  company: { id: string; code: string; name: string },
  accountId: string,
  mailboxEmail: string,
  messages: Array<{
    id: string
    folder: string
    subject: string
    fromAddress: string
    hasAttachments?: boolean
    unread?: boolean
  }>,
  unreadCleared: boolean
): MockMessage[] {
  const baseDate = '2026-12-24T08:00:00.000Z'
  return messages.map((m) => ({
    id: m.id,
    mailAccountId: accountId,
    companyId: company.id,
    folder: m.folder,
    fromAddress: m.fromAddress,
    toAddresses: [mailboxEmail],
    ccAddresses: [],
    subject: m.subject,
    hasAttachments: Boolean(m.hasAttachments),
    isRead: m.unread ? unreadCleared : true,
    messageDate: baseDate,
    syncStatus: m.folder === 'SENT' ? 'SENT_VIA_HRMS' : 'SYNCED',
    company,
    mailAccount: { id: accountId, mailboxEmail, status: 'CONNECTED' },
    mailboxEmail,
    accountStatus: 'CONNECTED',
  }))
}

async function dismissOnboardingIfVisible(page: Page): Promise<void> {
  const welcome = page.locator('[data-onboarding-dialog]')
  if (await welcome.isVisible().catch(() => false)) {
    await welcome.locator('[data-onboarding-action="remind-later"]').click()
    await expect(welcome).toBeHidden()
  }
  const modulePrompt = page.locator('[data-module-guide-prompt]')
  if (await modulePrompt.isVisible().catch(() => false)) {
    await modulePrompt.getByLabel('Dismiss module tutorial suggestion').click().catch(() => {})
  }
}

async function assertNoOverflow(page: Page, label: string): Promise<void> {
  const metrics = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    clientWidth: document.documentElement.clientWidth,
  }))
  expect(metrics.clientWidth, `${label} viewport width`).toBeGreaterThan(0)
  expect(metrics.scrollWidth, `${label} horizontal overflow`).toBeLessThanOrEqual(
    metrics.clientWidth + 1
  )
}

test.describe('SA-05 Company Mail owner support and monitoring UI', () => {
  test.beforeAll(() => {
    fs.mkdirSync(EVIDENCE_DIR, { recursive: true })
  })

  test('independent SUPER_ADMIN owner monitors own mailbox, unread state, sync, send, and disconnect at 1440px/390px', async ({
    browser,
  }) => {
    const company = { id: 'co-lqs', code: 'LQS', name: 'LeanQuality Solutions' }
    const otherCompany = { id: 'co-lke', code: 'LKE', name: 'Lean K Services' }
    const accountId = 'cmmock-owner-1'
    const mailboxEmail = 'owner@lqs.example'
    const state = {
      unreadCleared: false,
      disconnected: false,
      syncCalls: 0,
      sendCalls: 0,
      disconnectCalls: 0,
      connectCalls: 0,
      lastSendBody: '',
      messageIds: ['msg-inbox-1', 'msg-inbox-2', 'msg-sent-1'] as string[],
    }

    const ownedSessionIds: string[] = []
    try {
      for (const viewport of VIEWPORTS) {
        state.unreadCleared = false
        state.disconnected = false
        state.syncCalls = 0
        state.sendCalls = 0
        state.disconnectCalls = 0
        state.connectCalls = 0
        state.lastSendBody = ''

        const { storageState, sessionId } = await createFreshRoleSession(undefined, 'superadmin')
        expect(sessionId, `owner ${viewport.label} owned sessionId`).toBeTruthy()
        if (sessionId) ownedSessionIds.push(sessionId)

        let context: BrowserContext | null = null
        try {
          context = await browser.newContext({
            viewport: { width: viewport.width, height: viewport.height },
            storageState,
          })
          const page = await context.newPage()
          const consoleErrors: string[] = []
          const unexpectedExternalRequests: string[] = []
          page.on('console', (msg) => {
            if (msg.type() === 'error') consoleErrors.push(msg.text())
          })

          // Block any accidental external provider navigation/request in the browser context.
          await page.route('**/*', async (route) => {
            const reqUrl = new URL(route.request().url())
            if (reqUrl.hostname !== 'localhost' && reqUrl.hostname !== '127.0.0.1') {
              unexpectedExternalRequests.push(`${reqUrl.origin}${reqUrl.pathname}`)
              await route.abort()
              return
            }
            await route.continue()
          })

          await page.route('**/api/company-mail/**', async (route) => {
        const request = route.request()
        const url = new URL(request.url())
        const pathname = url.pathname

        if (pathname === '/api/company-mail/status') {
          const status = state.disconnected ? 'DISCONNECTED' : 'CONNECTED'
          const unreadCount = state.unreadCleared ? 0 : 1
          await route.fulfill({
            status: 200,
            contentType: 'application/json',
            body: JSON.stringify({
              ok: true,
              data: {
                disclosureText: DISCLOSURE_TEXT,
                zohoRegion: 'in',
                canViewGlobal: true,
                assignedCompanies: [
                  { ...company, isPrimary: true },
                  { ...otherCompany, isPrimary: false },
                ],
                allCompanies: [company, otherCompany],
                accounts: [
                  {
                    id: accountId,
                    companyId: company.id,
                    mailboxEmail,
                    zohoRegion: 'in',
                    status,
                    connectedAt: '2026-12-24T07:00:00.000Z',
                    connectedAtLabel: '2026-12-24T07:00:00.000Z',
                    lastSyncedAt: '2026-12-24T08:00:00.000Z',
                    lastSyncStatus: state.disconnected ? 'IDLE' : 'SUCCESS',
                    lastSyncError: null,
                    disconnectedAt: state.disconnected ? '2026-12-24T08:30:00.000Z' : null,
                    unreadCount: state.disconnected ? 0 : unreadCount,
                    company,
                  },
                ],
                totalUnread: state.disconnected ? 0 : unreadCount,
                backgroundSync: { enabled: true, intervalSeconds: 300 },
              },
            }),
          })
          return
        }

        if (pathname === '/api/company-mail/messages' && request.method() === 'GET') {
          const messages = buildMessages(
            company,
            accountId,
            mailboxEmail,
            [
              {
                id: 'msg-inbox-1',
                folder: 'INBOX',
                subject: 'Owner Unread Inquiry',
                fromAddress: 'client@external.example',
                hasAttachments: true,
                unread: true,
              },
              {
                id: 'msg-inbox-2',
                folder: 'INBOX',
                subject: 'Owner Read Update',
                fromAddress: 'client2@external.example',
              },
              {
                id: 'msg-sent-1',
                folder: 'SENT',
                subject: 'Owner Sent Proposal',
                fromAddress: mailboxEmail,
              },
            ],
            state.unreadCleared
          )
          const filtered = url.searchParams.get('folder')
            ? messages.filter((m) => m.folder === url.searchParams.get('folder'))
            : messages
          await route.fulfill({
            status: 200,
            contentType: 'application/json',
            body: JSON.stringify({
              ok: true,
              data: filtered,
              page: 1,
              pageSize: 20,
              total: filtered.length,
            }),
          })
          return
        }

        if (pathname === `/api/company-mail/messages/msg-inbox-1`) {
          state.unreadCleared = true
          const detail = buildMessages(
            company,
            accountId,
            mailboxEmail,
            [
              {
                id: 'msg-inbox-1',
                folder: 'INBOX',
                subject: 'Owner Unread Inquiry',
                fromAddress: 'client@external.example',
                hasAttachments: true,
                unread: true,
              },
            ],
            true
          )[0]
          await route.fulfill({
            status: 200,
            contentType: 'application/json',
            body: JSON.stringify({
              ok: true,
              data: {
                message: detail,
                liveBodyAvailable: true,
                liveContent: {
                  htmlContent: null,
                  textContent: 'Synthetic owner message body for UI verification.',
                  attachments: [
                    {
                      attachmentId: 'att-owner-1',
                      attachmentName: 'owner-report.png',
                      attachmentSize: 128,
                      contentType: 'image/png',
                    },
                  ],
                },
              },
            }),
          })
          return
        }

        if (pathname === '/api/company-mail/sync' && request.method() === 'POST') {
          state.syncCalls += 1
          await route.fulfill({
            status: 200,
            contentType: 'application/json',
            body: JSON.stringify({
              ok: true,
              data: { syncedCount: 2, skippedHistoricCount: 0 },
            }),
          })
          return
        }

        if (pathname === '/api/company-mail/send' && request.method() === 'POST') {
          state.sendCalls += 1
          state.lastSendBody = request.postData() ?? ''
          await route.fulfill({
            status: 200,
            contentType: 'application/json',
            body: JSON.stringify({ ok: true, data: { id: 'msg-sent-via-hrms' } }),
          })
          return
        }

        if (pathname === '/api/company-mail/disconnect' && request.method() === 'POST') {
          state.disconnectCalls += 1
          state.disconnected = true
          await route.fulfill({
            status: 200,
            contentType: 'application/json',
            body: JSON.stringify({ ok: true, data: { disconnected: true } }),
          })
          return
        }

        if (pathname === '/api/company-mail/connect' && request.method() === 'POST') {
          state.connectCalls += 1
          await route.fulfill({
            status: 200,
            contentType: 'application/json',
            body: JSON.stringify({
              ok: true,
              data: { authUrl: 'https://accounts.zoho.in/oauth/v2/auth?mock=1' },
            }),
          })
          return
        }

        await route.fulfill({
          status: 404,
          contentType: 'application/json',
          body: JSON.stringify({ ok: false, error: `Unmocked ${request.method()} ${pathname}` }),
        })
      })

      await page.goto('/company-mail', { waitUntil: 'networkidle' })
      await dismissOnboardingIfVisible(page)

      await expect(page.getByRole('heading', { level: 1, name: 'Company Mail' })).toBeVisible()
      await expect(page.getByText(DISCLOSURE_TEXT)).toBeVisible()
      await expect(page.getByText('Background refresh: every 5 min')).toBeVisible()

      // Disclosure acknowledgement enables connect without triggering navigation.
      const connectButton = page.getByRole('button', { name: 'Connect Zoho Mail' })
      await expect(connectButton).toBeDisabled()
      await page.locator('#disclosure-ack').click()
      await expect(connectButton).toBeEnabled()
      await page.locator('#disclosure-ack').click()
      expect(state.connectCalls).toBe(0)

      // Owned mailbox with unread badge and background refresh note.
      await expect(page.getByText('Your Connected Mailboxes')).toBeVisible()
      await expect(page.getByText('owner@lqs.example').first()).toBeVisible()
      await expect(page.getByText('CONNECTED', { exact: true })).toBeVisible()
      await expect(page.getByText('1 unread')).toHaveCount(2)
      await expect(page.getByPlaceholder('Search subject or email address...')).toBeVisible()
      await expect(page.getByText('All Companies')).toBeVisible()

      // Unread message indicator and attachment marker in the monitored list.
      const unreadRow = page.locator('tr', { hasText: 'Owner Unread Inquiry' })
      await expect(unreadRow).toBeVisible()
      await expect(unreadRow.getByText('Unread:')).toBeAttached()
      await expect(unreadRow).toContainText('(Attachment)')

      // Owner opens own unread message: live content, attachment link, unread clears.
      await unreadRow.click()
      const dialog = page.getByRole('dialog')
      await expect(dialog).toBeVisible()
      await expect(dialog.getByText('Owner Unread Inquiry')).toBeVisible()
      await expect(
        dialog.getByText('Synthetic owner message body for UI verification.')
      ).toBeVisible()
      await expect(dialog.getByRole('link', { name: 'owner-report.png' })).toBeVisible()
      await expect(dialog.getByRole('link', { name: 'owner-report.png' })).toHaveAttribute(
        'href',
        '/api/company-mail/messages/msg-inbox-1/attachments/att-owner-1'
      )
      await page.keyboard.press('Escape')
      await expect(dialog).toBeHidden()
      await expect(page.getByText('1 unread')).toHaveCount(0)
      await expect(page.getByText('Unread:')).toHaveCount(0)

      // Manual sync refreshes metadata and reports result.
      await page.getByRole('button', { name: 'Sync Now' }).click()
      await expect(page.getByText('Synced 2 new message(s).')).toBeVisible()
      expect(state.syncCalls).toBe(1)

      // Compose dialog sends through the connected owner mailbox with attachment.
      await page.getByRole('button', { name: 'Compose Email' }).click()
      const composeDialog = page.getByRole('dialog')
      await expect(composeDialog.getByText('Compose Company Email')).toBeVisible()
      await expect(composeDialog.getByLabel('From Mailbox')).toBeVisible()
      await expect(
        composeDialog.getByRole('button', { name: 'Send', exact: true })
      ).toBeEnabled()
      await composeDialog.locator('#send-to').fill('external.client@example.com')
      await composeDialog.locator('#send-subject').fill('Owner Approved Update')
      await composeDialog.locator('#send-body').fill('Synthetic owner send body.')
      await composeDialog.locator('#send-attachments').setInputFiles({
        name: 'owner-note.txt',
        mimeType: 'text/plain',
        buffer: Buffer.from('synthetic owner attachment'),
      })
      await composeDialog.getByRole('button', { name: 'Send', exact: true }).click()
      await expect(page.getByText('Email sent via your connected Zoho mailbox.')).toBeVisible()
      await expect(composeDialog).toBeHidden()
      expect(state.sendCalls).toBe(1)
      expect(state.lastSendBody).toContain('external.client@example.com')
      expect(state.lastSendBody).toContain('Owner Approved Update')
      expect(state.lastSendBody).toContain('owner-note.txt')

      // Disconnect removes connected actions while retained mail metadata stays visible.
      await page.getByRole('button', { name: 'Disconnect' }).click()
      await expect(
        page.getByText('Mailbox disconnected and OAuth tokens revoked.')
      ).toBeVisible()
      expect(state.disconnectCalls).toBe(1)
      await expect(page.getByText('DISCONNECTED', { exact: true })).toBeVisible()
      await expect(page.getByRole('button', { name: 'Sync Now' })).toHaveCount(0)
      await expect(page.getByRole('button', { name: 'Disconnect' })).toHaveCount(0)
      await expect(page.getByRole('button', { name: 'Compose Email' })).toHaveCount(0)
      await expect(page.locator('tr', { hasText: 'Owner Unread Inquiry' })).toBeVisible()

          await assertNoOverflow(page, `owner ${viewport.label}`)
          const mailboxesRegion = page.getByRole('region', { name: 'Connected mailboxes' })
          const messagesRegion = page.getByRole('region', { name: 'Company mail messages' })
          await expect(mailboxesRegion).toHaveAttribute('tabindex', '0')
          await expect(messagesRegion).toHaveAttribute('tabindex', '0')

          await page.screenshot({
            path: path.join(EVIDENCE_DIR, `sa05-owner-${viewport.width}.png`),
            fullPage: true,
          })

          if (viewport.width === 390) {
            await expect(page.getByText('Scroll horizontally to view all columns and actions.').first()).toBeVisible()
            const scrollResult = await Promise.all([
              mailboxesRegion.evaluate((el) => {
                const max = el.scrollWidth - el.clientWidth
                el.scrollLeft = max
                return { scrollWidth: el.scrollWidth, clientWidth: el.clientWidth, scrollLeft: el.scrollLeft }
              }),
              messagesRegion.evaluate((el) => {
                const max = el.scrollWidth - el.clientWidth
                el.scrollLeft = max
                return { scrollWidth: el.scrollWidth, clientWidth: el.clientWidth, scrollLeft: el.scrollLeft }
              }),
            ])
            expect(scrollResult[0].scrollLeft).toBeGreaterThan(0)
            expect(scrollResult[1].scrollLeft).toBeGreaterThan(0)
            await expect(mailboxesRegion.getByText('DISCONNECTED', { exact: true })).toBeVisible()
            await expect(messagesRegion.getByText('Owner Unread Inquiry')).toBeVisible()
            await page.screenshot({
              path: path.join(EVIDENCE_DIR, `sa05-owner-390-scrolled.png`),
              fullPage: true,
            })
          }

          expect(unexpectedExternalRequests, `owner ${viewport.label} external requests`).toEqual([])
          expect(consoleErrors, `owner ${viewport.label} console errors`).toEqual([])
        } finally {
          await context?.close().catch(() => {})
        }
      }
    } finally {
      await deleteOwnedTestSessions(ownedSessionIds)
    }
  })

  test('staff mailbox view is company-scoped and shows own unread badge at 1440px/390px', async ({
    browser,
  }) => {
    const company = { id: 'co-lke', code: 'LKE', name: 'Lean K Services' }
    const accountId = 'cmmock-staff-1'
    const mailboxEmail = 'staff@lke.example'
    const state = { unreadCleared: false }
    const ownedSessionIds: string[] = []

    try {
      for (const viewport of VIEWPORTS) {
        state.unreadCleared = false
        const { storageState, sessionId } = await createFreshRoleSession(undefined, 'employee')
        expect(sessionId, `staff ${viewport.label} owned sessionId`).toBeTruthy()
        if (sessionId) ownedSessionIds.push(sessionId)

        let context: BrowserContext | null = null
        try {
          context = await browser.newContext({
            viewport: { width: viewport.width, height: viewport.height },
            storageState,
          })
          const page = await context.newPage()
          const consoleErrors: string[] = []
          const unexpectedExternalRequests: string[] = []
          page.on('console', (msg) => {
            if (msg.type() === 'error') consoleErrors.push(msg.text())
          })

          await page.route('**/*', async (route) => {
            const reqUrl = new URL(route.request().url())
            if (reqUrl.hostname !== 'localhost' && reqUrl.hostname !== '127.0.0.1') {
              unexpectedExternalRequests.push(`${reqUrl.origin}${reqUrl.pathname}`)
              await route.abort()
              return
            }
            await route.continue()
          })

          await page.route('**/api/company-mail/**', async (route) => {
        const request = route.request()
        const url = new URL(request.url())
        const pathname = url.pathname

        if (pathname === '/api/company-mail/status') {
          const unreadCount = state.unreadCleared ? 0 : 1
          await route.fulfill({
            status: 200,
            contentType: 'application/json',
            body: JSON.stringify({
              ok: true,
              data: {
                disclosureText: DISCLOSURE_TEXT,
                zohoRegion: 'in',
                canViewGlobal: false,
                assignedCompanies: [{ ...company, isPrimary: true }],
                allCompanies: [],
                accounts: [
                  {
                    id: accountId,
                    companyId: company.id,
                    mailboxEmail,
                    zohoRegion: 'in',
                    status: 'CONNECTED',
                    connectedAt: '2026-12-24T07:00:00.000Z',
                    lastSyncedAt: '2026-12-24T08:00:00.000Z',
                    lastSyncStatus: 'SUCCESS',
                    lastSyncError: null,
                    unreadCount,
                    company,
                  },
                ],
                totalUnread: unreadCount,
                backgroundSync: { enabled: true, intervalSeconds: 300 },
              },
            }),
          })
          return
        }

        if (pathname === '/api/company-mail/messages' && request.method() === 'GET') {
          const messages = buildMessages(
            company,
            accountId,
            mailboxEmail,
            [
              {
                id: 'msg-staff-1',
                folder: 'INBOX',
                subject: 'Staff Inbox Inquiry',
                fromAddress: 'customer@external.example',
                unread: true,
              },
            ],
            state.unreadCleared
          )
          await route.fulfill({
            status: 200,
            contentType: 'application/json',
            body: JSON.stringify({
              ok: true,
              data: messages,
              page: 1,
              pageSize: 20,
              total: messages.length,
            }),
          })
          return
        }

        if (pathname === '/api/company-mail/messages/msg-staff-1') {
          state.unreadCleared = true
          const message = buildMessages(
            company,
            accountId,
            mailboxEmail,
            [
              {
                id: 'msg-staff-1',
                folder: 'INBOX',
                subject: 'Staff Inbox Inquiry',
                fromAddress: 'customer@external.example',
                unread: true,
              },
            ],
            true
          )[0]
          await route.fulfill({
            status: 200,
            contentType: 'application/json',
            body: JSON.stringify({
              ok: true,
              data: {
                message,
                liveBodyAvailable: true,
                liveContent: {
                  htmlContent: null,
                  textContent: 'Synthetic staff message body.',
                  attachments: [],
                },
              },
            }),
          })
          return
        }

        await route.fulfill({
          status: 404,
          contentType: 'application/json',
          body: JSON.stringify({ ok: false, error: `Unmocked ${request.method()} ${pathname}` }),
        })
      })

      await page.goto('/company-mail', { waitUntil: 'networkidle' })
      await dismissOnboardingIfVisible(page)

      await expect(page.getByRole('heading', { level: 1, name: 'Company Mail' })).toBeVisible()
      await expect(page.getByText('My Company Mail')).toBeVisible()
      await expect(page.getByText('Company-Scoped Mail Search (Super Admin)')).toHaveCount(0)
      await expect(page.getByText('All Companies')).toHaveCount(0)
      await expect(page.getByText('staff@lke.example').first()).toBeVisible()
      await expect(page.getByText('1 unread')).toHaveCount(2)

      const row = page.locator('tr', { hasText: 'Staff Inbox Inquiry' })
      await expect(row).toBeVisible()
      await row.click()
      const dialog = page.getByRole('dialog')
      await expect(dialog.getByText('Synthetic staff message body.')).toBeVisible()
      await page.keyboard.press('Escape')
      await expect(dialog).toBeHidden()
      await expect(page.getByText('1 unread')).toHaveCount(0)

          await assertNoOverflow(page, `staff ${viewport.label}`)
          await page.screenshot({
            path: path.join(EVIDENCE_DIR, `sa05-staff-${viewport.width}.png`),
            fullPage: true,
          })
          expect(unexpectedExternalRequests, `staff ${viewport.label} external requests`).toEqual([])
          expect(consoleErrors, `staff ${viewport.label} console errors`).toEqual([])
        } finally {
          await context?.close().catch(() => {})
        }
      }
    } finally {
      await deleteOwnedTestSessions(ownedSessionIds)
    }
  })
})
