export const dynamic = 'force-dynamic'

import Link from 'next/link'
import { notFound } from 'next/navigation'
import { db } from '@/lib/db'
import { requirePageAuth } from '@/lib/page-auth'
import { ApiError } from '@/lib/api-auth'
import { ROLES, FULL_AND_FINAL_STATUS, fmtDate, fmtMoney } from '@/lib/constants'
import { serializeMoney } from '@/lib/payroll/money'
import {
  loadFullAndFinalCaseForAuth,
  type FullAndFinalCaseWithView,
} from '@/lib/settlement/case-access'
import {
  canViewFullAndFinalAmounts,
  serializeFullAndFinalCase,
} from '@/lib/settlement/view'
import { computeFullAndFinalTotals } from '@/lib/settlement/totals'
import { refreshOverlapState } from '@/lib/settlement/case-service'
import {
  fullAndFinalStatusClass,
  fullAndFinalStatusLabel,
} from '@/lib/settlement/labels'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { CaseActions } from './case-actions'
import { LineItemsSection } from './line-items-section'
import { StatementDialog } from './statement-dialog'
import { AlertTriangle, ArrowLeft, CheckCircle2, Lock } from 'lucide-react'

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

function displayDateKey(value: string): string {
  return fmtDate(`${value}T00:00:00.000Z`, 'UTC')
}

function MoneyRow({
  label,
  value,
  strong = false,
}: {
  label: string
  value: string | null
  strong?: boolean
}) {
  return (
    <div
      className={`flex items-baseline justify-between gap-3 ${
        strong ? 'border-t border-border pt-1.5 font-bold' : ''
      }`}
    >
      <dt className={strong ? 'text-foreground' : 'text-muted-foreground'}>{label}</dt>
      <dd className={`tabular-nums ${strong ? 'text-foreground' : 'font-medium'}`}>
        {value ? fmtMoney(value) : '-'}
      </dd>
    </div>
  )
}

function DetailRow({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex items-baseline justify-between gap-3">
      <dt className="text-muted-foreground shrink-0">{label}</dt>
      <dd className="text-right font-medium tabular-nums break-words min-w-0">{value}</dd>
    </div>
  )
}

function nextStepText(
  isSuperAdmin: boolean,
  status: string,
  salaryComputed: boolean,
  blockReason: string | null,
  overlapRun: boolean,
  overlapReviewed: boolean
): string {
  if (status === FULL_AND_FINAL_STATUS.PAID) {
    return 'This settlement is paid and closed. The statement is available for manual delivery.'
  }
  if (blockReason) {
    return isSuperAdmin
      ? 'The final salary is blocked. Correct the payroll setup, then recompute the salary.'
      : 'The final salary is blocked. A Super Admin must resolve the payroll issue before the case can be prepared.'
  }
  if (!salaryComputed) {
    return isSuperAdmin
      ? 'Compute the final-period salary to continue.'
      : 'Waiting for a Super Admin to compute the final-period salary.'
  }
  if (status === FULL_AND_FINAL_STATUS.DRAFT) {
    return isSuperAdmin
      ? 'The salary is ready. HR can prepare the case, then you can approve it.'
      : 'The final salary is ready. Mark the case as prepared when the HR records are complete.'
  }
  if (status === FULL_AND_FINAL_STATUS.PREPARED) {
    if (overlapRun && !overlapReviewed) {
      return 'A Super Admin must review the exit-month payroll overlap before approval.'
    }
    return isSuperAdmin
      ? 'Approve the settlement after reviewing the salary and manual components.'
      : 'The case is prepared and waiting for Super Admin approval.'
  }
  if (status === FULL_AND_FINAL_STATUS.APPROVED) {
    if (overlapRun && !overlapReviewed) {
      return 'A new exit-month payroll run overlaps this approved case, so payment is blocked until the case is reviewed by a Super Admin.'
    }
    return isSuperAdmin
      ? 'Record the external payment after it is completed outside UniHR.'
      : 'The case is approved. A Super Admin will record the external payment.'
  }
  return 'Review the case and continue the workflow.'
}

