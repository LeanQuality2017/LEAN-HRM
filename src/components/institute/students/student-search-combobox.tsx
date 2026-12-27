'use client'

import { useEffect, useId, useRef, useState } from 'react'
import { Check, ChevronsUpDown, Loader2, Search, X } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'

export interface StudentLookupOption {
  id: string
  code: string
  name: string
  status?: string
  hasResume?: boolean
}

export function StudentSearchCombobox({
  value,
  selectedLabel,
  onSelect,
  includeResumeStatus = false,
  placeholder = 'Select student...',
  emptyLabel = 'Clear selection',
  allowClear = false,
  id,
  name,
  ariaInvalid,
}: {
  value: string | null | undefined
  selectedLabel?: string | null
  onSelect: (student: StudentLookupOption | null) => void
  includeResumeStatus?: boolean
  placeholder?: string
  emptyLabel?: string
  allowClear?: boolean
  id?: string
  name?: string
  ariaInvalid?: boolean
}) {
  const autoId = useId()
  const controlId = id ?? autoId
  const [open, setOpen] = useState(false)
  const [search, setSearch] = useState('')
  const [options, setOptions] = useState<StudentLookupOption[]>([])
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [resolvedLabel, setResolvedLabel] = useState<string | null>(selectedLabel ?? null)
  const containerRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (selectedLabel !== undefined) {
      setResolvedLabel(selectedLabel)
    }
  }, [selectedLabel])

  useEffect(() => {
    if (!value) {
      setResolvedLabel(null)
    }
  }, [value])

  useEffect(() => {
    if (!open) return
    function handleOutside(e: MouseEvent) {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false)
      }
    }
    document.addEventListener('mousedown', handleOutside)
    return () => document.removeEventListener('mousedown', handleOutside)
  }, [open])

  useEffect(() => {
    if (!open) return
    const controller = new AbortController()
    const timer = window.setTimeout(async () => {
      setLoading(true)
      setError(null)
      try {
        const sp = new URLSearchParams({ view: 'active', take: '30' })
        if (search.trim()) sp.set('q', search.trim())
        if (includeResumeStatus) sp.set('includeResumeStatus', '1')

        const res = await fetch(`/api/students/lookup?${sp.toString()}`, {
          signal: controller.signal,
          cache: 'no-store',
        })
        const json = await res.json().catch(() => ({}))
        if (!res.ok) {
          throw new Error(json.error || 'Failed to load students')
        }
        setOptions(Array.isArray(json.data) ? json.data : [])
      } catch (err) {
        if ((err as { name?: string })?.name === 'AbortError') return
        setError(err instanceof Error ? err.message : 'Failed to load students')
      } finally {
        if (!controller.signal.aborted) {
          setLoading(false)
        }
      }
    }, search.trim() ? 200 : 0)

    return () => {
      window.clearTimeout(timer)
      controller.abort()
    }
  }, [open, search, includeResumeStatus])

  const displayValue = value ? (resolvedLabel || 'Selected student') : placeholder

  return (
    <div ref={containerRef} className="relative">
      <div className="flex items-center gap-1">
        <Button
          id={controlId}
          name={name}
          type="button"
          variant="outline"
          role="combobox"
          aria-expanded={open}
          aria-haspopup="listbox"
          aria-invalid={ariaInvalid}
          onClick={() => setOpen((prev) => !prev)}
          className="min-h-11 w-full justify-between font-normal text-left"
        >
          <span className={value ? 'truncate text-foreground' : 'truncate text-muted-foreground'}>
            {displayValue}
          </span>
          <ChevronsUpDown className="ml-2 h-4 w-4 shrink-0 opacity-50" aria-hidden="true" />
        </Button>
        {allowClear && value && (
          <Button
            type="button"
            variant="ghost"
            size="icon"
            aria-label="Clear student selection"
            onClick={() => {
              setResolvedLabel(null)
              onSelect(null)
              setOpen(false)
            }}
            className="min-h-11 min-w-11 shrink-0"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </Button>
        )}
      </div>

      {open && (
        <div
          role="listbox"
          aria-label="Student options"
          className="absolute z-50 mt-1 w-full min-w-[260px] rounded-lg border border-border bg-card p-2 shadow-md"
        >
          <div className="relative mb-2">
            <Search
              className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground"
              aria-hidden="true"
            />
            <Input
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search student ID, name, mobile..."
              aria-label="Search students"
              autoFocus
              className="h-9 pl-8 text-xs"
            />
          </div>

          <div className="max-h-56 overflow-y-auto space-y-0.5">
            {allowClear && (
              <button
                type="button"
                onClick={() => {
                  setResolvedLabel(null)
                  onSelect(null)
                  setOpen(false)
                }}
                className={`flex w-full items-center justify-between rounded-md px-2.5 py-2 text-left text-xs transition-colors hover:bg-muted ${
                  !value ? 'bg-muted font-medium text-foreground' : 'text-muted-foreground'
                }`}
              >
                <span>{emptyLabel}</span>
                {!value && <Check className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />}
              </button>
            )}

            {loading && (
              <div className="flex items-center gap-2 px-2.5 py-3 text-xs text-muted-foreground">
                <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                <span>Searching students...</span>
              </div>
            )}

            {!loading && error && (
              <div className="px-2.5 py-2 text-xs text-destructive">{error}</div>
            )}

            {!loading && !error && options.length === 0 && (
              <div className="px-2.5 py-3 text-xs text-muted-foreground">
                No matching active students found.
              </div>
            )}

            {!loading &&
              !error &&
              options.map((opt) => {
                const isSelected = value === opt.id
                return (
                  <button
                    key={opt.id}
                    type="button"
                    role="option"
                    aria-selected={isSelected}
                    onClick={() => {
                      setResolvedLabel(`${opt.code} · ${opt.name}`)
                      onSelect(opt)
                      setOpen(false)
                    }}
                    className={`flex w-full items-center justify-between gap-2 rounded-md px-2.5 py-2 text-left text-xs transition-colors hover:bg-muted ${
                      isSelected ? 'bg-muted font-medium text-foreground' : 'text-foreground'
                    }`}
                  >
                    <div className="min-w-0">
                      <div className="truncate font-medium">
                        <span className="font-mono text-muted-foreground">{opt.code}</span> · {opt.name}
                      </div>
                      {opt.status && (
                        <div className="truncate text-[11px] text-muted-foreground">
                          {opt.status.replaceAll('_', ' ')}
                        </div>
                      )}
                    </div>
                    {isSelected && <Check className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />}
                  </button>
                )
              })}
          </div>
        </div>
      )}
    </div>
  )
}
