'use client'

import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { Button } from '@/components/ui/button'
import { toast } from '@/hooks/use-toast'
import { Building2, Loader2 } from 'lucide-react'

export function ToggleCompanyButton({ id, isActive }: { id: string; isActive: boolean }) {
  const router = useRouter()
  const [loading, setLoading] = useState(false)
  async function toggle() {
    setLoading(true)
    const res = await fetch(`/api/companies?id=${id}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ isActive: !isActive }) })
    setLoading(false)
    if (!res.ok) {
      const json = await res.json().catch(() => ({}))
      return toast({ title: 'Error', description: json.error || 'Failed to update company status', variant: 'destructive' })
    }
    toast({ title: isActive ? 'Company disabled' : 'Company enabled' })
    router.refresh()
  }
  return (
    <Button type="button" size="sm" variant={isActive ? 'outline' : 'default'} className="min-h-11 text-xs" disabled={loading} onClick={toggle}>
      {loading ? <Loader2 className="h-3.5 w-3.5 animate-spin mr-1.5" /> : <Building2 className="h-3.5 w-3.5 mr-1.5" />}
      {isActive ? 'Disable' : 'Enable'}
    </Button>
  )
}
