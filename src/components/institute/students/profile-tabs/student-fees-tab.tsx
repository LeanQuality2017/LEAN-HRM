'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { AlertCircle, Download, Eye, Loader2, ReceiptIndianRupee, RefreshCw } from 'lucide-react'
import { StudentFeeAccountsPanel } from './student-fee-accounts-panel'
import type { StudentProfileCourseSummary } from '@/lib/institute/student-profile-view'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { FEE_KIND, FEE_STATUS, fmtDate, fmtMoney, fmtTime } from '@/lib/constants'
import type {
  StudentFeeLedgerRow,
  StudentFeesResponseData,
} from '@/lib/institute/student-fees-view'
import { cn } from '@/lib/utils'
import { ProfileEmptyState, ProfileSectionHeading } from './profile-tab-primitives'

interface ReceiptDetailPayload {
  id: string
  receiptNo?: string
  invoiceNo: string
  kind: string
  status: string
  amount: string
  method: string
  referenceDisplay?: string | null
  chequeNo?: string | null
  chequeBank?: string | null
  chequeDate?: string | null
  paidAt: string
  clearedAt?: string | null
  bouncedAt?: string | null
  voidedAt?: string | null
  voidReason?: string | null
  reason?: string | null
  note?: string | null
  student?: { name: string; code: string } | null
  course?: { name: string; code: string } | null
  receivedBy?: { name: string } | null
}

function formatPaymentMethod(method: string): string {
  switch (method) {
    case 'BANK_TRANSFER':
      return 'Bank Transfer'
    case 'UPI':
      return 'UPI'
    case 'CASH':
      return 'Cash'
    case 'CHEQUE':
      return 'Cheque'
    case 'CARD':
      return 'Card'
    default:
      return method.replaceAll('_', ' ')
  }
}

function formatTransactionStatus(status: string): string {
  switch (status) {
    case FEE_STATUS.CONFIRMED:
      return 'Confirmed'
    case FEE_STATUS.PENDING:
      return 'Pending Clearance'
    case FEE_STATUS.BOUNCED:
      return 'Bounced'
    case FEE_STATUS.VOID:
      return 'Void'
    default:
      return status.replaceAll('_', ' ')
  }
}

function statusTextClass(status: string): string {
  if (status === FEE_STATUS.CONFIRMED) {
    return 'text-[#065F46] dark:text-[#00BC7D]'
  }
  if (status === FEE_STATUS.PENDING) {
    return 'text-[#92400E] dark:text-amber-400'
  }
  if (status === FEE_STATUS.BOUNCED || status === FEE_STATUS.VOID) {
    return 'text-[#B91C1C] dark:text-destructive'
  }
  return 'text-[#64615D] dark:text-muted-foreground'
}

function paymentSubDetails(row: Pick<StudentFeeLedgerRow, 'method' | 'referenceDisplay' | 'chequeNo' | 'chequeBank' | 'chequeDate' | 'reason' | 'voidReason' | 'note'>, timeZone: string): string | null {
  const parts: string[] = []
  if (row.method === 'CHEQUE' && row.chequeNo) {
    const bank = row.chequeBank ? ` (${row.chequeBank})` : ''
    const dt = row.chequeDate ? ` · ${fmtDate(row.chequeDate, timeZone)}` : ''
    parts.push(`Cheque #${row.chequeNo}${bank}${dt}`)
  } else if (row.referenceDisplay) {
    parts.push(`Ref: ${row.referenceDisplay}`)
  }
  if (row.voidReason) parts.push(`Void reason: ${row.voidReason}`)
  else if (row.reason) parts.push(row.reason)
  else if (row.note) parts.push(row.note)
  return parts.length > 0 ? parts.join(' · ') : null
}

