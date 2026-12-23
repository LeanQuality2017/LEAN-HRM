'use client'

import { useMemo, useState } from 'react'
import { AlertTriangle, Check, Loader2, RotateCcw } from 'lucide-react'
import { Button } from '@/components/ui/button'
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog'
import { toast } from '@/hooks/use-toast'
import type { AffectedLeaveRequest, SaturdayEntry } from './types'

type SaturdayDecision = 'WORKING_DAY' | 'HOLIDAY' | null

const WEEKDAY_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday']

function decisionFor(entry: SaturdayEntry): SaturdayDecision {
  if (entry.overrideType === 'WORKING_DAY') return 'WORKING_DAY'
  if (entry.overrideType === 'HOLIDAY') return 'HOLIDAY'
  if (entry.overrideType === 'WEEK_OFF') return 'HOLIDAY'
  if (entry.holidayName) return 'HOLIDAY'
  return null
}

function decisionLabel(decision: SaturdayDecision): string {
  if (decision === 'WORKING_DAY') return 'Working day'
  if (decision === 'HOLIDAY') return 'Holiday'
  return 'Not configured'
}

export function SaturdayPanel({
  companyId,
  year,
  month,
  saturdays,
  canEdit,
  onChanged,
}: {
  companyId: string
  year: number
  month: number
  saturdays: SaturdayEntry[]
  canEdit: boolean
  onChanged: () => void
}) {
  const initial = useMemo(() => {
    const map: Record<string, SaturdayDecision> = {}
    for (const entry of saturdays) map[entry.dateKey] = decisionFor(entry)
    return map
  }, [saturdays])

  const [decisions, setDecisions] = useState<Record<string, SaturdayDecision>>(initial)
  const [saving, setSaving] = useState(false)
  const [affected, setAffected] = useState<AffectedLeaveRequest[] | null>(null)
  const [pendingEntries, setPendingEntries] = useState<Array<{ date: string; type: string }>>([])

  const dirty = saturdays.some((entry) => (decisions[entry.dateKey] ?? null) !== (initial[entry.dateKey] ?? null))
  const unconfiguredCount = saturdays.filter((entry) => !entry.configured).length

  function setDecision(dateKey: string, decision: SaturdayDecision) {
    setDecisions((prev) => ({ ...prev, [dateKey]: decision }))
  }

  function buildEntries(): Array<{ date: string; type: string }> {
    const entries: Array<{ date: string; type: string }> = []
    for (const entry of saturdays) {
      const desired = decisions[entry.dateKey] ?? null
      const current = initial[entry.dateKey] ?? null
      if (desired === current) continue
      entries.push({ date: entry.dateKey, type: desired === null ? 'RESET' : desired })
    }
    return entries
  }

  async function save(acknowledgeAffected: boolean) {
    const entries = buildEntries()
    if (entries.length === 0) {
      toast({ title: 'No changes to save', description: 'The Saturday configuration is already up to date.' })
      return
    }

    setSaving(true)
    try {
      const res = await fetch('/api/calendar/saturdays', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          companyId,
          month,
          year,
          entries,
          acknowledgeAffected,
        }),
      })
      const json = await res.json().catch(() => ({}))
      if (!res.ok) {
        const msg = json.error || 'Could not save the Saturday configuration.'
        const affectedRequests = json.affectedLeaveRequests as AffectedLeaveRequest[] | undefined
        if (res.status === 409 && Array.isArray(affectedRequests) && affectedRequests.length > 0) {
          setPendingEntries(entries)
          setAffected(affectedRequests)
          return
        }
        toast({ title: 'Could not save Saturday configuration', description: msg, variant: 'destructive' })
        return
      }
      toast({ title: 'Saturday configuration saved', description: `${entries.length} Saturday(s) updated.` })
      setAffected(null)
      onChanged()
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Could not save the Saturday configuration.'
      toast({ title: 'Could not save Saturday configuration', description: msg, variant: 'destructive' })
    } finally {
      setSaving(false)
    }
  }

  return (
    <section aria-labelledby="saturday-config-heading" className="space-y-3">
      <div className="flex items-start justify-between gap-3 flex-wrap">
        <div>
          <h2 id="saturday-config-heading" className="text-base font-semibold">
            Saturday configuration
          </h2>
          <p className="text-xs text-muted-foreground">
            Sunday is the weekly off. Decide for every Saturday whether it is a working day or a holiday.
          </p>
        </div>
        {canEdit && (
          <Button type="button" className="min-h-11" disabled={!dirty || saving} onClick={() => void save(false)}>
            {saving && <Loader2 className="h-4 w-4 animate-spin mr-1.5" />} Save Saturday setup
          </Button>
        )}
      </div>

      {unconfiguredCount > 0 && (
        <p className="flex items-start gap-1.5 text-xs text-warning bg-warning/10 border border-warning/40 rounded-lg p-2.5">
          <AlertTriangle className="h-3.5 w-3.5 shrink-0 mt-0.5" aria-hidden="true" />
          <span>
            {unconfiguredCount} Saturday(s) in this month have no decision yet. Unconfigured Saturdays are treated as
            working days until you configure them.
          </span>
        </p>
      )}

      <ul className="divide-y divide-border border border-border rounded-lg overflow-hidden bg-card">
        {saturdays.length === 0 && (
          <li className="p-4 text-sm text-muted-foreground">This month has no Saturdays.</li>
        )}
        {saturdays.map((entry) => {
          const decision = decisions[entry.dateKey] ?? null
          const changed = decision !== (initial[entry.dateKey] ?? null)
          const weekdayName = WEEKDAY_NAMES[new Date(`${entry.dateKey}T00:00:00.000Z`).getUTCDay()]
          return (
            <li key={entry.dateKey} className="p-3 flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
              <div className="min-w-0">
                <p className="text-sm font-medium tabular-nums">
                  {entry.dayOfMonth} {monthName(month)} · {weekdayName}
                </p>
                <p className="text-xs text-muted-foreground">
                  {decisionLabel(decision)}
                  {entry.holidayName ? ` · ${entry.holidayName}` : ''}
                  {entry.description ? ` · ${entry.description}` : ''}
                  {changed ? ' · unsaved' : ''}
                </p>
              </div>
              {canEdit ? (
                <div className="flex items-center gap-1.5 flex-wrap" role="group" aria-label={`Saturday ${entry.dayOfMonth} decision`}>
                  <DecisionButton
                    active={decision === 'WORKING_DAY'}
                    onClick={() => setDecision(entry.dateKey, 'WORKING_DAY')}
                    label={`Working day on ${entry.dayOfMonth}`}
                    icon={<Check className="h-3.5 w-3.5" aria-hidden="true" />}
                  />
                  <DecisionButton
                    active={decision === 'HOLIDAY'}
                    onClick={() => setDecision(entry.dateKey, 'HOLIDAY')}
                    label={`Holiday on ${entry.dayOfMonth}`}
                    icon={<AlertTriangle className="h-3.5 w-3.5" aria-hidden="true" />}
                  />
                  <DecisionButton
                    active={decision === null}
                    onClick={() => setDecision(entry.dateKey, null)}
                    label={`Clear decision for ${entry.dayOfMonth}`}
                    icon={<RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />}
                    variant="ghost"
                  />
                </div>
              ) : (
                <span className="text-xs text-muted-foreground">{decisionLabel(decision)}</span>
              )}
            </li>
          )
        })}
      </ul>

      <AlertDialog open={affected !== null} onOpenChange={(open) => !open && setAffected(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>This change affects existing leave</AlertDialogTitle>
            <AlertDialogDescription asChild>
              <div className="space-y-2 text-sm text-muted-foreground">
                <p>
                  {affected?.length ?? 0} leave request(s) cover the selected Saturdays. The approved requests are never
                  rewritten automatically. Continue only after reviewing them.
                </p>
                <ul className="max-h-48 overflow-y-auto space-y-1 text-xs">
                  {(affected ?? []).map((request) => (
                    <li key={request.id} className="border border-border rounded-md px-2 py-1">
                      <span className="font-medium text-foreground">{request.employeeName}</span>{' '}
                      <span className="font-mono">{request.employeeCode}</span> · {request.startDate} to {request.endDate} ·{' '}
                      {request.deductibleDays} day(s) · {request.status}
                    </li>
                  ))}
                </ul>
              </div>
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel className="min-h-11">Cancel</AlertDialogCancel>
            <AlertDialogAction
              className="min-h-11"
              disabled={saving}
              onClick={(event) => {
                event.preventDefault()
                void save(true)
              }}
            >
              {saving && <Loader2 className="h-4 w-4 animate-spin mr-2" />} Apply anyway
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </section>
  )
}

function DecisionButton({
  active,
  onClick,
  label,
  icon,
  variant = 'outline',
}: {
  active: boolean
  onClick: () => void
  label: string
  icon: React.ReactNode
  variant?: 'outline' | 'ghost'
}) {
  return (
    <Button
      type="button"
      size="sm"
      variant={active ? 'default' : variant}
      aria-pressed={active}
      aria-label={label}
      onClick={onClick}
      className="min-h-9"
    >
      {icon}
      <span className="sr-only sm:not-sr-only sm:ml-1.5">{label}</span>
    </Button>
  )
}

function monthName(month: number): string {
  const names = [
    'January', 'February', 'March', 'April', 'May', 'June',
    'July', 'August', 'September', 'October', 'November', 'December',
  ]
  return names[month - 1] ?? ''
}
