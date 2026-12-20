'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { AlertCircle, CheckCircle2, Loader2, Plus, Trash2 } from 'lucide-react'
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from '@/components/ui/sheet'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import type {
  SalaryDirectoryRow,
  SalaryTemplateOption,
} from '@/lib/payroll/salary-directory'

interface EditableComponent {
  localId: string
  code: string
  displayName: string
  type: 'EARNING' | 'DEDUCTION'
  calculationType: 'FIXED_AMOUNT' | 'PERCENTAGE'
  fixedAmount: string
  percentageValue: string
  isTaxable: boolean
}

interface PreviewComponent {
  code: string
  displayName: string
  type: 'EARNING' | 'DEDUCTION'
  calculationType: 'FIXED_AMOUNT' | 'PERCENTAGE'
  fixedAmount: string | null
  percentageValue: string | null
  percentageBasis: string | null
  resolvedAmount: string
  isTaxable: boolean
}

interface PreviewSummary {
  monthlyBasic: string
  monthlyTotalEarnings: string
  monthlyGross: string
  monthlyFixedDeductions: string
  annualizedGross: string
  annualizedFixedDeductions: string
  preStatutoryBalance: string
}

interface PreviewState {
  components: PreviewComponent[]
  summary: PreviewSummary
}

const STANDARD_EARNINGS: Array<{ code: string; displayName: string }> = [
  { code: 'HRA', displayName: 'House Rent Allowance' },
  { code: 'SPECIAL_ALLOWANCE', displayName: 'Special Allowance' },
  { code: 'CONVEYANCE', displayName: 'Conveyance Allowance' },
  { code: 'OTHER_ALLOWANCE', displayName: 'Other Allowance' },
]

function formatInr(amountStr: string | null | undefined): string {
  if (!amountStr || amountStr.trim() === '') return '—'
  const isNeg = amountStr.startsWith('-')
  const unsigned = isNeg ? amountStr.slice(1) : amountStr
  const [intRaw, decRaw = '00'] = unsigned.split('.')
  const intPart = intRaw || '0'
  const lastThree = intPart.slice(-3)
  const leading = intPart.slice(0, -3)
  const grouped = leading
    ? `${leading.replace(/\B(?=(\d{2})+(?!\d))/g, ',')},${lastThree}`
    : lastThree
  return `${isNeg ? '-' : ''}₹${grouped}.${decRaw.padEnd(2, '0').slice(0, 2)}`
}

function getDefaultNextMonthStart(): string {
  const now = new Date()
  const next = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1))
  return next.toISOString().slice(0, 10)
}

function trimTrailingDecimalZeros(raw: string): string {
  return raw.includes('.') ? raw.replace(/\.?0+$/, '') : raw
}

function buildInitialComponents(row: SalaryDirectoryRow): EditableComponent[] {
  const source = row.editableProposal?.components ?? row.activeStructure?.components ?? null
  if (source && source.length > 0) {
    return source.map((c, idx) => ({
      localId: `init_${idx}_${c.code}`,
      code: c.code,
      displayName: c.displayName,
      type: c.type,
      calculationType: c.code === 'BASIC' ? 'FIXED_AMOUNT' : c.calculationType,
      fixedAmount:
        c.calculationType === 'FIXED_AMOUNT'
          ? (c.fixedAmount ?? c.resolvedAmount ?? '')
          : '',
      percentageValue:
        c.calculationType === 'PERCENTAGE'
          ? (c.percentageValue ? trimTrailingDecimalZeros(c.percentageValue) : '')
          : '',
      isTaxable: c.isTaxable,
    }))
  }

  return [
    {
      localId: 'basic_default',
      code: 'BASIC',
      displayName: 'Basic Salary',
      type: 'EARNING',
      calculationType: 'FIXED_AMOUNT',
      fixedAmount: '',
      percentageValue: '',
      isTaxable: true,
    },
  ]
}

function toPayloadComponents(items: EditableComponent[]) {
  return items.map((c, index) => ({
    code: c.code.trim() || undefined,
    displayName: c.displayName.trim(),
    type: c.type,
    calculationType: c.code.trim().toUpperCase() === 'BASIC' ? 'FIXED_AMOUNT' : c.calculationType,
    fixedAmount:
      c.calculationType === 'FIXED_AMOUNT' ? c.fixedAmount.trim() : null,
    percentageValue:
      c.calculationType === 'PERCENTAGE' ? c.percentageValue.trim() : null,
    percentageBasis: c.calculationType === 'PERCENTAGE' ? 'BASIC' : null,
    isTaxable: c.type === 'EARNING' ? c.isTaxable : false,
    sortOrder: index,
  }))
}

