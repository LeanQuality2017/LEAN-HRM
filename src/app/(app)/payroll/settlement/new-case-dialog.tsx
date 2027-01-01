'use client'

import { useState, type FormEvent } from 'react'
import { useRouter } from 'next/navigation'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from '@/components/ui/dialog'
import {
  resolveEmployeeOptionForCompany,
  type SettlementCompanyOption,
  type SettlementEmployeeAssignmentOption,
  type SettlementEmployeeOption,
} from '@/lib/settlement/case-options'
import { Loader2, Plus } from 'lucide-react'

export type {
  SettlementCompanyOption,
  SettlementEmployeeAssignmentOption,
  SettlementEmployeeOption,
}

function isValidDateKey(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false
  const [year, month, day] = value.split('-').map(Number)
  const parsed = new Date(Date.UTC(year, month - 1, day))
  return (
    parsed.getUTCFullYear() === year &&
    parsed.getUTCMonth() === month - 1 &&
    parsed.getUTCDate() === day
  )
}

function formatEmployeeOptionLabel(
  employee: SettlementEmployeeOption,
  assignment: SettlementEmployeeAssignmentOption | null
): string {
  const base = `${employee.employeeCode} · ${employee.name}`
  if (!assignment?.isHistorical) return base
  return assignment.recordedExitDate
    ? `${base} (ended ${assignment.recordedExitDate})`
    : `${base} (exited)`
}

