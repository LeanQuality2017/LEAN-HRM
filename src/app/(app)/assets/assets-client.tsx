'use client'

import { useState, useCallback } from 'react'
import { useRouter } from 'next/navigation'
import { Controller, useForm, useWatch } from 'react-hook-form'
import { zodResolver } from '@hookform/resolvers/zod'
import { z } from 'zod'
import { toast } from '@/hooks/use-toast'
import { Plus, History, ArrowRightLeft, Pencil } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { DataTable, type DataTableColumn } from '@/components/data-table'
import { StatusBadge } from '@/components/status-badge'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from '@/components/ui/dialog'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import {
  ASSET_ASSIGNMENT_OUTCOME,
  ASSET_CATEGORIES,
  ASSET_CONDITIONS,
  ASSET_STATUS,
  ASSET_STATUSES,
  fmtDate,
} from '@/lib/constants'

export interface AssetCompanyOption {
  id: string
  code: string
  name: string
}

export interface AssetEmployeeOption {
  id: string
  employeeCode: string
  name: string
  companyIds: string[]
}

export interface AssetRow {
  id: string
  companyId: string
  assetTag: string
  category: string
  make: string | null
  model: string
  serialNumber: string | null
  status: string
  condition: string
  notes: string | null
  company: { id: string; code: string; name: string }
  assignments: Array<{
    id: string
    employeeId: string
    issuedAt: string
    issueCondition: string
    acknowledgementRef: string | null
    employee: {
      id: string
      employeeCode: string
      status: string
      user: { name: string }
    }
  }>
}

interface AssetHistoryDetail extends AssetRow {
  assignments: Array<{
    id: string
    employeeId: string
    outcome: string
    issuedAt: string
    issueCondition: string
    issueNotes: string | null
    acknowledgementRef: string | null
    returnedAt: string | null
    lostAt: string | null
    returnCondition: string | null
    closeNotes: string | null
    employee: {
      id: string
      employeeCode: string
      status: string
      user: { name: string }
    }
    issuedBy: { id: string; name: string }
    closedBy: { id: string; name: string } | null
  }>
}

const registerAssetSchema = z.object({
  companyId: z.string().trim().min(1, 'Company is required.'),
  assetTag: z.string().trim().min(1, 'Asset tag is required.').max(64),
  category: z.string().trim().min(1),
  make: z.string().trim().max(120),
  model: z.string().trim().min(1, 'Model is required.').max(120),
  serialNumber: z.string().trim().max(120),
  condition: z.string().trim().min(1),
  notes: z.string().trim().max(1000),
})

const editAssetSchema = registerAssetSchema.omit({ companyId: true }).extend({
  status: z.string().trim(),
})

const issueAssetSchema = z.object({
  employeeId: z.string().trim().min(1, 'Employee is required.'),
  issueCondition: z.string().trim().min(1),
  acknowledgementRef: z.string().trim().max(255),
  issueNotes: z.string().trim().max(1000),
})

const returnAssetSchema = z.object({
  outcome: z.enum(['RETURNED', 'LOST']),
  returnCondition: z.string().trim().min(1),
  nextAssetStatus: z.enum(['AVAILABLE', 'UNDER_REPAIR']),
  closeNotes: z.string().trim().max(1000),
})

type RegisterAssetValues = z.infer<typeof registerAssetSchema>
type EditAssetValues = z.infer<typeof editAssetSchema>
type IssueAssetValues = z.infer<typeof issueAssetSchema>
type ReturnAssetValues = z.infer<typeof returnAssetSchema>

