import { ApiError } from '@/lib/api-auth'
import { MAX_DOCUMENT_SIZE } from '@/lib/documents/constants'

const MAX_ZOHO_ATTACHMENT_DOWNLOAD_BYTES = MAX_DOCUMENT_SIZE * 2

export const ZOHO_REGIONS = {
  com: {
    accountsBase: 'https://accounts.zoho.com',
    mailApiBase: 'https://mail.zoho.com/api',
  },
  in: {
    accountsBase: 'https://accounts.zoho.in',
    mailApiBase: 'https://mail.zoho.in/api',
  },
  eu: {
    accountsBase: 'https://accounts.zoho.eu',
    mailApiBase: 'https://mail.zoho.eu/api',
  },
  'com.au': {
    accountsBase: 'https://accounts.zoho.com.au',
    mailApiBase: 'https://mail.zoho.com.au/api',
  },
  jp: {
    accountsBase: 'https://accounts.zoho.jp',
    mailApiBase: 'https://mail.zoho.jp/api',
  },
  ca: {
    accountsBase: 'https://accounts.zohocloud.ca',
    mailApiBase: 'https://mail.zohocloud.ca/api',
  },
} as const

export type ZohoRegion = keyof typeof ZOHO_REGIONS

/**
 * Narrowest Zoho Mail OAuth scopes required for:
 * - Reading connected account ID & primary email (ZohoMail.accounts.READ)
 * - Resolving Inbox & Sent folder IDs (ZohoMail.folders.READ)
 * - Reading Inbox/Sent metadata, live body & attachments (ZohoMail.messages.READ)
 * - Sending email & uploading outbound attachments (ZohoMail.messages.CREATE)
 * Avoids broad *.ALL scopes.
 */
export const ZOHO_MAIL_SCOPES = [
  'ZohoMail.accounts.READ',
  'ZohoMail.folders.READ',
  'ZohoMail.messages.READ',
  'ZohoMail.messages.CREATE',
] as const

export const ZOHO_MAIL_SCOPE_STRING = ZOHO_MAIL_SCOPES.join(',')

export function getZohoRegion(): ZohoRegion {
  const raw = (process.env.ZOHO_REGION || 'in').trim().toLowerCase()
  if (raw in ZOHO_REGIONS) {
    return raw as ZohoRegion
  }
  throw new ApiError(500, `Unsupported ZOHO_REGION configuration: ${raw}`)
}

export function getZohoEndpoints(region: ZohoRegion) {
  return ZOHO_REGIONS[region]
}

function getZohoOAuthClientConfig() {
  const clientId = process.env.ZOHO_CLIENT_ID?.trim()
  const clientSecret = process.env.ZOHO_CLIENT_SECRET?.trim()
  const baseUrl = process.env.NEXTAUTH_URL?.trim()?.replace(/\/+$/, '')
  const redirectUri =
    process.env.ZOHO_REDIRECT_URI?.trim() ||
    (baseUrl ? `${baseUrl}/api/company-mail/callback` : '')

  if (!clientId || !clientSecret || !redirectUri) {
    throw new ApiError(500, 'Zoho Mail OAuth client is not configured')
  }

  return { clientId, clientSecret, redirectUri }
}

export function buildZohoAuthUrl(state: string, region: ZohoRegion): string {
  const { clientId, redirectUri } = getZohoOAuthClientConfig()
  const { accountsBase } = getZohoEndpoints(region)

  const params = new URLSearchParams({
    scope: ZOHO_MAIL_SCOPE_STRING,
    client_id: clientId,
    response_type: 'code',
    access_type: 'offline',
    prompt: 'consent',
    redirect_uri: redirectUri,
    state,
  })

  return `${accountsBase}/oauth/v2/auth?${params.toString()}`
}

export interface ZohoTokenResponse {
  accessToken: string
  refreshToken: string | null
  expiresInSec: number
  scope: string
}

