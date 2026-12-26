'use client'

import { useCallback, useEffect, useMemo, useState } from 'react'
import { Plus, Pencil, Power, Loader2, Search, AlertCircle } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { Badge } from '@/components/ui/badge'

type MasterTab = 'departments' | 'designations' | 'locations'

interface CompanyOption {
  id: string
  name: string
  code: string
  type: string
}

interface MasterRow {
  id: string
  companyId: string
  name: string
  code: string | null
  description?: string | null
  city?: string
  state?: string
  country?: string
  address?: string | null
  isActive: boolean
  _count?: { assignments: number }
}

const TAB_CONFIG: Record<MasterTab, { label: string; endpoint: string; singular: string }> = {
  departments: {
    label: 'Departments',
    endpoint: '/api/settings/departments',
    singular: 'Department',
  },
  designations: {
    label: 'Designations',
    endpoint: '/api/settings/designations',
    singular: 'Designation',
  },
  locations: {
    label: 'Office Locations',
    endpoint: '/api/settings/office-locations',
    singular: 'Office Location',
  },
}

export function EmploymentMastersClient({ companies }: { companies: CompanyOption[] }) {
  const [companyId, setCompanyId] = useState<string>(companies[0]?.id ?? '')
  const [activeTab, setActiveTab] = useState<MasterTab>('departments')
  const [rows, setRows] = useState<MasterRow[]>([])
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [search, setSearch] = useState('')
  const [showInactive, setShowInactive] = useState(true)

  // Modal state
  const [dialogOpen, setDialogOpen] = useState(false)
  const [editing, setEditing] = useState<MasterRow | null>(null)
  const [name, setName] = useState('')
  const [code, setCode] = useState('')
  const [description, setDescription] = useState('')
  const [city, setCity] = useState('')
  const [stateVal, setStateVal] = useState('')
  const [country, setCountry] = useState('India')
  const [address, setAddress] = useState('')
  const [saving, setSaving] = useState(false)
  const [formError, setFormError] = useState<string | null>(null)
  const [dirty, setDirty] = useState(false)
  const [togglingId, setTogglingId] = useState<string | null>(null)

  const config = TAB_CONFIG[activeTab]

  const fetchRows = useCallback(async () => {
    if (!companyId) return
    setLoading(true)
    setError(null)
    try {
      const qs = new URLSearchParams({
        companyId,
        includeInactive: showInactive ? 'true' : 'false',
      })
      const res = await fetch(`${config.endpoint}?${qs.toString()}`)
      const json = await res.json()
      if (!res.ok) throw new Error(json.error || 'Failed to load records')
      setRows(json.data ?? [])
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to load records')
    } finally {
      setLoading(false)
    }
  }, [companyId, config.endpoint, showInactive])

  useEffect(() => {
    fetchRows()
  }, [fetchRows])

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase()
    if (!q) return rows
    return rows.filter(
      (r) =>
        r.name.toLowerCase().includes(q) ||
        (r.code ?? '').toLowerCase().includes(q) ||
        (r.city ?? '').toLowerCase().includes(q)
    )
  }, [rows, search])

  const openCreate = () => {
    setEditing(null)
    setName('')
    setCode('')
    setDescription('')
    setCity('')
    setStateVal('')
    setCountry('India')
    setAddress('')
    setFormError(null)
    setDirty(false)
    setDialogOpen(true)
  }

  const openEdit = (row: MasterRow) => {
    setEditing(row)
    setName(row.name)
    setCode(row.code ?? '')
    setDescription(row.description ?? '')
    setCity(row.city ?? '')
    setStateVal(row.state ?? '')
    setCountry(row.country ?? 'India')
    setAddress(row.address ?? '')
    setFormError(null)
    setDirty(false)
    setDialogOpen(true)
  }

  const requestClose = (nextOpen: boolean) => {
    if (!nextOpen && dirty && !saving) {
      const ok = window.confirm('Discard unsaved changes?')
      if (!ok) return
    }
    setDialogOpen(nextOpen)
  }

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault()
    setSaving(true)
    setFormError(null)
    try {
      const isLocation = activeTab === 'locations'
      const payload = isLocation
        ? {
            ...(editing ? {} : { companyId }),
            name: name.trim(),
            code: code.trim() || null,
            city: city.trim(),
            state: stateVal.trim(),
            country: country.trim() || 'India',
            address: address.trim() || null,
          }
        : {
            ...(editing ? {} : { companyId }),
            name: name.trim(),
            code: code.trim() || null,
            description: description.trim() || null,
          }

      const url = editing ? `${config.endpoint}/${editing.id}` : config.endpoint
      const res = await fetch(url, {
        method: editing ? 'PATCH' : 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      })
      const json = await res.json()
      if (!res.ok) throw new Error(json.error || `Failed to save ${config.singular.toLowerCase()}`)
      setDirty(false)
      setDialogOpen(false)
      await fetchRows()
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Save failed')
    } finally {
      setSaving(false)
    }
  }

  const handleToggleActive = async (row: MasterRow) => {
    setTogglingId(row.id)
    setError(null)
    try {
      const res = await fetch(`${config.endpoint}/${row.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ isActive: !row.isActive }),
      })
      const json = await res.json()
      if (!res.ok) throw new Error(json.error || 'Failed to update status')
      await fetchRows()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Update failed')
    } finally {
      setTogglingId(null)
    }
  }

  const handleTabKeyDown = (e: React.KeyboardEvent, idx: number) => {
    const keys: MasterTab[] = ['departments', 'designations', 'locations']
    if (e.key === 'ArrowRight') {
      e.preventDefault()
      setActiveTab(keys[(idx + 1) % keys.length])
    } else if (e.key === 'ArrowLeft') {
      e.preventDefault()
      setActiveTab(keys[(idx - 1 + keys.length) % keys.length])
    }
  }

  if (companies.length === 0) {
    return (
      <div className="rounded-lg border border-border bg-card p-6 text-sm text-muted-foreground">
        No administered companies available.
      </div>
    )
  }

  return (
    <div className="space-y-5 min-w-0">
      {/* Top toolbar */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="flex items-center gap-3 flex-wrap min-w-0">
          <div className="w-full sm:w-64">
            <Label htmlFor="master-company" className="sr-only">Company</Label>
            <Select value={companyId} onValueChange={setCompanyId}>
              <SelectTrigger id="master-company" data-tour="master-company-select" className="w-full min-h-10 bg-card">
                <SelectValue placeholder="Select company" />
              </SelectTrigger>
              <SelectContent>
                {companies.map((c) => (
                  <SelectItem key={c.id} value={c.id}>
                    {c.code} — {c.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <label className="flex items-center gap-2 text-xs text-muted-foreground cursor-pointer select-none">
            <input
              type="checkbox"
              checked={showInactive}
              onChange={(e) => setShowInactive(e.target.checked)}
              className="rounded border-input"
            />
            Show inactive
          </label>
        </div>

        <Button data-tour="master-add-button" onClick={openCreate} className="min-h-10 w-full sm:w-auto">
          <Plus className="h-4 w-4 mr-1.5" aria-hidden="true" />
          Add {config.singular}
        </Button>
      </div>

      {/* Horizontal tabs */}
      <div
        role="tablist"
        aria-label="Employment masters"
        className="flex items-center gap-1 border-b border-border overflow-x-auto"
      >
        {(['departments', 'designations', 'locations'] as MasterTab[]).map((tabKey, idx) => {
          const isSelected = activeTab === tabKey
          return (
            <button
              key={tabKey}
              type="button"
              role="tab"
              data-tour={`master-tab-${tabKey}`}
              aria-selected={isSelected}
              onClick={() => setActiveTab(tabKey)}
              onKeyDown={(e) => handleTabKeyDown(e, idx)}
              className={`px-2 sm:px-4 py-2.5 text-xs sm:text-sm font-medium whitespace-nowrap border-b-2 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${
                isSelected
                  ? 'border-primary text-foreground'
                  : 'border-transparent text-muted-foreground hover:text-foreground'
              }`}
            >
              {TAB_CONFIG[tabKey].label}
            </button>
          )
        })}
      </div>

      {/* Search */}
      <div className="relative max-w-sm">
        <Search className="h-4 w-4 text-muted-foreground absolute left-3 top-1/2 -translate-y-1/2" aria-hidden="true" />
        <Input
          placeholder={`Search ${config.label.toLowerCase()}...`}
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          className="pl-9 bg-card"
        />
      </div>

      {error && (
        <div role="alert" className="flex items-center gap-2 rounded-md border border-destructive/30 bg-destructive/5 px-3 py-2 text-sm text-destructive">
          <AlertCircle className="h-4 w-4 shrink-0" aria-hidden="true" />
          <span>{error}</span>
        </div>
      )}

      {/* List */}
      <div role="tabpanel" data-tour="master-table" className="relative border border-border rounded-lg bg-card overflow-x-auto">
        {loading ? (
          <div className="flex items-center justify-center gap-2 py-12 text-sm text-muted-foreground">
            <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
            Loading {config.label.toLowerCase()}...
          </div>
        ) : filtered.length === 0 ? (
          <div className="py-12 px-4 text-center text-sm text-muted-foreground">
            No {config.label.toLowerCase()} configured for this company yet.
          </div>
        ) : (
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-border text-left text-xs font-medium text-muted-foreground">
                <th className="px-4 py-3">Name</th>
                <th className="px-4 py-3">Code</th>
                <th className="px-4 py-3">
                  {activeTab === 'locations' ? 'City / State' : 'Description'}
                </th>
                <th className="px-4 py-3">Status</th>
                <th className="px-4 py-3 text-right">Assigned</th>
                <th className="px-4 py-3 text-right">
                  <span className="sr-only">Actions</span>
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {filtered.map((row) => (
                <tr key={row.id} className={row.isActive ? '' : 'opacity-65'}>
                  <td className="px-4 py-3 font-medium text-foreground">{row.name}</td>
                  <td className="px-4 py-3 font-mono text-xs text-muted-foreground">
                    {row.code || '—'}
                  </td>
                  <td className="px-4 py-3 text-muted-foreground max-w-xs truncate">
                    {activeTab === 'locations'
                      ? [row.city, row.state, row.country].filter(Boolean).join(', ')
                      : row.description || '—'}
                  </td>
                  <td className="px-4 py-3">
                    <Badge variant={row.isActive ? 'secondary' : 'outline'}>
                      {row.isActive ? 'Active' : 'Inactive'}
                    </Badge>
                  </td>
                  <td className="px-4 py-3 text-right font-mono tabular-nums text-muted-foreground">
                    {row._count?.assignments ?? 0}
                  </td>
                  <td className="px-4 py-3 text-right">
                    <div className="inline-flex items-center gap-1">
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        onClick={() => openEdit(row)}
                        aria-label={`Edit ${row.name}`}
                      >
                        <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
                      </Button>
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        disabled={togglingId === row.id}
                        onClick={() => handleToggleActive(row)}
                        aria-label={row.isActive ? `Deactivate ${row.name}` : `Activate ${row.name}`}
                      >
                        {togglingId === row.id ? (
                          <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                        ) : (
                          <Power className="h-3.5 w-3.5" aria-hidden="true" />
                        )}
                      </Button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>

      {/* Create / Edit Dialog */}
      <Dialog open={dialogOpen} onOpenChange={requestClose}>
        <DialogContent data-tour="master-dialog" className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>
              {editing ? `Edit ${config.singular}` : `Add ${config.singular}`}
            </DialogTitle>
            <DialogDescription>
              Company-specific configuration. Historical employee references are preserved on deactivation.
            </DialogDescription>
          </DialogHeader>

          <form onSubmit={handleSave} className="space-y-4">
            {formError && (
              <div role="alert" className="rounded-md border border-destructive/30 bg-destructive/5 px-3 py-2 text-xs text-destructive">
                {formError}
              </div>
            )}

            <div className="space-y-1.5">
              <Label htmlFor="master-name">Name *</Label>
              <Input
                id="master-name"
                value={name}
                onChange={(e) => {
                  setName(e.target.value)
                  setDirty(true)
                }}
                required
                placeholder={
                  activeTab === 'departments'
                    ? 'e.g., Operations'
                    : activeTab === 'designations'
                      ? 'e.g., Senior Executive'
                      : 'e.g., Pune Head Office'
                }
              />
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="master-code">Code (optional)</Label>
              <Input
                id="master-code"
                value={code}
                onChange={(e) => {
                  setCode(e.target.value)
                  setDirty(true)
                }}
                placeholder="e.g., OPS"
              />
            </div>

            {activeTab === 'locations' ? (
              <>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div className="space-y-1.5">
                    <Label htmlFor="loc-city">City *</Label>
                    <Input
                      id="loc-city"
                      value={city}
                      onChange={(e) => {
                        setCity(e.target.value)
                        setDirty(true)
                      }}
                      required
                      placeholder="Pune"
                    />
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="loc-state">State *</Label>
                    <Input
                      id="loc-state"
                      value={stateVal}
                      onChange={(e) => {
                        setStateVal(e.target.value)
                        setDirty(true)
                      }}
                      required
                      placeholder="Maharashtra"
                    />
                  </div>
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="loc-country">Country *</Label>
                  <Input
                    id="loc-country"
                    value={country}
                    onChange={(e) => {
                      setCountry(e.target.value)
                      setDirty(true)
                    }}
                    required
                  />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="loc-address">Address (optional)</Label>
                  <Textarea
                    id="loc-address"
                    value={address}
                    onChange={(e) => {
                      setAddress(e.target.value)
                      setDirty(true)
                    }}
                    rows={2}
                  />
                </div>
              </>
            ) : (
              <div className="space-y-1.5">
                <Label htmlFor="master-desc">Description (optional)</Label>
                <Textarea
                  id="master-desc"
                  value={description}
                  onChange={(e) => {
                    setDescription(e.target.value)
                    setDirty(true)
                  }}
                  rows={2}
                />
              </div>
            )}

            <DialogFooter>
              <Button
                type="button"
                variant="outline"
                onClick={() => requestClose(false)}
                disabled={saving}
              >
                Cancel
              </Button>
              <Button type="submit" disabled={saving}>
                {saving && <Loader2 className="h-4 w-4 mr-1.5 animate-spin" aria-hidden="true" />}
                {editing ? 'Save Changes' : `Create ${config.singular}`}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  )
}
