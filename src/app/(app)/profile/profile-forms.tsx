'use client'

import { useState, type FormEvent } from 'react'
import { useRouter } from 'next/navigation'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { toast } from '@/hooks/use-toast'
import { Loader2, Save } from 'lucide-react'

export function ProfileForms({ name, phone, email }: { name: string; phone: string; email: string }) {
  const router = useRouter()
  const [loading, setLoading] = useState(false)
  const [infoError, setInfoError] = useState<string | null>(null)
  const [info, setInfo] = useState({ name, phone })

  async function saveInfo(e: FormEvent) {
    e.preventDefault()
    setInfoError(null)
    setLoading(true)
    const res = await fetch('/api/profile', { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(info) })
    const json = await res.json()
    setLoading(false)
    if (!res.ok) {
      const msg = json.error || 'Failed to update profile'
      setInfoError(msg)
      return toast({ title: 'Error', description: msg, variant: 'destructive' })
    }
    toast({ title: 'Profile updated' })
    router.refresh()
  }

  return (
    <div className="grid gap-4 md:grid-cols-2">
      <Card>
        <CardHeader className="pb-2"><CardTitle className="text-sm">Personal Info</CardTitle></CardHeader>
        <CardContent>
          <form className="space-y-3" onSubmit={saveInfo}>
            {infoError && (
              <p role="alert" aria-live="polite" className="text-xs text-destructive border border-destructive/30 bg-destructive/5 rounded-md px-3 py-2">
                {infoError}
              </p>
            )}
            <div className="space-y-1.5">
              <Label htmlFor="profile-email">Email (login)</Label>
              <Input id="profile-email" name="email" className="min-h-11" value={email} disabled />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="profile-name">Full Name</Label>
              <Input id="profile-name" name="name" className="min-h-11" value={info.name} onChange={(e) => setInfo({ ...info, name: e.target.value })} aria-invalid={Boolean(infoError)} />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="profile-phone">Phone</Label>
              <Input id="profile-phone" name="phone" className="min-h-11" value={info.phone} onChange={(e) => setInfo({ ...info, phone: e.target.value })} placeholder="+91 ..." />
            </div>
            <Button type="submit" disabled={loading} className="bg-teal-700 hover:bg-teal-800 text-white min-h-11">
              {loading ? <Loader2 className="h-4 w-4 animate-spin mr-2" /> : <Save className="h-4 w-4 mr-2" />} Save
            </Button>
          </form>
        </CardContent>
      </Card>
      <Card>
        <CardHeader className="pb-2"><CardTitle className="text-sm">Password</CardTitle></CardHeader>
        <CardContent>
          <p className="text-sm text-muted-foreground">
            Password changes are managed by the Super Admin. Contact the Super Admin if you need your
            password set or reset.
          </p>
        </CardContent>
      </Card>
    </div>
  )
}