export async function exchangeZohoCode(code: string, region: ZohoRegion): Promise<ZohoTokenResponse> {
  const { clientId, clientSecret, redirectUri } = getZohoOAuthClientConfig()
  const { accountsBase } = getZohoEndpoints(region)

  const body = new URLSearchParams({
    code,
    client_id: clientId,
    client_secret: clientSecret,
    redirect_uri: redirectUri,
    grant_type: 'authorization_code',
  })

  const res = await fetch(`${accountsBase}/oauth/v2/token`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: body.toString(),
  })

  const payload = (await res.json().catch(() => ({}))) as Record<string, unknown>
  if (!res.ok || typeof payload.access_token !== 'string' || !payload.access_token) {
    const errCode = typeof payload.error === 'string' ? payload.error : `http_${res.status}`
    throw new ApiError(502, `Zoho OAuth token exchange failed (${errCode})`)
  }

  return {
    accessToken: payload.access_token,
    refreshToken: typeof payload.refresh_token === 'string' && payload.refresh_token ? payload.refresh_token : null,
    expiresInSec: typeof payload.expires_in === 'number' && payload.expires_in > 0 ? payload.expires_in : 3600,
    scope: typeof payload.scope === 'string' && payload.scope ? payload.scope : ZOHO_MAIL_SCOPE_STRING,
  }
}

export async function refreshZohoAccessToken(
  refreshToken: string,
  region: ZohoRegion
): Promise<{ accessToken: string; expiresInSec: number }> {
  const { clientId, clientSecret } = getZohoOAuthClientConfig()
  const { accountsBase } = getZohoEndpoints(region)

  const body = new URLSearchParams({
    refresh_token: refreshToken,
    client_id: clientId,
    client_secret: clientSecret,
    grant_type: 'refresh_token',
  })

  const res = await fetch(`${accountsBase}/oauth/v2/token`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: body.toString(),
  })

  const payload = (await res.json().catch(() => ({}))) as Record<string, unknown>
  if (!res.ok || typeof payload.access_token !== 'string' || !payload.access_token) {
    const errCode = typeof payload.error === 'string' ? payload.error : `http_${res.status}`
    const isAuthRevoked = errCode === 'invalid_grant' || errCode === 'invalid_token' || res.status === 401
    throw new ApiError(isAuthRevoked ? 401 : 502, `Zoho token refresh failed (${errCode})`, {
      reauthRequired: isAuthRevoked,
    })
  }

  return {
    accessToken: payload.access_token,
    expiresInSec: typeof payload.expires_in === 'number' && payload.expires_in > 0 ? payload.expires_in : 3600,
  }
}

export async function revokeZohoToken(token: string, region: ZohoRegion): Promise<void> {
  const { accountsBase } = getZohoEndpoints(region)
  try {
    const body = new URLSearchParams({ token })
    await fetch(`${accountsBase}/oauth/v2/token/revoke`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: body.toString(),
    })
  } catch {
    // Best-effort remote revocation; local tokens are always deleted regardless
  }
}

export interface ZohoAccountProfile {
  zohoAccountId: string
  mailboxEmail: string
}

export async function fetchZohoAccountProfile(
  accessToken: string,
  region: ZohoRegion
): Promise<ZohoAccountProfile> {
  const { mailApiBase } = getZohoEndpoints(region)
  const res = await fetch(`${mailApiBase}/accounts`, {
    headers: { Authorization: `Zoho-oauthtoken ${accessToken}` },
  })

  const payload = (await res.json().catch(() => ({}))) as {
    data?: Array<{
      accountId?: string | number
      primaryEmailAddress?: string
      incomingUserName?: string
      mailboxAddress?: string
    }>
  }

  if (!res.ok || !Array.isArray(payload.data) || payload.data.length === 0) {
    throw new ApiError(502, `Failed to fetch Zoho Mail account profile (http_${res.status})`)
  }

  const primary = payload.data[0]
  const zohoAccountId = primary.accountId != null ? String(primary.accountId).trim() : ''
  const mailboxEmail = (
    primary.primaryEmailAddress ||
    primary.mailboxAddress ||
    primary.incomingUserName ||
    ''
  )
    .trim()
    .toLowerCase()

  if (!zohoAccountId || !mailboxEmail) {
    throw new ApiError(502, 'Zoho Mail account profile is missing accountId or email address')
  }

  return { zohoAccountId, mailboxEmail }
}

