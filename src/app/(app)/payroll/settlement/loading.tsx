import { Card, CardContent } from '@/components/ui/card'

export default function SettlementLoading() {
  return (
    <div className="space-y-4" aria-busy="true">
      <span role="status" className="sr-only">
        Loading full and final settlement
      </span>
      <div className="space-y-2">
        <div className="h-6 w-56 rounded-md bg-muted" />
        <div className="h-4 w-80 max-w-full rounded-md bg-muted" />
      </div>
      <Card>
        <CardContent className="p-0">
          <div className="space-y-2 p-3">
            <div className="h-8 w-full rounded-md bg-muted" />
            <div className="h-12 w-full rounded-md bg-muted/70" />
            <div className="h-12 w-full rounded-md bg-muted/70" />
            <div className="h-12 w-full rounded-md bg-muted/70" />
          </div>
        </CardContent>
      </Card>
    </div>
  )
}
