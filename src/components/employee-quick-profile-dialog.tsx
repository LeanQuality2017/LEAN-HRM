'use client'

import { useEffect, useState, useCallback } from 'react'
import { User } from 'lucide-react'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from '@/components/ui/dialog'
import { fmtDate } from '@/lib/constants'
import type { EmployeeQuickProfile } from '@/lib/employees/quick-profile'

export function EmployeeQuickProfileButton({
  employee,
  open: controlledOpen,
  onOpenChange,
  hideTrigger = false,
}: {
  employee: { id: string; name: string; employeeCode: string }
  open?: boolean
  onOpenChange?: (next: boolean) => void
  hideTrigger?: boolean
}) {
  const [internalOpen, setInternalOpen] = useState(false)
  const open = controlledOpen !== undefined ? controlledOpen : internalOpen
  const setOpen = (next: boolean) => {
    if (controlledOpen === undefined) setInternalOpen(next)
    onOpenChange?.(next)
  }
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [profile, setProfile] = useState<EmployeeQuickProfile | null>(null)

  const loadProfile = useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      const res = await fetch(`/api/employees/${encodeURIComponent(employee.id)}/quick-profile`)
      const json = (await res.json()) as { ok?: boolean; data?: EmployeeQuickProfile; error?: string }
      if (!res.ok || !json.data) {
        setError(json.error || 'Failed to load quick profile')
        setProfile(null)
        return
      }
      setProfile(json.data)
    } catch {
      setError('Failed to load quick profile')
      setProfile(null)
    } finally {
      setLoading(false)
    }
  }, [employee.id])

  useEffect(() => {
    if (open) {
      void loadProfile()
    }
  }, [open, loadProfile])

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      {!hideTrigger && (
        <DialogTrigger asChild>
          <Button
            type="button"
            variant="ghost"
            size="icon"
            aria-label={`Quick profile for ${employee.name}`}
            title="Quick profile"
            className="min-h-11 min-w-11"
          >
            <User className="h-3.5 w-3.5" />
          </Button>
        </DialogTrigger>
      )}
      <DialogContent className="sm:max-w-lg max-h-[85vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Employee Quick Profile</DialogTitle>
          <DialogDescription>
            {employee.name} · <span className="font-mono">{employee.employeeCode}</span>
          </DialogDescription>
        </DialogHeader>

        {loading && (
          <div className="py-6 text-sm text-muted-foreground">Loading quick profile…</div>
        )}

        {!loading && error && (
          <div className="py-4 space-y-3">
            <p className="text-sm text-destructive">{error}</p>
            <Button type="button" variant="outline" size="sm" onClick={() => void loadProfile()}>
              Retry
            </Button>
          </div>
        )}

        {!loading && !error && profile && (
          <div className="space-y-4 text-sm">
            <div className="rounded-md border border-border divide-y divide-border">
              <div className="px-3 py-2 flex items-center justify-between gap-2">
                <span className="text-xs text-muted-foreground">Employee Code</span>
                <span className="font-mono font-medium">{profile.employeeCode}</span>
              </div>
              <div className="px-3 py-2 flex items-center justify-between gap-2">
                <span className="text-xs text-muted-foreground">Name</span>
                <span className="font-medium">{profile.name}</span>
              </div>
              <div className="px-3 py-2 flex items-center justify-between gap-2">
                <span className="text-xs text-muted-foreground">Email</span>
                <span className="text-xs break-all">{profile.email}</span>
              </div>
              <div className="px-3 py-2 flex items-center justify-between gap-2">
                <span className="text-xs text-muted-foreground">Phone</span>
                <span className="tabular-nums">{profile.phone || '-'}</span>
              </div>
              <div className="px-3 py-2 flex items-center justify-between gap-2">
                <span className="text-xs text-muted-foreground">Designation</span>
                <span>{profile.designation}</span>
              </div>
              <div className="px-3 py-2 flex items-center justify-between gap-2">
                <span className="text-xs text-muted-foreground">Status</span>
                <span
                  className={`text-xs font-medium ${
                    profile.status === 'ACTIVE' ? 'text-success' : 'text-muted-foreground'
                  }`}
                >
                  {profile.status}
                </span>
              </div>
              <div className="px-3 py-2 flex items-center justify-between gap-2">
                <span className="text-xs text-muted-foreground">Joined</span>
                <span className="tabular-nums">{fmtDate(profile.joinedAt)}</span>
              </div>
              <div className="px-3 py-2 flex items-center justify-between gap-2">
                <span className="text-xs text-muted-foreground">Exit Date</span>
                <span className="tabular-nums">
                  {profile.exitDate ? fmtDate(profile.exitDate) : '-'}
                </span>
              </div>
              <div className="px-3 py-2 flex items-center justify-between gap-2">
                <span className="text-xs text-muted-foreground">Reporting Manager</span>
                <span>
                  {profile.manager
                    ? `${profile.manager.name} (${profile.manager.employeeCode})`
                    : '-'}
                </span>
              </div>
            </div>

            <div className="space-y-1.5">
              <div className="text-xs font-medium text-muted-foreground">Company Assignments</div>
              <div className="rounded-md border border-border divide-y divide-border">
                {profile.assignments.map((a) => (
                  <div key={a.id} className="px-3 py-2 flex items-center justify-between gap-2">
                    <div>
                      <span className="font-mono text-xs font-medium">{a.company.code}</span>
                      <span className="text-xs text-muted-foreground ml-2">{a.company.name}</span>
                      {a.designation && (
                        <div className="text-xs text-muted-foreground">{a.designation}</div>
                      )}
                    </div>
                    {a.isPrimary && (
                      <span className="text-xs font-medium text-foreground">Primary</span>
                    )}
                  </div>
                ))}
              </div>
            </div>
          </div>
        )}
      </DialogContent>
    </Dialog>
  )
}