export interface ZohoInboxSentFolders {
  inboxFolderId: string | null
  sentFolderId: string | null
}

export async function fetchZohoInboxAndSentFolders(
  accessToken: string,
  zohoAccountId: string,
  region: ZohoRegion
): Promise<ZohoInboxSentFolders> {
  const { mailApiBase } = getZohoEndpoints(region)
  const res = await fetch(`${mailApiBase}/accounts/${encodeURIComponent(zohoAccountId)}/folders`, {
    headers: { Authorization: `Zoho-oauthtoken ${accessToken}` },
  })

  const payload = (await res.json().catch(() => ({}))) as {
    data?: Array<{
      folderId?: string | number
      folderName?: string
      folderType?: string
    }>
  }

  if (!res.ok || !Array.isArray(payload.data)) {
    throw new ApiError(res.status === 401 ? 401 : 502, `Failed to list Zoho folders (http_${res.status})`)
  }

  let inboxFolderId: string | null = null
  let sentFolderId: string | null = null

  for (const folder of payload.data) {
    const fType = (folder.folderType || '').trim().toUpperCase()
    const fName = (folder.folderName || '').trim().toUpperCase()
    const fId = folder.folderId != null ? String(folder.folderId).trim() : ''
    if (!fId) continue

    if (!inboxFolderId && (fType === 'INBOX' || fName === 'INBOX')) {
      inboxFolderId = fId
    } else if (!sentFolderId && (fType === 'SENT' || fName === 'SENT')) {
      sentFolderId = fId
    }
  }

  return { inboxFolderId, sentFolderId }
}

/**
 * Resolves a numeric Zoho Sent folder ID when Zoho's send response omitted
 * folderId (stored as literal "SENT").
 */
export async function resolveZohoSentFolderId(
  accessToken: string,
  zohoAccountId: string,
  region: ZohoRegion,
  currentFolderId: string | null | undefined
): Promise<string> {
  const trimmed = (currentFolderId ?? '').trim()
  if (trimmed && trimmed.toUpperCase() !== 'SENT') {
    return trimmed
  }
  const { sentFolderId } = await fetchZohoInboxAndSentFolders(accessToken, zohoAccountId, region)
  if (!sentFolderId) {
    throw new ApiError(502, 'Unable to resolve Zoho Sent folder ID')
  }
  return sentFolderId
}

export interface ZohoMessageMetadata {
  zohoMessageId: string
  zohoFolderId: string
  fromAddress: string
  toAddresses: string[]
  ccAddresses: string[]
  subject: string
  hasAttachments: boolean
  isRead: boolean
  messageDate: Date
}

function parseZohoBoolean(raw: unknown): boolean | null {
  if (typeof raw === 'boolean') return raw
  if (typeof raw === 'number') return raw !== 0
  if (typeof raw === 'string') {
    const normalized = raw.trim().toLowerCase()
    if (['true', '1', 'yes'].includes(normalized)) return true
    if (['false', '0', 'no'].includes(normalized)) return false
  }
  return null
}

function parseZohoReadState(row: Record<string, unknown>): boolean {
  const direct = parseZohoBoolean(row.isRead ?? row.read)
  if (direct !== null) return direct
  const unread = parseZohoBoolean(row.isUnread ?? row.unread)
  if (unread !== null) return !unread
  // Provider metadata omitted read state: treat newly discovered mail as unread
  // until the mailbox owner opens it (SENT is always marked read during sync).
  return false
}

