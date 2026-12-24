'use client'

import { createContext, useCallback, useContext, useEffect, useState } from 'react'
import { Eye, EyeOff, Loader2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import type { OwnerFinancialsPayload } from '@/lib/dashboard/owner-queries'
import { formatInrDecimal, MASKED_CURRENCY_PLACEHOLDER } from '@/lib/dashboard/owner-metrics'

interface OwnerFinancialContextValue {
  revealed: boolean
  loading: boolean
  error: string | null
  data: OwnerFinancialsPayload | null
  reveal: () => Promise<void>
  hide: () => void
  toggle: () => Promise<void>
  formatAmount: (raw: string | null | undefined) => string
}

const OwnerFinancialContext = createContext<OwnerFinancialContextValue | null>(null)

export function OwnerFinancialProvider({
  companyId,
  children,
}: {
  companyId: string | null
  children: React.ReactNode
}) {
  const [revealed, setRevealed] = useState(false)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [data, setData] = useState<OwnerFinancialsPayload | null>(null)

  // Always reset to masked when the active company scope changes
  useEffect(() => {
    setRevealed(false)
    setData(null)
    setError(null)
  }, [companyId])

  const hide = useCallback(() => {
    setRevealed(false)
    setData(null)
    setError(null)
  }, [])

  const reveal = useCallback(async () => {
    if (loading) return
    setLoading(true)
    setError(null)
    try {
      const params = companyId ? `?companyId=${encodeURIComponent(companyId)}` : ''
      const res = await fetch(`/api/dashboard/owner-financials${params}`, {
        method: 'GET',
        cache: 'no-store',
        credentials: 'same-origin',
      })
      if (!res.ok) {
        const body = (await res.json().catch(() => null)) as { error?: string } | null
        throw new Error(body?.error || 'Unable to load financial figures')
      }
      const json = (await res.json()) as { ok: boolean; data: OwnerFinancialsPayload }
      if (!json.ok || !json.data) {
        throw new Error('Unexpected response loading financial figures')
      }
      setData(json.data)
      setRevealed(true)
    } catch (err) {
      setRevealed(false)
      setData(null)
      setError(err instanceof Error ? err.message : 'Unable to load financial figures')
    } finally {
      setLoading(false)
    }
  }, [companyId, loading])

  const toggle = useCallback(async () => {
    if (revealed) {
      hide()
    } else {
      await reveal()
    }
  }, [revealed, hide, reveal])

  const formatAmount = useCallback(
    (raw: string | null | undefined) => {
      if (!revealed || raw === null || raw === undefined) return MASKED_CURRENCY_PLACEHOLDER
      return formatInrDecimal(raw)
    },
    [revealed]
  )

  return (
    <OwnerFinancialContext.Provider
      value={{ revealed, loading, error, data, reveal, hide, toggle, formatAmount }}
    >
      {children}
    </OwnerFinancialContext.Provider>
  )
}

export function useOwnerFinancials(): OwnerFinancialContextValue {
  const ctx = useContext(OwnerFinancialContext)
  if (!ctx) {
    throw new Error('useOwnerFinancials must be used within OwnerFinancialProvider')
  }
  return ctx
}

export function FinancialRevealButton({
  className,
}: {
  className?: string
}) {
  const { revealed, loading, error, toggle } = useOwnerFinancials()

  return (
    <div className={className}>
      <Button
        type="button"
        variant={revealed ? 'default' : 'outline'}
        size="sm"
        onClick={() => void toggle()}
        disabled={loading}
        aria-pressed={revealed}
        aria-label={revealed ? 'Hide financial amounts' : 'Reveal financial amounts'}
        data-testid="owner-financial-reveal-btn"
        className="min-h-10 gap-2 text-xs font-medium active:scale-[0.97] transition-transform duration-150"
      >
        {loading ? (
          <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
        ) : revealed ? (
          <EyeOff className="h-3.5 w-3.5" aria-hidden="true" />
        ) : (
          <Eye className="h-3.5 w-3.5" aria-hidden="true" />
        )}
        <span>{loading ? 'Loading...' : revealed ? 'Hide amounts' : 'Reveal amounts'}</span>
      </Button>
      {error && (
        <p role="alert" className="mt-1 text-xs text-destructive">
          {error}
        </p>
      )}
    </div>
  )
}

export function MaskedMoneyValue({
  value,
  emptyLabel = 'No run',
  hasValue = true,
}: {
  value: string | null | undefined
  emptyLabel?: string
  hasValue?: boolean
}) {
  const { revealed, formatAmount } = useOwnerFinancials()

  if (!revealed) {
    return (
      <span
        className="font-mono tracking-widest text-muted-foreground select-none"
        aria-label="Hidden financial amount"
        data-masked="true"
      >
        {MASKED_CURRENCY_PLACEHOLDER}
      </span>
    )
  }

  if (!hasValue) {
    return <span className="text-xs text-muted-foreground">{emptyLabel}</span>
  }

  return (
    <span className="font-mono tabular-nums text-foreground" data-masked="false">
      {formatAmount(value)}
    </span>
  )
}
