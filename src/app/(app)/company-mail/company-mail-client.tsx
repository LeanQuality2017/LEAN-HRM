'use client'

import { useCallback, useEffect, useState } from 'react'
import { Controller, useForm, useWatch } from 'react-hook-form'
import { zodResolver } from '@hookform/resolvers/zod'
import { z } from 'zod'
import { toast } from '@/hooks/use-toast'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Badge } from '@/components/ui/badge'
import { Checkbox } from '@/components/ui/checkbox'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import {
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table'
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { DOCUMENT_ACCEPT_STRING } from '@/lib/documents/constants'

interface CompanyOption {
  id: string
  code: string
  name: string
  isPrimary?: boolean
}

interface MailAccountRow {
  id: string
  companyId: string
  mailboxEmail: string
  zohoRegion: string
  status: string
  connectedAt: string
  lastSyncedAt: string | null
  lastSyncStatus: string
  lastSyncError: string | null
  unreadCount: number
  company: { id: string; code: string; name: string }
}

interface BackgroundSyncInfo {
  enabled: boolean
  intervalSeconds: number
}

interface MailMessageRow {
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
}

interface LiveAttachment {
  attachmentId: string
  attachmentName: string
  attachmentSize: number
  contentType: string
}

interface LiveMessageDetail {
  message: MailMessageRow & { mailboxEmail: string; accountStatus: string }
  liveBodyAvailable: boolean
  liveContent: {
    htmlContent: string | null
    textContent: string | null
    attachments: LiveAttachment[]
  } | null
}

const composeMailSchema = z.object({
  mailAccountId: z.string().trim().min(1, 'Please select a connected mailbox.'),
  to: z.string().trim().min(1, 'Recipient is required.'),
  cc: z.string().trim(),
  subject: z.string().trim().min(1, 'Subject is required.').max(255, 'Subject cannot exceed 255 characters'),
  content: z.string().trim().min(1, 'Message is required.'),
})

type ComposeMailValues = z.infer<typeof composeMailSchema>

export function CompanyMailClient({ userRole }: { userRole: string }) {
  const [loadingStatus, setLoadingStatus] = useState(true)
  const [statusError, setStatusError] = useState<string | null>(null)
  const [disclosureText, setDisclosureText] = useState('')
  const [disclosureAccepted, setDisclosureAccepted] = useState(false)
  const [assignedCompanies, setAssignedCompanies] = useState<CompanyOption[]>([])
  const [allCompanies, setAllCompanies] = useState<CompanyOption[]>([])
  const [accounts, setAccounts] = useState<MailAccountRow[]>([])
  const [totalUnread, setTotalUnread] = useState(0)
  const [backgroundSync, setBackgroundSync] = useState<BackgroundSyncInfo>({
    enabled: false,
    intervalSeconds: 300,
  })
  const [selectedCompanyId, setSelectedCompanyId] = useState('')
  const [actionMsg, setActionMsg] = useState<string | null>(null)
  const [actionErr, setActionErr] = useState<string | null>(null)
  const [connecting, setConnecting] = useState(false)
  const [syncingId, setSyncingId] = useState<string | null>(null)
  const [disconnectingId, setDisconnectingId] = useState<string | null>(null)

  // Message search & list
  const [messages, setMessages] = useState<MailMessageRow[]>([])
  const [total, setTotal] = useState(0)
  const [page, setPage] = useState(1)
  const [loadingMessages, setLoadingMessages] = useState(false)
  const [searchQuery, setSearchQuery] = useState('')
  const [debouncedSearchQuery, setDebouncedSearchQuery] = useState('')
  const [folderFilter, setFolderFilter] = useState('ALL')
  const [companyFilter, setCompanyFilter] = useState('ALL')

  useEffect(() => {
    const trimmed = searchQuery.trim()
    const timer = window.setTimeout(() => {
      setDebouncedSearchQuery((prev) => (prev === trimmed ? prev : trimmed))
    }, 300)
    return () => window.clearTimeout(timer)
  }, [searchQuery])

  // Live message viewer
  const [viewingDetail, setViewingDetail] = useState<LiveMessageDetail | null>(null)
  const [loadingDetail, setLoadingDetail] = useState(false)

  // Compose & send
  const [composeOpen, setComposeOpen] = useState(false)
  const [sendFiles, setSendFiles] = useState<FileList | null>(null)
  const [composeError, setComposeError] = useState<string | null>(null)
  const composeForm = useForm<ComposeMailValues>({
    resolver: zodResolver(composeMailSchema),
    defaultValues: { mailAccountId: '', to: '', cc: '', subject: '', content: '' },
  })
  const sendAccountId = useWatch({ control: composeForm.control, name: 'mailAccountId' })
  const composeAlert = Object.values(composeForm.formState.errors)[0]?.message || composeError

  const connectedAccounts = accounts.filter((a) => a.status === 'CONNECTED')
  const isSuperAdmin = userRole === 'SUPER_ADMIN'

  const { getValues: getComposeValues, setValue: setComposeValue } = composeForm

  const loadStatus = useCallback(async (options?: { silent?: boolean }) => {
    if (!options?.silent) setLoadingStatus(true)
    setStatusError(null)
    try {
      const res = await fetch('/api/company-mail/status')
      const json = await res.json()
      if (!res.ok || !json.ok) {
        throw new Error(json.error || 'Failed to load Company Mail status')
      }
      setDisclosureText(json.data.disclosureText || '')
      setAssignedCompanies(json.data.assignedCompanies || [])
      setAllCompanies(json.data.allCompanies || [])
      setAccounts(json.data.accounts || [])
      setTotalUnread(json.data.totalUnread || 0)
      setBackgroundSync(
        json.data.backgroundSync || { enabled: false, intervalSeconds: 300 }
      )
      if (json.data.assignedCompanies?.length > 0) {
        const defaultId = json.data.assignedCompanies[0].id
        setSelectedCompanyId((prev) => prev || defaultId)
      }
      const firstConnected = (json.data.accounts || []).find(
        (a: MailAccountRow) => a.status === 'CONNECTED'
      )
      if (firstConnected && !getComposeValues('mailAccountId')) {
        setComposeValue('mailAccountId', firstConnected.id)
      }
    } catch (err) {
      setStatusError(err instanceof Error ? err.message : 'Failed to load status')
    } finally {
      if (!options?.silent) setLoadingStatus(false)
    }
  }, [getComposeValues, setComposeValue])

  const loadMessages = useCallback(async (signal?: AbortSignal) => {
    setLoadingMessages(true)
    try {
      const params = new URLSearchParams({ page: String(page), pageSize: '20' })
      if (debouncedSearchQuery) params.set('q', debouncedSearchQuery)
      if (folderFilter !== 'ALL') params.set('folder', folderFilter)
      if (isSuperAdmin && companyFilter !== 'ALL') params.set('companyId', companyFilter)

      const res = await fetch(`/api/company-mail/messages?${params.toString()}`, {
        signal,
      })
      const json = await res.json()
      if (signal?.aborted) return
      if (!res.ok || !json.ok) {
        throw new Error(json.error || 'Failed to load messages')
      }
      setMessages(json.data || [])
      setTotal(json.total || 0)
    } catch (err) {
      if ((err as { name?: string })?.name === 'AbortError') return
      setActionErr(err instanceof Error ? err.message : 'Failed to load messages')
    } finally {
      if (!signal?.aborted) {
        setLoadingMessages(false)
      }
    }
  }, [page, debouncedSearchQuery, folderFilter, isSuperAdmin, companyFilter])

  useEffect(() => {
    void loadStatus()
  }, [loadStatus])

  useEffect(() => {
    const controller = new AbortController()
    void loadMessages(controller.signal)
    return () => {
      controller.abort()
    }
  }, [loadMessages])

  async function handleConnect() {
    setActionErr(null)
    setActionMsg(null)
    if (!selectedCompanyId) {
      setActionErr('Select an assigned company first.')
      return
    }
    if (!disclosureAccepted) {
      setActionErr('Please acknowledge the disclosure before connecting.')
      return
    }
    setConnecting(true)
    try {
      const res = await fetch('/api/company-mail/connect', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          companyId: selectedCompanyId,
          disclosureAccepted: true,
        }),
      })
      const json = await res.json()
      if (!res.ok || !json.ok || !json.data?.authUrl) {
        throw new Error(json.error || 'Failed to initiate Zoho OAuth')
      }
      window.location.href = json.data.authUrl
    } catch (err) {
      setActionErr(err instanceof Error ? err.message : 'Connect failed')
      setConnecting(false)
    }
  }

  async function handleSync(mailAccountId: string) {
    setActionErr(null)
    setActionMsg(null)
    setSyncingId(mailAccountId)
    try {
      const res = await fetch('/api/company-mail/sync', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ mailAccountId }),
      })
      const json = await res.json()
      if (!res.ok || !json.ok) {
        throw new Error(json.error || 'Sync failed')
      }
      setActionMsg(`Synced ${json.data.syncedCount} new message(s).`)
      await Promise.all([loadStatus(), loadMessages()])
    } catch (err) {
      setActionErr(err instanceof Error ? err.message : 'Sync failed')
    } finally {
      setSyncingId(null)
    }
  }

  async function handleDisconnect(mailAccountId: string) {
    setActionErr(null)
    setActionMsg(null)
    setDisconnectingId(mailAccountId)
    try {
      const res = await fetch('/api/company-mail/disconnect', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ mailAccountId }),
      })
      const json = await res.json()
      if (!res.ok || !json.ok) {
        throw new Error(json.error || 'Disconnect failed')
      }
      setActionMsg('Mailbox disconnected and OAuth tokens revoked.')
      await Promise.all([loadStatus(), loadMessages()])
    } catch (err) {
      setActionErr(err instanceof Error ? err.message : 'Disconnect failed')
    } finally {
      setDisconnectingId(null)
    }
  }

  async function handleOpenMessage(messageId: string) {
    const messageBeforeOpen = messages.find((m) => m.id === messageId)
    setLoadingDetail(true)
    setActionErr(null)
    try {
      const res = await fetch(`/api/company-mail/messages/${encodeURIComponent(messageId)}`)
      const json = await res.json()
      if (!res.ok || !json.ok) {
        throw new Error(json.error || 'Failed to load message')
      }
      setViewingDetail(json.data)
      if (messageBeforeOpen && !messageBeforeOpen.isRead) {
        setMessages((prev) =>
          prev.map((m) => (m.id === messageId ? { ...m, isRead: true } : m))
        )
        await loadStatus({ silent: true })
      }
    } catch (err) {
      setActionErr(err instanceof Error ? err.message : 'Failed to load message')
    } finally {
      setLoadingDetail(false)
    }
  }

  async function handleSendEmail(values: ComposeMailValues) {
    setComposeError(null)
    setActionErr(null)
    setActionMsg(null)
    try {
      const form = new FormData()
      form.set('mailAccountId', values.mailAccountId)
      form.set('to', values.to)
      if (values.cc.trim()) form.set('cc', values.cc)
      form.set('subject', values.subject)
      form.set('content', values.content)
      form.set('mailFormat', 'plaintext')
      if (sendFiles) {
        for (let i = 0; i < sendFiles.length; i += 1) {
          form.append('attachments', sendFiles[i])
        }
      }

      const res = await fetch('/api/company-mail/send', {
        method: 'POST',
        body: form,
      })
      const json = await res.json().catch(() => ({}))
      if (!res.ok || !json.ok) {
        const msg = json.error || 'Failed to send email'
        const matched = /^(mailAccountId|to|cc|subject|content):\s*(.+)$/i.exec(msg)
        if (matched) composeForm.setError(matched[1] as keyof ComposeMailValues, { message: matched[2] })
        setComposeError(msg)
        setActionErr(msg)
        toast({ title: 'Error', description: msg, variant: 'destructive' })
        return
      }
      setComposeOpen(false)
      composeForm.reset({ mailAccountId: values.mailAccountId, to: '', cc: '', subject: '', content: '' })
      setSendFiles(null)
      setActionMsg('Email sent via your connected Zoho mailbox.')
      await loadMessages()
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to send email'
      setComposeError(msg)
      setActionErr(msg)
      toast({ title: 'Error', description: msg, variant: 'destructive' })
    }
  }

  if (loadingStatus) {
    return <div className="p-6 text-sm text-muted-foreground">Loading Company Mail...</div>
  }

  if (statusError) {
    return (
      <div className="p-6 space-y-3">
        <div className="text-sm text-destructive">{statusError}</div>
        <Button variant="outline" onClick={() => loadStatus()}>Retry</Button>
      </div>
    )
  }

  return (
    <div className="space-y-6 p-4 md:p-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Company Mail</h1>
          <p className="text-sm text-muted-foreground">
            Connect your work Zoho Mail account. Only Inbox and Sent metadata from connection time forward is indexed.
          </p>
        </div>
        {connectedAccounts.length > 0 && (
          <Button onClick={() => setComposeOpen(true)}>Compose Email</Button>
        )}
      </div>

      {actionMsg && (
        <div className="rounded-md border border-success/40 bg-success/10 px-4 py-2 text-sm text-success">
          {actionMsg}
        </div>
      )}
      {actionErr && (
        <div className="rounded-md border border-destructive/40 bg-destructive/10 px-4 py-2 text-sm text-destructive">
          {actionErr}
        </div>
      )}

      {assignedCompanies.length > 0 && (
        <Card>
          <CardHeader>
            <CardTitle className="text-base">Connect Work Zoho Mailbox</CardTitle>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="rounded-md border bg-muted/40 p-3 text-xs text-muted-foreground">
              {disclosureText}
            </div>
            <div className="flex items-start gap-2">
              <Checkbox
                id="disclosure-ack"
                checked={disclosureAccepted}
                onCheckedChange={(v) => setDisclosureAccepted(Boolean(v))}
              />
              <Label htmlFor="disclosure-ack" className="text-sm leading-snug cursor-pointer">
                I acknowledge that this mailbox is work-only and that Super Admin may view message metadata, content, and attachments.
              </Label>
            </div>
            <div className="flex flex-wrap items-end gap-3">
              <div className="w-full min-w-0 sm:w-64 space-y-1">
                <Label htmlFor="connect-company">Company</Label>
                <Select value={selectedCompanyId} onValueChange={setSelectedCompanyId}>
                  <SelectTrigger id="connect-company" className="w-full">
                    <SelectValue placeholder="Select company" />
                  </SelectTrigger>
                  <SelectContent>
                    {assignedCompanies.map((c) => (
                      <SelectItem key={c.id} value={c.id}>
                        {c.code} — {c.name}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <Button
                onClick={handleConnect}
                disabled={connecting || !disclosureAccepted || !selectedCompanyId}
              >
                {connecting ? 'Redirecting to Zoho...' : 'Connect Zoho Mail'}
              </Button>
            </div>
          </CardContent>
        </Card>
      )}

      {accounts.length > 0 && (
        <Card>
          <CardHeader>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2">
                <CardTitle className="text-base">Your Connected Mailboxes</CardTitle>
                {totalUnread > 0 && (
                  <Badge variant="secondary">{totalUnread} unread</Badge>
                )}
              </div>
              <span className="text-xs text-muted-foreground">
                Background refresh:{' '}
                {backgroundSync.enabled
                  ? `every ${Math.max(1, Math.round(backgroundSync.intervalSeconds / 60))} min`
                  : 'off'}
              </span>
            </div>
          </CardHeader>
          <CardContent className="space-y-2">
            <p className="text-xs text-muted-foreground md:hidden">
              Scroll horizontally to view all columns and actions.
            </p>
            <div
              role="region"
              aria-label="Connected mailboxes"
              tabIndex={0}
              data-slot="table-container"
              className="relative w-full overflow-x-auto rounded-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              <table data-slot="table" className="w-full caption-bottom text-sm">
                <TableHeader>
                  <TableRow>
                    <TableHead>Company</TableHead>
                    <TableHead>Mailbox</TableHead>
                    <TableHead>Status</TableHead>
                    <TableHead>Unread</TableHead>
                    <TableHead>Last Sync</TableHead>
                    <TableHead className="text-right">Actions</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {accounts.map((acc) => (
                    <TableRow key={acc.id}>
                      <TableCell>{acc.company.code}</TableCell>
                      <TableCell className="font-mono text-xs">{acc.mailboxEmail}</TableCell>
                      <TableCell>
                        <Badge variant={acc.status === 'CONNECTED' ? 'default' : 'secondary'}>
                          {acc.status}
                        </Badge>
                      </TableCell>
                      <TableCell>
                        {acc.unreadCount > 0 ? (
                          <Badge variant="secondary">{acc.unreadCount} unread</Badge>
                        ) : (
                          <span className="text-xs text-muted-foreground">None</span>
                        )}
                      </TableCell>
                      <TableCell className="text-xs text-muted-foreground">
                        {acc.lastSyncedAt ? new Date(acc.lastSyncedAt).toLocaleString() : 'Never'}
                      </TableCell>
                      <TableCell className="text-right space-x-2">
                        {acc.status === 'CONNECTED' && (
                          <>
                            <Button
                              size="sm"
                              variant="outline"
                              disabled={syncingId === acc.id}
                              onClick={() => handleSync(acc.id)}
                            >
                              {syncingId === acc.id ? 'Syncing...' : 'Sync Now'}
                            </Button>
                            <Button
                              size="sm"
                              variant="destructive"
                              disabled={disconnectingId === acc.id}
                              onClick={() => handleDisconnect(acc.id)}
                            >
                              {disconnectingId === acc.id ? 'Disconnecting...' : 'Disconnect'}
                            </Button>
                          </>
                        )}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </table>
            </div>
          </CardContent>
        </Card>
      )}

      <Card>
        <CardHeader>
          <CardTitle className="text-base">
            {isSuperAdmin ? 'Company-Scoped Mail Search (Super Admin)' : 'My Company Mail'}
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="flex flex-wrap gap-3">
            <Input
              className="w-full sm:w-72"
              placeholder="Search subject or email address..."
              value={searchQuery}
              onChange={(e) => {
                setPage(1)
                setSearchQuery(e.target.value)
              }}
            />
            <Select
              value={folderFilter}
              onValueChange={(v) => {
                setPage(1)
                setFolderFilter(v)
              }}
            >
              <SelectTrigger className="w-36">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="ALL">All Folders</SelectItem>
                <SelectItem value="INBOX">Inbox</SelectItem>
                <SelectItem value="SENT">Sent</SelectItem>
              </SelectContent>
            </Select>
            {isSuperAdmin && (
              <Select
                value={companyFilter}
                onValueChange={(v) => {
                  setPage(1)
                  setCompanyFilter(v)
                }}
              >
                <SelectTrigger className="w-48">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="ALL">All Companies</SelectItem>
                  {allCompanies.map((c) => (
                    <SelectItem key={c.id} value={c.id}>
                      {c.code} — {c.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            )}
          </div>

          {loadingMessages ? (
            <div className="py-6 text-sm text-muted-foreground">Loading messages...</div>
          ) : messages.length === 0 ? (
            <div className="py-6 text-sm text-muted-foreground">
              No synced messages found.
            </div>
          ) : (
            <>
              <p className="text-xs text-muted-foreground md:hidden">
                Scroll horizontally to view all columns and message details.
              </p>
              <div
                role="region"
                aria-label="Company mail messages"
                tabIndex={0}
                data-slot="table-container"
                className="relative w-full overflow-x-auto rounded-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                <table data-slot="table" className="w-full caption-bottom text-sm">
                  <TableHeader>
                    <TableRow>
                      <TableHead>Company</TableHead>
                      <TableHead>Folder</TableHead>
                      <TableHead>From</TableHead>
                      <TableHead>To</TableHead>
                      <TableHead>Subject</TableHead>
                      <TableHead>Date</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {messages.map((m) => (
                      <TableRow
                        key={m.id}
                        className="cursor-pointer hover:bg-muted/50"
                        onClick={() => handleOpenMessage(m.id)}
                      >
                        <TableCell>{m.company.code}</TableCell>
                        <TableCell>
                          <Badge variant="outline">{m.folder}</Badge>
                        </TableCell>
                        <TableCell className="text-xs">{m.fromAddress}</TableCell>
                        <TableCell className="text-xs">{m.toAddresses.join(', ')}</TableCell>
                        <TableCell className="font-medium">
                          {!m.isRead && (
                            <>
                              <span
                                className="mr-2 inline-block h-2 w-2 rounded-full bg-primary align-middle"
                                aria-hidden="true"
                              />
                              <span className="sr-only">Unread: </span>
                            </>
                          )}
                          <span className={m.isRead ? 'font-normal' : 'font-semibold'}>
                            {m.subject}
                          </span>
                          {m.hasAttachments ? ' (Attachment)' : ''}
                        </TableCell>
                        <TableCell className="text-xs text-muted-foreground">
                          {new Date(m.messageDate).toLocaleString()}
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </table>
              </div>
            </>
          )}

          {total > 20 && (
            <div className="flex items-center justify-between pt-2 text-xs text-muted-foreground">
              <span>
                Page {page} of {Math.ceil(total / 20)} ({total} total)
              </span>
              <div className="space-x-2">
                <Button size="sm" variant="outline" disabled={page <= 1} onClick={() => setPage((p) => p - 1)}>
                  Previous
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  disabled={page * 20 >= total}
                  onClick={() => setPage((p) => p + 1)}
                >
                  Next
                </Button>
              </div>
            </div>
          )}
        </CardContent>
      </Card>

      <Dialog open={Boolean(viewingDetail) || loadingDetail} onOpenChange={(o) => !o && setViewingDetail(null)}>
        <DialogContent className="max-w-2xl">
          <DialogHeader>
            <DialogTitle>{viewingDetail?.message.subject || 'Loading message...'}</DialogTitle>
          </DialogHeader>
          {loadingDetail ? (
            <div className="py-4 text-sm text-muted-foreground">Fetching live content from Zoho...</div>
          ) : viewingDetail ? (
            <div className="space-y-3 text-sm">
              <div className="text-xs text-muted-foreground space-y-1">
                <div>From: {viewingDetail.message.fromAddress}</div>
                <div>To: {viewingDetail.message.toAddresses.join(', ')}</div>
                {viewingDetail.message.ccAddresses.length > 0 && (
                  <div>Cc: {viewingDetail.message.ccAddresses.join(', ')}</div>
                )}
              </div>
              {!viewingDetail.liveBodyAvailable ? (
                <div className="rounded-md border p-3 text-xs text-muted-foreground">
                  Mailbox is disconnected; live message body and attachments are unavailable.
                </div>
              ) : (
                <>
                  {viewingDetail.liveContent?.htmlContent ? (
                    <iframe
                      title="Email body"
                      sandbox=""
                      className="h-72 w-full rounded-md border bg-white"
                      srcDoc={viewingDetail.liveContent.htmlContent}
                    />
                  ) : (
                    <pre className="max-h-72 overflow-auto whitespace-pre-wrap rounded-md border p-3 text-xs">
                      {viewingDetail.liveContent?.textContent || '(Empty body)'}
                    </pre>
                  )}
                  {viewingDetail.liveContent && viewingDetail.liveContent.attachments.length > 0 && (
                    <div className="space-y-1">
                      <div className="text-xs font-medium">Attachments</div>
                      <div className="flex flex-wrap gap-2">
                        {viewingDetail.liveContent.attachments.map((att) => (
                          <a
                            key={att.attachmentId}
                            href={`/api/company-mail/messages/${encodeURIComponent(viewingDetail.message.id)}/attachments/${encodeURIComponent(att.attachmentId)}`}
                            className="rounded border px-2 py-1 text-xs underline hover:bg-muted"
                          >
                            {att.attachmentName}
                          </a>
                        ))}
                      </div>
                    </div>
                  )}
                </>
              )}
            </div>
          ) : null}
        </DialogContent>
      </Dialog>

      <Dialog open={composeOpen} onOpenChange={(next) => { setComposeOpen(next); setComposeError(null); composeForm.clearErrors() }}>
        <DialogContent className="max-w-lg">
          <DialogHeader>
            <DialogTitle>Compose Company Email</DialogTitle>
          </DialogHeader>
          <form onSubmit={composeForm.handleSubmit(handleSendEmail)} className="space-y-3">
            {composeAlert && (
              <p role="alert" aria-live="polite" className="text-xs text-destructive">
                {composeAlert}
              </p>
            )}
            <div className="space-y-1">
              <Label htmlFor="send-from">From Mailbox</Label>
              <Controller name="mailAccountId" control={composeForm.control} render={({ field }) => (
                <Select value={field.value} onValueChange={field.onChange}>
                  <SelectTrigger id="send-from" aria-invalid={Boolean(composeForm.formState.errors.mailAccountId)}>
                    <SelectValue placeholder="Select connected mailbox" />
                  </SelectTrigger>
                  <SelectContent>
                    {connectedAccounts.map((a) => (
                      <SelectItem key={a.id} value={a.id}>
                        {a.company.code}: {a.mailboxEmail}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              )} />
            </div>
            <div className="space-y-1">
              <Label htmlFor="send-to">To (comma-separated, internal or external)</Label>
              <Input
                id="send-to"
                placeholder="recipient@example.com"
                aria-invalid={Boolean(composeForm.formState.errors.to)}
                {...composeForm.register('to')}
              />
            </div>
            <div className="space-y-1">
              <Label htmlFor="send-cc">Cc (optional)</Label>
              <Input
                id="send-cc"
                placeholder="cc@example.com"
                aria-invalid={Boolean(composeForm.formState.errors.cc)}
                {...composeForm.register('cc')}
              />
            </div>
            <div className="space-y-1">
              <Label htmlFor="send-subject">Subject</Label>
              <Input
                id="send-subject"
                aria-invalid={Boolean(composeForm.formState.errors.subject)}
                {...composeForm.register('subject')}
              />
            </div>
            <div className="space-y-1">
              <Label htmlFor="send-body">Message</Label>
              <Textarea
                id="send-body"
                rows={5}
                aria-invalid={Boolean(composeForm.formState.errors.content)}
                {...composeForm.register('content')}
              />
            </div>
            <div className="space-y-1">
              <Label htmlFor="send-attachments">Attachments (max 15 MB each)</Label>
              <Input
                id="send-attachments"
                type="file"
                multiple
                accept={DOCUMENT_ACCEPT_STRING}
                onChange={(e) => setSendFiles(e.target.files)}
              />
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <Button type="button" variant="outline" onClick={() => setComposeOpen(false)} disabled={composeForm.formState.isSubmitting}>
                Cancel
              </Button>
              <Button type="submit" disabled={composeForm.formState.isSubmitting || !sendAccountId}>
                {composeForm.formState.isSubmitting ? 'Sending...' : 'Send'}
              </Button>
            </div>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  )
}
