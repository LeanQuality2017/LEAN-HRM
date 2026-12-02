'use client'

import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { Button } from '@/components/ui/button'
import { toast } from '@/hooks/use-toast'
import { Building2 } from 'lucide-react'

export function ToggleCompanyButton({ id, isActive }: { id: string; isActive: boolean }) {
  const router = useRouter()
  const [loading, setLoading] = useState(false)
  async function toggle() {
    setLoading(true)
    await fetch(`/api/companies?id=${id}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ isActive: !isActive }) })
    setLoading(false)
    toast({ title: isActive ? 'Company disabled' : 'Company enabled' })
    router.refresh()
  }
  return (
    <Button size="sm" variant={isActive ? 'outline' : 'default'} className="h-7 text-xs" disabled={loading} onClick={toggle}>
      <Building2 className="h-3 w-3 mr-1" /> {isActive ? 'Disable' : 'Enable'}
    </Button>
  )
}