function decodeAddressHtmlEntities(value: string): string {
  return value
    .replace(/&lt;|&#0*60;|&#x0*3c;/gi, '<')
    .replace(/&gt;|&#0*62;|&#x0*3e;/gi, '>')
    .replace(/&quot;|&#0*34;|&#x0*22;/gi, '"')
    .replace(/&#0*39;|&apos;|&#x0*27;/gi, "'")
    .replace(/&amp;/gi, '&')
}

function extractNormalizedEmail(rawPart: string): string | null {
  const decoded = decodeAddressHtmlEntities(rawPart)
  const match = decoded.match(/<([^>]+)>/)
  const addr = (match ? match[1] : decoded)
    .replace(/^["'\s]+|["'\s]+$/g, '')
    .toLowerCase()
  return addr && addr.includes('@') ? addr : null
}

export function parseEmailAddressList(raw: unknown): string[] {
  if (!raw) return []
  const items = Array.isArray(raw) ? raw : [raw]
  const out: string[] = []
  for (const item of items) {
    if (typeof item === 'string') {
      for (const part of decodeAddressHtmlEntities(item).split(',')) {
        const addr = extractNormalizedEmail(part)
        if (addr) {
          out.push(addr)
        }
      }
    } else if (item && typeof item === 'object') {
      const rec = item as Record<string, unknown>
      const addrVal = rec.address ?? rec.mailId ?? rec.email
      if (typeof addrVal === 'string') {
        const addr = extractNormalizedEmail(addrVal)
        if (addr) {
          out.push(addr)
        }
      }
    }
  }
  return Array.from(new Set(out))
}

function parseSingleEmailAddress(raw: unknown): string {
  const list = parseEmailAddressList(raw)
  if (list.length > 0) return list[0]
  if (typeof raw === 'string') return raw.trim().toLowerCase()
  return ''
}

function parseZohoTimestamp(raw: unknown): Date | null {
  if (typeof raw === 'number' && Number.isFinite(raw) && raw > 0) {
    return new Date(raw)
  }
  if (typeof raw === 'string' && raw.trim()) {
    const asNum = Number(raw)
    if (Number.isFinite(asNum) && asNum > 0) {
      return new Date(asNum)
    }
    const d = new Date(raw)
    if (!Number.isNaN(d.getTime())) return d
  }
  return null
}

/**
 * Fetches metadata ONLY for messages in a specific Zoho folder (INBOX or SENT).
 * Explicitly discards any summary/snippet/body fields returned by Zoho.
 */
export async function fetchZohoFolderMessages(
  accessToken: string,
  zohoAccountId: string,
  folderId: string,
  region: ZohoRegion,
  options?: { limit?: number; start?: number }
): Promise<ZohoMessageMetadata[]> {
  const { mailApiBase } = getZohoEndpoints(region)
  const limit = Math.min(Math.max(options?.limit ?? 50, 1), 100)
  const start = Math.max(options?.start ?? 1, 1)

  const url = `${mailApiBase}/accounts/${encodeURIComponent(zohoAccountId)}/messages/view?folderId=${encodeURIComponent(folderId)}&limit=${limit}&start=${start}`
  const res = await fetch(url, {
    headers: { Authorization: `Zoho-oauthtoken ${accessToken}` },
  })

  const payload = (await res.json().catch(() => ({}))) as {
    data?: Array<Record<string, unknown>>
  }

  if (!res.ok) {
    throw new ApiError(res.status === 401 ? 401 : 502, `Failed to list Zoho messages (http_${res.status})`)
  }

  if (!Array.isArray(payload.data)) {
    return []
  }

  const results: ZohoMessageMetadata[] = []
  for (const row of payload.data) {
    const msgId = row.messageId != null ? String(row.messageId).trim() : ''
    if (!msgId) continue

    const messageDate =
      parseZohoTimestamp(row.sentDateInGMT) ??
      parseZohoTimestamp(row.receivedTime) ??
      new Date()

    const fromAddress = parseSingleEmailAddress(row.fromAddress ?? row.sender)
    const toAddresses = parseEmailAddressList(row.toAddress)
    const ccAddresses = parseEmailAddressList(row.ccAddress)
    const subject = typeof row.subject === 'string' && row.subject.trim() ? row.subject.trim() : '(No Subject)'
    const hasAttachments = Boolean(
      row.hasAttachment === true ||
      row.hasAttachment === '1' ||
      row.hasAttachment === 1 ||
      row.hasAttachments === true
    )
    const isRead = parseZohoReadState(row)

    results.push({
      zohoMessageId: msgId,
      zohoFolderId: folderId,
      fromAddress,
      toAddresses,
      ccAddresses,
      subject,
      hasAttachments,
      isRead,
      messageDate,
    })
  }

  return results
}

export interface LiveAttachmentMetadata {
  attachmentId: string
  attachmentName: string
  attachmentSize: number
  contentType: string
}

export interface LiveMessageContent {
  htmlContent: string | null
  textContent: string | null
  attachments: LiveAttachmentMetadata[]
}

export async function fetchZohoMessageContent(
  accessToken: string,
  zohoAccountId: string,
  folderId: string,
  zohoMessageId: string,
  region: ZohoRegion
): Promise<LiveMessageContent> {
  const { mailApiBase } = getZohoEndpoints(region)
  const baseMsgUrl = `${mailApiBase}/accounts/${encodeURIComponent(zohoAccountId)}/folders/${encodeURIComponent(folderId)}/messages/${encodeURIComponent(zohoMessageId)}`

  const [contentRes, attachRes] = await Promise.all([
    fetch(`${baseMsgUrl}/content`, {
      headers: { Authorization: `Zoho-oauthtoken ${accessToken}` },
    }),
    fetch(`${baseMsgUrl}/attachmentinfo`, {
      headers: { Authorization: `Zoho-oauthtoken ${accessToken}` },
    }),
  ])

  if (!contentRes.ok) {
    throw new ApiError(
      contentRes.status === 401 ? 401 : contentRes.status === 404 ? 404 : 502,
      `Failed to fetch live message content (http_${contentRes.status})`
    )
  }

  const contentPayload = (await contentRes.json().catch(() => ({}))) as {
    data?: { content?: string; htmlContent?: string; textContent?: string }
  }

  const rawContent = contentPayload.data?.htmlContent ?? contentPayload.data?.content ?? null
  const textContent = contentPayload.data?.textContent ?? null

  let attachments: LiveAttachmentMetadata[] = []
  if (attachRes.ok) {
    const attachPayload = (await attachRes.json().catch(() => ({}))) as {
      data?: { attachments?: Array<Record<string, unknown>> } | Array<Record<string, unknown>>
    }
    const rawList = Array.isArray(attachPayload.data)
      ? attachPayload.data
      : Array.isArray(attachPayload.data?.attachments)
        ? attachPayload.data.attachments
        : []

    attachments = rawList
      .map((a) => ({
        attachmentId: a.attachmentId != null ? String(a.attachmentId) : '',
        attachmentName: typeof a.attachmentName === 'string' ? a.attachmentName : 'attachment',
        attachmentSize: typeof a.attachmentSize === 'number' ? a.attachmentSize : Number(a.attachmentSize || 0),
        contentType: typeof a.contentType === 'string' ? a.contentType : 'application/octet-stream',
      }))
      .filter((a) => Boolean(a.attachmentId))
  }

  return {
    htmlContent: typeof rawContent === 'string' ? rawContent : null,
    textContent: typeof textContent === 'string' ? textContent : null,
    attachments,
  }
}

export interface SniffedAttachmentSignature {
  mimeType: 'image/webp' | 'image/jpeg' | 'image/png' | 'application/pdf'
  extensions: readonly string[]
  preferredExtension: string
}

/**
 * Sniffs only explicitly supported safe binary signatures from the leading bytes.
 * Unknown bytes return null so callers never trust a filename extension alone.
 */
export function sniffSafeAttachmentSignature(buffer: ArrayBuffer): SniffedAttachmentSignature | null {
  const bytes = new Uint8Array(buffer)
  if (
    bytes.length >= 12 &&
    bytes[0] === 0x52 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x46 &&
    bytes[8] === 0x57 &&
    bytes[9] === 0x45 &&
    bytes[10] === 0x42 &&
    bytes[11] === 0x50
  ) {
    return { mimeType: 'image/webp', extensions: ['.webp'], preferredExtension: '.webp' }
  }
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return { mimeType: 'image/jpeg', extensions: ['.jpg', '.jpeg'], preferredExtension: '.jpg' }
  }
  if (bytes.length >= 4 && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) {
    return { mimeType: 'image/png', extensions: ['.png'], preferredExtension: '.png' }
  }
  if (bytes.length >= 4 && bytes[0] === 0x25 && bytes[1] === 0x50 && bytes[2] === 0x44 && bytes[3] === 0x46) {
    return { mimeType: 'application/pdf', extensions: ['.pdf'], preferredExtension: '.pdf' }
  }
  return null
}

export async function fetchZohoAttachmentName(
  accessToken: string,
  zohoAccountId: string,
  folderId: string,
  zohoMessageId: string,
  attachmentId: string,
  region: ZohoRegion
): Promise<string | null> {
  const { mailApiBase } = getZohoEndpoints(region)
  const url = `${mailApiBase}/accounts/${encodeURIComponent(zohoAccountId)}/folders/${encodeURIComponent(folderId)}/messages/${encodeURIComponent(zohoMessageId)}/attachmentinfo`
  const res = await fetch(url, {
    headers: { Authorization: `Zoho-oauthtoken ${accessToken}` },
  }).catch(() => null)
  if (!res || !res.ok) return null

  const payload = (await res.json().catch(() => ({}))) as {
    data?: { attachments?: Array<Record<string, unknown>> } | Array<Record<string, unknown>>
  }
  const rawList = Array.isArray(payload.data)
    ? payload.data
    : Array.isArray(payload.data?.attachments)
      ? payload.data.attachments
      : []

  const hit = rawList.find((a) => a.attachmentId != null && String(a.attachmentId) === attachmentId)
  return typeof hit?.attachmentName === 'string' && hit.attachmentName.trim()
    ? hit.attachmentName.trim()
    : null
}

export async function downloadZohoAttachment(
  accessToken: string,
  zohoAccountId: string,
  folderId: string,
  zohoMessageId: string,
  attachmentId: string,
  region: ZohoRegion
): Promise<{ buffer: ArrayBuffer; contentType: string; fileName: string; hasExplicitFileName: boolean }> {
  const { mailApiBase } = getZohoEndpoints(region)
  const url = `${mailApiBase}/accounts/${encodeURIComponent(zohoAccountId)}/folders/${encodeURIComponent(folderId)}/messages/${encodeURIComponent(zohoMessageId)}/attachments/${encodeURIComponent(attachmentId)}`

  const res = await fetch(url, {
    headers: {
      Authorization: `Zoho-oauthtoken ${accessToken}`,
      Accept: 'application/octet-stream',
    },
  })

  if (!res.ok) {
    throw new ApiError(
      res.status === 401 ? 401 : res.status === 404 ? 404 : 502,
      `Failed to download Zoho attachment (http_${res.status})`
    )
  }

  const contentLengthHeader = res.headers.get('content-length')
  if (contentLengthHeader) {
    const declaredLength = Number(contentLengthHeader)
    if (Number.isFinite(declaredLength) && declaredLength > MAX_ZOHO_ATTACHMENT_DOWNLOAD_BYTES) {
      await res.body?.cancel().catch(() => {})
      throw new ApiError(502, 'Attachment exceeds maximum allowed download size')
    }
  }

  const contentType = res.headers.get('content-type') || 'application/octet-stream'
  const disposition = res.headers.get('content-disposition') || ''
  const match = disposition.match(/filename\*?=(?:UTF-8'')?["']?([^"';]+)["']?/i)
  const fileName = match?.[1] ? decodeURIComponent(match[1]) : 'attachment'

  let buffer: ArrayBuffer
  if (res.body) {
    const reader = res.body.getReader()
    const chunks: Uint8Array[] = []
    let totalBytes = 0
    while (true) {
      const { done, value } = await reader.read()
      if (done) break
      if (value) {
        totalBytes += value.byteLength
        if (totalBytes > MAX_ZOHO_ATTACHMENT_DOWNLOAD_BYTES) {
          await reader.cancel().catch(() => {})
          throw new ApiError(502, 'Attachment exceeds maximum allowed download size')
        }
        chunks.push(value)
      }
    }
    const combined = new Uint8Array(totalBytes)
    let offset = 0
    for (const chunk of chunks) {
      combined.set(chunk, offset)
      offset += chunk.byteLength
    }
    buffer = combined.buffer
  } else {
    buffer = await res.arrayBuffer()
    if (buffer.byteLength > MAX_ZOHO_ATTACHMENT_DOWNLOAD_BYTES) {
      throw new ApiError(502, 'Attachment exceeds maximum allowed download size')
    }
  }

  return { buffer, contentType, fileName, hasExplicitFileName: Boolean(match?.[1]) }
}

export interface ZohoUploadedAttachmentRef {
  storeName: string
  attachmentName: string
  attachmentPath: string
}

export async function uploadZohoAttachment(
  accessToken: string,
  zohoAccountId: string,
  region: ZohoRegion,
  file: { name: string; contentType: string; data: Uint8Array }
): Promise<ZohoUploadedAttachmentRef> {
  const { mailApiBase } = getZohoEndpoints(region)
  const url = `${mailApiBase}/accounts/${encodeURIComponent(zohoAccountId)}/messages/attachments?uploadType=multipart`

  const form = new FormData()
  const copy = new Uint8Array(file.data.byteLength)
  copy.set(file.data)
  const blob = new Blob([copy.buffer], { type: file.contentType })
  form.append('attach', blob, file.name)

  const res = await fetch(url, {
    method: 'POST',
    headers: { Authorization: `Zoho-oauthtoken ${accessToken}` },
    body: form,
  })

  const payload = (await res.json().catch(() => ({}))) as {
    data?: ZohoUploadedAttachmentRef | ZohoUploadedAttachmentRef[]
  }

  const item = Array.isArray(payload.data) ? payload.data[0] : payload.data
  if (!res.ok || !item?.storeName || !item?.attachmentPath) {
    throw new ApiError(res.status === 401 ? 401 : 502, `Failed to upload attachment to Zoho (http_${res.status})`)
  }

  return {
    storeName: item.storeName,
    attachmentName: item.attachmentName || file.name,
    attachmentPath: item.attachmentPath,
  }
}

export async function sendZohoEmail(
  accessToken: string,
  zohoAccountId: string,
  region: ZohoRegion,
  input: {
    fromAddress: string
    toAddresses: string[]
    ccAddresses?: string[]
    subject: string
    content: string
    mailFormat?: 'html' | 'plaintext'
    attachments?: ZohoUploadedAttachmentRef[]
  }
): Promise<{ zohoMessageId: string; zohoFolderId: string }> {
  const { mailApiBase } = getZohoEndpoints(region)
  const bodyPayload: Record<string, unknown> = {
    fromAddress: input.fromAddress,
    toAddress: input.toAddresses.join(','),
    subject: input.subject,
    content: input.content,
    mailFormat: input.mailFormat ?? 'html',
  }

  if (input.ccAddresses && input.ccAddresses.length > 0) {
    bodyPayload.ccAddress = input.ccAddresses.join(',')
  }
  if (input.attachments && input.attachments.length > 0) {
    bodyPayload.attachments = input.attachments
  }

  const res = await fetch(`${mailApiBase}/accounts/${encodeURIComponent(zohoAccountId)}/messages`, {
    method: 'POST',
    headers: {
      Authorization: `Zoho-oauthtoken ${accessToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(bodyPayload),
  })

  const payload = (await res.json().catch(() => ({}))) as {
    data?: { messageId?: string | number; folderId?: string | number }
  }

  if (!res.ok) {
    throw new ApiError(res.status === 401 ? 401 : 502, `Failed to send email via Zoho (http_${res.status})`)
  }

  return {
    zohoMessageId: payload.data?.messageId != null ? String(payload.data.messageId) : `sent_${Date.now()}`,
    zohoFolderId: payload.data?.folderId != null ? String(payload.data.folderId) : 'SENT',
  }
}

export function sanitizeProviderError(err: unknown): string {
  if (err instanceof ApiError) {
    return err.message.slice(0, 200)
  }
  if (err instanceof Error) {
    return err.message.replace(/Zoho-oauthtoken\s+\S+/gi, '[REDACTED]').slice(0, 200)
  }
  return 'Zoho Mail provider error'
}
