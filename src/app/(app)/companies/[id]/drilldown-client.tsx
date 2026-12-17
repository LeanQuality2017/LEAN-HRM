'use client'

import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { useForm } from 'react-hook-form'
import { zodResolver } from '@hookform/resolvers/zod'
import { z } from 'zod'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from '@/components/ui/dialog'
import { toast } from '@/hooks/use-toast'
import { UserCheck, Edit2, Trash2, Loader2 } from 'lucide-react'

const assignCompanyEmployeeSchema = z.object({
  employeeId: z.string().trim().min(1, 'Please select an employee.'),
  designation: z.string().trim().max(120, 'Designation cannot exceed 120 characters'),
  isPrimary: z.boolean(),
})

const editAssignmentSchema = z.object({
  designation: z.string().trim().min(1, 'Designation is required.').max(120, 'Designation cannot exceed 120 characters'),
  isPrimary: z.boolean(),
})

type AssignCompanyEmployeeValues = z.infer<typeof assignCompanyEmployeeSchema>
type EditAssignmentValues = z.infer<typeof editAssignmentSchema>

interface EmployeeOption {
  id: string
  employeeCode: string
  designation: string
  user: {
    name: string
    email: string
  }
}

interface AssignedEmployee {
  assignmentId: string
  employeeId: string
  employeeCode: string
  name: string
  email: string
  designation: string
  isPrimary: boolean
  status: string
}

export function CompanyActionButtons({
  companyId,
  availableEmployees,
}: {
  companyId: string
  companyCode?: string
  isSuperAdmin?: boolean
  availableEmployees: EmployeeOption[]
}) {
  const router = useRouter()
  const [assignOpen, setAssignOpen] = useState(false)
  const { register, handleSubmit, reset, getValues, setValue, setError, clearErrors, formState: { errors, isSubmitting } } = useForm<AssignCompanyEmployeeValues>({
    resolver: zodResolver(assignCompanyEmployeeSchema),
    defaultValues: { employeeId: '', designation: '', isPrimary: false },
  })

  async function onAssignSubmit(values: AssignCompanyEmployeeValues) {
    try {
      const res = await fetch('/api/assignments', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          employeeId: values.employeeId,
          companyId,
          designation: values.designation || undefined,
          isPrimary: values.isPrimary,
        }),
      })

      const data = await res.json()
      if (!res.ok) {
        const msg = data.error || 'Failed to assign employee'
        const matched = /^(employeeId|designation|isPrimary):\s*(.+)$/i.exec(msg)
        if (matched) setError(matched[1] as keyof AssignCompanyEmployeeValues, { message: matched[2] })
        toast({ title: 'Error', description: msg, variant: 'destructive' })
        return
      }

      toast({ title: 'Success', description: 'Employee assigned successfully.' })
      setAssignOpen(false)
      reset({ employeeId: '', designation: '', isPrimary: false })
      router.refresh()
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Error assigning employee'
      toast({ title: 'Error', description: msg, variant: 'destructive' })
    }
  }

  return (
    <div className="flex items-center gap-2">
      <Button
        size="sm"
        variant="outline"
        onClick={() => setAssignOpen(true)}
        className="text-xs min-h-11"
      >
        <UserCheck className="h-3.5 w-3.5 mr-1" />
        Assign Employee
      </Button>

      {/* Assign Employee Modal */}
      <Dialog open={assignOpen} onOpenChange={(next) => { setAssignOpen(next); clearErrors(); if (!next) reset({ employeeId: '', designation: '', isPrimary: false }) }}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Assign Employee to Company</DialogTitle>
            <DialogDescription>
              Select an employee from the group to grant company assignment.
            </DialogDescription>
          </DialogHeader>

          <form onSubmit={handleSubmit(onAssignSubmit, (errs) => toast({ title: 'Validation error', description: Object.values(errs)[0]?.message || 'Please check the form.', variant: 'destructive' }))} className="space-y-4">
            <div className="space-y-1.5">
              <Label htmlFor="employee">Select Employee</Label>
              <select
                id="employee"
                className="w-full h-9 rounded-md border border-input bg-background px-3 py-1 text-sm shadow-sm"
                aria-invalid={Boolean(errors.employeeId)}
                {...register('employeeId', {
                  onChange: (e: React.ChangeEvent<HTMLSelectElement>) => {
                    const match = availableEmployees.find((emp) => emp.id === e.target.value)
                    if (match && !getValues('designation')) {
                      setValue('designation', match.designation)
                    }
                  },
                })}
              >
                <option value="">-- Choose employee --</option>
                {availableEmployees.map((emp) => (
                  <option key={emp.id} value={emp.id}>
                    {emp.employeeCode} - {emp.user.name} ({emp.designation})
                  </option>
                ))}
              </select>
              {errors.employeeId && <p className="text-xs text-destructive">{errors.employeeId.message}</p>}
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="designation">Company Designation</Label>
              <Input
                id="designation"
                placeholder="e.g. Senior Developer"
                aria-invalid={Boolean(errors.designation)}
                {...register('designation')}
              />
              {errors.designation && <p className="text-xs text-destructive">{errors.designation.message}</p>}
            </div>

            <div className="flex items-center space-x-2 pt-1">
              <input
                type="checkbox"
                id="isPrimary"
                className="h-4 w-4 rounded border-gray-300 text-foreground focus-visible:ring-ring"
                {...register('isPrimary')}
              />
              <Label htmlFor="isPrimary" className="text-xs font-normal cursor-pointer">
                Set as Primary Company for this employee
              </Label>
            </div>

            <DialogFooter className="pt-2">
              <Button type="button" variant="ghost" onClick={() => setAssignOpen(false)} disabled={isSubmitting}>
                Cancel
              </Button>
              <Button type="submit" disabled={isSubmitting}>
                {isSubmitting ? <Loader2 className="h-4 w-4 animate-spin mr-2" /> : null}
                Save Assignment
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  )
}