export function StudentFeesTab({
  studentId,
  revision = 0,
  studentName = '',
  studentCode = '',
  studentPhone = null,
  instituteName = 'Ybroworlld Placement Institute',
  courses = [],
  canManageFees = false,
  canSettleFees = false,
}: {
  studentId: string
  revision?: number
  studentName?: string
  studentCode?: string
  studentPhone?: string | null
  instituteName?: string
  courses?: ReadonlyArray<StudentProfileCourseSummary>
  canManageFees?: boolean
  canSettleFees?: boolean
}) {
  const [data, setData] = useState<StudentFeesResponseData | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  const [receiptOpen, setReceiptOpen] = useState(false)
  const [receiptLoading, setReceiptLoading] = useState(false)
  const [receiptError, setReceiptError] = useState<string | null>(null)
  const [receiptDetail, setReceiptDetail] = useState<ReceiptDetailPayload | null>(null)

  const abortRef = useRef<AbortController | null>(null)
  const receiptAbortRef = useRef<AbortController | null>(null)

  const loadFees = useCallback(async () => {
    abortRef.current?.abort()
    const controller = new AbortController()
    abortRef.current = controller

    setLoading(true)
    setError(null)
    try {
      const res = await fetch(`/api/students/${encodeURIComponent(studentId)}/fees`, {
        signal: controller.signal,
        cache: 'no-store',
      })
      const json = (await res.json().catch(() => ({}))) as {
        ok?: boolean
        data?: StudentFeesResponseData
        error?: string
      }
      if (controller.signal.aborted) return
      if (!res.ok || !json.data) {
        setError(json.error || 'Could not load student fee records.')
        setData(null)
        return
      }
      setData(json.data)
    } catch (err: unknown) {
      if (controller.signal.aborted) return
      setError(err instanceof Error ? err.message : 'Network error loading fee records.')
      setData(null)
    } finally {
      if (!controller.signal.aborted) {
        setLoading(false)
      }
    }
  }, [studentId])

  useEffect(() => {
    setData(null)
    void loadFees()
    return () => {
      abortRef.current?.abort()
      receiptAbortRef.current?.abort()
    }
  }, [loadFees, revision])

  async function handleViewReceipt(paymentId: string) {
    receiptAbortRef.current?.abort()
    const controller = new AbortController()
    receiptAbortRef.current = controller

    setReceiptOpen(true)
    setReceiptLoading(true)
    setReceiptError(null)
    setReceiptDetail(null)

    try {
      const res = await fetch(`/api/fees?id=${encodeURIComponent(paymentId)}`, {
        signal: controller.signal,
        cache: 'no-store',
      })
      const json = (await res.json().catch(() => ({}))) as {
        ok?: boolean
        data?: ReceiptDetailPayload
        error?: string
      }
      if (controller.signal.aborted) return
      if (!res.ok || !json.data) {
        setReceiptError(json.error || 'Unable to load receipt details.')
        return
      }
      setReceiptDetail(json.data)
    } catch (err: unknown) {
      if (controller.signal.aborted) return
      setReceiptError(err instanceof Error ? err.message : 'Network error loading receipt.')
    } finally {
      if (!controller.signal.aborted) {
        setReceiptLoading(false)
      }
    }
  }

  if (loading) {
    return (
      <div
        role="status"
        aria-busy="true"
        className="py-10 flex items-center justify-center gap-2 text-[14px] text-[#64615D] dark:text-muted-foreground"
      >
        <Loader2 className="h-4 w-4 animate-spin motion-reduce:animate-none" aria-hidden="true" />
        Loading fee ledger...
      </div>
    )
  }

  if (error || !data) {
    return (
      <div
        role="alert"
        className="flex flex-wrap items-center justify-between gap-3 rounded-[6px] border border-[#B91C1C]/35 bg-[#B91C1C]/5 dark:border-destructive/40 dark:bg-destructive/10 px-4 py-3 text-[13px]"
      >
        <div className="flex items-center gap-2 text-[#B91C1C] dark:text-destructive">
          <AlertCircle className="h-4 w-4 shrink-0" aria-hidden="true" />
          <span>{error || 'Fee ledger unavailable.'}</span>
        </div>
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={() => void loadFees()}
          className="min-h-10 rounded-[6px]"
        >
          <RefreshCw className="h-3.5 w-3.5 mr-1.5" aria-hidden="true" />
          Retry
        </Button>
      </div>
    )
  }

  const { summary, payments, timeZone } = data
  const paidSubParts: string[] = []
  if (summary.confirmedPaymentCount > 0) {
    paidSubParts.push(
      `${summary.confirmedPaymentCount} confirmed ${summary.confirmedPaymentCount === 1 ? 'payment' : 'payments'}`
    )
  }
  if (summary.confirmedRefundCount > 0) {
    paidSubParts.push(
      `${summary.confirmedRefundCount} ${summary.confirmedRefundCount === 1 ? 'refund' : 'refunds'} netted`
    )
  }
  if (summary.pendingChequeCount > 0) {
    paidSubParts.push(`${fmtMoney(summary.pendingChequeAmount)} pending cheque clearance`)
  }
  if (paidSubParts.length === 0) {
    paidSubParts.push('No confirmed receipts')
  }

  return (
    <div className="space-y-8">
      {/* Restrained Typography-Based Financial Summary */}
      <section aria-labelledby="fees-summary-heading" className="space-y-4">
        <ProfileSectionHeading id="fees-summary-heading" title="Fee Summary" />

        <dl className="grid grid-cols-1 sm:grid-cols-3 gap-6 pb-2">
          <div className="space-y-1">
            <dt className="text-[12px] font-medium text-[#64615D] dark:text-muted-foreground">
              Total Fee
            </dt>
            <dd className="text-[20px] font-semibold text-[#64615D] dark:text-muted-foreground">
              Unavailable
            </dd>
            <p className="text-[12px] text-[#64615D] dark:text-muted-foreground">
              Student agreed fee is not recorded
            </p>
          </div>

          <div className="space-y-1">
            <dt className="text-[12px] font-medium text-[#64615D] dark:text-muted-foreground">
              Amount Paid
            </dt>
            <dd className="text-[20px] font-semibold font-mono tabular-nums text-[#09090B] dark:text-foreground">
              {fmtMoney(summary.amountPaid)}
            </dd>
            <p className="text-[12px] text-[#64615D] dark:text-muted-foreground tabular-nums">
              {paidSubParts.join(' · ')}
            </p>
          </div>

          <div className="space-y-1">
            <dt className="text-[12px] font-medium text-[#64615D] dark:text-muted-foreground">
              Outstanding
            </dt>
            <dd className="text-[20px] font-semibold text-[#64615D] dark:text-muted-foreground">
              Unavailable
            </dd>
            <p className="text-[12px] text-[#64615D] dark:text-muted-foreground">
              Cannot calculate without agreed student fee
            </p>
          </div>
        </dl>

        {summary.enrolledCourses.length > 0 && (
          <p className="text-[12px] text-[#64615D] dark:text-muted-foreground leading-relaxed">
            Course list fees (reference only, not student agreed fee):{' '}
            {summary.enrolledCourses.map((c, idx) => (
              <span key={c.courseId} className="tabular-nums">
                {idx > 0 ? ' · ' : ''}
                <span className="font-medium text-[#09090B] dark:text-foreground">
                  {c.name} ({c.code})
                </span>{' '}
                {fmtMoney(c.listFee)}
              </span>
            ))}
          </p>
        )}
      </section>

      {/* Configured Fee Accounts, Optional Charges, Installments & Reminders */}
      <StudentFeeAccountsPanel
        studentId={studentId}
        studentName={studentName}
        studentCode={studentCode}
        studentPhone={studentPhone}
        instituteName={instituteName}
        timeZone={timeZone}
        courses={courses}
        feeAccounts={data.feeAccounts ?? []}
        reminders={data.reminders ?? []}
        canManageFees={canManageFees}
        canSettleFees={canSettleFees}
        onChanged={() => void loadFees()}
      />

      {/* Payment History Ledger */}
      <section aria-labelledby="fees-ledger-heading" className="space-y-3">
        <ProfileSectionHeading
          id="fees-ledger-heading"
          title="Payment History"
          count={payments.length}
        />

        {payments.length === 0 ? (
          <ProfileEmptyState
            icon={ReceiptIndianRupee}
            title="No payment records"
            description="No fee payments, refunds, or cheque transactions have been recorded for this student."
          />
        ) : (
          <>
            {/* Desktop Table */}
            <div className="hidden md:block overflow-x-auto">
              <table className="w-full text-[13px]">
                <thead className="border-b border-border/70 text-left text-[12px] font-medium text-[#64615D] dark:text-muted-foreground">
                  <tr>
                    <th scope="col" className="py-2.5 pr-4 font-medium">
                      Receipt Number
                    </th>
                    <th scope="col" className="py-2.5 pr-4 font-medium">
                      Payment Date
                    </th>
                    <th scope="col" className="py-2.5 pr-4 font-medium">
                      Course
                    </th>
                    <th scope="col" className="py-2.5 pr-4 font-medium">
                      Payment Method
                    </th>
                    <th scope="col" className="py-2.5 pr-4 font-medium text-right">
                      Amount
                    </th>
                    <th scope="col" className="py-2.5 pr-4 font-medium">
                      Status
                    </th>
                    <th scope="col" className="py-2.5 font-medium text-right">
                      Receipt
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border/60">
                  {payments.map((row) => {
                    const isRefund = row.kind === FEE_KIND.REFUND
                    const isVoidOrBounced =
                      row.status === FEE_STATUS.VOID || row.status === FEE_STATUS.BOUNCED
                    const subDetail = paymentSubDetails(row, timeZone)

                    return (
                      <tr key={row.id} className="align-top">
                        <td className="py-3 pr-4 font-mono tabular-nums font-medium text-[#09090B] dark:text-foreground whitespace-nowrap">
                          <div>{row.receiptNo}</div>
                          {isRefund && (
                            <span className="text-[11px] font-sans font-medium text-[#92400E] dark:text-amber-400">
                              Refund
                            </span>
                          )}
                        </td>
                        <td className="py-3 pr-4 tabular-nums text-[#09090B] dark:text-foreground whitespace-nowrap">
                          {fmtDate(row.paidAt, timeZone)}
                        </td>
                        <td className="py-3 pr-4 text-[#09090B] dark:text-foreground">
                          {row.course ? (
                            <span>
                              {row.course.name}{' '}
                              <span className="font-mono text-[12px] text-[#64615D] dark:text-muted-foreground">
                                ({row.course.code})
                              </span>
                            </span>
                          ) : (
                            <span className="text-muted-foreground">—</span>
                          )}
                        </td>
                        <td className="py-3 pr-4">
                          <div className="text-[#09090B] dark:text-foreground">
                            {formatPaymentMethod(row.method)}
                          </div>
                          {subDetail && (
                            <div className="mt-0.5 text-[12px] text-[#64615D] dark:text-muted-foreground break-words max-w-xs">
                              {subDetail}
                            </div>
                          )}
                        </td>
                        <td
                          className={cn(
                            'py-3 pr-4 text-right font-mono tabular-nums font-medium whitespace-nowrap',
                            isVoidOrBounced
                              ? 'line-through text-muted-foreground'
                              : isRefund
                                ? 'text-[#92400E] dark:text-amber-400'
                                : 'text-[#09090B] dark:text-foreground'
                          )}
                        >
                          {isRefund ? `-${fmtMoney(row.amount)}` : fmtMoney(row.amount)}
                        </td>
                        <td className="py-3 pr-4 whitespace-nowrap">
                          <span className={cn('text-[12px] font-medium', statusTextClass(row.status))}>
                            {formatTransactionStatus(row.status)}
                          </span>
                        </td>
                        <td className="py-3 text-right whitespace-nowrap">
                          <Button
                            type="button"
                            variant="ghost"
                            size="sm"
                            onClick={() => void handleViewReceipt(row.id)}
                            aria-label={`View receipt ${row.receiptNo}`}
                            className="min-h-9 px-2.5 text-[13px] font-medium"
                          >
                            <Eye className="h-3.5 w-3.5 mr-1.5" aria-hidden="true" />
                            View
                          </Button>
                        </td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>

            {/* Mobile Compact List */}
            <ul className="md:hidden divide-y divide-border/60">
              {payments.map((row) => {
                const isRefund = row.kind === FEE_KIND.REFUND
                const isVoidOrBounced =
                  row.status === FEE_STATUS.VOID || row.status === FEE_STATUS.BOUNCED
                const subDetail = paymentSubDetails(row, timeZone)

                return (
                  <li key={row.id} className="py-4 first:pt-1 last:pb-0 space-y-2">
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0">
                        <p className="font-mono tabular-nums text-[14px] font-medium text-[#09090B] dark:text-foreground break-all">
                          {row.receiptNo}
                        </p>
                        <p className="text-[12px] text-[#64615D] dark:text-muted-foreground tabular-nums">
                          {fmtDate(row.paidAt, timeZone)} · {formatPaymentMethod(row.method)}
                          {isRefund ? ' · Refund' : ''}
                        </p>
                      </div>
                      <div className="text-right shrink-0">
                        <p
                          className={cn(
                            'font-mono tabular-nums text-[14px] font-semibold',
                            isVoidOrBounced
                              ? 'line-through text-muted-foreground'
                              : isRefund
                                ? 'text-[#92400E] dark:text-amber-400'
                                : 'text-[#09090B] dark:text-foreground'
                          )}
                        >
                          {isRefund ? `-${fmtMoney(row.amount)}` : fmtMoney(row.amount)}
                        </p>
                        <p className={cn('text-[12px] font-medium', statusTextClass(row.status))}>
                          {formatTransactionStatus(row.status)}
                        </p>
                      </div>
                    </div>

                    {(row.course || subDetail) && (
                      <div className="space-y-0.5 text-[12px] text-[#64615D] dark:text-muted-foreground">
                        {row.course && (
                          <p>
                            {row.course.name} ({row.course.code})
                          </p>
                        )}
                        {subDetail && <p className="break-words">{subDetail}</p>}
                      </div>
                    )}

                    <div>
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        onClick={() => void handleViewReceipt(row.id)}
                        aria-label={`View receipt ${row.receiptNo}`}
                        className="min-h-11 rounded-[6px] px-3 text-[13px] font-medium"
                      >
                        <Eye className="h-3.5 w-3.5 mr-1.5" aria-hidden="true" />
                        View Receipt
                      </Button>
                    </div>
                  </li>
                )
              })}
            </ul>
          </>
        )}
      </section>

      {/* Read-Only Receipt View Dialog */}
      <Dialog open={receiptOpen} onOpenChange={setReceiptOpen}>
        <DialogContent className="sm:max-w-md max-h-[85vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>Fee Receipt Details</DialogTitle>
            <DialogDescription>
              Read-only transaction record from the institute fee ledger.
            </DialogDescription>
          </DialogHeader>

          {receiptLoading && (
            <div className="py-8 flex items-center justify-center gap-2 text-[14px] text-[#64615D] dark:text-muted-foreground">
              <Loader2 className="h-4 w-4 animate-spin motion-reduce:animate-none" aria-hidden="true" />
              Loading receipt...
            </div>
          )}

          {receiptError && (
            <div
              role="alert"
              className="rounded-[6px] border border-[#B91C1C]/35 bg-[#B91C1C]/5 px-4 py-3 text-[13px] text-[#B91C1C] dark:text-destructive"
            >
              {receiptError}
            </div>
          )}

          {!receiptLoading && !receiptError && receiptDetail && (
            <dl className="space-y-2.5 text-[13px]">
              <div className="flex justify-between gap-4 border-b border-border/60 pb-2">
                <dt className="text-[#64615D] dark:text-muted-foreground">Receipt Number</dt>
                <dd className="font-mono tabular-nums font-semibold text-[#09090B] dark:text-foreground">
                  {receiptDetail.receiptNo || receiptDetail.invoiceNo}
                </dd>
              </div>
              <div className="flex justify-between gap-4">
                <dt className="text-[#64615D] dark:text-muted-foreground">Transaction Type</dt>
                <dd className="font-medium text-[#09090B] dark:text-foreground">
                  {receiptDetail.kind === FEE_KIND.REFUND ? 'Refund' : 'Payment'}
                </dd>
              </div>
              <div className="flex justify-between gap-4">
                <dt className="text-[#64615D] dark:text-muted-foreground">Status</dt>
                <dd className={cn('font-medium', statusTextClass(receiptDetail.status))}>
                  {formatTransactionStatus(receiptDetail.status)}
                </dd>
              </div>
              <div className="flex justify-between gap-4">
                <dt className="text-[#64615D] dark:text-muted-foreground">Amount</dt>
                <dd className="font-mono tabular-nums font-semibold text-[#09090B] dark:text-foreground">
                  {receiptDetail.kind === FEE_KIND.REFUND
                    ? `-${fmtMoney(receiptDetail.amount)}`
                    : fmtMoney(receiptDetail.amount)}
                </dd>
              </div>
              <div className="flex justify-between gap-4">
                <dt className="text-[#64615D] dark:text-muted-foreground">Payment Date</dt>
                <dd className="tabular-nums text-[#09090B] dark:text-foreground">
                  {fmtDate(receiptDetail.paidAt, timeZone)} · {fmtTime(receiptDetail.paidAt, timeZone)}
                </dd>
              </div>
              <div className="flex justify-between gap-4">
                <dt className="text-[#64615D] dark:text-muted-foreground">Method</dt>
                <dd className="text-[#09090B] dark:text-foreground">
                  {formatPaymentMethod(receiptDetail.method)}
                </dd>
              </div>
              {receiptDetail.course && (
                <div className="flex justify-between gap-4">
                  <dt className="text-[#64615D] dark:text-muted-foreground">Course</dt>
                  <dd className="text-right text-[#09090B] dark:text-foreground">
                    {receiptDetail.course.name} ({receiptDetail.course.code})
                  </dd>
                </div>
              )}
              {receiptDetail.referenceDisplay && (
                <div className="flex justify-between gap-4">
                  <dt className="text-[#64615D] dark:text-muted-foreground">Reference</dt>
                  <dd className="font-mono text-right text-[#09090B] dark:text-foreground break-all">
                    {receiptDetail.referenceDisplay}
                  </dd>
                </div>
              )}
              {receiptDetail.chequeNo && (
                <div className="flex justify-between gap-4">
                  <dt className="text-[#64615D] dark:text-muted-foreground">Cheque Details</dt>
                  <dd className="text-right tabular-nums text-[#09090B] dark:text-foreground">
                    #{receiptDetail.chequeNo}
                    {receiptDetail.chequeBank ? ` · ${receiptDetail.chequeBank}` : ''}
                    {receiptDetail.chequeDate
                      ? ` · ${fmtDate(receiptDetail.chequeDate, timeZone)}`
                      : ''}
                  </dd>
                </div>
              )}
              {receiptDetail.receivedBy?.name && (
                <div className="flex justify-between gap-4">
                  <dt className="text-[#64615D] dark:text-muted-foreground">Recorded By</dt>
                  <dd className="text-[#09090B] dark:text-foreground">
                    {receiptDetail.receivedBy.name}
                  </dd>
                </div>
              )}
              {canManageFees && (
                <div className="pt-2 border-t border-border/60 flex justify-end">
                  <Button asChild size="sm" variant="outline">
                    <a href={`/api/fees/${encodeURIComponent(receiptDetail.id)}/receipt`} download>
                      <Download className="h-3.5 w-3.5 mr-1.5" /> Download PDF Receipt
                    </a>
                  </Button>
                </div>
              )}
              {receiptDetail.note && (
                <div className="pt-1 border-t border-border/60 space-y-0.5">
                  <dt className="text-[#64615D] dark:text-muted-foreground">Note</dt>
                  <dd className="text-[#09090B] dark:text-foreground break-words">
                    {receiptDetail.note}
                  </dd>
                </div>
              )}
              {(receiptDetail.voidReason || receiptDetail.reason) && (
                <div className="pt-1 border-t border-border/60 space-y-0.5">
                  <dt className="text-[#64615D] dark:text-muted-foreground">
                    {receiptDetail.voidReason ? 'Void Reason' : 'Reason'}
                  </dt>
                  <dd className="text-[#09090B] dark:text-foreground break-words">
                    {receiptDetail.voidReason || receiptDetail.reason}
                  </dd>
                </div>
              )}
            </dl>
          )}
        </DialogContent>
      </Dialog>
    </div>
  )
}
