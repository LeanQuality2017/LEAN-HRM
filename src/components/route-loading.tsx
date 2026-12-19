import { Loader2 } from 'lucide-react'

export function RouteLoading({
  label,
  showToolbar = false,
  rows = 5,
}: {
  label: string
  showToolbar?: boolean
  rows?: number
}) {
  return (
    <div className="route-loading-delayed space-y-4" aria-busy="true">
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
        <div className="space-y-2" aria-hidden="true">
          <div className="h-7 w-48 rounded-md bg-muted" />
          <div className="h-4 w-72 max-w-full rounded-md bg-muted/70" />
        </div>
        <div
          role="status"
          className="inline-flex items-center gap-2 text-xs text-muted-foreground"
        >
          <Loader2 className="h-3.5 w-3.5 animate-spin motion-reduce:animate-none" aria-hidden="true" />
          <span>{label}</span>
        </div>
      </div>

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4" aria-hidden="true">
        {Array.from({ length: 4 }).map((_, index) => (
          <div
            key={index}
            className="h-20 rounded-xl border border-border bg-card p-3.5"
          >
            <div className="h-3 w-16 rounded bg-muted" />
            <div className="mt-3 h-6 w-12 rounded bg-muted/70" />
          </div>
        ))}
      </div>

      {showToolbar && (
        <div
          className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between"
          aria-hidden="true"
        >
          <div className="h-11 w-full rounded-lg border border-border bg-card lg:max-w-xs" />
          <div className="flex flex-wrap items-center gap-2">
            <div className="h-11 w-16 rounded-lg border border-border bg-card" />
            <div className="h-11 w-16 rounded-lg border border-border bg-card" />
            <div className="h-11 w-20 rounded-lg border border-border bg-card" />
          </div>
        </div>
      )}

      <div
        className="rounded-xl border border-border bg-card p-3 space-y-2"
        aria-hidden="true"
      >
        <div className="h-9 w-full rounded-md bg-muted" />
        {Array.from({ length: rows }).map((_, index) => (
          <div key={index} className="h-12 w-full rounded-md bg-muted/60" />
        ))}
      </div>
    </div>
  )
}
