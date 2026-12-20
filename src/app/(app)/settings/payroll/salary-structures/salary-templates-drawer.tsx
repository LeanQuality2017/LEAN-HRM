'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import {
  AlertCircle,
  Archive,
  ArchiveRestore,
  CheckCircle2,
  Copy,
  Loader2,
  Pencil,
  Plus,
  Trash2,
} from 'lucide-react'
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
import type { SalaryTemplateOption } from '@/lib/payroll/salary-directory'

interface EditableTemplateComponent {
  localId: string
  code: string
  displayName: string
  type: 'EARNING' | 'DEDUCTION'
  calculationType: 'FIXED_AMOUNT' | 'PERCENTAGE'
  isTaxable: boolean
}

const DEFAULT_BASIC_ROW: EditableTemplateComponent = {
  localId: 'tpl_basic',
  code: 'BASIC',
  displayName: 'Basic Salary',
  type: 'EARNING',
  calculationType: 'FIXED_AMOUNT',
  isTaxable: true,
}

export function SalaryTemplatesDrawer({
  open,
  companyId,
  companyCode,
  companyName,
  templates,
  onClose,
  onChanged,
}: {
  open: boolean
  companyId: string
  companyCode: string
  companyName: string
  templates: SalaryTemplateOption[]
  onClose: () => void
  onChanged: () => void
}) {
  const [view, setView] = useState<'list' | 'form'>('list')
  const [statusTab, setStatusTab] = useState<'active' | 'archived'>('active')
  const [archivedTemplates, setArchivedTemplates] = useState<SalaryTemplateOption[]>([])
  const [loadingArchived, setLoadingArchived] = useState(false)
  const [editingId, setEditingId] = useState<string | null>(null)
  const [name, setName] = useState('')
  const [description, setDescription] = useState('')
  const [components, setComponents] = useState<EditableTemplateComponent[]>([DEFAULT_BASIC_ROW])
  const [isDirty, setIsDirty] = useState(false)
  const [confirmDiscard, setConfirmDiscard] = useState(false)
  const [confirmArchive, setConfirmArchive] = useState<SalaryTemplateOption | null>(null)
  const [confirmRestore, setConfirmRestore] = useState<SalaryTemplateOption | null>(null)
  const [restoreName, setRestoreName] = useState('')
  const [saving, setSaving] = useState(false)
  const [mutatingId, setMutatingId] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [success, setSuccess] = useState<string | null>(null)
  const counterRef = useRef(0)

  const activeTemplates = templates.filter((t) => t.companyId === companyId && !t.archivedAt)

  const fetchArchived = useCallback(async () => {
    setLoadingArchived(true)
    try {
      const res = await fetch(
        `/api/salary-structures/templates?companyId=${encodeURIComponent(companyId)}&status=archived`,
        { cache: 'no-store' }
      )
      const json = await res.json().catch(() => ({}))
      if (res.ok && Array.isArray(json.data)) {
        setArchivedTemplates(json.data as SalaryTemplateOption[])
      }
    } finally {
      setLoadingArchived(false)
    }
  }, [companyId])

  useEffect(() => {
    if (!open) return
    setView('list')
    setStatusTab('active')
    setEditingId(null)
    setConfirmArchive(null)
    setConfirmRestore(null)
    setRestoreName('')
    setError(null)
    setSuccess(null)
    setIsDirty(false)
    setConfirmDiscard(false)
    void fetchArchived()
  }, [open, companyId, fetchArchived])

  const openCreateForm = useCallback(() => {
    setEditingId(null)
    setName('')
    setDescription('')
    setComponents([
      { ...DEFAULT_BASIC_ROW, localId: `tpl_basic_${++counterRef.current}` },
      {
        localId: `tpl_hra_${++counterRef.current}`,
        code: 'HRA',
        displayName: 'House Rent Allowance',
        type: 'EARNING',
        calculationType: 'PERCENTAGE',
        isTaxable: true,
      },
      {
        localId: `tpl_sp_${++counterRef.current}`,
        code: 'SPECIAL_ALLOWANCE',
        displayName: 'Special Allowance',
        type: 'EARNING',
        calculationType: 'FIXED_AMOUNT',
        isTaxable: true,
      },
    ])
    setError(null)
    setSuccess(null)
    setConfirmArchive(null)
    setConfirmRestore(null)
    setIsDirty(false)
    setConfirmDiscard(false)
    setView('form')
  }, [])

  const openEditForm = useCallback((tpl: SalaryTemplateOption, duplicate = false) => {
    setEditingId(duplicate ? null : tpl.id)
    setName(duplicate ? `${tpl.name} Copy` : tpl.name)
    setDescription(tpl.description ?? '')
    const mapped: EditableTemplateComponent[] = tpl.components.map((c, idx) => ({
      localId: `edit_${idx}_${c.code}_${++counterRef.current}`,
      code: c.code,
      displayName: c.displayName,
      type: c.type,
      calculationType: c.code === 'BASIC' ? 'FIXED_AMOUNT' : c.calculationType,
      isTaxable: c.isTaxable,
    }))
    if (!mapped.some((c) => c.code === 'BASIC')) {
      mapped.unshift({ ...DEFAULT_BASIC_ROW, localId: `edit_basic_${++counterRef.current}` })
    }
    setComponents(mapped)
    setError(null)
    setSuccess(null)
    setConfirmArchive(null)
    setConfirmRestore(null)
    setIsDirty(duplicate)
    setConfirmDiscard(false)
    setView('form')
  }, [])

  const addComponent = (type: 'EARNING' | 'DEDUCTION') => {
    setComponents((prev) => [
      ...prev,
      {
        localId: `comp_${++counterRef.current}`,
        code: '',
        displayName: '',
        type,
        calculationType: 'FIXED_AMOUNT',
        isTaxable: type === 'EARNING',
      },
    ])
    setIsDirty(true)
    setError(null)
  }

  const updateComponent = (localId: string, patch: Partial<EditableTemplateComponent>) => {
    setComponents((prev) => prev.map((c) => (c.localId === localId ? { ...c, ...patch } : c)))
    setIsDirty(true)
    setError(null)
  }

  const removeComponent = (localId: string) => {
    setComponents((prev) => prev.filter((c) => c.localId !== localId))
    setIsDirty(true)
    setError(null)
  }

  const handleSave = async () => {
    if (!name.trim()) {
      setError('Template name is required.')
      return
    }
    setSaving(true)
    setError(null)
    setSuccess(null)

    const cleanComponents = components.map((c) => ({
      code: c.code.trim() || undefined,
      displayName: c.displayName.trim(),
      type: c.type,
      calculationType: c.code.trim().toUpperCase() === 'BASIC' ? 'FIXED_AMOUNT' : c.calculationType,
      isTaxable: c.type === 'EARNING' ? c.isTaxable : false,
    }))

    try {
      const res = editingId
        ? await fetch(`/api/salary-structures/templates/${encodeURIComponent(editingId)}`, {
            method: 'PATCH',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              name: name.trim(),
              description: description.trim() || null,
              components: cleanComponents,
            }),
          })
        : await fetch('/api/salary-structures/templates', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              companyId,
              name: name.trim(),
              description: description.trim() || null,
              components: cleanComponents,
            }),
          })

      const json = await res.json().catch(() => ({}))
      if (!res.ok) {
        setError(json.error || 'Could not save salary template.')
        return
      }

      setSuccess(editingId ? 'Template updated.' : 'Template created.')
      setIsDirty(false)
      setStatusTab('active')
      setView('list')
      onChanged()
    } catch {
      setError('Network error while saving template.')
    } finally {
      setSaving(false)
    }
  }

  const handleConfirmArchive = async () => {
    if (!confirmArchive) return
    const target = confirmArchive
    setMutatingId(target.id)
    setError(null)
    setSuccess(null)
    try {
      const res = await fetch(
        `/api/salary-structures/templates/${encodeURIComponent(target.id)}/archive`,
        { method: 'POST' }
      )
      const json = await res.json().catch(() => ({}))
      if (!res.ok) {
        setError(json.error || 'Could not archive template.')
        return
      }
      setConfirmArchive(null)
      setSuccess(`Archived "${target.name}". Existing salary structures are preserved.`)
      await fetchArchived()
      onChanged()
    } catch {
      setError('Network error while archiving template.')
    } finally {
      setMutatingId(null)
    }
  }

  const handleConfirmRestore = async () => {
    if (!confirmRestore) return
    const target = confirmRestore
    const desiredName = restoreName.trim() || target.name
    setMutatingId(target.id)
    setError(null)
    setSuccess(null)
    try {
      const res = await fetch(
        `/api/salary-structures/templates/${encodeURIComponent(target.id)}/restore`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(desiredName !== target.name ? { name: desiredName } : {}),
        }
      )
      const json = await res.json().catch(() => ({}))
      if (!res.ok) {
        setError(json.error || 'Could not restore template.')
        return
      }
      setConfirmRestore(null)
      setRestoreName('')
      setSuccess(`Restored "${desiredName}" to active templates.`)
      await fetchArchived()
      onChanged()
    } catch {
      setError('Network error while restoring template.')
    } finally {
      setMutatingId(null)
    }
  }

  const requestClose = () => {
    if (saving || mutatingId) return
    if (view === 'form' && isDirty && !confirmDiscard) {
      setConfirmDiscard(true)
      return
    }
    setConfirmDiscard(false)
    setConfirmArchive(null)
    setConfirmRestore(null)
    onClose()
  }

  const earnings = components.filter((c) => c.type === 'EARNING')
  const deductions = components.filter((c) => c.type === 'DEDUCTION')
  const displayedTemplates = statusTab === 'active' ? activeTemplates : archivedTemplates

  return (
    <Sheet open={open} onOpenChange={(next) => { if (!next) requestClose() }}>
      <SheetContent
        side="right"
        className="flex w-full flex-col gap-0 p-0 sm:max-w-[520px] [&>button]:flex [&>button]:h-11 [&>button]:w-11 [&>button]:items-center [&>button]:justify-center [&>button]:right-2 [&>button]:top-2 data-[state=open]:duration-150 data-[state=closed]:duration-150 motion-reduce:transition-none motion-reduce:data-[state=open]:animate-none motion-reduce:data-[state=closed]:animate-none"
      >
        <SheetHeader className="shrink-0 border-b border-border px-5 py-4 pr-14 text-left">
          <SheetTitle className="text-lg font-semibold text-foreground">
            {view === 'list'
              ? 'Salary Templates'
              : editingId
                ? 'Edit Salary Template'
                : 'Create Salary Template'}
          </SheetTitle>
          <SheetDescription className="text-xs text-muted-foreground">
            <span className="font-mono text-foreground">{companyCode}</span>
            {' · '}
            <span>{companyName}</span>
            {' · Component metadata only (no amounts or percentages).'}
          </SheetDescription>
        </SheetHeader>

        <div className="min-h-0 flex-1 overflow-y-auto px-5 py-5 space-y-5">
          {confirmDiscard && (
            <div role="alert" className="flex flex-wrap items-center justify-between gap-2 rounded-[6px] border border-warning/50 bg-warning/10 px-3.5 py-2.5 text-sm text-foreground">
              <span>Discard unsaved template changes?</span>
              <div className="flex items-center gap-2">
                <Button type="button" variant="outline" size="sm" className="h-11 text-foreground sm:h-9" onClick={() => setConfirmDiscard(false)}>
                  Keep editing
                </Button>
                <Button type="button" variant="destructive" size="sm" className="h-11 sm:h-9" onClick={() => { setConfirmDiscard(false); setIsDirty(false); setView('list') }}>
                  Discard
                </Button>
              </div>
            </div>
          )}

          {confirmArchive && (
            <div role="alert" className="space-y-3 rounded-[6px] border border-warning/50 bg-warning/10 px-4 py-3 text-sm text-foreground">
              <p>
                Archive template <strong>{confirmArchive.name}</strong>? It will be hidden from salary setup selectors, while all existing salary structures and proposals remain preserved.
              </p>
              <div className="flex items-center justify-end gap-2">
                <Button
                  type="button"
                  variant="outline"
                  disabled={mutatingId !== null}
                  onClick={() => setConfirmArchive(null)}
                  className="h-11 rounded-[6px] text-foreground"
                >
                  Cancel
                </Button>
                <Button
                  type="button"
                  disabled={mutatingId !== null}
                  onClick={() => void handleConfirmArchive()}
                  className="h-11 gap-1.5 rounded-[6px] bg-foreground text-background hover:bg-foreground/90"
                >
                  {mutatingId === confirmArchive.id && <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />}
                  Confirm Archive
                </Button>
              </div>
            </div>
          )}

          {confirmRestore && (
            <div role="alert" className="space-y-3 rounded-[6px] border border-border bg-card px-4 py-3.5 text-sm text-foreground">
              <p>
                Restore <strong>{confirmRestore.name}</strong> to active templates? If a template with this name already exists, enter a unique name below.
              </p>
              <div className="space-y-1.5">
                <Label htmlFor="tpl-restore-name" className="text-xs font-medium text-foreground">
                  Restored Template Name
                </Label>
                <Input
                  id="tpl-restore-name"
                  value={restoreName}
                  onChange={(e) => setRestoreName(e.target.value)}
                  className="h-11 rounded-[6px] bg-card text-foreground"
                />
              </div>
              <div className="flex items-center justify-end gap-2">
                <Button
                  type="button"
                  variant="outline"
                  disabled={mutatingId !== null}
                  onClick={() => { setConfirmRestore(null); setRestoreName('') }}
                  className="h-11 rounded-[6px] text-foreground"
                >
                  Cancel
                </Button>
                <Button
                  type="button"
                  disabled={mutatingId !== null || !restoreName.trim()}
                  onClick={() => void handleConfirmRestore()}
                  className="h-11 gap-1.5 rounded-[6px] bg-foreground text-background hover:bg-foreground/90"
                >
                  {mutatingId === confirmRestore.id && <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />}
                  Confirm Restore
                </Button>
              </div>
            </div>
          )}

          {error && (
            <div role="alert" className="flex items-start gap-2 rounded-[6px] border border-destructive/40 bg-destructive/10 px-3.5 py-2.5 text-sm text-destructive">
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
              <span>{error}</span>
            </div>
          )}

          {success && (
            <div role="status" className="flex items-center gap-2 rounded-[6px] border border-success/40 bg-success/10 px-3.5 py-2.5 text-sm text-success">
              <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden="true" />
              <span>{success}</span>
            </div>
          )}

          {view === 'list' ? (
            <div className="space-y-4">
              {/* Active / Archived tabs */}
              <div
                role="tablist"
                aria-label="Template status views"
                className="flex items-center gap-1 border-b border-border"
              >
                <button
                  type="button"
                  role="tab"
                  aria-selected={statusTab === 'active'}
                  onClick={() => {
                    setStatusTab('active')
                    setConfirmRestore(null)
                    setError(null)
                  }}
                  className={`inline-flex min-h-[44px] items-center gap-2 border-b-2 px-3.5 text-sm -mb-px transition-colors duration-150 motion-reduce:transition-none ${
                    statusTab === 'active'
                      ? 'border-[#b77900] font-semibold text-foreground dark:border-brand-gold'
                      : 'border-transparent font-medium text-muted-foreground hover:text-foreground'
                  }`}
                >
                  <span>Active</span>
                  <span className="font-mono text-xs tabular-nums text-muted-foreground">
                    {activeTemplates.length}
                  </span>
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={statusTab === 'archived'}
                  onClick={() => {
                    setStatusTab('archived')
                    setConfirmArchive(null)
                    setError(null)
                    void fetchArchived()
                  }}
                  className={`inline-flex min-h-[44px] items-center gap-2 border-b-2 px-3.5 text-sm -mb-px transition-colors duration-150 motion-reduce:transition-none ${
                    statusTab === 'archived'
                      ? 'border-[#b77900] font-semibold text-foreground dark:border-brand-gold'
                      : 'border-transparent font-medium text-muted-foreground hover:text-foreground'
                  }`}
                >
                  <span>Archived</span>
                  <span className="font-mono text-xs tabular-nums text-muted-foreground">
                    {archivedTemplates.length}
                  </span>
                </button>
              </div>

              <div className="flex items-center justify-between gap-2">
                <p className="text-xs text-muted-foreground">
                  {statusTab === 'active'
                    ? `${activeTemplates.length} active ${activeTemplates.length === 1 ? 'template' : 'templates'}`
                    : `${archivedTemplates.length} archived ${archivedTemplates.length === 1 ? 'template' : 'templates'}`}
                </p>
                {statusTab === 'active' && (
                  <Button
                    type="button"
                    size="sm"
                    onClick={openCreateForm}
                    className="h-11 gap-1.5 rounded-[6px] bg-foreground px-3.5 text-background transition-transform duration-150 hover:bg-foreground/90 active:scale-[0.98] motion-reduce:transition-none"
                  >
                    <Plus className="h-4 w-4" aria-hidden="true" />
                    Create Template
                  </Button>
                )}
              </div>

              {statusTab === 'archived' && loadingArchived ? (
                <div className="flex items-center justify-center gap-2 rounded-[6px] border border-border bg-card px-5 py-10 text-sm text-muted-foreground">
                  <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                  Loading archived templates...
                </div>
              ) : displayedTemplates.length === 0 ? (
                <div className="rounded-[6px] border border-border bg-card px-5 py-10 text-center text-sm text-muted-foreground">
                  {statusTab === 'active'
                    ? `No active salary templates for ${companyCode} yet. Templates store component names and calculation types without any salary amounts.`
                    : `No archived salary templates for ${companyCode}.`}
                </div>
              ) : (
                <div className="divide-y divide-border rounded-[6px] border border-border bg-card">
                  {displayedTemplates.map((tpl) => (
                    <div key={tpl.id} className="space-y-2.5 p-4 text-sm">
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0 flex-1 pt-1.5">
                          <p className="font-semibold text-foreground">{tpl.name}</p>
                          {tpl.description && (
                            <p className="text-xs text-muted-foreground">{tpl.description}</p>
                          )}
                          {tpl.archivedAt && (
                            <p className="mt-1 text-[11px] text-muted-foreground">
                              Archived {tpl.archivedAt.slice(0, 10)}
                              {tpl.archivedByName ? ` by ${tpl.archivedByName}` : ''}
                              {' · Restore to edit or apply'}
                            </p>
                          )}
                        </div>
                        <div className="flex shrink-0 items-center gap-1">
                          {statusTab === 'active' ? (
                            <>
                              <Button
                                type="button"
                                variant="ghost"
                                size="icon"
                                aria-label={`Edit ${tpl.name}`}
                                onClick={() => openEditForm(tpl, false)}
                                className="h-11 w-11 rounded-[6px] text-muted-foreground hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
                              >
                                <Pencil className="h-4 w-4" aria-hidden="true" />
                              </Button>
                              <Button
                                type="button"
                                variant="ghost"
                                size="icon"
                                aria-label={`Duplicate ${tpl.name}`}
                                onClick={() => openEditForm(tpl, true)}
                                className="h-11 w-11 rounded-[6px] text-muted-foreground hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
                              >
                                <Copy className="h-4 w-4" aria-hidden="true" />
                              </Button>
                              <Button
                                type="button"
                                variant="ghost"
                                size="icon"
                                aria-label={`Archive ${tpl.name}`}
                                disabled={mutatingId === tpl.id}
                                onClick={() => {
                                  setConfirmArchive(tpl)
                                  setError(null)
                                  setSuccess(null)
                                }}
                                className="h-11 w-11 rounded-[6px] text-muted-foreground hover:text-warning focus-visible:ring-2 focus-visible:ring-ring"
                              >
                                {mutatingId === tpl.id ? (
                                  <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                                ) : (
                                  <Archive className="h-4 w-4" aria-hidden="true" />
                                )}
                              </Button>
                            </>
                          ) : (
                            <Button
                              type="button"
                              variant="outline"
                              size="sm"
                              aria-label={`Restore ${tpl.name}`}
                              disabled={mutatingId === tpl.id}
                              onClick={() => {
                                setConfirmRestore(tpl)
                                setRestoreName(tpl.name)
                                setError(null)
                                setSuccess(null)
                              }}
                              className="h-11 gap-1.5 rounded-[6px] px-3 text-xs text-foreground focus-visible:ring-2 focus-visible:ring-ring"
                            >
                              {mutatingId === tpl.id ? (
                                <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                              ) : (
                                <ArchiveRestore className="h-4 w-4" aria-hidden="true" />
                              )}
                              Restore
                            </Button>
                          )}
                        </div>
                      </div>

                      <div className="divide-y divide-border/60 text-xs">
                        {tpl.components.map((comp) => (
                          <div key={comp.code} className="flex items-center justify-between py-1">
                            <span className="text-foreground">{comp.displayName}</span>
                            <span className="text-muted-foreground">
                              {comp.type === 'DEDUCTION' ? 'Deduction · ' : 'Earning · '}
                              {comp.calculationType === 'PERCENTAGE' ? 'Percentage' : 'Fixed'}
                            </span>
                          </div>
                        ))}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          ) : (
            <div className="space-y-5">
              <div className="space-y-1.5">
                <Label htmlFor="tpl-name" className="text-xs font-medium text-foreground">
                  Template Name
                </Label>
                <Input
                  id="tpl-name"
                  value={name}
                  placeholder="e.g. Standard Staff Structure"
                  onChange={(e) => { setName(e.target.value); setIsDirty(true) }}
                  className="h-11 rounded-[6px] bg-card text-foreground"
                />
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="tpl-desc" className="text-xs font-medium text-foreground">
                  Description (optional)
                </Label>
                <Input
                  id="tpl-desc"
                  value={description}
                  placeholder="Optional reusable note"
                  onChange={(e) => { setDescription(e.target.value); setIsDirty(true) }}
                  className="h-11 rounded-[6px] bg-card text-foreground"
                />
              </div>

              <section className="space-y-2.5 border-t border-border pt-4">
                <div className="flex items-center justify-between">
                  <h3 className="text-sm font-semibold text-foreground">Earnings</h3>
                  <Button type="button" variant="outline" size="sm" onClick={() => addComponent('EARNING')} className="h-11 gap-1 rounded-[6px] px-3 text-xs text-foreground sm:h-9">
                    <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                    Add Earning
                  </Button>
                </div>
                <div className="divide-y divide-border">
                  {earnings.map((comp) => {
                    const isBasic = comp.code.toUpperCase() === 'BASIC'
                    return (
                      <div key={comp.localId} className="grid grid-cols-[1fr_120px_44px] items-center gap-2 py-2.5">
                        <Input
                          value={comp.displayName}
                          disabled={isBasic}
                          placeholder="Component name"
                          aria-label={isBasic ? 'Basic Salary' : 'Earning component name'}
                          onChange={(e) => {
                            const val = e.target.value
                            updateComponent(comp.localId, {
                              displayName: val,
                              code: isBasic ? 'BASIC' : val.toUpperCase().replace(/[\s-]+/g, '_').replace(/[^A-Z0-9_]/g, ''),
                            })
                          }}
                          className="h-11 rounded-[6px] bg-card text-foreground"
                        />
                        <select
                          aria-label={`Calculation type for ${comp.displayName || 'earning'}`}
                          value={isBasic ? 'FIXED_AMOUNT' : comp.calculationType}
                          disabled={isBasic}
                          onChange={(e) =>
                            updateComponent(comp.localId, {
                              calculationType: e.target.value as 'FIXED_AMOUNT' | 'PERCENTAGE',
                            })
                          }
                          className="h-11 rounded-[6px] border border-input bg-card px-2.5 text-xs text-foreground disabled:opacity-70"
                        >
                          <option value="FIXED_AMOUNT">Fixed</option>
                          {!isBasic && <option value="PERCENTAGE">Percentage</option>}
                        </select>
                        {!isBasic ? (
                          <Button
                            type="button"
                            variant="ghost"
                            size="icon"
                            aria-label={`Remove ${comp.displayName || 'earning'}`}
                            onClick={() => removeComponent(comp.localId)}
                            className="h-11 w-11 text-muted-foreground hover:text-destructive"
                          >
                            <Trash2 className="h-4 w-4" aria-hidden="true" />
                          </Button>
                        ) : (
                          <span />
                        )}
                      </div>
                    )
                  })}
                </div>
              </section>

              <section className="space-y-2.5 border-t border-border pt-4">
                <div className="flex items-center justify-between">
                  <h3 className="text-sm font-semibold text-foreground">Deductions</h3>
                  <Button type="button" variant="outline" size="sm" onClick={() => addComponent('DEDUCTION')} className="h-11 gap-1 rounded-[6px] px-3 text-xs text-foreground sm:h-9">
                    <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                    Add Deduction
                  </Button>
                </div>
                {deductions.length === 0 ? (
                  <p className="text-xs text-muted-foreground">No fixed deduction components.</p>
                ) : (
                  <div className="divide-y divide-border">
                    {deductions.map((comp) => (
                      <div key={comp.localId} className="grid grid-cols-[1fr_120px_44px] items-center gap-2 py-2.5">
                        <Input
                          value={comp.displayName}
                          placeholder="Deduction name"
                          aria-label="Deduction component name"
                          onChange={(e) => {
                            const val = e.target.value
                            updateComponent(comp.localId, {
                              displayName: val,
                              code: val.toUpperCase().replace(/[\s-]+/g, '_').replace(/[^A-Z0-9_]/g, ''),
                            })
                          }}
                          className="h-11 rounded-[6px] bg-card text-foreground"
                        />
                        <span className="px-2 text-xs text-muted-foreground">Fixed</span>
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon"
                          aria-label={`Remove ${comp.displayName || 'deduction'}`}
                          onClick={() => removeComponent(comp.localId)}
                          className="h-11 w-11 text-muted-foreground hover:text-destructive"
                        >
                          <Trash2 className="h-4 w-4" aria-hidden="true" />
                        </Button>
                      </div>
                    ))}
                  </div>
                )}
              </section>
            </div>
          )}
        </div>

        <div className="shrink-0 border-t border-border bg-card px-5 pt-3.5 pb-[max(0.875rem,env(safe-area-inset-bottom))]">
          {view === 'list' ? (
            <div className="flex justify-end">
              <Button type="button" variant="outline" onClick={requestClose} className="h-11 rounded-[6px] px-4 text-foreground">
                Close
              </Button>
            </div>
          ) : (
            <div className="flex items-center justify-end gap-2.5">
              <Button
                type="button"
                variant="outline"
                disabled={saving}
                onClick={() => {
                  if (isDirty && !confirmDiscard) setConfirmDiscard(true)
                  else { setConfirmDiscard(false); setView('list') }
                }}
                className="h-11 rounded-[6px] text-foreground"
              >
                Cancel
              </Button>
              <Button
                type="button"
                disabled={saving}
                onClick={() => void handleSave()}
                className="h-11 rounded-[6px] bg-foreground text-background transition-transform duration-150 hover:bg-foreground/90 active:scale-[0.98] motion-reduce:transition-none"
              >
                {saving && <Loader2 className="mr-1.5 h-4 w-4 animate-spin" aria-hidden="true" />}
                Save Template
              </Button>
            </div>
          )}
        </div>
      </SheetContent>
    </Sheet>
  )
}
