'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Textarea } from '@/components/ui/textarea'
import { toast } from '@/hooks/use-toast'
import { downloadOrPreviewStudentDocument } from '@/lib/institute/student-document-upload'
import { Download, FileUp, Loader2, Pencil, Plus, Search, UserPlus } from 'lucide-react'
import {
  formatPlacementDate,
  placementRequestJson,
  type ExternalCandidate,
  type PaginatedResponse,
} from './placement-types'
import { uploadPlacementDocument } from './placement-upload'

const PAGE_SIZE = 20
const EXPERIENCE_TYPES = ['FRESHER', 'EXPERIENCED'] as const
const CANDIDATE_STATUSES = ['ACTIVE', 'PLACED', 'INACTIVE'] as const

type CandidateForm = {
  name: string
  email: string
  phone: string
  qualification: string
  experienceType: string
  totalExperienceYears: string
  skillsSummary: string
  source: string
  status: string
}

const emptyForm: CandidateForm = {
  name: '',
  email: '',
  phone: '',
  qualification: '',
  experienceType: 'FRESHER',
  totalExperienceYears: '',
  skillsSummary: '',
  source: '',
  status: 'ACTIVE',
}

function formFromCandidate(candidate: ExternalCandidate): CandidateForm {
  return {
    name: candidate.name,
    email: candidate.email ?? '',
    phone: candidate.phone ?? '',
    qualification: candidate.qualification ?? '',
    experienceType: candidate.experienceType,
    totalExperienceYears: candidate.totalExperienceYears ?? '',
    skillsSummary: candidate.skillsSummary ?? '',
    source: candidate.source ?? '',
    status: candidate.status,
  }
}

