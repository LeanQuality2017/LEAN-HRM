'use client'

import { Button } from '@/components/ui/button'

export default function SettlementError({
  reset,
}: {
  error: Error & { digest?: string }
  reset: () => void
}) {
  return (
    <div role="alert" className="max-w-2xl space-y-3">
      <h1 className="text-xl font-bold">Settlement screen could not load</h1>
      <p className="text-sm text-muted-foreground">
        The settlement register could not be read. Try again. If the problem continues, ask a
        Super Admin to check the payroll connection.
      </p>
      <Button
        type="button"
        onClick={reset}
        className="min-h-11 bg-teal-700 hover:bg-teal-800 text-white"
      >
        Try again
      </Button>
    </div>
  )
}
