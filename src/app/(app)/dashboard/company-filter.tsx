'use client'

import { useRouter } from 'next/navigation'
import { Building2 } from 'lucide-react'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'

export interface DashboardCompanyOption {
  id: string
  code: string
  name: string
}

export function DashboardCompanyFilter({
  companies,
  selectedCompanyId,
}: {
  companies: DashboardCompanyOption[]
  selectedCompanyId: string | null
}) {
  const router = useRouter()

  if (companies.length <= 1) return null

  const value = selectedCompanyId ?? 'all'

  function handleChange(nextValue: string) {
    if (nextValue === 'all') {
      router.push('/dashboard')
    } else {
      router.push(`/dashboard?companyId=${encodeURIComponent(nextValue)}`)
    }
  }

  return (
    <div className="flex items-center gap-2">
      <label htmlFor="dashboard-company-filter" className="sr-only">
        Filter dashboard by company
      </label>
      <Select value={value} onValueChange={handleChange}>
        <SelectTrigger
          id="dashboard-company-filter"
          aria-label="Filter dashboard by company"
          className="min-h-11 w-full sm:w-64 bg-background border-input shadow-xs font-medium"
        >
          <span className="flex items-center gap-2 truncate">
            <Building2 className="h-4 w-4 text-muted-foreground shrink-0" aria-hidden="true" />
            <SelectValue placeholder="All companies" />
          </span>
        </SelectTrigger>
        <SelectContent>
          <SelectItem value="all">All companies ({companies.length})</SelectItem>
          {companies.map((c) => (
            <SelectItem key={c.id} value={c.id}>
              {c.code} · {c.name}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  )
}
