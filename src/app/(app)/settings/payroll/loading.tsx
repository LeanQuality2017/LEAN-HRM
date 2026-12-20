export default function PayrollSettingsLoading() {
  return (
    <div
      className="mx-auto w-full max-w-5xl space-y-6 route-loading-delayed"
      role="status"
      aria-label="Loading payroll readiness"
    >
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div className="space-y-2">
          <div className="h-7 w-48 animate-pulse rounded bg-muted motion-reduce:animate-none" />
          <div className="h-4 w-80 max-w-full animate-pulse rounded bg-muted motion-reduce:animate-none" />
        </div>
        <div className="h-11 w-full animate-pulse rounded-lg bg-muted sm:w-[290px] motion-reduce:animate-none" />
      </div>

      <div className="rounded-lg border border-border bg-card p-5 sm:p-6">
        <div className="grid grid-cols-1 gap-4 border-b border-border pb-5 sm:grid-cols-3">
          {[1, 2, 3].map((item) => (
            <div key={item} className="space-y-2">
              <div className="h-3 w-28 animate-pulse rounded bg-muted motion-reduce:animate-none" />
              <div className="h-5 w-36 animate-pulse rounded bg-muted motion-reduce:animate-none" />
            </div>
          ))}
        </div>

        <div className="space-y-3 pt-6">
          <div className="h-4 w-44 animate-pulse rounded bg-muted motion-reduce:animate-none" />
          {[1, 2, 3, 4, 5, 6].map((row) => (
            <div key={row} className="flex items-center justify-between border-b border-border py-3 last:border-b-0">
              <div className="h-4 w-36 animate-pulse rounded bg-muted motion-reduce:animate-none" />
              <div className="h-4 w-28 animate-pulse rounded bg-muted motion-reduce:animate-none" />
            </div>
          ))}
        </div>
      </div>
    </div>
  )
}
