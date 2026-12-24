'use client'

import { useCallback, useEffect, useState } from 'react'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { toast } from '@/hooks/use-toast'
import { Loader2, Plus, Search } from 'lucide-react'
import {
  formatPlacementDate,
  placementRequestJson,
  type HiringCompany,
  type PaginatedResponse,
  type Recruiter,
} from './placement-types'

const PAGE_SIZE = 20

export function PlacementHiringPartnersPanel() {
  const [rows, setRows] = useState<HiringCompany[]>([])
  const [total, setTotal] = useState(0)
  const [page, setPage] = useState(1)
  const [queryInput, setQueryInput] = useState('')
  const [query, setQuery] = useState('')
  const [includeArchived, setIncludeArchived] = useState(false)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [refreshKey, setRefreshKey] = useState(0)

  const [createOpen, setCreateOpen] = useState(false)
  const [newName, setNewName] = useState('')
  const [newWebsite, setNewWebsite] = useState('')
  const [newLocation, setNewLocation] = useState('')
  const [creating, setCreating] = useState(false)
  const [createError, setCreateError] = useState<string | null>(null)

  const [editing, setEditing] = useState<HiringCompany | null>(null)
  const [editName, setEditName] = useState('')
  const [editWebsite, setEditWebsite] = useState('')
  const [editLocation, setEditLocation] = useState('')
  const [savingEdit, setSavingEdit] = useState(false)
  const [editError, setEditError] = useState<string | null>(null)

  const [recruiterFor, setRecruiterFor] = useState<HiringCompany | null>(null)
  const [recruiterName, setRecruiterName] = useState('')
  const [recruiterEmail, setRecruiterEmail] = useState('')
  const [recruiterPhone, setRecruiterPhone] = useState('')
  const [savingRecruiter, setSavingRecruiter] = useState(false)
  const [recruiterError, setRecruiterError] = useState<string | null>(null)

  const refresh = useCallback(() => setRefreshKey((key) => key + 1), [])

  useEffect(() => {
    let cancelled = false
    async function load() {
      setLoading(true)
      setError(null)
      try {
        const params = new URLSearchParams({
          page: String(page),
          pageSize: String(PAGE_SIZE),
          includeArchived: includeArchived ? 'true' : 'false',
        })
        if (query) params.set('q', query)
        const json = await placementRequestJson<PaginatedResponse<HiringCompany>>(
          `/api/placements/hiring-companies?${params.toString()}`
        )
        if (!cancelled) {
          setRows(json.data)
          setTotal(json.total)
        }
      } catch (err) {
        if (!cancelled) setError(err instanceof Error ? err.message : 'Failed to load hiring partners')
      } finally {
        if (!cancelled) setLoading(false)
      }
    }
    void load()
    return () => {
      cancelled = true
    }
  }, [page, query, includeArchived, refreshKey])

  async function createCompany(event: React.FormEvent) {
    event.preventDefault()
    setCreating(true)
    setCreateError(null)
    try {
      await placementRequestJson('/api/placements/hiring-companies', {
        method: 'POST',
        body: JSON.stringify({
          name: newName,
          website: newWebsite || null,
          location: newLocation || null,
        }),
      })
      toast({ title: 'Hiring partner added', description: newName.trim() })
      setCreateOpen(false)
      setNewName('')
      setNewWebsite('')
      setNewLocation('')
      refresh()
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Failed to add hiring partner'
      setCreateError(message)
      toast({ title: 'Error', description: message, variant: 'destructive' })
    } finally {
      setCreating(false)
    }
  }

  function openEdit(company: HiringCompany) {
    setEditing(company)
    setEditName(company.name)
    setEditWebsite(company.website ?? '')
    setEditLocation(company.location ?? '')
    setEditError(null)
  }

  async function saveEdit(event: React.FormEvent) {
    event.preventDefault()
    if (!editing) return
    setSavingEdit(true)
    setEditError(null)
    try {
      await placementRequestJson(`/api/placements/hiring-companies/${encodeURIComponent(editing.id)}`, {
        method: 'PATCH',
        body: JSON.stringify({
          name: editName,
          website: editWebsite || null,
          location: editLocation || null,
        }),
      })
      toast({ title: 'Hiring partner updated', description: editName.trim() })
      setEditing(null)
      refresh()
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Failed to update hiring partner'
      setEditError(message)
      toast({ title: 'Error', description: message, variant: 'destructive' })
    } finally {
      setSavingEdit(false)
    }
  }

  async function setArchived(company: HiringCompany, archived: boolean) {
    try {
      await placementRequestJson(`/api/placements/hiring-companies/${encodeURIComponent(company.id)}`, {
        method: 'PATCH',
        body: JSON.stringify({ archived }),
      })
      toast({
        title: archived ? 'Hiring partner archived' : 'Hiring partner restored',
        description: company.name,
      })
      refresh()
    } catch (err) {
      toast({
        title: 'Error',
        description: err instanceof Error ? err.message : 'Failed to update hiring partner',
        variant: 'destructive',
      })
    }
  }

  function openRecruiter(company: HiringCompany) {
    setRecruiterFor(company)
    setRecruiterName('')
    setRecruiterEmail('')
    setRecruiterPhone('')
    setRecruiterError(null)
  }

  async function addRecruiter(event: React.FormEvent) {
    event.preventDefault()
    if (!recruiterFor) return
    setSavingRecruiter(true)
    setRecruiterError(null)
    try {
      await placementRequestJson('/api/placements/recruiters', {
        method: 'POST',
        body: JSON.stringify({
          hiringCompanyId: recruiterFor.id,
          name: recruiterName,
          email: recruiterEmail || null,
          phone: recruiterPhone || null,
        }),
      })
      toast({ title: 'Recruiter added', description: recruiterFor.name })
      setRecruiterFor(null)
      refresh()
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Failed to add recruiter'
      setRecruiterError(message)
      toast({ title: 'Error', description: message, variant: 'destructive' })
    } finally {
      setSavingRecruiter(false)
    }
  }

  const totalPages = Math.max(1, Math.ceil(total / PAGE_SIZE))

  return (
    <section aria-labelledby="hiring-partners-heading" className="space-y-4 min-w-0">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div className="min-w-0">
          <h2 id="hiring-partners-heading" className="text-base font-semibold">Hiring partners</h2>
          <p className="text-sm text-muted-foreground">
            Institute-scoped companies and recruiters used for placement referrals.
          </p>
        </div>
        <Button type="button" className="min-h-11 w-full sm:w-auto" onClick={() => { setCreateError(null); setCreateOpen(true) }}>
          <Plus className="h-4 w-4" /> Add Hiring Partner
        </Button>
      </div>

      <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
        <form
          className="flex min-w-0 flex-1 gap-2"
          onSubmit={(event) => {
            event.preventDefault()
            setPage(1)
            setQuery(queryInput.trim())
          }}
        >
          <Input
            aria-label="Search hiring partners"
            placeholder="Search by company or location"
            value={queryInput}
            onChange={(event) => setQueryInput(event.target.value)}
            className="min-h-11 min-w-0 flex-1"
          />
          <Button type="submit" variant="outline" className="min-h-11">
            <Search className="h-4 w-4" /> Search
          </Button>
        </form>
        <label className="flex items-center gap-2 text-sm text-muted-foreground">
          <input
            type="checkbox"
            className="h-4 w-4 accent-primary"
            checked={includeArchived}
            onChange={(event) => {
              setPage(1)
              setIncludeArchived(event.target.checked)
            }}
          />
          Include archived
        </label>
      </div>

      {error && (
        <p role="alert" className="text-sm text-destructive border border-destructive/30 bg-destructive/5 rounded-md px-3 py-2">
          {error}
        </p>
      )}

      <div className="rounded-xl border border-border bg-card overflow-hidden">
        <div className="w-full overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="bg-muted/60 text-left">
              <tr>
                <th scope="col" className="p-3 font-medium">Hiring Company</th>
                <th scope="col" className="p-3 font-medium">Location</th>
                <th scope="col" className="p-3 font-medium">Recruiters</th>
                <th scope="col" className="p-3 font-medium">Referrals</th>
                <th scope="col" className="p-3 font-medium text-right">Actions</th>
              </tr>
            </thead>
            <tbody>
              {loading && (
                <tr>
                  <td colSpan={5} className="p-8 text-center text-muted-foreground">
                    <Loader2 className="h-5 w-5 animate-spin mx-auto" aria-hidden="true" />
                  </td>
                </tr>
              )}
              {!loading && rows.length === 0 && (
                <tr>
                  <td colSpan={5} className="p-8 text-center text-muted-foreground">
                    No hiring partners yet.
                  </td>
                </tr>
              )}
              {!loading && rows.map((company) => (
                <tr key={company.id} className="border-t border-border align-top">
                  <td className="p-3 min-w-[180px]">
                    <div className="font-medium flex flex-wrap items-center gap-2">
                      {company.name}
                      {company.archivedAt && (
                        <span className="text-xs font-normal text-muted-foreground">
                          Archived {formatPlacementDate(company.archivedAt)}
                        </span>
                      )}
                    </div>
                    {company.website && (
                      <a
                        href={company.website}
                        target="_blank"
                        rel="noreferrer"
                        className="text-xs text-primary underline underline-offset-2 break-all"
                      >
                        {company.website}
                      </a>
                    )}
                  </td>
                  <td className="p-3 text-muted-foreground">{company.location || '—'}</td>
                  <td className="p-3 min-w-[200px]">
                    {company.recruiters && company.recruiters.length > 0 ? (
                      <ul className="space-y-1">
                        {company.recruiters.map((recruiter: Recruiter) => (
                          <li key={recruiter.id} className="text-xs">
                            <span className="font-medium text-foreground">{recruiter.name}</span>
                            {recruiter.email ? <span className="text-muted-foreground"> · {recruiter.email}</span> : null}
                            {recruiter.phone ? <span className="text-muted-foreground"> · {recruiter.phone}</span> : null}
                          </li>
                        ))}
                      </ul>
                    ) : (
                      <span className="text-xs text-muted-foreground">None yet</span>
                    )}
                  </td>
                  <td className="p-3 tabular-nums">{company._count?.referrals ?? 0}</td>
                  <td className="p-3">
                    <div className="flex flex-wrap justify-end gap-2">
                      {!company.archivedAt && (
                        <Button type="button" size="sm" variant="outline" onClick={() => openRecruiter(company)}>
                          Add Recruiter
                        </Button>
                      )}
                      <Button type="button" size="sm" variant="outline" onClick={() => openEdit(company)}>
                        Edit
                      </Button>
                      {company.archivedAt ? (
                        <Button type="button" size="sm" variant="outline" onClick={() => void setArchived(company, false)}>
                          Restore
                        </Button>
                      ) : (
                        <Button type="button" size="sm" variant="ghost" onClick={() => void setArchived(company, true)}>
                          Archive
                        </Button>
                      )}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground tabular-nums">
        <span>{total} hiring partner{total === 1 ? '' : 's'}</span>
        <div className="flex items-center gap-2">
          <Button type="button" size="sm" variant="outline" disabled={page <= 1 || loading} onClick={() => setPage((p) => Math.max(1, p - 1))}>
            Previous
          </Button>
          <span>Page {page} of {totalPages}</span>
          <Button type="button" size="sm" variant="outline" disabled={page >= totalPages || loading} onClick={() => setPage((p) => p + 1)}>
            Next
          </Button>
        </div>
      </div>

      <Dialog open={createOpen} onOpenChange={(next) => { setCreateOpen(next); if (!next) setCreateError(null) }}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Add Hiring Partner</DialogTitle>
            <DialogDescription>Create a company record for placement referrals in your institute.</DialogDescription>
          </DialogHeader>
          <form className="space-y-3" onSubmit={createCompany}>
            {createError && (
              <p role="alert" className="text-xs text-destructive border border-destructive/30 bg-destructive/5 rounded-md px-3 py-2">
                {createError}
              </p>
            )}
            <div className="space-y-1.5">
              <Label htmlFor="hiring-company-name">Company name</Label>
              <Input id="hiring-company-name" className="min-h-11" value={newName} onChange={(event) => setNewName(event.target.value)} required maxLength={120} />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="hiring-company-website">Website (optional)</Label>
              <Input id="hiring-company-website" className="min-h-11" placeholder="https://example.com" value={newWebsite} onChange={(event) => setNewWebsite(event.target.value)} />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="hiring-company-location">Location (optional)</Label>
              <Input id="hiring-company-location" className="min-h-11" value={newLocation} onChange={(event) => setNewLocation(event.target.value)} />
            </div>
            <div className="flex justify-end gap-2 pt-1">
              <Button type="button" variant="outline" className="min-h-11" onClick={() => setCreateOpen(false)} disabled={creating}>Cancel</Button>
              <Button type="submit" className="min-h-11" disabled={creating}>
                {creating && <Loader2 className="h-4 w-4 animate-spin" />} Save Partner
              </Button>
            </div>
          </form>
        </DialogContent>
      </Dialog>

      <Dialog open={Boolean(editing)} onOpenChange={(next) => { if (!next) setEditing(null) }}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Edit Hiring Partner</DialogTitle>
            <DialogDescription>Update contact details for this hiring partner.</DialogDescription>
          </DialogHeader>
          <form className="space-y-3" onSubmit={saveEdit}>
            {editError && (
              <p role="alert" className="text-xs text-destructive border border-destructive/30 bg-destructive/5 rounded-md px-3 py-2">
                {editError}
              </p>
            )}
            <div className="space-y-1.5">
              <Label htmlFor="edit-hiring-company-name">Company name</Label>
              <Input id="edit-hiring-company-name" className="min-h-11" value={editName} onChange={(event) => setEditName(event.target.value)} required maxLength={120} />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="edit-hiring-company-website">Website</Label>
              <Input id="edit-hiring-company-website" className="min-h-11" value={editWebsite} onChange={(event) => setEditWebsite(event.target.value)} />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="edit-hiring-company-location">Location</Label>
              <Input id="edit-hiring-company-location" className="min-h-11" value={editLocation} onChange={(event) => setEditLocation(event.target.value)} />
            </div>
            <div className="flex justify-end gap-2 pt-1">
              <Button type="button" variant="outline" className="min-h-11" onClick={() => setEditing(null)} disabled={savingEdit}>Cancel</Button>
              <Button type="submit" className="min-h-11" disabled={savingEdit}>
                {savingEdit && <Loader2 className="h-4 w-4 animate-spin" />} Save Changes
              </Button>
            </div>
          </form>
        </DialogContent>
      </Dialog>

      <Dialog open={Boolean(recruiterFor)} onOpenChange={(next) => { if (!next) setRecruiterFor(null) }}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Add Recruiter</DialogTitle>
            <DialogDescription>{recruiterFor?.name ?? 'Hiring partner'}</DialogDescription>
          </DialogHeader>
          <form className="space-y-3" onSubmit={addRecruiter}>
            {recruiterError && (
              <p role="alert" className="text-xs text-destructive border border-destructive/30 bg-destructive/5 rounded-md px-3 py-2">
                {recruiterError}
              </p>
            )}
            <div className="space-y-1.5">
              <Label htmlFor="recruiter-name">Recruiter name</Label>
              <Input id="recruiter-name" className="min-h-11" value={recruiterName} onChange={(event) => setRecruiterName(event.target.value)} required maxLength={120} />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="recruiter-email">Email (optional)</Label>
              <Input id="recruiter-email" type="email" className="min-h-11" value={recruiterEmail} onChange={(event) => setRecruiterEmail(event.target.value)} />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="recruiter-phone">Phone (optional)</Label>
              <Input id="recruiter-phone" className="min-h-11" value={recruiterPhone} onChange={(event) => setRecruiterPhone(event.target.value)} />
            </div>
            <div className="flex justify-end gap-2 pt-1">
              <Button type="button" variant="outline" className="min-h-11" onClick={() => setRecruiterFor(null)} disabled={savingRecruiter}>Cancel</Button>
              <Button type="submit" className="min-h-11" disabled={savingRecruiter}>
                {savingRecruiter && <Loader2 className="h-4 w-4 animate-spin" />} Add Recruiter
              </Button>
            </div>
          </form>
        </DialogContent>
      </Dialog>
    </section>
  )
}