export function PlacementExternalCandidatesPanel() {
  const [rows, setRows] = useState<ExternalCandidate[]>([])
  const [total, setTotal] = useState(0)
  const [page, setPage] = useState(1)
  const [queryInput, setQueryInput] = useState('')
  const [query, setQuery] = useState('')
  const [statusFilter, setStatusFilter] = useState('ALL')
  const [includeArchived, setIncludeArchived] = useState(false)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [refreshKey, setRefreshKey] = useState(0)

  const [createOpen, setCreateOpen] = useState(false)
  const [createForm, setCreateForm] = useState<CandidateForm>(emptyForm)
  const [creating, setCreating] = useState(false)
  const [createError, setCreateError] = useState<string | null>(null)

  const [editing, setEditing] = useState<ExternalCandidate | null>(null)
  const [editForm, setEditForm] = useState<CandidateForm>(emptyForm)
  const [savingEdit, setSavingEdit] = useState(false)
  const [editError, setEditError] = useState<string | null>(null)
  const [uploadingResume, setUploadingResume] = useState(false)
  const resumeInputRef = useRef<HTMLInputElement | null>(null)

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
        if (statusFilter !== 'ALL') params.set('status', statusFilter)
        const json = await placementRequestJson<PaginatedResponse<ExternalCandidate>>(
          `/api/placements/candidates?${params.toString()}`
        )
        if (!cancelled) {
          setRows(json.data)
          setTotal(json.total)
        }
      } catch (err) {
        if (!cancelled) setError(err instanceof Error ? err.message : 'Failed to load candidates')
      } finally {
        if (!cancelled) setLoading(false)
      }
    }
    void load()
    return () => {
      cancelled = true
    }
  }, [page, query, statusFilter, includeArchived, refreshKey])

  function openCreate() {
    setCreateForm(emptyForm)
    setCreateError(null)
    setCreateOpen(true)
  }

  async function createCandidate(event: React.FormEvent) {
    event.preventDefault()
    setCreating(true)
    setCreateError(null)
    try {
      const json = await placementRequestJson<{
        ok: true
        data: ExternalCandidate & { possibleMatches?: string[] }
      }>('/api/placements/candidates', {
        method: 'POST',
        body: JSON.stringify({
          name: createForm.name,
          email: createForm.email || null,
          phone: createForm.phone || null,
          qualification: createForm.qualification || null,
          experienceType: createForm.experienceType,
          totalExperienceYears: createForm.totalExperienceYears || null,
          skillsSummary: createForm.skillsSummary || null,
          source: createForm.source || null,
        }),
      })
      const matches = json.data.possibleMatches ?? []
      toast({
        title: 'Candidate added',
        description:
          matches.length > 0
            ? 'Shared contact details found. Review manually; candidates are never auto-merged.'
            : createForm.name.trim(),
      })
      setCreateOpen(false)
      refresh()
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Failed to add candidate'
      setCreateError(message)
      toast({ title: 'Error', description: message, variant: 'destructive' })
    } finally {
      setCreating(false)
    }
  }

  function openEdit(candidate: ExternalCandidate) {
    setEditing(candidate)
    setEditForm(formFromCandidate(candidate))
    setEditError(null)
  }

  async function saveEdit(event: React.FormEvent) {
    event.preventDefault()
    if (!editing) return
    setSavingEdit(true)
    setEditError(null)
    try {
      const json = await placementRequestJson<{
        ok: true
        data: ExternalCandidate
      }>(`/api/placements/candidates/${encodeURIComponent(editing.id)}`, {
        method: 'PATCH',
        body: JSON.stringify({
          name: editForm.name,
          email: editForm.email || null,
          phone: editForm.phone || null,
          qualification: editForm.qualification || null,
          experienceType: editForm.experienceType,
          totalExperienceYears: editForm.totalExperienceYears || null,
          skillsSummary: editForm.skillsSummary || null,
          source: editForm.source || null,
          status: editForm.status,
        }),
      })
      const matches = json.data.possibleMatches ?? []
      toast({
        title: 'Candidate updated',
        description:
          matches.length > 0
            ? 'Shared contact details found. Review manually; candidates are never auto-merged.'
            : editForm.name.trim(),
      })
      setEditing(null)
      refresh()
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Failed to update candidate'
      setEditError(message)
      toast({ title: 'Error', description: message, variant: 'destructive' })
    } finally {
      setSavingEdit(false)
    }
  }

  async function uploadResume(file: File | null) {
    if (!editing || !file) return
    setUploadingResume(true)
    setEditError(null)
    try {
      const documentId = await uploadPlacementDocument({
        ownerType: 'EXTERNAL_CANDIDATE',
        ownerId: editing.id,
        type: 'RESUME',
        file,
      })
      await placementRequestJson(`/api/placements/candidates/${encodeURIComponent(editing.id)}`, {
        method: 'PATCH',
        body: JSON.stringify({ resumeDocumentId: documentId }),
      })
      toast({ title: 'Resume uploaded', description: file.name })
      const refreshed = await placementRequestJson<{ ok: true; data: ExternalCandidate }>(
        `/api/placements/candidates/${encodeURIComponent(editing.id)}`
      )
      setEditing({ ...editing, ...refreshed.data })
      refresh()
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Failed to upload resume'
      setEditError(message)
      toast({ title: 'Error', description: message, variant: 'destructive' })
    } finally {
      setUploadingResume(false)
      if (resumeInputRef.current) resumeInputRef.current.value = ''
    }
  }

  async function downloadResume(candidate: ExternalCandidate) {
    if (!candidate.resumeDocumentId) return
    try {
      await downloadOrPreviewStudentDocument(candidate.resumeDocumentId, 'resume', 'download')
    } catch (err) {
      toast({
        title: 'Error',
        description: err instanceof Error ? err.message : 'Could not download resume',
        variant: 'destructive',
      })
    }
  }

  async function setArchived(candidate: ExternalCandidate, archived: boolean) {
    try {
      await placementRequestJson(`/api/placements/candidates/${encodeURIComponent(candidate.id)}`, {
        method: 'PATCH',
        body: JSON.stringify({ archived }),
      })
      toast({
        title: archived ? 'Candidate archived' : 'Candidate restored',
        description: candidate.name,
      })
      refresh()
    } catch (err) {
      toast({
        title: 'Error',
        description: err instanceof Error ? err.message : 'Failed to update candidate',
        variant: 'destructive',
      })
    }
  }

  const totalPages = Math.max(1, Math.ceil(total / PAGE_SIZE))

  return (
    <section aria-labelledby="external-candidates-heading" className="space-y-4 min-w-0">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div className="min-w-0">
          <h2 id="external-candidates-heading" className="text-base font-semibold">External candidates</h2>
          <p className="text-sm text-muted-foreground">
            Separate candidate pool. Never auto-merged with institute students.
          </p>
        </div>
        <Button type="button" className="min-h-11 w-full sm:w-auto" onClick={openCreate}>
          <Plus className="h-4 w-4" /> Add Candidate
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
            aria-label="Search external candidates"
            placeholder="Search name, code, email, phone"
            value={queryInput}
            onChange={(event) => setQueryInput(event.target.value)}
            className="min-h-11 min-w-0 flex-1"
          />
          <Button type="submit" variant="outline" className="min-h-11">
            <Search className="h-4 w-4" /> Search
          </Button>
        </form>
        <Select
          value={statusFilter}
          onValueChange={(value) => {
            setPage(1)
            setStatusFilter(value)
          }}
        >
          <SelectTrigger className="min-h-11 w-full sm:w-[150px]" aria-label="Candidate status filter">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="ALL">All statuses</SelectItem>
            {CANDIDATE_STATUSES.map((status) => (
              <SelectItem key={status} value={status}>{status}</SelectItem>
            ))}
          </SelectContent>
        </Select>
        <label className="flex items-center gap-2 text-sm text-muted-foreground whitespace-nowrap">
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
                <th scope="col" className="p-3 font-medium">Candidate</th>
                <th scope="col" className="p-3 font-medium">Contact</th>
                <th scope="col" className="p-3 font-medium">Experience</th>
                <th scope="col" className="p-3 font-medium">Resume</th>
                <th scope="col" className="p-3 font-medium">Stage</th>
                <th scope="col" className="p-3 font-medium text-right">Actions</th>
              </tr>
            </thead>
            <tbody>
              {loading && (
                <tr>
                  <td colSpan={6} className="p-8 text-center text-muted-foreground">
                    <Loader2 className="h-5 w-5 animate-spin mx-auto" aria-hidden="true" />
                  </td>
                </tr>
              )}
              {!loading && rows.length === 0 && (
                <tr>
                  <td colSpan={6} className="p-8 text-center text-muted-foreground">
                    No external candidates yet.
                  </td>
                </tr>
              )}
              {!loading && rows.map((candidate) => (
                <tr key={candidate.id} className="border-t border-border align-top">
                  <td className="p-3 min-w-[170px]">
                    <div className="font-medium flex flex-wrap items-center gap-2">
                      {candidate.name}
                      {candidate.archivedAt && (
                        <span className="text-xs font-normal text-muted-foreground">
                          Archived {formatPlacementDate(candidate.archivedAt)}
                        </span>
                      )}
                    </div>
                    <div className="text-xs text-muted-foreground font-mono">{candidate.code}</div>
                    {candidate.qualification && (
                      <div className="text-xs text-muted-foreground">{candidate.qualification}</div>
                    )}
                  </td>
                  <td className="p-3 min-w-[180px] text-xs text-muted-foreground">
                    <div>{candidate.email || '—'}</div>
                    <div>{candidate.phone || '—'}</div>
                    {candidate.source && <div>Source: {candidate.source}</div>}
                  </td>
                  <td className="p-3 min-w-[130px]">
                    <div className="text-xs font-medium">{candidate.experienceType}</div>
                    {candidate.totalExperienceYears && (
                      <div className="text-xs text-muted-foreground tabular-nums">
                        {candidate.totalExperienceYears} yrs
                      </div>
                    )}
                  </td>
                  <td className="p-3">
                    {candidate.resumeReady && candidate.resumeDocumentId ? (
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        onClick={() => void downloadResume(candidate)}
                      >
                        <Download className="h-3.5 w-3.5" /> Resume
                      </Button>
                    ) : (
                      <span className="text-xs text-amber-700 dark:text-amber-400">Not ready</span>
                    )}
                  </td>
                  <td className="p-3 text-xs">{candidate.status}</td>
                  <td className="p-3">
                    <div className="flex flex-wrap justify-end gap-2">
                      <Button type="button" size="sm" variant="outline" onClick={() => openEdit(candidate)}>
                        <Pencil className="h-3.5 w-3.5" /> Edit
                      </Button>
                      {candidate.archivedAt ? (
                        <Button type="button" size="sm" variant="outline" onClick={() => void setArchived(candidate, false)}>
                          Restore
                        </Button>
                      ) : (
                        <Button type="button" size="sm" variant="ghost" onClick={() => void setArchived(candidate, true)}>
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
        <span>{total} candidate{total === 1 ? '' : 's'}</span>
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
        <DialogContent className="sm:max-w-lg max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2"><UserPlus className="h-4 w-4" /> Add External Candidate</DialogTitle>
            <DialogDescription>Capture candidate details separately from students.</DialogDescription>
          </DialogHeader>
          <form className="space-y-3" onSubmit={createCandidate}>
            {createError && (
              <p role="alert" className="text-xs text-destructive border border-destructive/30 bg-destructive/5 rounded-md px-3 py-2">
                {createError}
              </p>
            )}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <Label htmlFor="candidate-name">Full name</Label>
                <Input id="candidate-name" className="min-h-11" value={createForm.name} onChange={(event) => setCreateForm({ ...createForm, name: event.target.value })} required maxLength={120} />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="candidate-qualification">Qualification</Label>
                <Input id="candidate-qualification" className="min-h-11" value={createForm.qualification} onChange={(event) => setCreateForm({ ...createForm, qualification: event.target.value })} maxLength={120} />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="candidate-email">Email</Label>
                <Input id="candidate-email" type="email" className="min-h-11" value={createForm.email} onChange={(event) => setCreateForm({ ...createForm, email: event.target.value })} maxLength={254} />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="candidate-phone">Phone</Label>
                <Input id="candidate-phone" className="min-h-11" value={createForm.phone} onChange={(event) => setCreateForm({ ...createForm, phone: event.target.value })} maxLength={24} />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="candidate-experience-type">Experience type</Label>
                <Select value={createForm.experienceType} onValueChange={(value) => setCreateForm({ ...createForm, experienceType: value })}>
                  <SelectTrigger id="candidate-experience-type" className="min-h-11"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    {EXPERIENCE_TYPES.map((type) => <SelectItem key={type} value={type}>{type}</SelectItem>)}
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="candidate-years">Total experience (years)</Label>
                <Input id="candidate-years" inputMode="decimal" className="min-h-11" value={createForm.totalExperienceYears} onChange={(event) => setCreateForm({ ...createForm, totalExperienceYears: event.target.value })} />
              </div>
              <div className="space-y-1.5 sm:col-span-2">
                <Label htmlFor="candidate-source">Source</Label>
                <Input id="candidate-source" className="min-h-11" placeholder="Referral, walk-in, job portal..." value={createForm.source} onChange={(event) => setCreateForm({ ...createForm, source: event.target.value })} maxLength={60} />
              </div>
              <div className="space-y-1.5 sm:col-span-2">
                <Label htmlFor="candidate-skills">Skills summary</Label>
                <Textarea id="candidate-skills" value={createForm.skillsSummary} onChange={(event) => setCreateForm({ ...createForm, skillsSummary: event.target.value })} maxLength={2000} rows={3} />
              </div>
            </div>
            <div className="flex justify-end gap-2 pt-1">
              <Button type="button" variant="outline" className="min-h-11" onClick={() => setCreateOpen(false)} disabled={creating}>Cancel</Button>
              <Button type="submit" className="min-h-11" disabled={creating}>
                {creating && <Loader2 className="h-4 w-4 animate-spin" />} Save Candidate
              </Button>
            </div>
          </form>
        </DialogContent>
      </Dialog>

      <Dialog open={Boolean(editing)} onOpenChange={(next) => { if (!next) setEditing(null) }}>
        <DialogContent className="sm:max-w-lg max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>Edit External Candidate</DialogTitle>
            <DialogDescription>{editing ? `${editing.code} · ${editing.name}` : ''}</DialogDescription>
          </DialogHeader>
          {editing && (
            <form className="space-y-3" onSubmit={saveEdit}>
              {editError && (
                <p role="alert" className="text-xs text-destructive border border-destructive/30 bg-destructive/5 rounded-md px-3 py-2">
                  {editError}
                </p>
              )}
              <div className="rounded-lg border border-border p-3 space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="text-sm font-medium flex items-center gap-2">
                    Resume
                    {editing.resumeReady ? (
                      <span className="text-xs font-normal text-success">Ready</span>
                    ) : (
                      <span className="text-xs font-normal text-amber-700 dark:text-amber-400">Required for referral</span>
                    )}
                  </div>
                  <div className="flex flex-wrap gap-2">
                    {editing.resumeDocumentId && (
                      <Button type="button" size="sm" variant="outline" onClick={() => void downloadResume(editing)}>
                        <Download className="h-3.5 w-3.5" /> Download
                      </Button>
                    )}
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      disabled={uploadingResume}
                      onClick={() => resumeInputRef.current?.click()}
                    >
                      {uploadingResume ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <FileUp className="h-3.5 w-3.5" />}
                      {editing.resumeReady ? 'Replace resume' : 'Upload resume'}
                    </Button>
                  </div>
                </div>
                <input
                  ref={resumeInputRef}
                  type="file"
                  className="sr-only"
                  accept=".pdf,.doc,.docx,.png,.jpg,.jpeg,.webp"
                  onChange={(event) => void uploadResume(event.target.files?.[0] ?? null)}
                />
                <p className="text-xs text-muted-foreground">PDF, DOC, DOCX or image up to 10 MB.</p>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="space-y-1.5">
                  <Label htmlFor="edit-candidate-name">Full name</Label>
                  <Input id="edit-candidate-name" className="min-h-11" value={editForm.name} onChange={(event) => setEditForm({ ...editForm, name: event.target.value })} required maxLength={120} />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="edit-candidate-qualification">Qualification</Label>
                  <Input id="edit-candidate-qualification" className="min-h-11" value={editForm.qualification} onChange={(event) => setEditForm({ ...editForm, qualification: event.target.value })} maxLength={120} />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="edit-candidate-email">Email</Label>
                  <Input id="edit-candidate-email" type="email" className="min-h-11" value={editForm.email} onChange={(event) => setEditForm({ ...editForm, email: event.target.value })} maxLength={254} />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="edit-candidate-phone">Phone</Label>
                  <Input id="edit-candidate-phone" className="min-h-11" value={editForm.phone} onChange={(event) => setEditForm({ ...editForm, phone: event.target.value })} maxLength={24} />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="edit-candidate-experience-type">Experience type</Label>
                  <Select value={editForm.experienceType} onValueChange={(value) => setEditForm({ ...editForm, experienceType: value })}>
                    <SelectTrigger id="edit-candidate-experience-type" className="min-h-11"><SelectValue /></SelectTrigger>
                    <SelectContent>
                      {EXPERIENCE_TYPES.map((type) => <SelectItem key={type} value={type}>{type}</SelectItem>)}
                    </SelectContent>
                  </Select>
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="edit-candidate-years">Total experience (years)</Label>
                  <Input id="edit-candidate-years" inputMode="decimal" className="min-h-11" value={editForm.totalExperienceYears} onChange={(event) => setEditForm({ ...editForm, totalExperienceYears: event.target.value })} />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="edit-candidate-source">Source</Label>
                  <Input id="edit-candidate-source" className="min-h-11" value={editForm.source} onChange={(event) => setEditForm({ ...editForm, source: event.target.value })} maxLength={60} />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="edit-candidate-status">Stage</Label>
                  <Select value={editForm.status} onValueChange={(value) => setEditForm({ ...editForm, status: value })}>
                    <SelectTrigger id="edit-candidate-status" className="min-h-11"><SelectValue /></SelectTrigger>
                    <SelectContent>
                      {CANDIDATE_STATUSES.filter(status => status !== 'PLACED' || editForm.status === status).map((status) => <SelectItem key={status} value={status}>{status}</SelectItem>)}
                    </SelectContent>
                  </Select>
                </div>
                <div className="space-y-1.5 sm:col-span-2">
                  <Label htmlFor="edit-candidate-skills">Skills summary</Label>
                  <Textarea id="edit-candidate-skills" value={editForm.skillsSummary} onChange={(event) => setEditForm({ ...editForm, skillsSummary: event.target.value })} maxLength={2000} rows={3} />
                </div>
              </div>
              <div className="flex justify-end gap-2 pt-1">
                <Button type="button" variant="outline" className="min-h-11" onClick={() => setEditing(null)} disabled={savingEdit}>Cancel</Button>
                <Button type="submit" className="min-h-11" disabled={savingEdit}>
                  {savingEdit && <Loader2 className="h-4 w-4 animate-spin" />} Save Changes
                </Button>
              </div>
            </form>
          )}
        </DialogContent>
      </Dialog>
    </section>
  )
}
