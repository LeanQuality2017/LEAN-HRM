'use client'

import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogTrigger } from '@/components/ui/dialog'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Pencil } from 'lucide-react'
import { toast } from '@/hooks/use-toast'
import { ATTENDANCE_STATUSES } from '@/lib/constants'
import { DataTable, type DataTableColumn } from '@/components/data-table'
import { StatusBadge } from '@/components/status-badge'

export function AttendanceEditButton({ id, status, note }: { id: string; status: string; note: string | null }) {
  const router = useRouter()
  const [open, setOpen] = useState(false)
  const [loading, setLoading] = useState(false)
  const [form, setForm] = useState({ status, note: note ?? '' })

  async function save() {
    setLoading(true)
    const res = await fetch(`/api/attendance?id=${id}`, {
      method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(form),
    })
    const json = await res.json()
    setLoading(false)
    if (!res.ok) return toast({ title: 'Error', description: json.error, variant: 'destructive' })
    toast({ title: 'Attendance updated' })
    setOpen(false)
    router.refresh()
  }

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button variant="ghost" size="icon" aria-label="Edit attendance"><Pencil className="h-3.5 w-3.5" /></Button>
      </DialogTrigger>
      <DialogContent className="sm:max-w-xs">
        <DialogHeader><DialogTitle>Edit Attendance</DialogTitle></DialogHeader>
        <div className="space-y-3">
          <div className="space-y-1.5">
            <Label>Status</Label>
            <Select value={form.status} onValueChange={(v) => setForm({ ...form, status: v })}>
              <SelectTrigger><SelectValue /></SelectTrigger>
              <SelectContent>
                {ATTENDANCE_STATUSES.map((s) => <SelectItem key={s} value={s}>{s.replaceAll('_', ' ')}</SelectItem>)}
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-1.5">
            <Label>Note</Label>
            <Input value={form.note} onChange={(e) => setForm({ ...form, note: e.target.value })} placeholder="Reason for manual change" />
          </div>
          <Button onClick={save} disabled={loading} className="w-full">Save</Button>
        </div>
      </DialogContent>
    </Dialog>
  )
}

export interface AttendanceRowViewModel {
  id: string
  dateLabel: string
  employeeName: string
  employeeCode: string
  companyCode: string
  checkInLabel: string
  checkOutLabel: string
  displayStatus: string
  status: string
  note: string | null
  source: string
}

export function AttendanceRecordsTable({
  rows,
  isAdmin,
  canEdit,
}: {
  rows: AttendanceRowViewModel[]
  isAdmin: boolean
  canEdit: boolean
}) {
  const columns: DataTableColumn<AttendanceRowViewModel>[] = [
    {
      id: 'date',
      header: 'Date',
      className: 'whitespace-nowrap tabular-nums',
      cell: (row) => row.dateLabel,
    },
    ...(isAdmin
      ? [
          {
            id: 'employee',
            header: 'Employee',
            cell: (row: AttendanceRowViewModel) => (
              <div>
                <div className="font-medium">{row.employeeName}</div>
                <div className="text-xs font-mono text-muted-foreground">{row.employeeCode}</div>
              </div>
            ),
          },
          {
            id: 'company',
            header: 'Co.',
            cell: (row: AttendanceRowViewModel) => (
              <span className="font-mono text-xs">{row.companyCode}</span>
            ),
          },
        ]
      : []),
    {
      id: 'checkIn',
      header: 'In',
      className: 'whitespace-nowrap tabular-nums',
      cell: (row) => row.checkInLabel,
    },
    {
      id: 'checkOut',
      header: 'Out',
      className: 'whitespace-nowrap tabular-nums',
      cell: (row) => row.checkOutLabel,
    },
    {
      id: 'status',
      header: 'Status',
      cell: (row) => <StatusBadge value={row.displayStatus} />,
    },
    {
      id: 'source',
      header: 'Source',
      className: 'text-xs text-muted-foreground',
      cell: (row) => row.source,
    },
    ...(canEdit
      ? [
          {
            id: 'actions',
            header: '',
            cell: (row: AttendanceRowViewModel) => (
              <AttendanceEditButton id={row.id} status={row.status} note={row.note} />
            ),
          },
        ]
      : []),
  ]

  return (
    <DataTable
      data={rows}
      columns={columns}
      getRowKey={(row) => row.id}
      emptyMessage="No attendance records found."
    />
  )
}