export function AssignmentRowActions({
  assignment,
}: {
  assignment: AssignedEmployee
  companyId: string
}) {
  const router = useRouter()
  const [editOpen, setEditOpen] = useState(false)
  const [unassigning, setUnassigning] = useState(false)
  const { register, handleSubmit, reset, setError, clearErrors, formState: { errors, isSubmitting } } = useForm<EditAssignmentValues>({
    resolver: zodResolver(editAssignmentSchema),
    defaultValues: { designation: assignment.designation, isPrimary: assignment.isPrimary },
  })

  async function onEditSubmit(values: EditAssignmentValues) {
    try {
      const res = await fetch('/api/assignments', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          id: assignment.assignmentId,
          designation: values.designation,
          isPrimary: values.isPrimary,
        }),
      })

      const data = await res.json()
      if (!res.ok) {
        const msg = data.error || 'Failed to update assignment'
        const matched = /^(designation|isPrimary):\s*(.+)$/i.exec(msg)
        if (matched) setError(matched[1] as keyof EditAssignmentValues, { message: matched[2] })
        toast({ title: 'Error', description: msg, variant: 'destructive' })
        return
      }

      toast({ title: 'Success', description: 'Assignment updated.' })
      setEditOpen(false)
      router.refresh()
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Error updating'
      toast({ title: 'Error', description: msg, variant: 'destructive' })
    }
  }

  async function handleUnassign() {
    if (!confirm(`Are you sure you want to unassign ${assignment.name} from this company?`)) {
      return
    }

    setUnassigning(true)
    try {
      const res = await fetch(`/api/assignments?id=${assignment.assignmentId}`, {
        method: 'DELETE',
      })
      const data = await res.json()
      if (!res.ok) throw new Error(data.error || 'Failed to unassign employee')

      toast({ title: 'Success', description: 'Employee unassigned.' })
      router.refresh()
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Error unassigning'
      toast({ title: 'Error', description: msg, variant: 'destructive' })
    } finally {
      setUnassigning(false)
    }
  }

  return (
    <div className="flex items-center gap-1 justify-end">
      <Button
        variant="ghost"
        size="icon"
        className="h-7 w-7 text-muted-foreground hover:text-foreground"
        onClick={() => {
          reset({ designation: assignment.designation, isPrimary: assignment.isPrimary })
          clearErrors()
          setEditOpen(true)
        }}
        title="Edit Assignment"
      >
        <Edit2 className="h-3.5 w-3.5" />
      </Button>

      <Button
        variant="ghost"
        size="icon"
        className="h-7 w-7 text-muted-foreground hover:text-red-600"
        onClick={handleUnassign}
        disabled={unassigning}
        title="Unassign Employee"
      >
        <Trash2 className="h-3.5 w-3.5" />
      </Button>

      <Dialog open={editOpen} onOpenChange={(next) => { setEditOpen(next); clearErrors() }}>
        <DialogContent className="sm:max-w-sm">
          <DialogHeader>
            <DialogTitle>Edit Assignment</DialogTitle>
            <DialogDescription>
              Update company designation and primary company status for {assignment.name}.
            </DialogDescription>
          </DialogHeader>

          <form onSubmit={handleSubmit(onEditSubmit, (errs) => toast({ title: 'Validation error', description: Object.values(errs)[0]?.message || 'Please check the form.', variant: 'destructive' }))} className="space-y-4">
            <div className="space-y-1.5">
              <Label htmlFor="edit-desig">Designation</Label>
              <Input
                id="edit-desig"
                aria-invalid={Boolean(errors.designation)}
                {...register('designation')}
              />
              {errors.designation && <p className="text-xs text-destructive">{errors.designation.message}</p>}
            </div>

            <div className="flex items-center space-x-2 pt-1">
              <input
                type="checkbox"
                id="edit-isPrimary"
                className="h-4 w-4 rounded border-gray-300 text-foreground focus-visible:ring-ring"
                {...register('isPrimary')}
              />
              <Label htmlFor="edit-isPrimary" className="text-xs font-normal cursor-pointer">
                Set as Primary Company
              </Label>
            </div>

            <DialogFooter className="pt-2">
              <Button type="button" variant="ghost" onClick={() => setEditOpen(false)} disabled={isSubmitting}>
                Cancel
              </Button>
              <Button type="submit" disabled={isSubmitting}>
                {isSubmitting ? <Loader2 className="h-4 w-4 animate-spin mr-2" /> : null}
                Save
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  )
}