export function RegisterAssetButton({ companies }: { companies: AssetCompanyOption[] }) {
  const router = useRouter()
  const [open, setOpen] = useState(false)
  const [serverError, setServerError] = useState<string | null>(null)
  const defaultValues: RegisterAssetValues = {
    companyId: companies[0]?.id ?? '',
    assetTag: '',
    category: 'LAPTOP',
    make: '',
    model: '',
    serialNumber: '',
    condition: 'GOOD',
    notes: '',
  }
  const { register, control, handleSubmit, reset, setError, clearErrors, formState: { errors, isSubmitting } } = useForm<RegisterAssetValues>({
    resolver: zodResolver(registerAssetSchema),
    defaultValues,
  })
  const alertMessage = Object.values(errors)[0]?.message || serverError

  async function onSubmit(values: RegisterAssetValues) {
    setServerError(null)
    try {
      const res = await fetch('/api/assets', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(values),
      })
      const json = (await res.json().catch(() => ({}))) as { error?: string }
      if (!res.ok) {
        const msg = json.error || 'Failed to register asset'
        const matched = /^(companyId|assetTag|category|make|model|serialNumber|condition|notes):\s*(.+)$/i.exec(msg)
        if (matched) setError(matched[1] as keyof RegisterAssetValues, { message: matched[2] })
        setServerError(msg)
        toast({ title: 'Error', description: msg, variant: 'destructive' })
        return
      }
      setOpen(false)
      reset(defaultValues)
      router.refresh()
    } catch {
      const msg = 'Failed to register asset'
      setServerError(msg)
      toast({ title: 'Error', description: msg, variant: 'destructive' })
    }
  }

  return (
    <Dialog open={open} onOpenChange={(next) => { setOpen(next); setServerError(null); clearErrors(); if (!next) reset(defaultValues) }}>
      <DialogTrigger asChild>
        <Button size="sm" disabled={companies.length === 0}>
          <Plus className="h-4 w-4 mr-1" /> Register Asset
        </Button>
      </DialogTrigger>
      <DialogContent className="sm:max-w-md max-h-[85vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Register Asset</DialogTitle>
          <DialogDescription>Add a company-owned asset to the register.</DialogDescription>
        </DialogHeader>
        <form onSubmit={handleSubmit(onSubmit)} className="space-y-3 text-sm">
          <div>
            <Label>Company</Label>
            <Controller name="companyId" control={control} render={({ field }) => (
              <Select value={field.value} onValueChange={field.onChange}>
                <SelectTrigger aria-invalid={Boolean(errors.companyId)}><SelectValue /></SelectTrigger>
                <SelectContent>
                  {companies.map((c) => (
                    <SelectItem key={c.id} value={c.id}>{c.code} — {c.name}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            )} />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <Label>Asset Tag</Label>
              <Input aria-invalid={Boolean(errors.assetTag)} {...register('assetTag')} />
            </div>
            <div>
              <Label>Category</Label>
              <Controller name="category" control={control} render={({ field }) => (
                <Select value={field.value} onValueChange={field.onChange}>
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent>
                    {ASSET_CATEGORIES.map((cat) => (
                      <SelectItem key={cat} value={cat}>{cat}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              )} />
            </div>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <Label>Make</Label>
              <Input {...register('make')} />
            </div>
            <div>
              <Label>Model</Label>
              <Input aria-invalid={Boolean(errors.model)} {...register('model')} />
            </div>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <Label>Serial Number</Label>
              <Input {...register('serialNumber')} />
            </div>
            <div>
              <Label>Condition</Label>
              <Controller name="condition" control={control} render={({ field }) => (
                <Select value={field.value} onValueChange={field.onChange}>
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent>
                    {ASSET_CONDITIONS.map((cond) => (
                      <SelectItem key={cond} value={cond}>{cond}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              )} />
            </div>
          </div>
          <div>
            <Label>Notes</Label>
            <Input {...register('notes')} />
          </div>
          {alertMessage && <p role="alert" aria-live="polite" className="text-xs text-destructive">{alertMessage}</p>}
          <div className="flex justify-end gap-2 pt-2">
            <Button type="button" variant="outline" onClick={() => setOpen(false)} disabled={isSubmitting}>Cancel</Button>
            <Button type="submit" disabled={isSubmitting}>{isSubmitting ? 'Saving…' : 'Register'}</Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  )
}

function EditAssetButton({ asset }: { asset: AssetRow }) {
  const router = useRouter()
  const [open, setOpen] = useState(false)
  const [serverError, setServerError] = useState<string | null>(null)
  const initialValues: EditAssetValues = {
    assetTag: asset.assetTag,
    category: asset.category,
    make: asset.make ?? '',
    model: asset.model,
    serialNumber: asset.serialNumber ?? '',
    status: asset.status,
    condition: asset.condition,
    notes: asset.notes ?? '',
  }
  const { register, control, handleSubmit, reset, setError, clearErrors, formState: { errors, isSubmitting } } = useForm<EditAssetValues>({
    resolver: zodResolver(editAssetSchema),
    defaultValues: initialValues,
  })
  const alertMessage = Object.values(errors)[0]?.message || serverError

  const canEditStatus = asset.status !== ASSET_STATUS.ISSUED && asset.status !== ASSET_STATUS.LOST

  async function onSubmit(values: EditAssetValues) {
    setServerError(null)
    try {
      const payload: Record<string, unknown> = {
        assetTag: values.assetTag,
        category: values.category,
        make: values.make,
        model: values.model,
        serialNumber: values.serialNumber,
        condition: values.condition,
        notes: values.notes,
      }
      if (canEditStatus) {
        payload.status = values.status
      }
      const res = await fetch(`/api/assets/${encodeURIComponent(asset.id)}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      })
      const json = (await res.json().catch(() => ({}))) as { error?: string }
      if (!res.ok) {
        const msg = json.error || 'Failed to update asset'
        const matched = /^(assetTag|category|make|model|serialNumber|status|condition|notes):\s*(.+)$/i.exec(msg)
        if (matched) setError(matched[1] as keyof EditAssetValues, { message: matched[2] })
        setServerError(msg)
        toast({ title: 'Error', description: msg, variant: 'destructive' })
        return
      }
      setOpen(false)
      router.refresh()
    } catch {
      const msg = 'Failed to update asset'
      setServerError(msg)
      toast({ title: 'Error', description: msg, variant: 'destructive' })
    }
  }

  return (
    <Dialog open={open} onOpenChange={(next) => { setOpen(next); setServerError(null); clearErrors(); if (next) reset(initialValues) }}>
      <DialogTrigger asChild>
        <Button type="button" variant="ghost" size="icon" aria-label={`Edit ${asset.assetTag}`} title="Edit asset" className="min-h-11 min-w-11">
          <Pencil className="h-3.5 w-3.5" />
        </Button>
      </DialogTrigger>
      <DialogContent className="sm:max-w-md max-h-[85vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Edit Asset</DialogTitle>
          <DialogDescription>{asset.company.code} · {asset.assetTag}</DialogDescription>
        </DialogHeader>
        <form onSubmit={handleSubmit(onSubmit)} className="space-y-3 text-sm">
          <div className="grid grid-cols-2 gap-3">
            <div>
              <Label>Asset Tag</Label>
              <Input aria-invalid={Boolean(errors.assetTag)} {...register('assetTag')} />
            </div>
            <div>
              <Label>Category</Label>
              <Controller name="category" control={control} render={({ field }) => (
                <Select value={field.value} onValueChange={field.onChange}>
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent>
                    {ASSET_CATEGORIES.map((cat) => (
                      <SelectItem key={cat} value={cat}>{cat}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              )} />
            </div>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <Label>Make</Label>
              <Input {...register('make')} />
            </div>
            <div>
              <Label>Model</Label>
              <Input aria-invalid={Boolean(errors.model)} {...register('model')} />
            </div>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <Label>Serial Number</Label>
              <Input {...register('serialNumber')} />
            </div>
            <div>
              <Label>Condition</Label>
              <Controller name="condition" control={control} render={({ field }) => (
                <Select value={field.value} onValueChange={field.onChange}>
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent>
                    {ASSET_CONDITIONS.map((cond) => (
                      <SelectItem key={cond} value={cond}>{cond}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              )} />
            </div>
          </div>
          {canEditStatus && (
            <div>
              <Label>Status</Label>
              <Controller name="status" control={control} render={({ field }) => (
                <Select value={field.value} onValueChange={field.onChange}>
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent>
                    {[ASSET_STATUS.AVAILABLE, ASSET_STATUS.UNDER_REPAIR, ASSET_STATUS.RETIRED].map((st) => (
                      <SelectItem key={st} value={st}>{st}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              )} />
            </div>
          )}
          <div>
            <Label>Notes</Label>
            <Input {...register('notes')} />
          </div>
          {alertMessage && <p role="alert" aria-live="polite" className="text-xs text-destructive">{alertMessage}</p>}
          <div className="flex justify-end gap-2 pt-2">
            <Button type="button" variant="outline" onClick={() => setOpen(false)} disabled={isSubmitting}>Cancel</Button>
            <Button type="submit" disabled={isSubmitting}>{isSubmitting ? 'Saving…' : 'Save'}</Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  )
}

function IssueReturnAssetButton({
  asset,
  employees,
}: {
  asset: AssetRow
  employees: AssetEmployeeOption[]
}) {
  const router = useRouter()
  const [open, setOpen] = useState(false)
  const [serverError, setServerError] = useState<string | null>(null)

  const eligibleEmployees = employees.filter((emp) => emp.companyIds.includes(asset.companyId))
  const issueDefaults: IssueAssetValues = {
    employeeId: eligibleEmployees[0]?.id ?? '',
    issueCondition: asset.condition,
    acknowledgementRef: '',
    issueNotes: '',
  }
  const returnDefaults: ReturnAssetValues = {
    outcome: 'RETURNED',
    returnCondition: asset.condition,
    nextAssetStatus: 'AVAILABLE',
    closeNotes: '',
  }

  const issueForm = useForm<IssueAssetValues>({ resolver: zodResolver(issueAssetSchema), defaultValues: issueDefaults })
  const returnForm = useForm<ReturnAssetValues>({ resolver: zodResolver(returnAssetSchema), defaultValues: returnDefaults })
  const employeeId = useWatch({ control: issueForm.control, name: 'employeeId' })
  const outcome = useWatch({ control: returnForm.control, name: 'outcome' })

  const isAvailable = asset.status === ASSET_STATUS.AVAILABLE
  const isIssued = asset.status === ASSET_STATUS.ISSUED

  if (!isAvailable && !isIssued) return null

  const issueAlert = Object.values(issueForm.formState.errors)[0]?.message || serverError
  const returnAlert = Object.values(returnForm.formState.errors)[0]?.message || serverError

  async function onIssue(values: IssueAssetValues) {
    setServerError(null)
    try {
      const res = await fetch(`/api/assets/${encodeURIComponent(asset.id)}/issue`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(values),
      })
      const json = (await res.json().catch(() => ({}))) as { error?: string }
      if (!res.ok) {
        const msg = json.error || 'Failed to issue asset'
        const matched = /^(employeeId|issueCondition|acknowledgementRef|issueNotes):\s*(.+)$/i.exec(msg)
        if (matched) issueForm.setError(matched[1] as keyof IssueAssetValues, { message: matched[2] })
        setServerError(msg)
        toast({ title: 'Error', description: msg, variant: 'destructive' })
        return
      }
      setOpen(false)
      router.refresh()
    } catch {
      const msg = 'Failed to issue asset'
      setServerError(msg)
      toast({ title: 'Error', description: msg, variant: 'destructive' })
    }
  }

  async function onReturn(values: ReturnAssetValues) {
    setServerError(null)
    try {
      const payload =
        values.outcome === ASSET_ASSIGNMENT_OUTCOME.LOST
          ? { outcome: ASSET_ASSIGNMENT_OUTCOME.LOST, closeNotes: values.closeNotes }
          : {
              outcome: ASSET_ASSIGNMENT_OUTCOME.RETURNED,
              returnCondition: values.returnCondition,
              nextAssetStatus: values.nextAssetStatus,
              closeNotes: values.closeNotes,
            }
      const res = await fetch(`/api/assets/${encodeURIComponent(asset.id)}/return`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      })
      const json = (await res.json().catch(() => ({}))) as { error?: string }
      if (!res.ok) {
        const msg = json.error || 'Failed to close assignment'
        const matched = /^(outcome|returnCondition|nextAssetStatus|closeNotes):\s*(.+)$/i.exec(msg)
        if (matched) returnForm.setError(matched[1] as keyof ReturnAssetValues, { message: matched[2] })
        setServerError(msg)
        toast({ title: 'Error', description: msg, variant: 'destructive' })
        return
      }
      setOpen(false)
      router.refresh()
    } catch {
      const msg = 'Failed to close assignment'
      setServerError(msg)
      toast({ title: 'Error', description: msg, variant: 'destructive' })
    }
  }

  return (
    <Dialog open={open} onOpenChange={(next) => { setOpen(next); setServerError(null); issueForm.clearErrors(); returnForm.clearErrors(); if (next) { issueForm.reset(issueDefaults); returnForm.reset(returnDefaults) } }}>
      <DialogTrigger asChild>
        <Button
          type="button"
          variant="ghost"
          size="icon"
          aria-label={`${isAvailable ? 'Issue' : 'Return / close'} ${asset.assetTag}`}
          title={isAvailable ? 'Issue asset' : 'Return / Mark Lost'}
          className="min-h-11 min-w-11"
        >
          <ArrowRightLeft className="h-3.5 w-3.5" />
        </Button>
      </DialogTrigger>
      <DialogContent className="sm:max-w-md max-h-[85vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{isAvailable ? 'Issue Asset' : 'Return / Close Asset Assignment'}</DialogTitle>
          <DialogDescription>
            {asset.company.code} · {asset.assetTag} ({asset.model})
          </DialogDescription>
        </DialogHeader>

        {isAvailable ? (
          <form onSubmit={issueForm.handleSubmit(onIssue)} className="space-y-3 text-sm">
            <div>
              <Label>Employee ({asset.company.code})</Label>
              <Controller name="employeeId" control={issueForm.control} render={({ field }) => (
                <Select value={field.value} onValueChange={field.onChange}>
                  <SelectTrigger aria-invalid={Boolean(issueForm.formState.errors.employeeId)}><SelectValue placeholder="Select employee" /></SelectTrigger>
                  <SelectContent>
                    {eligibleEmployees.map((emp) => (
                      <SelectItem key={emp.id} value={emp.id}>
                        {emp.employeeCode} — {emp.name}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              )} />
            </div>
            <div>
              <Label>Issue Condition</Label>
              <Controller name="issueCondition" control={issueForm.control} render={({ field }) => (
                <Select value={field.value} onValueChange={field.onChange}>
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent>
                    {ASSET_CONDITIONS.map((c) => (
                      <SelectItem key={c} value={c}>{c}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              )} />
            </div>
            <div>
              <Label>Acknowledgement Note / Reference</Label>
              <Input placeholder="e.g., Signed handover #12" {...issueForm.register('acknowledgementRef')} />
            </div>
            <div>
              <Label>Issue Notes</Label>
              <Input {...issueForm.register('issueNotes')} />
            </div>
            {issueAlert && <p role="alert" aria-live="polite" className="text-xs text-destructive">{issueAlert}</p>}
            <div className="flex justify-end gap-2 pt-2">
              <Button type="button" variant="outline" onClick={() => setOpen(false)} disabled={issueForm.formState.isSubmitting}>Cancel</Button>
              <Button type="submit" disabled={issueForm.formState.isSubmitting || !employeeId}>{issueForm.formState.isSubmitting ? 'Issuing…' : 'Issue'}</Button>
            </div>
          </form>
        ) : (
          <form onSubmit={returnForm.handleSubmit(onReturn)} className="space-y-3 text-sm">
            <div>
              <Label>Outcome</Label>
              <Controller name="outcome" control={returnForm.control} render={({ field }) => (
                <Select value={field.value} onValueChange={(v) => field.onChange(v as 'RETURNED' | 'LOST')}>
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="RETURNED">Returned</SelectItem>
                    <SelectItem value="LOST">Lost (never recorded as returned)</SelectItem>
                  </SelectContent>
                </Select>
              )} />
            </div>
            {outcome === 'RETURNED' && (
              <>
                <div>
                  <Label>Return Condition</Label>
                  <Controller name="returnCondition" control={returnForm.control} render={({ field }) => (
                    <Select value={field.value} onValueChange={field.onChange}>
                      <SelectTrigger><SelectValue /></SelectTrigger>
                      <SelectContent>
                        {ASSET_CONDITIONS.map((c) => (
                          <SelectItem key={c} value={c}>{c}</SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  )} />
                </div>
                <div>
                  <Label>Next Asset Status</Label>
                  <Controller name="nextAssetStatus" control={returnForm.control} render={({ field }) => (
                    <Select value={field.value} onValueChange={(v) => field.onChange(v as 'AVAILABLE' | 'UNDER_REPAIR')}>
                      <SelectTrigger><SelectValue /></SelectTrigger>
                      <SelectContent>
                        <SelectItem value="AVAILABLE">Available</SelectItem>
                        <SelectItem value="UNDER_REPAIR">Under Repair</SelectItem>
                      </SelectContent>
                    </Select>
                  )} />
                </div>
              </>
            )}
            <div>
              <Label>Notes</Label>
              <Input {...returnForm.register('closeNotes')} />
            </div>
            {returnAlert && <p role="alert" aria-live="polite" className="text-xs text-destructive">{returnAlert}</p>}
            <div className="flex justify-end gap-2 pt-2">
              <Button type="button" variant="outline" onClick={() => setOpen(false)} disabled={returnForm.formState.isSubmitting}>Cancel</Button>
              <Button type="submit" variant={outcome === 'LOST' ? 'destructive' : 'default'} disabled={returnForm.formState.isSubmitting}>
                {returnForm.formState.isSubmitting ? 'Saving…' : outcome === 'LOST' ? 'Mark Lost' : 'Confirm Return'}
              </Button>
            </div>
          </form>
        )}
      </DialogContent>
    </Dialog>
  )
}

function AssetHistoryButton({ asset }: { asset: AssetRow }) {
  const [open, setOpen] = useState(false)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [detail, setDetail] = useState<AssetHistoryDetail | null>(null)

  const loadDetail = useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      const res = await fetch(`/api/assets/${encodeURIComponent(asset.id)}`)
      const json = (await res.json()) as { data?: AssetHistoryDetail; error?: string }
      if (!res.ok || !json.data) {
        setError(json.error || 'Failed to load asset history')
        return
      }
      setDetail(json.data)
    } catch {
      setError('Failed to load asset history')
    } finally {
      setLoading(false)
    }
  }, [asset.id])

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        setOpen(next)
        if (next) void loadDetail()
      }}
    >
      <DialogTrigger asChild>
        <Button type="button" variant="ghost" size="icon" aria-label={`History for ${asset.assetTag}`} title="Assignment history" className="min-h-11 min-w-11">
          <History className="h-3.5 w-3.5" />
        </Button>
      </DialogTrigger>
      <DialogContent className="sm:max-w-xl max-h-[85vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Asset History — {asset.assetTag}</DialogTitle>
          <DialogDescription>
            {asset.company.code} · {asset.make ? `${asset.make} ` : ''}{asset.model}
            {asset.serialNumber ? ` · SN: ${asset.serialNumber}` : ''}
          </DialogDescription>
        </DialogHeader>
        {loading && <p className="text-sm text-muted-foreground py-4">Loading history…</p>}
        {!loading && error && <p className="text-sm text-destructive py-4">{error}</p>}
        {!loading && !error && detail && (
          <div className="space-y-2 text-sm">
            {detail.assignments.length === 0 ? (
              <p className="text-muted-foreground py-4">No issue/return history yet.</p>
            ) : (
              <div className="rounded-md border border-border divide-y divide-border">
                {detail.assignments.map((a) => (
                  <div key={a.id} className="p-3 space-y-1">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-medium">
                        {a.employee.user.name} <span className="font-mono text-xs text-muted-foreground">({a.employee.employeeCode})</span>
                      </span>
                      <span className="text-xs font-medium">{a.outcome}</span>
                    </div>
                    <div className="text-xs text-muted-foreground tabular-nums">
                      Issued {fmtDate(a.issuedAt)} ({a.issueCondition}) by {a.issuedBy.name}
                      {a.acknowledgementRef ? ` · Ack: ${a.acknowledgementRef}` : ''}
                    </div>
                    {a.outcome === 'RETURNED' && a.returnedAt && (
                      <div className="text-xs text-muted-foreground tabular-nums">
                        Returned {fmtDate(a.returnedAt)} ({a.returnCondition})
                        {a.closedBy ? ` by ${a.closedBy.name}` : ''}
                      </div>
                    )}
                    {a.outcome === 'LOST' && a.lostAt && (
                      <div className="text-xs text-destructive tabular-nums">
                        Marked LOST {fmtDate(a.lostAt)}
                        {a.closedBy ? ` by ${a.closedBy.name}` : ''}
                      </div>
                    )}
                    {a.closeNotes && <div className="text-xs text-muted-foreground">Note: {a.closeNotes}</div>}
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
      </DialogContent>
    </Dialog>
  )
}

export function AssetsTableClient({
  assets,
  employees,
}: {
  assets: AssetRow[]
  employees: AssetEmployeeOption[]
}) {
  const columns: DataTableColumn<AssetRow>[] = [
    {
      id: 'tag',
      header: 'Tag / Model',
      cell: (a) => (
        <>
          <div className="font-mono font-medium">{a.assetTag}</div>
          <div className="text-xs text-muted-foreground">
            {a.make ? `${a.make} ` : ''}{a.model}
            {a.serialNumber ? ` · ${a.serialNumber}` : ''}
          </div>
        </>
      ),
    },
    {
      id: 'company',
      header: 'Company',
      className: 'font-mono text-xs',
      cell: (a) => a.company.code,
    },
    {
      id: 'category',
      header: 'Category',
      className: 'text-xs',
      cell: (a) => a.category,
    },
    {
      id: 'condition',
      header: 'Condition',
      className: 'text-xs',
      cell: (a) => a.condition,
    },
    {
      id: 'status',
      header: 'Status',
      cell: (a) => <StatusBadge value={a.status} />,
    },
    {
      id: 'issuedTo',
      header: 'Issued To',
      className: 'text-xs',
      cell: (a) => {
        const active = a.assignments[0]
        return active ? (
          <div>
            <div className="font-medium">{active.employee.user.name}</div>
            <div className="text-muted-foreground font-mono">{active.employee.employeeCode}</div>
          </div>
        ) : (
          <span className="text-muted-foreground">-</span>
        )
      },
    },
    {
      id: 'actions',
      header: '',
      cell: (a) => (
        <div className="flex items-center justify-end gap-1">
          <AssetHistoryButton asset={a} />
          <IssueReturnAssetButton asset={a} employees={employees} />
          <EditAssetButton asset={a} />
        </div>
      ),
    },
  ]

  return (
    <DataTable
      data={assets}
      columns={columns}
      getRowKey={(a) => a.id}
      emptyMessage="No assets registered yet."
    />
  )
}

export function AssetsFilterBar({
  companies,
  selectedCompanyId,
  selectedStatus,
  searchQuery,
}: {
  companies: AssetCompanyOption[]
  selectedCompanyId: string
  selectedStatus: string
  searchQuery: string
}) {
  const router = useRouter()
  const [q, setQ] = useState(searchQuery)

  function updateParams(next: { companyId?: string; status?: string; q?: string }) {
    const params = new URLSearchParams()
    const cid = next.companyId ?? selectedCompanyId
    const st = next.status ?? selectedStatus
    const query = next.q ?? q
    if (cid && cid !== 'ALL') params.set('companyId', cid)
    if (st && st !== 'ALL') params.set('status', st)
    if (query.trim()) params.set('q', query.trim())
    const qs = params.toString()
    router.push(qs ? `/assets?${qs}` : '/assets')
  }

  return (
    <div className="flex flex-wrap items-center gap-2">
      <Select
        value={selectedCompanyId || 'ALL'}
        onValueChange={(v) => updateParams({ companyId: v })}
      >
        <SelectTrigger className="w-44"><SelectValue placeholder="All companies" /></SelectTrigger>
        <SelectContent>
          <SelectItem value="ALL">All companies</SelectItem>
          {companies.map((c) => (
            <SelectItem key={c.id} value={c.id}>{c.code}</SelectItem>
          ))}
        </SelectContent>
      </Select>
      <Select
        value={selectedStatus || 'ALL'}
        onValueChange={(v) => updateParams({ status: v })}
      >
        <SelectTrigger className="w-40"><SelectValue placeholder="All statuses" /></SelectTrigger>
        <SelectContent>
          <SelectItem value="ALL">All statuses</SelectItem>
          {ASSET_STATUSES.map((st) => (
            <SelectItem key={st} value={st}>{st}</SelectItem>
          ))}
        </SelectContent>
      </Select>
      <form
        className="flex items-center gap-2"
        onSubmit={(e) => {
          e.preventDefault()
          updateParams({ q })
        }}
      >
        <Input
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder="Search tag, model, serial…"
          className="w-56"
        />
        <Button type="submit" variant="outline" size="sm">Filter</Button>
      </form>
    </div>
  )
}
