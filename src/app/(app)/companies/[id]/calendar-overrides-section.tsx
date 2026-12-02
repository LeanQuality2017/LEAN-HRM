'use client'

import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Badge } from '@/components/ui/badge'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { toast } from '@/hooks/use-toast'
import { Trash2, Plus, Calendar, Loader2 } from 'lucide-react'

export interface CalendarOverrideItem {
  id: string
  companyId: string
  date: string | Date
  type: string
  description?: string | null
  createdAt?: string | Date
}

export function CalendarOverridesSection({
  companyId,
  initialOverrides,
  isSuperAdmin,
}: {
  companyId: string
  initialOverrides: CalendarOverrideItem[]
  isSuperAdmin: boolean
}) {
  const router = useRouter()
  const [overrides, setOverrides] = useState<CalendarOverrideItem[]>(initialOverrides)
  const [date, setDate] = useState('')
  const [type, setType] = useState<'HOLIDAY' | 'WEEK_OFF' | 'WORKING_DAY'>('HOLIDAY')
  const [description, setDescription] = useState('')
  const [loading, setLoading] = useState(false)
  const [deletingId, setDeletingId] = useState<string | null>(null)

  async function handleAdd(e: React.FormEvent) {
    e.preventDefault()
    if (!date) {
      toast({ title: 'Date required', description: 'Please select a date for the override.', variant: 'destructive' })
      return
    }

    setLoading(true)
    try {
      const res = await fetch('/api/calendar/overrides', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          companyId,
          date,
          type,
          description: description.trim() ? description.trim() : undefined,
        }),
      })
      const json = await res.json()
      if (!res.ok) {
        toast({ title: 'Failed to add override', description: json.error, variant: 'destructive' })
      } else {
        toast({ title: 'Override added', description: `Successfully added ${type} override for ${date}.` })
        setDate('')
        setDescription('')
        if (json.data) {
          setOverrides((prev) => [...prev.filter((o) => o.id !== json.data.id), json.data])
        }
        router.refresh()
      }
    } catch {
      toast({ title: 'Error', description: 'Network error adding override', variant: 'destructive' })
    } finally {
      setLoading(false)
    }
  }

  async function handleDelete(id: string) {
    setDeletingId(id)
    try {
      const res = await fetch(`/api/calendar/overrides?id=${id}`, {
        method: 'DELETE',
      })
      const json = await res.json()
      if (!res.ok) {
        toast({ title: 'Failed to delete override', description: json.error, variant: 'destructive' })
      } else {
        toast({ title: 'Override deleted' })
        setOverrides((prev) => prev.filter((o) => o.id !== id))
        router.refresh()
      }
    } catch {
      toast({ title: 'Error', description: 'Network error deleting override', variant: 'destructive' })
    } finally {
      setDeletingId(null)
    }
  }

  function typeBadge(t: string) {
    switch (t) {
      case 'HOLIDAY':
        return <Badge className="bg-amber-100 text-amber-800 border-0 text-[10px]">HOLIDAY</Badge>
      case 'WEEK_OFF':
        return <Badge className="bg-blue-100 text-blue-800 border-0 text-[10px]">WEEK OFF</Badge>
      case 'WORKING_DAY':
        return <Badge className="bg-emerald-100 text-emerald-800 border-0 text-[10px]">WORKING DAY</Badge>
      default:
        return <Badge variant="outline" className="text-[10px]">{t}</Badge>
    }
  }

  return (
    <div className="space-y-4">
      {isSuperAdmin && (
        <Card>
          <CardHeader className="py-3 px-4 border-b">
            <CardTitle className="text-sm font-semibold flex items-center gap-2">
              <Plus className="h-4 w-4 text-teal-700" />
              Add Calendar Override
            </CardTitle>
          </CardHeader>
          <CardContent className="p-4">
            <form onSubmit={handleAdd} className="grid grid-cols-1 md:grid-cols-4 gap-3 items-end">
              <div className="space-y-1.5">
                <Label htmlFor="override-date" className="text-xs">Date</Label>
                <Input
                  id="override-date"
                  type="date"
                  value={date}
                  onChange={(e) => setDate(e.target.value)}
                  className="h-8 text-xs"
                  required
                />
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="override-type" className="text-xs">Override Type</Label>
                <select
                  id="override-type"
                  value={type}
                  onChange={(e) => setType(e.target.value as 'HOLIDAY' | 'WEEK_OFF' | 'WORKING_DAY')}
                  className="h-8 w-full rounded-md border border-input bg-background px-2 text-xs"
                >
                  <option value="HOLIDAY">Holiday (Paid Non-Working)</option>
                  <option value="WEEK_OFF">Week Off</option>
                  <option value="WORKING_DAY">Working Day (Compensatory)</option>
                </select>
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="override-desc" className="text-xs">Reason / Description</Label>
                <Input
                  id="override-desc"
                  placeholder="e.g. Cyclone alert, Special Holiday"
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  className="h-8 text-xs"
                />
              </div>

              <div>
                <Button
                  type="submit"
                  size="sm"
                  disabled={loading}
                  className="h-8 w-full bg-teal-700 hover:bg-teal-800 text-xs"
                >
                  {loading ? <Loader2 className="h-3.5 w-3.5 animate-spin mr-1" /> : <Plus className="h-3.5 w-3.5 mr-1" />}
                  Add Override
                </Button>
              </div>
            </form>
          </CardContent>
        </Card>
      )}

      <Card>
        <CardHeader className="py-3 px-4 border-b">
          <CardTitle className="text-sm font-semibold flex items-center justify-between">
            <div className="flex items-center gap-2">
              <Calendar className="h-4 w-4 text-teal-700" />
              Calendar Overrides
            </div>
            <span className="text-xs font-normal text-muted-foreground">
              {overrides.length} override{overrides.length !== 1 ? 's' : ''} configured
            </span>
          </CardTitle>
        </CardHeader>
        <CardContent className="p-0">
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead>
                <tr className="border-b bg-muted/40 text-muted-foreground text-left">
                  <th className="py-2.5 px-3 font-medium">Company ID</th>
                  <th className="py-2.5 px-3 font-medium">Date</th>
                  <th className="py-2.5 px-3 font-medium">Type</th>
                  <th className="py-2.5 px-3 font-medium">Reason</th>
                  <th className="py-2.5 px-3 font-medium text-right">Actions</th>
                </tr>
              </thead>
              <tbody>
                {overrides.length === 0 ? (
                  <tr>
                    <td colSpan={5} className="py-8 text-center text-muted-foreground">
                      No calendar overrides defined for this company.
                    </td>
                  </tr>
                ) : (
                  overrides.map((o) => {
                    const dateFormatted = typeof o.date === 'string'
                      ? o.date.slice(0, 10)
                      : new Date(o.date).toISOString().slice(0, 10)
                    return (
                      <tr key={o.id} className="border-b last:border-0 hover:bg-muted/20">
                        <td className="py-2 px-3 font-mono text-[11px] text-muted-foreground">
                          {companyId}
                        </td>
                        <td className="py-2 px-3 font-medium whitespace-nowrap">
                          {dateFormatted}
                        </td>
                        <td className="py-2 px-3">
                          {typeBadge(o.type)}
                        </td>
                        <td className="py-2 px-3 text-muted-foreground">
                          {o.description || '—'}
                        </td>
                        <td className="py-2 px-3 text-right">
                          {isSuperAdmin && (
                            <Button
                              variant="ghost"
                              size="sm"
                              disabled={deletingId === o.id}
                              onClick={() => handleDelete(o.id)}
                              className="h-6 px-2 text-red-600 hover:text-red-700 hover:bg-red-50 text-[11px]"
                            >
                              {deletingId === o.id ? (
                                <Loader2 className="h-3 w-3 animate-spin" />
                              ) : (
                                <Trash2 className="h-3 w-3 mr-1" />
                              )}
                              Delete
                            </Button>
                          )}
                        </td>
                      </tr>
                    )
                  })
                )}
              </tbody>
            </table>
          </div>
        </CardContent>
      </Card>
    </div>
  )
}
