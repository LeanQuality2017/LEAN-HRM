'use client'

import { useCallback, useEffect, useState } from 'react'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Textarea } from '@/components/ui/textarea'
import { toast } from '@/hooks/use-toast'
import { PLACEMENT_REFERRAL_STATUSES } from '@/lib/constants'
import { Loader2, Plus, Search } from 'lucide-react'
import {
  formatInr,
  formatPlacementDate,
  placementRequestJson,
  toDateInputValue,
  type ExternalCandidate,
  type HiringCompany,
  type PaginatedResponse,
  type PlacementReferral,
  type PlacementStudentOption,
} from './placement-types'
import { PlacementReferralDetailDialog } from './placement-referral-detail'
import {
  StudentSearchCombobox,
  type StudentLookupOption,
} from '@/components/institute/students/student-search-combobox'

const PAGE_SIZE = 20

export function PlacementReferralsPanel({ onChanged }: { onChanged?: () => void }) {
  const [rows, setRows] = useState<PlacementReferral[]>([])
  const [total, setTotal] = useState(0)
  const [page, setPage] = useState(1)
  const [queryInput, setQueryInput] = useState('')
  const [query, setQuery] = useState('')
  const [statusFilter, setStatusFilter] = useState('ALL')
  const [candidateType, setCandidateType] = useState('ALL')
  const [followUpFilter, setFollowUpFilter] = useState('ALL')
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [refreshKey, setRefreshKey] = useState(0)

  const [createOpen, setCreateOpen] = useState(false)
  const [optionsLoading, setOptionsLoading] = useState(false)
  const [optionsError, setOptionsError] = useState<string | null>(null)
  const [selectedStudent, setSelectedStudent] = useState<StudentLookupOption | null>(null)
  const [externalCandidates, setExternalCandidates] = useState<ExternalCandidate[]>([])
  const [hiringCompanies, setHiringCompanies] = useState<HiringCompany[]>([])
  const [createType, setCreateType] = useState<'STUDENT' | 'EXTERNAL'>('STUDENT')
  const [studentId, setStudentId] = useState('')
  const [externalCandidateId, setExternalCandidateId] = useState('')
  const [hiringCompanyId, setHiringCompanyId] = useState('')
  const [recruiterId, setRecruiterId] = useState('')
  const [role, setRole] = useState('')
  const [jobLocation, setJobLocation] = useState('')
  const [referredAt, setReferredAt] = useState(toDateInputValue())
  const [earlyApproved, setEarlyApproved] = useState(false)
  const [earlyReason, setEarlyReason] = useState('')
  const [remarks, setRemarks] = useState('')
  const [creating, setCreating] = useState(false)
  const [createError, setCreateError] = useState<string | null>(null)

  const [detailId, setDetailId] = useState<string | null>(null)
  const [detailOpen, setDetailOpen] = useState(false)

  const refresh = useCallback(() => setRefreshKey((key) => key + 1), [])
  const notifyChanged = useCallback(() => {
    refresh()
    onChanged?.()
  }, [refresh, onChanged])

  useEffect(() => {
    let cancelled = false
    async function load() {
      setLoading(true)
      setError(null)
      try {
        const params = new URLSearchParams({
          page: String(page),
          pageSize: String(PAGE_SIZE),
        })
        if (query) params.set('q', query)
        if (statusFilter !== 'ALL') params.set('status', statusFilter)
        if (candidateType !== 'ALL') params.set('candidateType', candidateType)
        if (followUpFilter !== 'ALL') params.set('followUp', followUpFilter)
        const json = await placementRequestJson<PaginatedResponse<PlacementReferral>>(
          `/api/placements/referrals?${params.toString()}`
        )
        if (!cancelled) {
          setRows(json.data)
          setTotal(json.total)
        }
      } catch (err) {
        if (!cancelled) setError(err instanceof Error ? err.message : 'Failed to load referrals')
      } finally {
        if (!cancelled) setLoading(false)
      }
    }
    void load()
    return () => {
      cancelled = true
    }
  }, [page, query, statusFilter, candidateType, followUpFilter, refreshKey])

  async function openCreate() {
    setCreateType('STUDENT')
    setStudentId('')
    setSelectedStudent(null)
    setExternalCandidateId('')
    setHiringCompanyId('')
    setRecruiterId('')
    setRole('')
    setJobLocation('')
    setReferredAt(toDateInputValue())
    setEarlyApproved(false)
    setEarlyReason('')
    setRemarks('')
    setCreateError(null)
    setOptionsError(null)
    setCreateOpen(true)
    setOptionsLoading(true)
    try {
      const [candidatesJson, companiesJson] = await Promise.all([
        placementRequestJson<PaginatedResponse<ExternalCandidate>>('/api/placements/candidates?pageSize=100'),
        placementRequestJson<PaginatedResponse<HiringCompany>>('/api/placements/hiring-companies?pageSize=100'),
      ])
      setExternalCandidates(candidatesJson.data)
      setHiringCompanies(companiesJson.data)
    } catch (err) {
      setOptionsError(err instanceof Error ? err.message : 'Failed to load referral options')
    } finally {
      setOptionsLoading(false)
    }
  }

  async function createReferral(event: React.FormEvent) {
    event.preventDefault()
    setCreating(true)
    setCreateError(null)
    try {
      await placementRequestJson('/api/placements/referrals', {
        method: 'POST',
        body: JSON.stringify({
          studentId: createType === 'STUDENT' ? studentId : null,
          externalCandidateId: createType === 'EXTERNAL' ? externalCandidateId : null,
          hiringCompanyId,
          recruiterId: recruiterId || null,
          role,
          jobLocation: jobLocation || null,
          referredAt: referredAt || null,
          earlyInterviewApproved: earlyApproved,
          earlyInterviewReason: earlyApproved ? earlyReason || null : null,
          remarks: remarks || null,
        }),
      })
      toast({ title: 'Referral created' })
      setCreateOpen(false)
      notifyChanged()
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Failed to create referral'
      setCreateError(message)
      toast({ title: 'Error', description: message, variant: 'destructive' })
    } finally {
      setCreating(false)
    }
  }

  function openDetail(id: string) {
    setDetailId(id)
    setDetailOpen(true)
  }

  const selectedCompany = hiringCompanies.find((company) => company.id === hiringCompanyId) ?? null
  const recruiters = selectedCompany?.recruiters ?? []
  const totalPages = Math.max(1, Math.ceil(total / PAGE_SIZE))

  return (
    <section aria-labelledby="placement-referrals-heading" className="space-y-4 min-w-0">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div className="min-w-0">
          <h2 id="placement-referrals-heading" className="text-base font-semibold">Referrals pipeline</h2>
          <p className="text-sm text-muted-foreground">
            Track referrals, interviews, offers and confirmed joining for students and external candidates.
          </p>
        </div>
        <Button type="button" className="min-h-11 w-full sm:w-auto" onClick={() => void openCreate()}>
          <Plus className="h-4 w-4" /> New Referral
        </Button>
      </div>

      <div className="flex flex-col gap-2">
        <form
          className="flex min-w-0 gap-2"
          onSubmit={(event) => {
            event.preventDefault()
            setPage(1)
            setQuery(queryInput.trim())
          }}
        >
          <Input
            aria-label="Search referrals"
            placeholder="Search candidate, employer, role or location"
            value={queryInput}
            onChange={(event) => setQueryInput(event.target.value)}
            className="min-h-11 min-w-0 flex-1"
          />
          <Button type="submit" variant="outline" className="min-h-11">
            <Search className="h-4 w-4" /> Search
          </Button>
        </form>
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
          <Select
            value={statusFilter}
            onValueChange={(value) => {
              setPage(1)
              setStatusFilter(value)
            }}
          >
            <SelectTrigger className="min-h-11 w-full" aria-label="Stage filter">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="ALL">All stages</SelectItem>
              {PLACEMENT_REFERRAL_STATUSES.map((status) => (
                <SelectItem key={status} value={status}>{status}</SelectItem>
              ))}
            </SelectContent>
          </Select>
          <Select
            value={candidateType}
            onValueChange={(value) => {
              setPage(1)
              setCandidateType(value)
            }}
          >
            <SelectTrigger className="min-h-11 w-full" aria-label="Candidate type filter">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="ALL">All candidate types</SelectItem>
              <SelectItem value="STUDENT">Institute students</SelectItem>
              <SelectItem value="EXTERNAL">External candidates</SelectItem>
            </SelectContent>
          </Select>
          <Select
            value={followUpFilter}
            onValueChange={(value) => {
              setPage(1)
              setFollowUpFilter(value)
            }}
          >
            <SelectTrigger className="min-h-11 w-full" aria-label="Follow-up filter">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="ALL">Any follow-up state</SelectItem>
              <SelectItem value="OVERDUE">Overdue follow-up</SelectItem>
              <SelectItem value="DUE_SOON">Due soon</SelectItem>
              <SelectItem value="ANY">Has follow-up</SelectItem>
            </SelectContent>
          </Select>
        </div>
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
                <th scope="col" className="p-3 font-medium">Employer</th>
                <th scope="col" className="p-3 font-medium">Role</th>
                <th scope="col" className="p-3 font-medium">Interviews</th>
                <th scope="col" className="p-3 font-medium">Offer</th>
                <th scope="col" className="p-3 font-medium">Stage</th>
                <th scope="col" className="p-3 font-medium text-right">Actions</th>
              </tr>
            </thead>
            <tbody>
              {loading && (
                <tr>
                  <td colSpan={7} className="p-8 text-center text-muted-foreground">
                    <Loader2 className="h-5 w-5 animate-spin mx-auto" aria-hidden="true" />
                  </td>
                </tr>
              )}
              {!loading && rows.length === 0 && (
                <tr>
                  <td colSpan={7} className="p-8 text-center text-muted-foreground">
                    No referrals found.
                  </td>
                </tr>
              )}
              {!loading && rows.map((referral) => {
                const name = referral.student?.name ?? referral.externalCandidate?.name ?? 'Candidate'
                const code = referral.student?.code ?? referral.externalCandidate?.code ?? ''
                return (
                  <tr key={referral.id} className="border-t border-border align-top">
                    <td className="p-3 min-w-[160px]">
                      <div className="font-medium">{name}</div>
                      <div className="text-xs text-muted-foreground font-mono">{code}</div>
                      <div className="text-xs text-muted-foreground">
                        {referral.student ? 'Student' : 'External'}
                      </div>
                    </td>
                    <td className="p-3 min-w-[150px]">
                      <div className="font-medium">{referral.companyName}</div>
                      {referral.jobLocation && (
                        <div className="text-xs text-muted-foreground">{referral.jobLocation}</div>
                      )}
                      {referral.recruiter && (
                        <div className="text-xs text-muted-foreground">{referral.recruiter.name}</div>
                      )}
                    </td>
                    <td className="p-3 min-w-[140px]">{referral.role}</td>
                    <td className="p-3 whitespace-nowrap">
                      <div className="tabular-nums">{referral.interviewCount}</div>
                      {referral.latestInterviewResult && (
                        <div className="text-xs text-muted-foreground">{referral.latestInterviewResult}</div>
                      )}
                    </td>
                    <td className="p-3 whitespace-nowrap">
                      {referral.offerStatus ? (
                        <>
                          <div className="text-xs font-medium">{referral.offerStatus}</div>
                          <div className="text-xs text-muted-foreground tabular-nums">
                            {referral.salaryVisible ? formatInr(referral.annualCtcInr) : 'Restricted'}
                          </div>
                        </>
                      ) : (
                        <span className="text-xs text-muted-foreground">—</span>
                      )}
                    </td>
                    <td className="p-3 whitespace-nowrap">
                      <div className="text-xs font-medium">{referral.status}</div>
                      {referral.nextFollowUpAt && (
                        <div className="text-xs text-muted-foreground tabular-nums">
                          Follow-up {formatPlacementDate(referral.nextFollowUpAt)}
                        </div>
                      )}
                    </td>
                    <td className="p-3 text-right">
                      <Button type="button" size="sm" variant="outline" onClick={() => openDetail(referral.id)}>
                        Open
                      </Button>
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground tabular-nums">
        <span>{total} referral{total === 1 ? '' : 's'}</span>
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
        <DialogContent className="sm:max-w-lg max-h-[92vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>New Referral</DialogTitle>
            <DialogDescription>
              Refer a student or external candidate to an institute hiring partner.
            </DialogDescription>
          </DialogHeader>
          <form className="space-y-3" onSubmit={createReferral}>
            {createError && (
              <p role="alert" className="text-xs text-destructive border border-destructive/30 bg-destructive/5 rounded-md px-3 py-2">
                {createError}
              </p>
            )}
            {optionsError && (
              <p role="alert" className="text-xs text-destructive border border-destructive/30 bg-destructive/5 rounded-md px-3 py-2">
                {optionsError}
              </p>
            )}
            {optionsLoading ? (
              <div className="p-6 text-center text-muted-foreground">
                <Loader2 className="h-5 w-5 animate-spin mx-auto" aria-hidden="true" />
              </div>
            ) : (
              <>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div className="space-y-1.5">
                    <Label htmlFor="referral-candidate-type">Candidate type</Label>
                    <Select
                      value={createType}
                      onValueChange={(value) => {
                        setCreateType(value === 'EXTERNAL' ? 'EXTERNAL' : 'STUDENT')
                        setStudentId('')
                        setSelectedStudent(null)
                        setExternalCandidateId('')
                      }}
                    >
                      <SelectTrigger id="referral-candidate-type" className="min-h-11"><SelectValue /></SelectTrigger>
                      <SelectContent>
                        <SelectItem value="STUDENT">Institute student</SelectItem>
                        <SelectItem value="EXTERNAL">External candidate</SelectItem>
                      </SelectContent>
                    </Select>
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="referral-candidate">Candidate</Label>
                    {createType === 'STUDENT' ? (
                      <StudentSearchCombobox
                        id="referral-candidate"
                        value={studentId}
                        selectedLabel={
                          selectedStudent ? `${selectedStudent.code} · ${selectedStudent.name}` : null
                        }
                        includeResumeStatus
                        placeholder="Search or select student..."
                        onSelect={(opt) => {
                          setSelectedStudent(opt)
                          setStudentId(opt?.id ?? '')
                        }}
                      />
                    ) : (
                      <Select value={externalCandidateId} onValueChange={setExternalCandidateId}>
                        <SelectTrigger id="referral-candidate" className="min-h-11"><SelectValue placeholder="Select external candidate" /></SelectTrigger>
                        <SelectContent>
                          {externalCandidates.map((candidate) => (
                            <SelectItem key={candidate.id} value={candidate.id}>
                              {candidate.code} — {candidate.name}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    )}
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="referral-employer">Hiring partner</Label>
                    <Select
                      value={hiringCompanyId}
                      onValueChange={(value) => {
                        setHiringCompanyId(value)
                        setRecruiterId('')
                      }}
                    >
                      <SelectTrigger id="referral-employer" className="min-h-11"><SelectValue placeholder="Select hiring partner" /></SelectTrigger>
                      <SelectContent>
                        {hiringCompanies.map((company) => (
                          <SelectItem key={company.id} value={company.id}>{company.name}</SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="referral-recruiter">Recruiter (optional)</Label>
                    <Select value={recruiterId} onValueChange={setRecruiterId} disabled={!hiringCompanyId || recruiters.length === 0}>
                      <SelectTrigger id="referral-recruiter" className="min-h-11"><SelectValue placeholder="Select recruiter" /></SelectTrigger>
                      <SelectContent>
                        {recruiters.map((recruiter) => (
                          <SelectItem key={recruiter.id} value={recruiter.id}>{recruiter.name}</SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="referral-role">Role</Label>
                    <Input id="referral-role" className="min-h-11" value={role} onChange={(event) => setRole(event.target.value)} required maxLength={120} />
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="referral-location">Job location</Label>
                    <Input id="referral-location" className="min-h-11" value={jobLocation} onChange={(event) => setJobLocation(event.target.value)} maxLength={120} />
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="referral-date">Referred on</Label>
                    <Input id="referral-date" type="date" className="min-h-11" value={referredAt} onChange={(event) => setReferredAt(event.target.value)} />
                  </div>
                </div>

                {createType === 'STUDENT' && (
                  <div className="rounded-lg border border-border p-3 space-y-2">
                    <label className="flex items-center gap-2 text-sm">
                      <input
                        type="checkbox"
                        className="h-4 w-4 accent-primary"
                        checked={earlyApproved}
                        onChange={(event) => setEarlyApproved(event.target.checked)}
                      />
                      Approve early interview (training not completed)
                    </label>
                    {earlyApproved && (
                      <Input
                        aria-label="Early interview approval reason"
                        placeholder="Reason for early interview approval"
                        value={earlyReason}
                        onChange={(event) => setEarlyReason(event.target.value)}
                        maxLength={500}
                        className="min-h-11"
                      />
                    )}
                  </div>
                )}

                <div className="space-y-1.5">
                  <Label htmlFor="referral-remarks">Remarks</Label>
                  <Textarea id="referral-remarks" value={remarks} onChange={(event) => setRemarks(event.target.value)} rows={2} maxLength={2000} />
                </div>

                <p className="text-xs text-muted-foreground">
                  Resume is mandatory. Pending fees never block placement.
                </p>
              </>
            )}
            <div className="flex justify-end gap-2 pt-1">
              <Button type="button" variant="outline" className="min-h-11" onClick={() => setCreateOpen(false)} disabled={creating}>Cancel</Button>
              <Button
                type="submit"
                className="min-h-11"
                disabled={creating || optionsLoading || !hiringCompanyId || !role.trim() || (createType === 'STUDENT' ? !studentId : !externalCandidateId)}
              >
                {creating && <Loader2 className="h-4 w-4 animate-spin" />} Create Referral
              </Button>
            </div>
          </form>
        </DialogContent>
      </Dialog>

      <PlacementReferralDetailDialog
        referralId={detailId}
        open={detailOpen}
        onOpenChange={(next) => {
          setDetailOpen(next)
          if (!next) setDetailId(null)
        }}
        onChanged={notifyChanged}
      />
    </section>
  )
}