export default async function SettlementDetailPage({
  params,
}: {
  params: Promise<{ id: string }>
}) {
  const auth = await requirePageAuth([ROLES.SUPER_ADMIN, ROLES.HR])
  const isSuperAdmin = auth.role === ROLES.SUPER_ADMIN
  const canViewAmounts = canViewFullAndFinalAmounts(auth.role)

  const { id } = await params
  let row: FullAndFinalCaseWithView
  try {
    row = await loadFullAndFinalCaseForAuth(
      {
        userId: auth.userId,
        role: auth.role,
        employeeId: auth.employeeId,
        name: auth.name,
      },
      id
    )
  } catch (err) {
    if (err instanceof ApiError) {
      notFound()
    }
    throw err
  }

  const view = serializeFullAndFinalCase(row, auth.role)
  const status = row.status

  let overlapRun: { id: string; month: number; year: number; status: string } | null = null
  let isLegacyOverlap = false
  let overlapOwnershipConflict: string | null = null
  try {
    const overlapState = await refreshOverlapState(db, {
      id: row.id,
      companyId: row.companyId,
      employeeId: row.employeeId,
      exitDate: row.exitDate,
      overlapPayrollRunId: row.overlapPayrollRunId,
      overlapReviewNote: row.overlapReviewNote,
      overlapReviewedAt: row.overlapReviewedAt,
      overlapReviewedById: row.overlapReviewedById,
      company: row.company,
    })
    overlapRun = overlapState.run ?? overlapState.legacyPayroll
    isLegacyOverlap = overlapState.run === null && overlapState.legacyPayroll !== null
  } catch (err) {
    if (err instanceof ApiError && err.status === 409) {
      overlapOwnershipConflict = err.message
    } else {
      throw err
    }
  }

  const overlapReviewSatisfied =
    overlapOwnershipConflict !== null
      ? false
      : overlapRun === null
        ? true
        : isLegacyOverlap
          ? row.overlapPayrollRunId === null && row.overlapReviewedAt !== null
          : row.overlapPayrollRunId === overlapRun.id && row.overlapReviewedAt !== null
  const finalSalaryIncluded =
    row.status === FULL_AND_FINAL_STATUS.APPROVED && row.finalSalaryIncluded === false
      ? false
      : row.salaryComputedAt !== null && overlapRun === null && overlapOwnershipConflict === null

  const totals = canViewAmounts
    ? computeFullAndFinalTotals(finalSalaryIncluded ? row.finalNet : null, row.lineItems)
    : null

  const userEmail = isSuperAdmin
    ? (await db.user.findUnique({ where: { id: auth.userId }, select: { email: true } }))?.email ??
      ''
    : ''

  const salaryGross = row.finalGross ? serializeMoney(row.finalGross) : null
  const salaryDeductions = row.finalDeductions ? serializeMoney(row.finalDeductions) : null
  const salaryStatutory = row.finalStatutory ? serializeMoney(row.finalStatutory) : null
  const salaryTds = row.finalTds ? serializeMoney(row.finalTds) : null
  const salaryNet = row.finalNet ? serializeMoney(row.finalNet) : null
  const totalAdditions = totals ? serializeMoney(totals.totalAdditions) : null
  const totalDeductions = totals ? serializeMoney(totals.totalDeductions) : null
  const netPayable = totals ? serializeMoney(totals.netPayable) : null
  const recoverableBalance = totals ? serializeMoney(totals.recoverableBalance) : null
  const salaryPeriodLabel =
    row.salaryMonth && row.salaryYear
      ? `${MONTHS[row.salaryMonth - 1]} ${row.salaryYear}`
      : null

  const employeeName = view.employee?.name ?? 'Employee'
  const employeeCode = view.employee?.employeeCode ?? row.employeeId
  const companyLabel = view.company ? `${view.company.name} (${view.company.code})` : '-'
  const stepText = nextStepText(
    isSuperAdmin,
    status,
    row.salaryComputedAt !== null,
    row.blockReason,
    overlapRun !== null,
    overlapReviewSatisfied
  )

  return (
    <div className="space-y-4">
      <Button asChild variant="ghost" size="sm" className="min-h-11 -ml-2 px-2">
        <Link href="/payroll/settlement">
          <ArrowLeft className="h-4 w-4" aria-hidden="true" />
          Back to settlement register
        </Link>
      </Button>

      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div className="min-w-0">
          <h1 className="text-xl font-bold break-words">{employeeName}</h1>
          <p className="text-sm text-muted-foreground">
            <span className="font-mono">{employeeCode}</span> ·{' '}
            <span className="break-words">{companyLabel}</span>
          </p>
          <p className="text-xs text-muted-foreground tabular-nums mt-1">
            Last working date {displayDateKey(view.exitDate)} · Today{' '}
            {fmtDate(new Date(), 'Asia/Kolkata')}
            {salaryPeriodLabel ? ` · Salary period ${salaryPeriodLabel}` : ''}
          </p>
        </div>
        <div className="flex flex-col items-start sm:items-end gap-1 shrink-0">
          <span className={`text-sm ${fullAndFinalStatusClass(status)}`}>
            {fullAndFinalStatusLabel(status)}
          </span>
          <span className="text-xs text-muted-foreground">
            {isSuperAdmin ? 'Super Admin review' : 'HR preparation'}
          </span>
        </div>
      </div>

      <CaseActions
        caseId={row.id}
        status={status}
        salaryComputed={row.salaryComputedAt !== null}
        blockReason={row.blockReason}
        overlapRun={overlapRun}
        overlapReviewSatisfied={overlapReviewSatisfied}
        netPayable={isSuperAdmin ? netPayable : null}
        userEmail={userEmail}
        isSuperAdmin={isSuperAdmin}
      />

      {row.blockReason && (
        <div
          role="alert"
          className="flex items-start gap-2 rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900"
        >
          <AlertTriangle className="h-4 w-4 mt-0.5 shrink-0" aria-hidden="true" />
          <div>
            <p className="font-medium">Final salary is blocked</p>
            <p className="text-xs mt-0.5">{row.blockReason}</p>
            <p className="text-xs mt-1">
              Approval and payment stay blocked until a Super Admin recomputes the salary
              successfully.
            </p>
          </div>
        </div>
      )}

      {!row.salaryComputedAt && !row.blockReason && (
        <div role="status" className="rounded-lg border border-border bg-muted/30 p-3 text-sm">
          <p className="font-medium">Final-period salary has not been computed</p>
          <p className="text-xs text-muted-foreground mt-0.5">
            A Super Admin must compute it with the payroll engine before the case can be prepared.
          </p>
        </div>
      )}

      {overlapOwnershipConflict && (
        <div
          role="alert"
          className="flex items-start gap-2 rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900"
        >
          <AlertTriangle className="h-4 w-4 mt-0.5 shrink-0" aria-hidden="true" />
          <div>
            <p className="font-medium">Ambiguous legacy payroll ownership</p>
            <p className="text-xs mt-0.5">{overlapOwnershipConflict}</p>
          </div>
        </div>
      )}

      {overlapRun && (
        <div
          role={overlapReviewSatisfied ? 'status' : 'alert'}
          className={`rounded-lg border p-3 text-sm ${
            overlapReviewSatisfied
              ? 'border-border bg-muted/30'
              : 'border-amber-300 bg-amber-50 text-amber-900'
          }`}
        >
          <div className="flex items-start gap-2">
            {overlapReviewSatisfied ? (
              <CheckCircle2 className="h-4 w-4 mt-0.5 shrink-0" aria-hidden="true" />
            ) : (
              <AlertTriangle className="h-4 w-4 mt-0.5 shrink-0" aria-hidden="true" />
            )}
            <div>
              <p className="font-medium">
                {isLegacyOverlap
                  ? 'Exit-month legacy payroll record detected'
                  : 'Exit-month payroll run detected'}
              </p>
              <p className="text-xs mt-0.5">
                {MONTHS[overlapRun.month - 1]} {overlapRun.year} payroll is {overlapRun.status}.
                The final-period salary is excluded from settlement totals so the same month is
                not paid twice.
              </p>
              {overlapReviewSatisfied ? (
                <p className="text-xs mt-1">
                  Overlap review recorded
                  {view.overlapReviewedBy?.name ? ` by ${view.overlapReviewedBy.name}` : ''}
                  {view.overlapReviewedAt ? ` on ${fmtDate(view.overlapReviewedAt)}` : ''}.
                </p>
              ) : (
                <p className="text-xs mt-1 font-medium">
                  A Super Admin must record a review note before approval or payment.
                </p>
              )}
              {isSuperAdmin && view.overlapReviewNote && (
                <p className="text-xs mt-1">Note: {view.overlapReviewNote}</p>
              )}
              {row.overlapReviewedAt &&
                (isLegacyOverlap
                  ? view.overlapPayrollRunId !== null
                  : view.overlapPayrollRunId !== overlapRun.id) && (
                  <p className="text-xs mt-1 font-medium">
                    The previously reviewed payroll run changed, so the earlier review no longer
                    applies.
                  </p>
                )}
            </div>
          </div>
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-sm">Case record</CardTitle>
          </CardHeader>
          <CardContent>
            <dl className="space-y-1.5 text-sm">
              <DetailRow label="Employee" value={employeeName} />
              <DetailRow label="Employee code" value={employeeCode} />
              <DetailRow label="Company" value={companyLabel} />
              <DetailRow label="Last working date" value={displayDateKey(view.exitDate)} />
              <DetailRow label="Status" value={fullAndFinalStatusLabel(status)} />
              <DetailRow
                label="Prepared"
                value={
                  view.preparedAt
                    ? `${fmtDate(view.preparedAt)}${view.preparedBy?.name ? ` by ${view.preparedBy.name}` : ''}`
                    : 'Not yet'
                }
              />
              <DetailRow
                label="Approved"
                value={
                  view.approvedAt
                    ? `${fmtDate(view.approvedAt)}${view.approvedBy?.name ? ` by ${view.approvedBy.name}` : ''}`
                    : 'Not yet'
                }
              />
              <DetailRow
                label="Paid"
                value={
                  view.paidAt
                    ? `${fmtDate(view.paidAt)}${view.paidBy?.name ? ` by ${view.paidBy.name}` : ''}`
                    : 'Not yet'
                }
              />
            </dl>
            <p className="text-xs text-muted-foreground mt-3 border-t border-border pt-2">
              {stepText}
            </p>
          </CardContent>
        </Card>

        {isSuperAdmin ? (
          <>
            <Card>
              <CardHeader className="pb-2">
                <CardTitle className="text-sm">Final-period salary</CardTitle>
                <p className="text-xs text-muted-foreground tabular-nums">
                  {salaryPeriodLabel ?? 'Not computed'}
                </p>
              </CardHeader>
              <CardContent>
                {row.salaryComputedAt ? (
                  <dl className="space-y-1.5 text-sm">
                    <MoneyRow label="Gross" value={salaryGross} />
                    <MoneyRow label="Deductions" value={salaryDeductions} />
                    <MoneyRow label="Statutory" value={salaryStatutory} />
                    <MoneyRow label="TDS" value={salaryTds} />
                    <MoneyRow label="Net salary" value={salaryNet} strong />
                    <div className="flex items-baseline justify-between gap-3 pt-1 text-xs text-muted-foreground">
                      <dt>Days paid</dt>
                      <dd className="tabular-nums">{view.daysPaid ?? '-'}</dd>
                    </div>
                    <div className="flex items-baseline justify-between gap-3 text-xs text-muted-foreground">
                      <dt>Loss of pay days</dt>
                      <dd className="tabular-nums">{view.lopDays ?? '-'}</dd>
                    </div>
                    <div className="flex items-baseline justify-between gap-3 border-t border-border pt-2 text-xs">
                      <dt className="text-muted-foreground">Included in totals</dt>
                      <dd className="font-medium">
                        {finalSalaryIncluded ? 'Yes' : 'No, payroll covers this month'}
                      </dd>
                    </div>
                  </dl>
                ) : (
                  <p className="text-sm text-muted-foreground">
                    No salary snapshot yet. Use Compute final salary above.
                  </p>
                )}
              </CardContent>
            </Card>

            <Card>
              <CardHeader className="pb-2">
                <CardTitle className="text-sm">Settlement totals</CardTitle>
                <p className="text-xs text-muted-foreground">
                  Recalculated from the current payroll overlap and manual components.
                </p>
              </CardHeader>
              <CardContent>
                <dl className="space-y-1.5 text-sm">
                  <MoneyRow label="Total additions" value={totalAdditions} />
                  <MoneyRow label="Total deductions" value={totalDeductions} />
                  <MoneyRow label="Net payable" value={netPayable} strong />
                  <MoneyRow label="Recoverable balance" value={recoverableBalance} />
                </dl>
                {!finalSalaryIncluded && (
                  <p className="text-xs text-muted-foreground mt-2 flex items-start gap-1.5">
                    <Lock className="h-3.5 w-3.5 mt-0.5 shrink-0" aria-hidden="true" />
                    Final-period salary is not included because an exit-month payroll record exists.
                  </p>
                )}
              </CardContent>
            </Card>
          </>
        ) : (
          <Card className="lg:col-span-2">
            <CardHeader className="pb-2">
              <CardTitle className="text-sm">HR preparation summary</CardTitle>
            </CardHeader>
            <CardContent className="space-y-2 text-sm">
              <DetailRow
                label="Final salary"
                value={
                  row.blockReason
                    ? 'Blocked'
                    : row.salaryComputedAt
                      ? 'Computed by Super Admin'
                      : 'Not computed'
                }
              />
              <DetailRow
                label="Exit-month payroll"
                value={
                  overlapOwnershipConflict
                    ? 'Ownership review required'
                    : overlapRun
                      ? 'Overlap review in progress'
                      : 'No overlap'
                }
              />
              <DetailRow label="Settlement amounts" value="Visible to Super Admin only" />
              <p className="text-xs text-muted-foreground border-t border-border pt-2">
                HR prepares and tracks the case. Salary figures, manual components and the payment
                statement are restricted to a Super Admin.
              </p>
            </CardContent>
          </Card>
        )}
      </div>

      {isSuperAdmin && (
        <LineItemsSection
          caseId={row.id}
          status={status}
          lineItems={view.lineItems ?? []}
        />
      )}

      {isSuperAdmin && status === FULL_AND_FINAL_STATUS.PAID && (
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-sm">Paid statement</CardTitle>
          </CardHeader>
          <CardContent className="space-y-2">
            <p className="text-sm text-muted-foreground">
              The payment is recorded. View or download the statement for manual delivery. UniHR
              does not email it.
            </p>
            {view.paymentNote && (
              <p className="text-xs text-muted-foreground">Payment note: {view.paymentNote}</p>
            )}
            <StatementDialog caseId={row.id} employeeCode={employeeCode} />
          </CardContent>
        </Card>
      )}
    </div>
  )
}
