'use client'

import { useEffect, useState } from 'react'
import { Button } from '@/components/ui/button'
import { toast } from '@/hooks/use-toast'
import {
  BellRing,
  Building2,
  Download,
  Handshake,
  Loader2,
  TrendingUp,
  UserPlus,
  Users,
} from 'lucide-react'
import {
  formatInr,
  formatPlacementDate,
  placementRequestJson,
  type PlacementDashboard,
} from './placement-types'
import { PlacementReferralsPanel } from './placement-referrals'
import { PlacementHiringPartnersPanel } from './placement-hiring-partners'
import { PlacementExternalCandidatesPanel } from './placement-external-candidates'
import { PlacementFollowupsPanel } from './placement-followups'

type PlacementTab = 'overview' | 'referrals' | 'partners' | 'candidates' | 'followups'

const TABS: Array<{ id: PlacementTab; label: string }> = [
  { id: 'overview', label: 'Overview' },
  { id: 'referrals', label: 'Referrals' },
  { id: 'partners', label: 'Hiring Partners' },
  { id: 'candidates', label: 'External Candidates' },
  { id: 'followups', label: 'Follow-ups' },
]

function PlacementOverview({
  refreshKey,
  onOpenTab,
}: {
  refreshKey: number
  onOpenTab: (tab: PlacementTab) => void
}) {
  const [dashboard, setDashboard] = useState<PlacementDashboard | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    let cancelled = false
    async function load() {
      setLoading(true)
      setError(null)
      try {
        const json = await placementRequestJson<{ ok: true; data: PlacementDashboard }>(
          '/api/placements/dashboard'
        )
        if (!cancelled) setDashboard(json.data)
      } catch (err) {
        if (!cancelled) setError(err instanceof Error ? err.message : 'Failed to load placement overview')
      } finally {
        if (!cancelled) setLoading(false)
      }
    }
    void load()
    return () => {
      cancelled = true
    }
  }, [refreshKey])

  if (loading && !dashboard) {
    return (
      <div className="p-8 text-center text-muted-foreground">
        <Loader2 className="h-5 w-5 animate-spin mx-auto" aria-hidden="true" />
      </div>
    )
  }

  if (error && !dashboard) {
    return (
      <p role="alert" className="text-sm text-destructive border border-destructive/30 bg-destructive/5 rounded-md px-3 py-2">
        {error}
      </p>
    )
  }

  if (!dashboard) return null

  return (
    <div className="space-y-4 min-w-0">
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="rounded-xl border border-border bg-card p-3 min-w-0">
          <div className="text-xs text-muted-foreground flex items-center gap-1.5">
            <Handshake className="h-3.5 w-3.5" /> Total referrals
          </div>
          <div className="text-2xl font-semibold tabular-nums mt-1">{dashboard.stats.totalReferrals}</div>
          <div className="text-xs text-muted-foreground">{dashboard.stats.activeReferrals} active</div>
        </div>
        <div className="rounded-xl border border-border bg-card p-3 min-w-0">
          <div className="text-xs text-muted-foreground flex items-center gap-1.5">
            <TrendingUp className="h-3.5 w-3.5" /> Confirmed joined
          </div>
          <div className="text-2xl font-semibold tabular-nums mt-1">{dashboard.stats.confirmedJoined}</div>
          <div className="text-xs text-muted-foreground">
            {dashboard.stats.placementRatePercent !== null
              ? `${dashboard.stats.placementRatePercent}% placement rate`
              : 'Only confirmed joining counts'}
          </div>
        </div>
        <div className="rounded-xl border border-border bg-card p-3 min-w-0">
          <div className="text-xs text-muted-foreground flex items-center gap-1.5">
            <Users className="h-3.5 w-3.5" /> Avg annual CTC
          </div>
          <div className="text-lg sm:text-2xl font-semibold tabular-nums mt-1 break-words">
            {dashboard.stats.averageAnnualCtcInr !== null
              ? formatInr(dashboard.stats.averageAnnualCtcInr)
              : '—'}
          </div>
          <div className="text-xs text-muted-foreground">Authorized institute staff</div>
        </div>
        <div className="rounded-xl border border-border bg-card p-3 min-w-0">
          <div className="text-xs text-muted-foreground flex items-center gap-1.5">
            <Building2 className="h-3.5 w-3.5" /> Hiring partners
          </div>
          <div className="text-2xl font-semibold tabular-nums mt-1">{dashboard.counts.hiringCompanies}</div>
          <div className="text-xs text-muted-foreground">
            {dashboard.counts.recruiters} recruiter(s) · {dashboard.counts.externalCandidates} external
          </div>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-[1.4fr_1fr] gap-4 min-w-0">
        <div className="rounded-xl border border-border bg-card p-3 min-w-0">
          <div className="flex items-center justify-between gap-2 mb-2">
            <h3 className="text-sm font-semibold flex items-center gap-1.5">
              <BellRing className="h-3.5 w-3.5" /> Due &amp; overdue follow-ups
            </h3>
            <Button type="button" size="sm" variant="outline" onClick={() => onOpenTab('followups')}>
              Open Follow-ups
            </Button>
          </div>
          {dashboard.dueReminders.length === 0 ? (
            <p className="text-xs text-muted-foreground py-2">No follow-ups due soon.</p>
          ) : (
            <div className="w-full overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="text-left text-xs text-muted-foreground">
                  <tr>
                    <th scope="col" className="py-2 pr-2 font-medium">Candidate</th>
                    <th scope="col" className="py-2 pr-2 font-medium">Employer</th>
                    <th scope="col" className="py-2 pr-2 font-medium">Role</th>
                    <th scope="col" className="py-2 pr-2 font-medium">Due</th>
                    <th scope="col" className="py-2 pr-2 font-medium">Stage</th>
                  </tr>
                </thead>
                <tbody>
                  {dashboard.dueReminders.map((reminder) => (
                    <tr key={reminder.referralId} className="border-t border-border">
                      <td className="py-2 pr-2">{reminder.candidateName ?? 'Candidate'}</td>
                      <td className="py-2 pr-2">{reminder.companyName ?? '—'}</td>
                      <td className="py-2 pr-2">{reminder.role ?? '—'}</td>
                      <td className="py-2 pr-2 whitespace-nowrap tabular-nums">
                        <span className={reminder.status === 'OVERDUE' ? 'text-destructive font-medium' : ''}>
                          {formatPlacementDate(reminder.dueAt)}
                        </span>
                      </td>
                      <td className="py-2 pr-2 text-xs">
                        {reminder.referralStatus ?? '—'}
                        <span className="block text-muted-foreground">{reminder.status}</span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>

        <div className="rounded-xl border border-border bg-card p-3 min-w-0 space-y-3">
          <h3 className="text-sm font-semibold">Pipeline stages</h3>
          <ul className="space-y-1.5 text-sm">
            {Object.entries(dashboard.statusCounts).length === 0 && (
              <li className="text-xs text-muted-foreground">No referrals yet.</li>
            )}
            {Object.entries(dashboard.statusCounts).map(([status, count]) => (
              <li key={status} className="flex items-center justify-between gap-2">
                <span className="text-muted-foreground">{status}</span>
                <span className="tabular-nums font-medium">{count}</span>
              </li>
            ))}
          </ul>
          <div className="flex flex-wrap gap-2 pt-1">
            <Button type="button" size="sm" variant="outline" onClick={() => onOpenTab('referrals')}>
              Open Referrals
            </Button>
            <Button type="button" size="sm" variant="outline" onClick={() => onOpenTab('candidates')}>
              <UserPlus className="h-3.5 w-3.5" /> External Candidates
            </Button>
          </div>
        </div>
      </div>
    </div>
  )
}

export function PlacementWorkspace({ canExport, initialTab }: { canExport: boolean; initialTab: PlacementTab }) {
  const [tab, setTab] = useState<PlacementTab>(initialTab)
  const [dashboardRefreshKey, setDashboardRefreshKey] = useState(0)
  const [exporting, setExporting] = useState(false)

  function handleTabKeyDown(event: React.KeyboardEvent<HTMLDivElement>) {
    const index = TABS.findIndex((item) => item.id === tab)
    let nextIndex: number | null = null
    if (event.key === 'ArrowRight') nextIndex = (index + 1) % TABS.length
    else if (event.key === 'ArrowLeft') nextIndex = (index - 1 + TABS.length) % TABS.length
    else if (event.key === 'Home') nextIndex = 0
    else if (event.key === 'End') nextIndex = TABS.length - 1
    if (nextIndex === null) return
    event.preventDefault()
    const nextTab = TABS[nextIndex]
    if (!nextTab) return
    setTab(nextTab.id)
    document.getElementById(`placement-tab-${nextTab.id}`)?.focus()
  }

  async function exportPlacements() {
    setExporting(true)
    try {
      const res = await fetch('/api/placements/export', { cache: 'no-store' })
      if (!res.ok) {
        const json = (await res.json().catch(() => ({}))) as { error?: string }
        throw new Error(json.error || 'Placement export failed')
      }
      const blob = await res.blob()
      const filename = res.headers.get('X-Export-Filename') || 'unihr-placements.xlsx'
      const url = URL.createObjectURL(blob)
      const anchor = document.createElement('a')
      anchor.href = url
      anchor.download = filename
      anchor.rel = 'noopener noreferrer'
      document.body.appendChild(anchor)
      anchor.click()
      anchor.remove()
      window.setTimeout(() => URL.revokeObjectURL(url), 30_000)
      toast({ title: 'Placement export downloaded', description: filename })
    } catch (err) {
      toast({
        title: 'Export failed',
        description: err instanceof Error ? err.message : 'Could not export placements',
        variant: 'destructive',
      })
    } finally {
      setExporting(false)
    }
  }

  return (
    <section aria-labelledby="placement-workspace-heading" className="space-y-4 min-w-0">
      <div className="flex flex-col gap-2 sm:flex-row sm:items-end sm:justify-between">
        <div className="min-w-0">
          <h2 id="placement-workspace-heading" className="text-lg font-semibold">Placement workspace</h2>
          <p className="text-sm text-muted-foreground">
            Referrals, hiring partners, interviews, offers, joining confirmation and internal reminders.
          </p>
        </div>
        {canExport && (
          <Button type="button" variant="outline" className="min-h-11 w-full sm:w-auto" onClick={() => void exportPlacements()} disabled={exporting}>
            {exporting ? <Loader2 className="h-4 w-4 animate-spin" /> : <Download className="h-4 w-4" />}
            Export Excel
          </Button>
        )}
      </div>

      <div
        role="tablist"
        data-tour="placement-tabs"
        aria-label="Placement workspace sections"
        className="flex gap-1 overflow-x-auto border-b border-border pb-px"
        onKeyDown={handleTabKeyDown}
      >
        {TABS.map((item) => (
          <button
            key={item.id}
            id={`placement-tab-${item.id}`}
            type="button"
            role="tab"
            aria-selected={tab === item.id}
            aria-controls={`placement-panel-${item.id}`}
            tabIndex={tab === item.id ? 0 : -1}
            onClick={() => setTab(item.id)}
            className={`shrink-0 whitespace-nowrap px-3 py-2 text-sm font-medium border-b-2 transition-colors outline-none focus-visible:ring-2 focus-visible:ring-ring rounded-t-md ${
              tab === item.id
                ? 'border-primary text-foreground'
                : 'border-transparent text-muted-foreground hover:text-foreground'
            }`}
          >
            {item.label}
          </button>
        ))}
      </div>

      <div
        id={`placement-panel-${tab}`}
        role="tabpanel"
        aria-labelledby={`placement-tab-${tab}`}
        tabIndex={0}
        className="outline-none focus-visible:ring-2 focus-visible:ring-ring rounded-lg min-w-0"
      >
        {tab === 'overview' && (
          <PlacementOverview
            refreshKey={dashboardRefreshKey}
            onOpenTab={setTab}
          />
        )}
        {tab === 'referrals' && (
          <PlacementReferralsPanel
            onChanged={() => setDashboardRefreshKey((key) => key + 1)}
          />
        )}
        {tab === 'partners' && <PlacementHiringPartnersPanel />}
        {tab === 'candidates' && <PlacementExternalCandidatesPanel />}
        {tab === 'followups' && <PlacementFollowupsPanel />}
      </div>
    </section>
  )
}