export function ConfigureSalaryDrawer({
  open,
  row,
  templates,
  onClose,
  onSaved,
}: {
  open: boolean
  row: SalaryDirectoryRow | null
  templates: SalaryTemplateOption[]
  onClose: () => void
  onSaved: () => void
}) {
  const [effectiveFrom, setEffectiveFrom] = useState('')
  const [changeReason, setChangeReason] = useState('')
  const [selectedTemplateId, setSelectedTemplateId] = useState('')
  const [components, setComponents] = useState<EditableComponent[]>([])
  const [proposalId, setProposalId] = useState<string | null>(null)
  const [expectedVersion, setExpectedVersion] = useState<number | null>(null)
  const [isInitialSetup, setIsInitialSetup] = useState(true)

  const [preview, setPreview] = useState<PreviewState | null>(null)
  const [previewLoading, setPreviewLoading] = useState(false)
  const [previewError, setPreviewError] = useState<string | null>(null)

  const [saving, setSaving] = useState(false)
  const [submitting, setSubmitting] = useState(false)
  const [actionError, setActionError] = useState<string | null>(null)
  const [actionSuccess, setActionSuccess] = useState<string | null>(null)
  const [basicInlineError, setBasicInlineError] = useState<string | null>(null)

  const [copySources, setCopySources] = useState<Array<{ employeeId: string; employeeCode: string; employeeName: string; designation: string }>>([])
  const [copySourceId, setCopySourceId] = useState('')
  const [copyLoading, setCopyLoading] = useState(false)
  const [pendingReplace, setPendingReplace] = useState<{ label: string; components: EditableComponent[] } | null>(null)

  const [step, setStep] = useState<'edit' | 'review'>('edit')
  const [isDirty, setIsDirty] = useState(false)
  const [confirmDiscard, setConfirmDiscard] = useState(false)

  const previewSeqRef = useRef(0)
  const counterRef = useRef(0)
  const basicInputRef = useRef<HTMLInputElement | null>(null)
  const effectiveDateInputRef = useRef<HTMLInputElement | null>(null)

  const companyTemplates = useMemo(
    () => (row ? templates.filter((t) => t.companyId === row.companyId) : []),
    [row, templates]
  )

  // Initialize form whenever drawer opens for a row
  useEffect(() => {
    if (!open || !row) return
    const existing = row.editableProposal
    setProposalId(existing?.id ?? null)
    setExpectedVersion(existing?.version ?? null)
    setIsInitialSetup(existing ? existing.isInitialSetup : !row.hasApprovedActive)
    setEffectiveFrom(existing?.effectiveFrom ?? (existing && !existing.isDraftComplete ? '' : getDefaultNextMonthStart()))
    setChangeReason(existing?.changeReason ?? '')
    setSelectedTemplateId('')
    setCopySourceId('')
    setPendingReplace(null)
    setComponents(buildInitialComponents(row))
    setPreview(null)
    setPreviewError(null)
    setActionError(null)
    setActionSuccess(null)
    setBasicInlineError(null)
    setStep('edit')
    setIsDirty(false)
    setConfirmDiscard(false)

    // Load identity-only copyable sources in the same company (zero salary amounts)
    void (async () => {
      try {
        const res = await fetch(
          `/api/salary-structures/copy-structure?companyId=${encodeURIComponent(row.companyId)}`,
          { cache: 'no-store' }
        )
        const json = await res.json().catch(() => ({}))
        if (res.ok && Array.isArray(json.data)) {
          setCopySources(
            json.data.filter((s: { employeeId: string }) => s.employeeId !== row.employeeId)
          )
        } else {
          setCopySources([])
        }
      } catch {
        setCopySources([])
      }
    })()
  }, [open, row])

  // Debounced server-side authoritative live preview with stale-response protection
  useEffect(() => {
    if (!open || !row) return
    const hasBasicAmount = components.some(
      (c) =>
        c.code.trim().toUpperCase() === 'BASIC' &&
        c.fixedAmount.trim() !== '' &&
        !Number.isNaN(Number(c.fixedAmount)) &&
        Number(c.fixedAmount) > 0
    )

    if (!hasBasicAmount) {
      setPreview(null)
      setPreviewError(null)
      setPreviewLoading(false)
      return
    }

    const seq = ++previewSeqRef.current
    setPreviewLoading(true)
    setPreviewError(null)

    const timer = window.setTimeout(async () => {
      try {
        const res = await fetch('/api/salary-structures/preview', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            companyId: row.companyId,
            employeeId: row.employeeId,
            components: toPayloadComponents(components),
          }),
        })
        const json = await res.json().catch(() => ({}))
        if (seq !== previewSeqRef.current) return
        if (!res.ok) {
          setPreview(null)
          setPreviewError(json.error || 'Unable to calculate salary preview.')
        } else {
          setPreview({
            components: json.data.components,
            summary: json.data.summary,
          })
          setPreviewError(null)
        }
      } catch {
        if (seq !== previewSeqRef.current) return
        setPreviewError('Network error while calculating salary preview.')
      } finally {
        if (seq === previewSeqRef.current) {
          setPreviewLoading(false)
        }
      }
    }, 220)

    return () => {
      window.clearTimeout(timer)
    }
  }, [open, row, components])

  const earnings = useMemo(() => components.filter((c) => c.type === 'EARNING'), [components])
  const deductions = useMemo(() => components.filter((c) => c.type === 'DEDUCTION'), [components])

  const resolvedAmountByCode = useMemo(() => {
    const map = new Map<string, string>()
    if (preview) {
      for (const c of preview.components) {
        map.set(c.code.toUpperCase(), c.resolvedAmount)
      }
    }
    return map
  }, [preview])

  const updateComponent = useCallback(
    (localId: string, patch: Partial<EditableComponent>) => {
      setComponents((prev) =>
        prev.map((c) => (c.localId === localId ? { ...c, ...patch } : c))
      )
      setIsDirty(true)
      setActionError(null)
      setActionSuccess(null)
    },
    []
  )

  const addEarning = useCallback(() => {
    const existingCodes = new Set(components.map((c) => c.code.trim().toUpperCase()))
    const nextStd = STANDARD_EARNINGS.find((s) => !existingCodes.has(s.code))
    const idx = ++counterRef.current
    setComponents((prev) => [
      ...prev,
      {
        localId: `earn_${idx}`,
        code: nextStd?.code ?? '',
        displayName: nextStd?.displayName ?? '',
        type: 'EARNING',
        calculationType: 'FIXED_AMOUNT',
        fixedAmount: '',
        percentageValue: '',
        isTaxable: true,
      },
    ])
    setIsDirty(true)
    setActionError(null)
  }, [components])

  const addDeduction = useCallback(() => {
    const idx = ++counterRef.current
    setComponents((prev) => [
      ...prev,
      {
        localId: `ded_${idx}`,
        code: '',
        displayName: '',
        type: 'DEDUCTION',
        calculationType: 'FIXED_AMOUNT',
        fixedAmount: '',
        percentageValue: '',
        isTaxable: false,
      },
    ])
    setIsDirty(true)
    setActionError(null)
  }, [])

  const removeComponent = useCallback((localId: string) => {
    setComponents((prev) => prev.filter((c) => c.localId !== localId))
    setIsDirty(true)
    setActionError(null)
  }, [])

  const hasEnteredValues = useCallback(() => {
    return components.some(
      (c) =>
        (c.fixedAmount && c.fixedAmount.trim() !== '') ||
        (c.percentageValue && c.percentageValue.trim() !== '') ||
        components.length > 1
    )
  }, [components])

  const commitReplacement = useCallback((nextComponents: EditableComponent[]) => {
    setComponents(nextComponents)
    setPreview(null)
    setPreviewError(null)
    setBasicInlineError(null)
    setIsDirty(true)
    setActionError(null)
    setPendingReplace(null)
  }, [])

  const handleApplyTemplate = useCallback(
    (templateId: string) => {
      setSelectedTemplateId(templateId)
      if (!templateId) return
      const tpl = companyTemplates.find((t) => t.id === templateId)
      if (!tpl) return

      const applied: EditableComponent[] = tpl.components.map((c, idx) => ({
        localId: `tpl_${templateId}_${idx}`,
        code: c.code,
        displayName: c.displayName,
        type: c.type,
        calculationType: c.code === 'BASIC' ? 'FIXED_AMOUNT' : c.calculationType,
        fixedAmount: '',
        percentageValue: '',
        isTaxable: c.isTaxable,
      }))

      // Ensure BASIC exists in template application
      if (!applied.some((c) => c.code.toUpperCase() === 'BASIC')) {
        applied.unshift({
          localId: `tpl_${templateId}_basic`,
          code: 'BASIC',
          displayName: 'Basic Salary',
          type: 'EARNING',
          calculationType: 'FIXED_AMOUNT',
          fixedAmount: '',
          percentageValue: '',
          isTaxable: true,
        })
      }

      if (hasEnteredValues()) {
        setPendingReplace({ label: `template "${tpl.name}"`, components: applied })
        return
      }
      commitReplacement(applied)
    },
    [companyTemplates, hasEnteredValues, commitReplacement]
  )

  const handleCopyStructure = useCallback(
    async (sourceEmployeeId: string) => {
      setCopySourceId(sourceEmployeeId)
      if (!sourceEmployeeId || !row) return
      setCopyLoading(true)
      setActionError(null)
      try {
        const res = await fetch('/api/salary-structures/copy-structure', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ companyId: row.companyId, sourceEmployeeId }),
        })
        const json = await res.json().catch(() => ({}))
        if (!res.ok || !Array.isArray(json.data?.components)) {
          setActionError(json.error || 'Could not copy component structure.')
          return
        }

        const copied: EditableComponent[] = json.data.components.map(
          (
            c: {
              code: string
              displayName: string
              type: 'EARNING' | 'DEDUCTION'
              calculationType: 'FIXED_AMOUNT' | 'PERCENTAGE'
              isTaxable: boolean
            },
            idx: number
          ) => ({
            localId: `copy_${sourceEmployeeId}_${idx}`,
            code: c.code,
            displayName: c.displayName,
            type: c.type,
            calculationType: c.code === 'BASIC' ? 'FIXED_AMOUNT' : c.calculationType,
            fixedAmount: '',
            percentageValue: '',
            isTaxable: c.isTaxable,
          })
        )

        if (!copied.some((c) => c.code.toUpperCase() === 'BASIC')) {
          copied.unshift({
            localId: `copy_basic_${sourceEmployeeId}`,
            code: 'BASIC',
            displayName: 'Basic Salary',
            type: 'EARNING',
            calculationType: 'FIXED_AMOUNT',
            fixedAmount: '',
            percentageValue: '',
            isTaxable: true,
          })
        }

        const sourceMeta = copySources.find((s) => s.employeeId === sourceEmployeeId)
        if (hasEnteredValues()) {
          setPendingReplace({
            label: `structure from ${sourceMeta?.employeeName ?? 'selected employee'}`,
            components: copied,
          })
          return
        }
        commitReplacement(copied)
        setActionSuccess('Component names copied. Enter salary amounts and percentages manually.')
      } catch {
        setActionError('Network error while copying component structure.')
      } finally {
        setCopyLoading(false)
      }
    },
    [row, copySources, hasEnteredValues, commitReplacement]
  )

  const handleRequestClose = useCallback(() => {
    if (saving || submitting) return
    if (isDirty && !confirmDiscard) {
      setConfirmDiscard(true)
      return
    }
    setConfirmDiscard(false)
    onClose()
  }, [saving, submitting, isDirty, confirmDiscard, onClose])

  const persistDraft = useCallback(async (): Promise<{ id: string; version: number } | null> => {
    if (!row) return null
    setActionError(null)
    setActionSuccess(null)

    const payload = {
      components: toPayloadComponents(components),
      effectiveFrom: effectiveFrom.trim() || null,
      changeReason: changeReason.trim() || null,
    }

    const res = proposalId && expectedVersion !== null
      ? await fetch(`/api/salary-structures/${proposalId}`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            expectedVersion,
            ...payload,
          }),
        })
      : await fetch('/api/salary-structures', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            companyId: row.companyId,
            employeeId: row.employeeId,
            isInitialSetup,
            ...payload,
          }),
        })

    const json = await res.json().catch(() => ({}))
    if (!res.ok) {
      setActionError(json.error || 'Could not save salary draft.')
      return null
    }

    const nextId = json.data.id as string
    const nextVersion = json.data.version as number
    setProposalId(nextId)
    setExpectedVersion(nextVersion)
    setIsDirty(false)
    return { id: nextId, version: nextVersion }
  }, [row, components, effectiveFrom, changeReason, proposalId, expectedVersion, isInitialSetup])

  const validateBasicAmountInline = useCallback((): boolean => {
    const basic = components.find((c) => c.code.trim().toUpperCase() === 'BASIC')
    if (!basic) {
      setBasicInlineError('Basic Salary is required to save a draft.')
      return false
    }
    const raw = basic.fixedAmount.trim()
    const num = Number(raw)
    if (!raw || Number.isNaN(num) || !Number.isFinite(num) || num <= 0) {
      setBasicInlineError('Enter a positive Basic Salary amount (greater than 0) to save this draft.')
      return false
    }
    setBasicInlineError(null)
    return true
  }, [components])

  const handleSaveDraft = useCallback(async () => {
    setBasicInlineError(null)
    setSaving(true)
    try {
      const saved = await persistDraft()
      if (saved) {
        const hasValidBasic = components.some(
          (c) =>
            c.code.trim().toUpperCase() === 'BASIC' &&
            c.fixedAmount.trim() !== '' &&
            !Number.isNaN(Number(c.fixedAmount)) &&
            Number(c.fixedAmount) > 0
        )
        setActionSuccess(
          hasValidBasic && effectiveFrom.trim()
            ? 'Draft saved.'
            : 'Incomplete draft saved. Complete Basic Salary and effective date before submitting.'
        )
        onSaved()
      }
    } catch {
      setActionError('Network error while saving draft.')
    } finally {
      setSaving(false)
    }
  }, [persistDraft, onSaved, components, effectiveFrom])

  const handleOpenReview = useCallback(() => {
    setActionError(null)
    if (!effectiveFrom.trim()) {
      setActionError('Effective date is required before submitting for approval.')
      effectiveDateInputRef.current?.focus()
      return
    }
    if (!validateBasicAmountInline()) {
      setActionError('Enter a positive Basic Salary amount before submitting for approval.')
      basicInputRef.current?.focus()
      return
    }
    if (previewError) {
      setActionError(previewError)
      return
    }
    if (!preview) {
      setActionError('Resolve all salary components and totals before submitting for approval.')
      return
    }
    setStep('review')
  }, [effectiveFrom, previewError, preview, validateBasicAmountInline])

  const handleConfirmSubmit = useCallback(async () => {
    if (!row) return
    setSubmitting(true)
    setActionError(null)
    try {
      let targetId = proposalId
      let targetVersion = expectedVersion

      if (!targetId || targetVersion === null || isDirty) {
        const saved = await persistDraft()
        if (!saved) {
          setSubmitting(false)
          return
        }
        targetId = saved.id
        targetVersion = saved.version
      }

      const res = await fetch(`/api/salary-structures/${targetId}/submit`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ expectedVersion: targetVersion }),
      })
      const json = await res.json().catch(() => ({}))
      if (!res.ok) {
        setActionError(json.error || 'Could not submit salary proposal for approval.')
        return
      }

      setActionSuccess('Submitted for Super Admin approval.')
      setIsDirty(false)
      onSaved()
      onClose()
    } catch {
      setActionError('Network error while submitting proposal.')
    } finally {
      setSubmitting(false)
    }
  }, [row, proposalId, expectedVersion, isDirty, persistDraft, onSaved, onClose])

  return (
    <Sheet open={open} onOpenChange={(next) => { if (!next) handleRequestClose() }}>
      <SheetContent
        side="right"
        className="w-full gap-0 p-0 sm:max-w-[580px] flex flex-col data-[state=open]:duration-150 data-[state=closed]:duration-150 motion-reduce:transition-none motion-reduce:data-[state=open]:animate-none motion-reduce:data-[state=closed]:animate-none"
        onEscapeKeyDown={(e) => {
          if (isDirty && !confirmDiscard) {
            e.preventDefault()
            setConfirmDiscard(true)
          }
        }}
        onPointerDownOutside={(e) => {
          if (isDirty && !confirmDiscard) {
            e.preventDefault()
            setConfirmDiscard(true)
          }
        }}
      >
        {/* Sticky Header */}
        <SheetHeader className="shrink-0 border-b border-border px-5 py-4 pr-12 text-left">
          <SheetTitle className="text-lg font-semibold text-foreground">
            {step === 'review' ? 'Review Salary Proposal' : 'Configure Salary'}
          </SheetTitle>
          {row && (
            <SheetDescription className="text-xs text-muted-foreground">
              <span className="font-medium text-foreground">{row.employeeName}</span>
              {' · '}
              <span className="font-mono">{row.employeeCode}</span>
              {' · '}
              <span>{row.companyCode}</span>
            </SheetDescription>
          )}
        </SheetHeader>

        {/* Scrollable Content */}
        <div className="min-h-0 flex-1 overflow-y-auto px-5 py-5 space-y-6">
          {confirmDiscard && (
            <div
              role="alert"
              className="flex flex-wrap items-center justify-between gap-3 rounded-[6px] border border-warning/50 bg-warning/10 px-3.5 py-2.5 text-sm text-foreground"
            >
              <span>Discard unsaved salary changes?</span>
              <div className="flex items-center gap-2">
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className="h-8"
                  onClick={() => setConfirmDiscard(false)}
                >
                  Keep editing
                </Button>
                <Button
                  type="button"
                  variant="destructive"
                  size="sm"
                  className="h-8"
                  onClick={() => {
                    setConfirmDiscard(false)
                    setIsDirty(false)
                    onClose()
                  }}
                >
                  Discard
                </Button>
              </div>
            </div>
          )}

          {row?.editableProposal?.status === 'REJECTED' && row.editableProposal.reviewComment && (
            <div className="flex items-start gap-2 rounded-[6px] border border-destructive/40 bg-destructive/5 px-3.5 py-2.5 text-sm text-foreground">
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-destructive" aria-hidden="true" />
              <div>
                <p className="font-medium text-destructive">Rejected proposal</p>
                <p className="text-xs text-muted-foreground">{row.editableProposal.reviewComment}</p>
              </div>
            </div>
          )}

          {actionError && (
            <div
              role="alert"
              className="flex items-start gap-2 rounded-[6px] border border-destructive/40 bg-destructive/10 px-3.5 py-2.5 text-sm text-destructive"
            >
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
              <span>{actionError}</span>
            </div>
          )}

          {actionSuccess && (
            <div
              role="status"
              className="flex items-center gap-2 rounded-[6px] border border-success/40 bg-success/10 px-3.5 py-2.5 text-sm text-success"
            >
              <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden="true" />
              <span>{actionSuccess}</span>
            </div>
          )}

          {step === 'edit' ? (
            <>
              {/* Effective From & Optional Template */}
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div className="space-y-1.5">
                  <Label htmlFor="salary-effective-from" className="text-xs font-medium text-foreground">
                    Effective From
                  </Label>
                  <Input
                    ref={effectiveDateInputRef}
                    id="salary-effective-from"
                    type="date"
                    value={effectiveFrom}
                    onChange={(e) => {
                      setEffectiveFrom(e.target.value)
                      setIsDirty(true)
                    }}
                    className="h-11 rounded-[6px] font-mono tabular-nums text-foreground"
                  />
                  <p className="text-[11px] text-muted-foreground">
                    {isInitialSetup
                      ? 'Initial setup allows employee joining date.'
                      : 'Revisions must start on the 1st of a future payroll month.'}
                  </p>
                </div>

                <div className="space-y-1.5">
                  <Label htmlFor="salary-template" className="text-xs font-medium text-foreground">
                    Template (optional)
                  </Label>
                  <select
                    id="salary-template"
                    value={selectedTemplateId}
                    onChange={(e) => handleApplyTemplate(e.target.value)}
                    className="h-11 w-full rounded-[6px] border border-input bg-card px-3 text-sm text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  >
                    <option value="">Select component template</option>
                    {companyTemplates.map((tpl) => (
                      <option key={tpl.id} value={tpl.id}>
                        {tpl.name}
                      </option>
                    ))}
                  </select>
                  <p className="text-[11px] text-muted-foreground">
                    Applies component names only; amounts are never copied.
                  </p>
                </div>
              </div>

              {/* Discreet Copy Component Structure Action */}
              {copySources.length > 0 && (
                <div className="space-y-1.5">
                  <Label htmlFor="salary-copy-source" className="text-xs font-medium text-muted-foreground">
                    Copy Component Structure (names & types only)
                  </Label>
                  <select
                    id="salary-copy-source"
                    value={copySourceId}
                    disabled={copyLoading}
                    onChange={(e) => void handleCopyStructure(e.target.value)}
                    className="h-11 w-full rounded-[6px] border border-input bg-card px-3 text-sm text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  >
                    <option value="">Select employee in same company...</option>
                    {copySources.map((src) => (
                      <option key={src.employeeId} value={src.employeeId}>
                        {src.employeeName} ({src.employeeCode})
                      </option>
                    ))}
                  </select>
                  <p className="text-[11px] text-muted-foreground">
                    Never copies salary amounts, percentage rates, or employee history.
                  </p>
                </div>
              )}

              {/* Confirm overwrite before replacing entered components */}
              {pendingReplace && (
                <div role="alert" className="flex flex-wrap items-center justify-between gap-2 rounded-[6px] border border-warning/50 bg-warning/10 px-3.5 py-2.5 text-xs text-foreground">
                  <span>
                    Replace current components with {pendingReplace.label}? Existing amounts will be cleared.
                  </span>
                  <div className="flex items-center gap-2">
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      className="h-8 text-foreground"
                      onClick={() => {
                        setPendingReplace(null)
                        setSelectedTemplateId('')
                        setCopySourceId('')
                      }}
                    >
                      Cancel
                    </Button>
                    <Button
                      type="button"
                      size="sm"
                      className="h-8 bg-foreground text-background"
                      onClick={() => {
                        commitReplacement(pendingReplace.components)
                        setActionSuccess('Component names applied. Enter salary amounts and percentages manually.')
                      }}
                    >
                      Replace
                    </Button>
                  </div>
                </div>
              )}

              {/* Earnings Section */}
              <section className="space-y-3 border-t border-border pt-5">
                <div className="flex items-center justify-between gap-2">
                  <h3 className="text-sm font-semibold text-foreground">Earnings</h3>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={addEarning}
                    className="h-8 gap-1 rounded-[6px] text-xs"
                  >
                    <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                    Add Earning
                  </Button>
                </div>

                <div className="divide-y divide-border">
                  {earnings.map((comp) => {
                    const isBasic = comp.code.trim().toUpperCase() === 'BASIC'
                    const resolvedAmt = resolvedAmountByCode.get(comp.code.trim().toUpperCase())
                    return (
                      <div key={comp.localId} className="space-y-2.5 py-3 first:pt-1">
                        <div className="flex items-start gap-2">
                          <div className="min-w-0 flex-1 space-y-1">
                            <Label
                              htmlFor={`name-${comp.localId}`}
                              className="text-[11px] text-muted-foreground"
                            >
                              {isBasic ? 'Basic Salary (Fixed, Mandatory)' : 'Component name'}
                            </Label>
                            <Input
                              id={`name-${comp.localId}`}
                              value={comp.displayName}
                              disabled={isBasic}
                              placeholder="e.g. House Rent Allowance"
                              onChange={(e) => {
                                const val = e.target.value
                                updateComponent(comp.localId, {
                                  displayName: val,
                                  code: isBasic ? 'BASIC' : comp.code || val.toUpperCase().replace(/[\s-]+/g, '_').replace(/[^A-Z0-9_]/g, ''),
                                })
                              }}
                              className="h-11 rounded-[6px]"
                            />
                          </div>

                          {!isBasic && (
                            <Button
                              type="button"
                              variant="ghost"
                              size="icon"
                              aria-label={`Remove ${comp.displayName || 'earning component'}`}
                              onClick={() => removeComponent(comp.localId)}
                              className="mt-5 h-11 w-10 shrink-0 text-muted-foreground hover:text-destructive"
                            >
                              <Trash2 className="h-4 w-4" aria-hidden="true" />
                            </Button>
                          )}
                        </div>

                        <div className="grid grid-cols-1 gap-2 sm:grid-cols-[160px_1fr]">
                          <div className="space-y-1">
                            <Label
                              htmlFor={`calc-${comp.localId}`}
                              className="text-[11px] text-muted-foreground"
                            >
                              Calculation
                            </Label>
                            <select
                              id={`calc-${comp.localId}`}
                              value={isBasic ? 'FIXED_AMOUNT' : comp.calculationType}
                              disabled={isBasic}
                              onChange={(e) => {
                                const nextType = e.target.value as 'FIXED_AMOUNT' | 'PERCENTAGE'
                                updateComponent(comp.localId, {
                                  calculationType: nextType,
                                  fixedAmount: nextType === 'FIXED_AMOUNT' ? comp.fixedAmount : '',
                                  percentageValue: nextType === 'PERCENTAGE' ? comp.percentageValue : '',
                                })
                              }}
                              className="h-11 w-full rounded-[6px] border border-input bg-background px-3 text-sm text-foreground disabled:opacity-70 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                            >
                              <option value="FIXED_AMOUNT">Fixed Amount</option>
                              {!isBasic && <option value="PERCENTAGE">% of Basic</option>}
                            </select>
                          </div>

                          <div className="space-y-1">
                            <Label
                              htmlFor={`val-${comp.localId}`}
                              className="text-[11px] text-muted-foreground"
                            >
                              {comp.calculationType === 'PERCENTAGE' && !isBasic
                                ? 'Percentage (% of Basic)'
                                : 'Monthly amount (₹)'}
                            </Label>
                            {comp.calculationType === 'PERCENTAGE' && !isBasic ? (
                              <div className="space-y-1">
                                <Input
                                  id={`val-${comp.localId}`}
                                  type="text"
                                  inputMode="decimal"
                                  placeholder="e.g. 40"
                                  value={comp.percentageValue}
                                  onChange={(e) =>
                                    updateComponent(comp.localId, { percentageValue: e.target.value })
                                  }
                                  className="h-11 rounded-[6px] font-mono tabular-nums"
                                />
                                <p className="text-[11px] text-muted-foreground">
                                  % of Basic · Resolved:{' '}
                                  <span className="font-mono font-medium tabular-nums text-foreground">
                                    {formatInr(resolvedAmt)}
                                  </span>
                                </p>
                              </div>
                            ) : (
                              <div className="space-y-1">
                                <Input
                                  ref={isBasic ? basicInputRef : undefined}
                                  id={`val-${comp.localId}`}
                                  type="text"
                                  inputMode="decimal"
                                  placeholder="e.g. 15000"
                                  aria-invalid={isBasic && Boolean(basicInlineError)}
                                  value={comp.fixedAmount}
                                  onChange={(e) => {
                                    if (isBasic) setBasicInlineError(null)
                                    updateComponent(comp.localId, { fixedAmount: e.target.value })
                                  }}
                                  className="h-11 rounded-[6px] font-mono tabular-nums text-foreground"
                                />
                                {isBasic && basicInlineError && (
                                  <p role="alert" className="text-[11px] font-medium text-destructive">
                                    {basicInlineError}
                                  </p>
                                )}
                              </div>
                            )}
                          </div>
                        </div>
                      </div>
                    )
                  })}
                </div>
              </section>

              {/* Deductions Section */}
              <section className="space-y-3 border-t border-border pt-5">
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <h3 className="text-sm font-semibold text-foreground">Fixed Deductions</h3>
                    <p className="text-[11px] text-muted-foreground">
                      Statutory deductions (PF, ESI, PT, TDS) are calculated automatically by payroll.
                    </p>
                  </div>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={addDeduction}
                    className="h-8 shrink-0 gap-1 rounded-[6px] text-xs"
                  >
                    <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                    Add Deduction
                  </Button>
                </div>

                {deductions.length === 0 ? (
                  <p className="py-2 text-xs text-muted-foreground">
                    No fixed manual deductions configured.
                  </p>
                ) : (
                  <div className="divide-y divide-border">
                    {deductions.map((comp) => (
                      <div key={comp.localId} className="grid grid-cols-1 gap-2 py-3 sm:grid-cols-[1fr_140px_40px] sm:items-end">
                        <div className="space-y-1">
                          <Label
                            htmlFor={`ded-name-${comp.localId}`}
                            className="text-[11px] text-muted-foreground"
                          >
                            Deduction name
                          </Label>
                          <Input
                            id={`ded-name-${comp.localId}`}
                            value={comp.displayName}
                            placeholder="e.g. Canteen Deduction"
                            onChange={(e) => {
                              const val = e.target.value
                              updateComponent(comp.localId, {
                                displayName: val,
                                code: val.toUpperCase().replace(/[\s-]+/g, '_').replace(/[^A-Z0-9_]/g, ''),
                              })
                            }}
                            className="h-11 rounded-[6px]"
                          />
                        </div>
                        <div className="space-y-1">
                          <Label
                            htmlFor={`ded-val-${comp.localId}`}
                            className="text-[11px] text-muted-foreground"
                          >
                            Monthly amount (₹)
                          </Label>
                          <Input
                            id={`ded-val-${comp.localId}`}
                            type="text"
                            inputMode="decimal"
                            placeholder="e.g. 500"
                            value={comp.fixedAmount}
                            onChange={(e) =>
                              updateComponent(comp.localId, {
                                calculationType: 'FIXED_AMOUNT',
                                fixedAmount: e.target.value,
                              })
                            }
                            className="h-11 rounded-[6px] font-mono tabular-nums"
                          />
                        </div>
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon"
                          aria-label={`Remove ${comp.displayName || 'deduction component'}`}
                          onClick={() => removeComponent(comp.localId)}
                          className="h-11 w-10 text-muted-foreground hover:text-destructive"
                        >
                          <Trash2 className="h-4 w-4" aria-hidden="true" />
                        </Button>
                      </div>
                    ))}
                  </div>
                )}
              </section>

              {/* Live Salary Summary */}
              <section className="space-y-2.5 border-t border-border pt-5" aria-live="polite">
                <div className="flex items-center justify-between gap-2">
                  <h3 className="text-sm font-semibold text-foreground">Live Salary Summary</h3>
                  {previewLoading && (
                    <span className="inline-flex items-center gap-1 text-xs text-muted-foreground">
                      <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                      Calculating
                    </span>
                  )}
                </div>

                {previewError ? (
                  <p className="text-xs text-destructive">{previewError}</p>
                ) : (
                  <dl className="divide-y divide-border rounded-[6px] border border-border bg-background/60 px-3.5 text-sm">
                    <div className="flex items-center justify-between py-2">
                      <dt className="text-muted-foreground">Monthly Basic</dt>
                      <dd className="font-mono tabular-nums text-foreground">
                        {preview ? formatInr(preview.summary.monthlyBasic) : <span className="font-sans text-xs text-muted-foreground">Not calculated</span>}
                      </dd>
                    </div>
                    <div className="flex items-center justify-between py-2">
                      <dt className="font-medium text-foreground">Monthly Gross</dt>
                      <dd className="font-mono font-semibold tabular-nums text-foreground">
                        {preview ? formatInr(preview.summary.monthlyGross) : <span className="font-sans text-xs font-normal text-muted-foreground">Not calculated</span>}
                      </dd>
                    </div>
                    <div className="flex items-center justify-between py-2">
                      <dt className="text-muted-foreground">Annualized Gross</dt>
                      <dd className="font-mono tabular-nums text-foreground">
                        {preview ? formatInr(preview.summary.annualizedGross) : <span className="font-sans text-xs text-muted-foreground">Not calculated</span>}
                      </dd>
                    </div>
                    <div className="flex items-center justify-between py-2">
                      <dt className="text-muted-foreground">Monthly Fixed Deductions</dt>
                      <dd className="font-mono tabular-nums text-foreground">
                        {preview ? formatInr(preview.summary.monthlyFixedDeductions) : <span className="font-sans text-xs text-muted-foreground">Not calculated</span>}
                      </dd>
                    </div>
                    <div className="flex items-center justify-between py-2.5">
                      <dt className="font-medium text-foreground">Pre-statutory Balance</dt>
                      <dd className="font-mono font-semibold tabular-nums text-foreground">
                        {preview ? formatInr(preview.summary.preStatutoryBalance) : <span className="font-sans text-xs font-normal text-muted-foreground">Not calculated</span>}
                      </dd>
                    </div>
                  </dl>
                )}
                {!preview && !previewError && (
                  <p className="text-[11px] text-muted-foreground">
                    Enter a positive Basic Salary to calculate totals. You can save an incomplete draft anytime and finish before submitting.
                  </p>
                )}
                <p className="text-[11px] text-muted-foreground">
                  Annualized gross is Monthly Gross × 12 (not CTC). Pre-statutory balance excludes PF, ESI, PT, TDS, and attendance adjustments.
                </p>
              </section>

              {/* Optional Change Reason */}
              <section className="space-y-1.5 border-t border-border pt-5">
                <Label htmlFor="salary-change-reason" className="text-xs font-medium text-foreground">
                  Change Reason (optional)
                </Label>
                <textarea
                  id="salary-change-reason"
                  rows={2}
                  maxLength={500}
                  value={changeReason}
                  onChange={(e) => {
                    setChangeReason(e.target.value)
                    setIsDirty(true)
                  }}
                  placeholder="Optional note for reviewers and audit history"
                  className="w-full rounded-[6px] border border-input bg-background px-3 py-2 text-sm text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                />
              </section>
            </>
          ) : (
            /* In-Drawer Submission Review Step */
            <div className="space-y-5">
              <div className="space-y-1">
                <p className="text-sm text-foreground">
                  Confirm this salary proposal before submitting it for independent Super Admin approval.
                </p>
                <p className="text-xs text-muted-foreground">
                  Effective from{' '}
                  <span className="font-mono font-medium text-foreground">{effectiveFrom}</span>
                  {changeReason.trim() ? ` · Reason: ${changeReason.trim()}` : ' · No change reason provided'}
                </p>
              </div>

              <div className="divide-y divide-border rounded-[6px] border border-border">
                {(preview?.components ?? []).map((comp) => (
                  <div key={comp.code} className="flex items-center justify-between gap-3 px-3.5 py-2.5 text-sm">
                    <div className="min-w-0">
                      <p className="font-medium text-foreground">{comp.displayName}</p>
                      <p className="text-[11px] text-muted-foreground">
                        {comp.type === 'DEDUCTION' ? 'Deduction' : 'Earning'}
                        {' · '}
                        {comp.calculationType === 'PERCENTAGE'
                          ? `${comp.percentageValue ? trimTrailingDecimalZeros(comp.percentageValue) : ''}% of Basic`
                          : 'Fixed'}
                      </p>
                    </div>
                    <span className="shrink-0 font-mono tabular-nums text-foreground">
                      {comp.type === 'DEDUCTION' ? `-${formatInr(comp.resolvedAmount)}` : formatInr(comp.resolvedAmount)}
                    </span>
                  </div>
                ))}
              </div>

              <dl className="divide-y divide-border rounded-[6px] border border-border bg-background/60 px-3.5 text-sm">
                <div className="flex items-center justify-between py-2">
                  <dt className="text-muted-foreground">Monthly Basic</dt>
                  <dd className="font-mono tabular-nums">{formatInr(preview?.summary.monthlyBasic)}</dd>
                </div>
                <div className="flex items-center justify-between py-2">
                  <dt className="font-medium text-foreground">Monthly Gross</dt>
                  <dd className="font-mono font-semibold tabular-nums">{formatInr(preview?.summary.monthlyGross)}</dd>
                </div>
                <div className="flex items-center justify-between py-2">
                  <dt className="text-muted-foreground">Annualized Gross</dt>
                  <dd className="font-mono tabular-nums">{formatInr(preview?.summary.annualizedGross)}</dd>
                </div>
                <div className="flex items-center justify-between py-2">
                  <dt className="text-muted-foreground">Monthly Fixed Deductions</dt>
                  <dd className="font-mono tabular-nums">{formatInr(preview?.summary.monthlyFixedDeductions)}</dd>
                </div>
                <div className="flex items-center justify-between py-2.5">
                  <dt className="font-medium text-foreground">Pre-statutory Balance</dt>
                  <dd className="font-mono font-semibold tabular-nums">{formatInr(preview?.summary.preStatutoryBalance)}</dd>
                </div>
              </dl>

              <p className="text-xs text-muted-foreground">
                Submitting does not activate or approve this salary. An independent Super Admin reviewer (other than the preparer, submitter, or employee) must approve it before it can affect payroll. Self-approval is never permitted.
              </p>
            </div>
          )}
        </div>

        {/* Sticky Action Footer */}
        <div className="shrink-0 border-t border-border bg-card px-5 pt-3.5 pb-[max(0.875rem,env(safe-area-inset-bottom))]">
          {step === 'edit' ? (
            <div className="flex items-center justify-end gap-2.5">
              <Button
                type="button"
                variant="outline"
                onClick={handleSaveDraft}
                disabled={saving || submitting}
                className="h-11 rounded-[6px]"
              >
                {saving && <Loader2 className="mr-1.5 h-4 w-4 animate-spin" aria-hidden="true" />}
                Save Draft
              </Button>
              <Button
                type="button"
                onClick={handleOpenReview}
                disabled={saving || submitting || previewLoading}
                className="h-11 rounded-[6px] bg-foreground text-background hover:bg-foreground/90"
              >
                Submit for Approval
              </Button>
            </div>
          ) : (
            <div className="flex items-center justify-between gap-2.5">
              <Button
                type="button"
                variant="outline"
                onClick={() => setStep('edit')}
                disabled={submitting}
                className="h-11 rounded-[6px]"
              >
                Back to Edit
              </Button>
              <Button
                type="button"
                onClick={handleConfirmSubmit}
                disabled={submitting}
                className="h-11 rounded-[6px] bg-foreground text-background hover:bg-foreground/90"
              >
                {submitting && <Loader2 className="mr-1.5 h-4 w-4 animate-spin" aria-hidden="true" />}
                Confirm & Submit
              </Button>
            </div>
          )}
        </div>
      </SheetContent>
    </Sheet>
  )
}
