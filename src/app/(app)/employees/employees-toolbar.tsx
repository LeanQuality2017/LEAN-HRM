'use client'

import { Search, X } from 'lucide-react'
import type { EmployeeRowViewModel } from './actions'

function formatStatusLabel(status: string): string {
  const clean = status.trim().toLowerCase().replaceAll('_', ' ')
  return clean ? clean.charAt(0).toUpperCase() + clean.slice(1) : status
}

export function EmployeesSummaryStrip({ rows }: { rows: EmployeeRowViewModel[] }) {
  const companyCounts = new Map<string, number>()
  for (const row of rows) {
    const seenCodes = new Set<string>()
    for (const a of row.assignments) {
      if (!seenCodes.has(a.code)) {
        seenCodes.add(a.code)
        companyCounts.set(a.code, (companyCounts.get(a.code) ?? 0) + 1)
      }
    }
  }
  const companyTiles = Array.from(companyCounts.entries()).slice(0, 3)
  const notProvisionedCount = rows.filter((r) => r.loginLabel === 'No login').length

  return (
    <section aria-label="Employee summary">
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <div className="rounded-xl border border-border bg-card p-3.5">
          <div className="text-xs font-medium text-muted-foreground">Total</div>
          <div className="mt-1 text-2xl font-bold tracking-tight text-foreground tabular-nums">
            {rows.length}
          </div>
        </div>
        {companyTiles.map(([code, count]) => (
          <div key={code} className="rounded-xl border border-border bg-card p-3.5">
            <div className="font-mono text-xs font-medium text-muted-foreground">{code}</div>
            <div className="mt-1 text-2xl font-bold tracking-tight text-foreground tabular-nums">
              {count}
            </div>
          </div>
        ))}
        {notProvisionedCount > 0 && (
          <div className="rounded-xl border border-border bg-card p-3.5">
            <div className="text-xs font-medium text-muted-foreground">Not provisioned</div>
            <div className="mt-1 text-2xl font-bold tracking-tight text-warning tabular-nums">
              {notProvisionedCount}
            </div>
          </div>
        )}
      </div>
    </section>
  )
}

export function EmployeesToolbar({
  search,
  onSearchChange,
  companyCodes,
  selectedCompany,
  onSelectCompany,
  statuses,
  selectedStatus,
  onSelectStatus,
  hasActiveFilters,
  onClearFilters,
}: {
  search: string
  onSearchChange: (value: string) => void
  companyCodes: string[]
  selectedCompany: string | null
  onSelectCompany: (code: string | null) => void
  statuses: string[]
  selectedStatus: string | null
  onSelectStatus: (status: string | null) => void
  hasActiveFilters: boolean
  onClearFilters: () => void
}) {
  return (
    <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
      <div className="relative w-full lg:max-w-xs">
        <Search
          className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground"
          aria-hidden="true"
        />
        <input
          type="search"
          value={search}
          onChange={(e) => onSearchChange(e.target.value)}
          placeholder="Search name, code, email, designation..."
          aria-label="Search employees"
          className="flex min-h-11 w-full rounded-lg border border-border bg-card pl-9 pr-3 py-2 text-sm text-foreground placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2"
        />
      </div>

      <div className="flex flex-wrap items-center gap-2">
        {companyCodes.map((code) => {
          const active = selectedCompany === code
          return (
            <button
              key={code}
              type="button"
              aria-pressed={active}
              onClick={() => onSelectCompany(active ? null : code)}
              className={`inline-flex min-h-11 items-center rounded-lg border px-3.5 py-2 font-mono text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 ${
                active
                  ? 'border-primary bg-primary text-primary-foreground'
                  : 'border-border bg-card text-foreground hover:bg-muted/50'
              }`}
            >
              {code}
            </button>
          )
        })}

        {statuses.map((status) => {
          const active = selectedStatus === status
          return (
            <button
              key={status}
              type="button"
              aria-pressed={active}
              onClick={() => onSelectStatus(active ? null : status)}
              className={`inline-flex min-h-11 items-center rounded-lg border px-3.5 py-2 text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 ${
                active
                  ? 'border-primary bg-primary text-primary-foreground'
                  : 'border-border bg-card text-foreground hover:bg-muted/50'
              }`}
            >
              {formatStatusLabel(status)}
            </button>
          )
        })}

        {hasActiveFilters && (
          <button
            type="button"
            onClick={onClearFilters}
            className="inline-flex min-h-11 items-center gap-1.5 rounded-lg border border-border bg-card px-3.5 py-2 text-xs font-medium text-muted-foreground transition-colors hover:bg-muted/50 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2"
          >
            <X className="h-3.5 w-3.5" aria-hidden="true" />
            Clear filters
          </button>
        )}
      </div>
    </div>
  )
}
