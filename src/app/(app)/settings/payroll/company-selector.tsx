'use client'

import { useTransition } from 'react'
import { useRouter, usePathname, useSearchParams } from 'next/navigation'
import { Building2, Loader2 } from 'lucide-react'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'

export interface PayrollCompanyOption {
  id: string
  code: string
  name: string
  isActive: boolean
}

export function CompanySelector({
  companies,
  selectedCode,
}: {
  companies: PayrollCompanyOption[]
  selectedCode: string
}) {
  const router = useRouter()
  const pathname = usePathname()
  const searchParams = useSearchParams()
  const [isPending, startTransition] = useTransition()

  if (companies.length === 0) {
    return null
  }

  const selected = companies.find((c) => c.code === selectedCode) ?? companies[0]

  if (companies.length === 1) {
    return (
      <div
        className="flex min-h-11 items-center gap-2 rounded-lg border border-border bg-card px-3.5 text-sm text-foreground"
        aria-label={`Selected company: ${selected.code} ${selected.name}`}
      >
        <Building2 className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden="true" />
        <span className="font-mono font-medium">{selected.code}</span>
        <span className="truncate text-muted-foreground">{selected.name}</span>
      </div>
    )
  }

  function handleChange(nextCode: string) {
    if (nextCode === selected.code) return
    const params = new URLSearchParams(searchParams?.toString() ?? '')
    params.set('company', nextCode)
    const nextUrl = `${pathname}?${params.toString()}`
    startTransition(() => {
      router.replace(nextUrl, { scroll: false })
    })
  }

  return (
    <div className="flex w-full items-center gap-2 sm:w-auto">
      <label htmlFor="payroll-company-selector" className="sr-only">
        Select company
      </label>
      <Select value={selected.code} onValueChange={handleChange} disabled={isPending}>
        <SelectTrigger
          id="payroll-company-selector"
          className="min-h-11 w-full bg-card sm:w-[330px]"
          aria-busy={isPending}
        >
          <div className="flex min-w-0 flex-1 items-center gap-2 overflow-hidden pr-2">
            {isPending ? (
              <Loader2 className="h-4 w-4 shrink-0 animate-spin text-muted-foreground motion-reduce:animate-none" aria-hidden="true" />
            ) : (
              <Building2 className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden="true" />
            )}
            <SelectValue placeholder="Select company">
              <span className="flex min-w-0 items-center gap-2">
                <span className="font-mono font-medium">{selected.code}</span>
                <span className="truncate text-muted-foreground">{selected.name}</span>
              </span>
            </SelectValue>
          </div>
        </SelectTrigger>
        <SelectContent align="end">
          {companies.map((company) => (
            <SelectItem key={company.id} value={company.code} className="min-h-11">
              <span className="flex min-w-0 items-center gap-2">
                <span className="font-mono font-medium">{company.code}</span>
                <span className="truncate">{company.name}</span>
                {!company.isActive && (
                  <span className="text-xs text-muted-foreground">(Inactive)</span>
                )}
              </span>
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  )
}
