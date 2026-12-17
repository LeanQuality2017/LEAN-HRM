'use client'

import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { Controller, useForm } from 'react-hook-form'
import { zodResolver } from '@hookform/resolvers/zod'
import { z } from 'zod'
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

const attendanceEditFormSchema = z.object({
  status: z.enum(ATTENDANCE_STATUSES),
  note: z.string().trim().max(2000, 'Note cannot exceed 2000 characters'),
})

type AttendanceEditFormValues = z.infer<typeof attendanceEditFormSchema>

export function AttendanceEditButton({ id, status, note }: { id: string; status: string; note: string | null }) {
  const router = useRouter()
  const [open, setOpen] = useState(false)
  const initialStatus = ATTENDANCE_STATUSES.includes(status as (typeof ATTENDANCE_STATUSES)[number])
    ? (status as (typeof ATTENDANCE_STATUSES)[number])
    : ATTENDANCE_STATUSES[0]
  const {
    register,
    control,
    handleSubmit,
    reset,
    setError,
    clearErrors,
    formState: { errors, isSubmitting },
  } = useForm<AttendanceEditFormValues>({
    resolver: zodResolver(attendanceEditFormSchema),
    defaultValues: { status: initialStatus, note: note ?? '' },
  })

  async function onSubmit(values: AttendanceEditFormValues) {
    const res = await fetch(`/api/attendance?id=${id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(values),
    })
    const json = await res.json()
    if (!res.ok) {
      const msg = json.error || 'Failed to update attendance'
      const matched = /^(status|note):\s*(.+)$/i.exec(msg)
      if (matched) {
        setError(matched[1] as keyof AttendanceEditFormValues, { message: matched[2] })
      }
      return toast({ title: 'Error', description: msg, variant: 'destructive' })
    }
    toast({ title: 'Attendance updated' })
    setOpen(false)
    reset(values)
    router.refresh()
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        setOpen(next)
        if (!next) {
          clearErrors()
          reset({ status: initialStatus, note: note ?? '' })
        }
      }}
    >
      <DialogTrigger asChild>
        <Button variant="ghost" size="icon" aria-label="Edit attendance"><Pencil className="h-3.5 w-3.5" /></Button>
      </DialogTrigger>
      <DialogContent className="sm:max-w-xs">
        <DialogHeader><DialogTitle>Edit Attendance</DialogTitle></DialogHeader>
        <form onSubmit={handleSubmit(onSubmit)} className="space-y-3">
          <div className="space-y-1.5">
            <Label>Status</Label>
            <Controller
              name="status"
              control={control}
              render={({ field }) => (
                <Select value={field.value} onValueChange={field.onChange}>
                  <SelectTrigger aria-invalid={Boolean(errors.status)}><SelectValue /></SelectTrigger>
                  <SelectContent>
                    {ATTENDANCE_STATUSES.map((s) => <SelectItem key={s} value={s}>{s.replaceAll('_', ' ')}</SelectItem>)}
                  </SelectContent>
                </Select>
              )}
            />
          </div>
          <div className="space-y-1.5">
            <Label>Note</Label>
            <Input
              aria-invalid={Boolean(errors.note)}
              placeholder="Reason for manual change"
              {...register('note')}
            />
            {errors.note && <p className="text-xs text-destructive">{errors.note.message}</p>}
          </div>
          <Button type="submit" disabled={isSubmitting} className="w-full">Save</Button>
        </form>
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