export function NewSettlementCaseButton({
  companies,
  employees,
  label = 'New settlement case',
}: {
  companies: SettlementCompanyOption[]
  employees: SettlementEmployeeOption[]
  label?: string
}) {
  const router = useRouter()
  const defaultCompanyId = companies[0]?.id ?? ''

  const [open, setOpen] = useState(false)
  const [companyId, setCompanyId] = useState(defaultCompanyId)
  const [employeeId, setEmployeeId] = useState('')
  const [exitDate, setExitDate] = useState('')
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const selectedCompany = companies.find((company) => company.id === companyId)
  const eligibleEmployees = employees.filter((employee) =>
    employee.companyIds.includes(companyId)
  )
  const selectedEmployee = eligibleEmployees.find((employee) => employee.id === employeeId)
  const selectedAssignment = resolveEmployeeOptionForCompany(selectedEmployee, companyId)
  const hasConflict = selectedAssignment?.policyKind === 'CONFLICT_REQUIRES_REVIEW'
  const conflictMessage = hasConflict ? selectedAssignment.conflictMessage : null
  const recordedExitDate = hasConflict ? null : (selectedAssignment?.recordedExitDate ?? null)
  const effectiveJoinedAt = selectedAssignment?.joinedAt ?? null

  function reset() {
    setCompanyId(defaultCompanyId)
    setEmployeeId('')
    setExitDate('')
    setError(null)
    setLoading(false)
  }

  function handleOpenChange(next: boolean) {
    setOpen(next)
    if (!next) {
      reset()
    } else if (!companies.some((company) => company.id === companyId)) {
      reset()
    }
  }

  async function submit(event: FormEvent) {
    event.preventDefault()
    setError(null)

    if (!companyId) {
      setError('Select the company the settlement belongs to.')
      return
    }
    if (!employeeId || !selectedAssignment) {
      setError('Select the employee who is leaving.')
      return
    }
    if (hasConflict && conflictMessage) {
      setError(conflictMessage)
      return
    }
    if (!isValidDateKey(exitDate)) {
      setError('Enter a valid last working date in YYYY-MM-DD format.')
      return
    }
    if (effectiveJoinedAt && exitDate < effectiveJoinedAt) {
      setError('The last working date cannot be before the employee joining date for this company.')
      return
    }
    if (recordedExitDate && exitDate !== recordedExitDate) {
      setError(
        `This employee already has a recorded last working date of ${recordedExitDate} for ${selectedCompany?.code ?? 'this company'}. It cannot be changed from a settlement case.`
      )
      return
    }

    setLoading(true)
    try {
      const res = await fetch('/api/payroll/settlement', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ companyId, employeeId, exitDate }),
      })
      const json = (await res.json()) as { error?: string; data?: { id?: string } }
      if (!res.ok) {
        setError(json.error || 'Could not create the settlement case.')
        return
      }

      setOpen(false)
      reset()
      if (json.data?.id) {
        router.push(`/payroll/settlement/${json.data.id}`)
      }
      router.refresh()
    } catch {
      setError('Network error while creating the settlement case. Try again.')
    } finally {
      setLoading(false)
    }
  }

  const disabled = loading || hasConflict || companies.length === 0 || employees.length === 0

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogTrigger asChild>
        <Button
          type="button"
          size="sm"
          disabled={companies.length === 0 || employees.length === 0}
          className="min-h-11"
        >
          <Plus className="h-4 w-4" aria-hidden="true" />
          {label}
        </Button>
      </DialogTrigger>
      <DialogContent className="sm:max-w-md max-h-[85vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Create full and final case</DialogTitle>
          <DialogDescription>
            Record the employee and last working date. The case starts as Draft and a
            Super Admin computes the final-period salary before it can be prepared.
          </DialogDescription>
        </DialogHeader>

        <form onSubmit={submit} className="space-y-3" noValidate>
          {error && (
            <p
              id="new-settlement-error"
              role="alert"
              aria-live="polite"
              className="text-xs text-destructive border border-destructive bg-destructive/10 rounded-md px-3 py-2"
            >
              {error}
            </p>
          )}

          {companies.length === 0 && (
            <p role="status" className="text-xs text-muted-foreground">
              No active company is available in your scope, so a case cannot be created.
            </p>
          )}

          <div className="space-y-1.5">
            <Label htmlFor="settlement-company">Company *</Label>
            <select
              id="settlement-company"
              name="companyId"
              autoFocus
              value={companyId}
              onChange={(event) => {
                setCompanyId(event.target.value)
                setEmployeeId('')
                setExitDate('')
                if (error) setError(null)
              }}
              aria-invalid={Boolean(error && !companyId)}
              aria-describedby={error ? 'new-settlement-error' : undefined}
              className="min-h-11 w-full rounded-md border border-input bg-background px-3 text-sm"
            >
              <option value="">Select company</option>
              {companies.map((company) => (
                <option key={company.id} value={company.id}>
                  {company.code} · {company.name}
                </option>
              ))}
            </select>
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="settlement-employee">Employee *</Label>
            <select
              id="settlement-employee"
              name="employeeId"
              value={employeeId}
              onChange={(event) => {
                const nextId = event.target.value
                const nextEmployee = eligibleEmployees.find((employee) => employee.id === nextId)
                const nextAssignment = resolveEmployeeOptionForCompany(nextEmployee, companyId)
                setEmployeeId(nextId)
                setExitDate(
                  nextAssignment?.policyKind === 'CONFLICT_REQUIRES_REVIEW'
                    ? ''
                    : (nextAssignment?.recordedExitDate ?? '')
                )
                if (error) setError(null)
              }}
              aria-invalid={Boolean(error && !employeeId)}
              aria-describedby={error ? 'new-settlement-error' : undefined}
              className="min-h-11 w-full rounded-md border border-input bg-background px-3 text-sm"
            >
              <option value="">Select employee</option>
              {eligibleEmployees.map((employee) => {
                const assignment = resolveEmployeeOptionForCompany(employee, companyId)
                return (
                  <option key={employee.id} value={employee.id}>
                    {formatEmployeeOptionLabel(employee, assignment)}
                  </option>
                )
              })}
            </select>
            {companyId && eligibleEmployees.length === 0 && (
              <p className="text-xs text-muted-foreground">
                No eligible employee is assigned to this company in your scope.
              </p>
            )}
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="settlement-exit-date">Last working date *</Label>
            <Input
              id="settlement-exit-date"
              name="exitDate"
              type="date"
              value={exitDate}
              readOnly={Boolean(recordedExitDate) || hasConflict}
              disabled={hasConflict}
              onChange={(event) => {
                setExitDate(event.target.value)
                if (error) setError(null)
              }}
              aria-invalid={Boolean(error || hasConflict)}
              aria-describedby={
                error
                  ? 'new-settlement-error'
                  : 'settlement-exit-date-hint'
              }
              aria-readonly={Boolean(recordedExitDate) || hasConflict}
              className="min-h-11 tabular-nums"
            />
            {hasConflict && conflictMessage ? (
              <p
                id="settlement-exit-date-hint"
                role="alert"
                className="text-xs text-destructive border border-destructive bg-destructive/10 rounded-md px-3 py-2"
              >
                {conflictMessage}
              </p>
            ) : (
              <p id="settlement-exit-date-hint" className="text-xs text-muted-foreground">
                {recordedExitDate
                  ? `Recorded last working date of ${recordedExitDate} for ${selectedCompany?.code ?? 'this company'}, locked.`
                  : selectedCompany
                    ? `Enter the last working date for ${selectedCompany.code}. Later payroll months for this company exclude the employee.`
                    : 'Select a company and employee to record the last working date.'}
              </p>
            )}
          </div>

          <div className="flex gap-2 pt-1">
            <Button
              type="button"
              variant="outline"
              onClick={() => handleOpenChange(false)}
              disabled={loading}
              className="min-h-11"
            >
              Cancel
            </Button>
            <Button
              type="submit"
              disabled={disabled}
              className="flex-1 min-h-11"
            >
              {loading && <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />}
              Create case
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  )
}
