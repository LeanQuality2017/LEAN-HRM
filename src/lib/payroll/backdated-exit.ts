import { Prisma } from '@prisma/client'
import { ApiError } from '@/lib/api-auth'
import { logAudit } from '@/lib/audit'
import { lockPayrollRunRow } from '@/lib/attendance/lock'
import { AUDIT_ACTIONS, PAYROLL_STATUS, ROLES } from '@/lib/constants'
import { DEFAULT_TIMEZONE, normalizeDateKey } from '@/lib/shared/timezone'
import { PayrollCalculationError } from './errors'
import { isManualPayrollLine, recalculateDraftEmployeeLine } from './recalculate-draft'

export type ExitPayrollImpactType = 'POST_EXIT' | 'MID_MONTH_EXIT' | 'PRE_EXIT'

export type BackdatedExitTrigger =
  | 'COMPLETE_EXIT'
  | 'RECORD_ACTUAL_LWD'
  | 'SETTLEMENT_CASE_CREATE'

export interface BackdatedExitImpactItem {
  runId: string
  companyId: string
  month: number
  year: number
  status: string
  impactType: Exclude<ExitPayrollImpactType, 'PRE_EXIT'>
  outcome:
    | 'DRAFT_RECALCULATED'
    | 'DRAFT_REMOVED'
    | 'DRAFT_MANUAL_REVIEW'
    | 'DRAFT_RECALC_FAILED'
    | 'BLOCKED_FOR_REVIEW'
    | 'PAID_ALERTED'
}

export interface BackdatedExitImpactResult {
  impactedRuns: BackdatedExitImpactItem[]
  blockedRunIds: string[]
  paidAlertRunIds: string[]
}

const BACKDATED_EXIT_PAID_ALERT_TITLE = 'Backdated exit affects PAID payroll'

export function buildBackdatedExitAlertLink(runId: string, employeeId: string): string {
  return `/payroll?runId=${runId}&employeeId=${employeeId}&review=backdated-exit`
}

export function buildLegacyBackdatedExitAlertLink(
  payrollId: string,
  employeeId: string
): string {
  return `/payroll?id=${payrollId}&employeeId=${employeeId}&review=backdated-exit`
}

/**
 * Pure classifier comparing a payroll run's calendar month [monthStart, monthEnd]
 * (in the company timezone) against an employee's exit date.
 */
export function classifyExitPayrollImpact(
  year: number,
  month: number,
  exitDate: Date | string,
  timeZone: string = DEFAULT_TIMEZONE
): ExitPayrollImpactType {
  const exitKey = normalizeDateKey(exitDate, timeZone)
  const monthStartKey = `${year}-${String(month).padStart(2, '0')}-01`
  const lastDay = new Date(Date.UTC(year, month, 0)).getUTCDate()
  const monthEndKey = `${year}-${String(month).padStart(2, '0')}-${String(lastDay).padStart(2, '0')}`

  if (exitKey < monthStartKey) {
    return 'POST_EXIT'
  }
  if (exitKey <= monthEndKey) {
    return 'MID_MONTH_EXIT'
  }
  return 'PRE_EXIT'
}

function auditActionForTrigger(trigger: BackdatedExitTrigger): string {
  if (trigger === 'SETTLEMENT_CASE_CREATE') {
    return AUDIT_ACTIONS.FULL_AND_FINAL_EXIT_DATE_RECORDED
  }
  if (trigger === 'RECORD_ACTUAL_LWD') {
    return AUDIT_ACTIONS.RESIGNATION_ACTUAL_LWD_UPDATE
  }
  return AUDIT_ACTIONS.EMPLOYEE_EXIT_COMPLETE
}

async function createDeduplicatedSuperAdminAlert(
  tx: Prisma.TransactionClient,
  params: {
    superAdminUserIds: readonly string[]
    runId: string
    employeeId: string
    month: number
    year: number
    exitKey: string
    entity?: 'PayrollRun' | 'Payroll'
  }
): Promise<void> {
  const { superAdminUserIds, runId, employeeId, month, year, exitKey, entity = 'PayrollRun' } = params
  if (superAdminUserIds.length === 0) return

  const link =
    entity === 'Payroll'
      ? buildLegacyBackdatedExitAlertLink(runId, employeeId)
      : buildBackdatedExitAlertLink(runId, employeeId)
  // Intentionally omit raw salary amounts from notification text.
  const message = `Exit date ${exitKey} affects PAID payroll for ${month}/${year}. Manual recovery review required; no automatic deduction was made.`

  for (const userId of superAdminUserIds) {
    const existing = await tx.notification.findFirst({
      where: {
        userId,
        title: BACKDATED_EXIT_PAID_ALERT_TITLE,
        link,
      },
      select: { id: true },
    })
    if (existing) continue

    await tx.notification.create({
      data: {
        userId,
        title: BACKDATED_EXIT_PAID_ALERT_TITLE,
        message,
        link,
      },
    })
  }
}

async function hasExistingBackdatedExitAudit(
  tx: Prisma.TransactionClient,
  params: {
    companyId: string | null
    entity: string
    entityId: string
    employeeId: string
    exitKey: string
    status: string
  }
): Promise<boolean> {
  const existing = await tx.auditLog.findFirst({
    where: {
      companyId: params.companyId,
      entity: params.entity,
      entityId: params.entityId,
      AND: [
        { meta: { contains: `"employeeId":"${params.employeeId}"` } },
        { meta: { contains: `"exitDate":"${params.exitKey}"` } },
        { meta: { contains: `"status":"${params.status}"` } },
        { meta: { contains: '"reviewRequired":true' } },
      ],
    },
    select: { id: true },
  })
  return Boolean(existing)
}

/**
 * Checks whether an unresolved backdated-exit review audit exists for a PayrollRun line
 * or legacy Payroll record. Used to fail closed on manual lines and legacy transitions.
 */
export async function hasBackdatedExitReviewAudit(
  tx: Prisma.TransactionClient,
  params: {
    entity: 'PayrollRun' | 'Payroll'
    entityId: string
    employeeId: string
    companyId?: string | null
    impactTypes?: ReadonlyArray<Exclude<ExitPayrollImpactType, 'PRE_EXIT'>>
  }
): Promise<boolean> {
  if (!tx.auditLog?.findFirst) return false
  const impactFilter =
    params.impactTypes && params.impactTypes.length > 0
      ? {
          OR: params.impactTypes.map((impactType) => ({
            meta: { contains: `"impactType":"${impactType}"` },
          })),
        }
      : null
  const existing = await tx.auditLog.findFirst({
    where: {
      ...(params.companyId !== undefined ? { companyId: params.companyId } : {}),
      entity: params.entity,
      entityId: params.entityId,
      AND: [
        { meta: { contains: `"employeeId":"${params.employeeId}"` } },
        { meta: { contains: '"reviewRequired":true' } },
        ...(impactFilter ? [impactFilter] : []),
      ],
    },
    select: { id: true },
  })
  return Boolean(existing)
}

/**
 * Evaluates and handles the payroll impact of a newly recorded or backdated exit date
 * strictly for the exiting company ID(s). Must run inside an active transaction that
 * already holds `lockEmployeeLifecycle(tx, employeeId)`.
 *
 * Owner-approved rules (2026-12-30):
 * - DRAFT: recalculate eligible mid-month non-manual lines or remove post-exit non-manual lines;
 *          leave manual lines untouched with audit flag so transition blocks for review.
 * - LOCKED / PROCESSED: never mutate lines/totals; log sanitized audit flagging payment block.
 * - PAID: never mutate historical payment or trigger automatic recovery; emit deduplicated
 *         SUPER_ADMIN notifications and sanitized audit for manual recovery review.
 */
export async function handleBackdatedExitPayrollImpact(
  tx: Prisma.TransactionClient,
  params: {
    employeeId: string
    companyIds: readonly string[]
    exitDate: Date
    actorUserId: string
    trigger: BackdatedExitTrigger
  }
): Promise<BackdatedExitImpactResult> {
  const uniqueCompanyIds = Array.from(new Set(params.companyIds)).filter(Boolean)
  if (uniqueCompanyIds.length === 0) {
    return { impactedRuns: [], blockedRunIds: [], paidAlertRunIds: [] }
  }

  const companies = await tx.company.findMany({
    where: { id: { in: uniqueCompanyIds } },
    select: { id: true, timezone: true },
  })
  const timeZoneByCompany = new Map<string, string>()
  let minExitYear = Number.MAX_SAFE_INTEGER
  let minExitMonth = 12

  for (const cid of uniqueCompanyIds) {
    const tz = companies.find((c) => c.id === cid)?.timezone || DEFAULT_TIMEZONE
    timeZoneByCompany.set(cid, tz)
    const key = normalizeDateKey(params.exitDate, tz)
    const y = parseInt(key.slice(0, 4), 10)
    const m = parseInt(key.slice(5, 7), 10)
    if (y < minExitYear || (y === minExitYear && m < minExitMonth)) {
      minExitYear = y
      minExitMonth = m
    }
  }

  const candidateRuns = await tx.payrollRun.findMany({
    where: {
      companyId: { in: uniqueCompanyIds },
      lines: { some: { employeeId: params.employeeId } },
      OR: [
        { year: { gt: minExitYear } },
        { year: minExitYear, month: { gte: minExitMonth } },
      ],
    },
    select: {
      id: true,
      companyId: true,
      month: true,
      year: true,
      status: true,
    },
  })

  // Lock impacted runs in deterministic ascending ID order to avoid deadlocks.
  const sortedRuns = [...candidateRuns].sort((a, b) => a.id.localeCompare(b.id))
  const impactedRuns: BackdatedExitImpactItem[] = []
  const blockedRunIds: string[] = []
  const paidAlertRunIds: string[] = []
  const coveredRunPeriodKeys = new Set<string>()
  const auditAction = auditActionForTrigger(params.trigger)

  let cachedSuperAdminUserIds: string[] | null = null
  const getSuperAdminUserIds = async (): Promise<string[]> => {
    if (cachedSuperAdminUserIds === null) {
      const rows = await tx.user.findMany({
        where: { role: ROLES.SUPER_ADMIN, isActive: true },
        select: { id: true },
      })
      cachedSuperAdminUserIds = rows.map((u) => u.id)
    }
    return cachedSuperAdminUserIds
  }

  for (const candidate of sortedRuns) {
    const lockedRun = await lockPayrollRunRow(tx, candidate.id)
    if (!lockedRun) continue

    const tz = timeZoneByCompany.get(lockedRun.companyId) || DEFAULT_TIMEZONE
    const impactType = classifyExitPayrollImpact(
      lockedRun.year,
      lockedRun.month,
      params.exitDate,
      tz
    )
    if (impactType === 'PRE_EXIT') continue

    const exitKey = normalizeDateKey(params.exitDate, tz)
    coveredRunPeriodKeys.add(`${lockedRun.companyId}:${lockedRun.year}:${lockedRun.month}`)

    if (lockedRun.status === PAYROLL_STATUS.DRAFT) {
      const existingLine = await tx.payrollLine.findUnique({
        where: {
          runId_employeeId: {
            runId: lockedRun.id,
            employeeId: params.employeeId,
          },
        },
        select: {
          id: true,
          isManual: true,
          componentBreakdown: true,
        },
      })
      if (!existingLine) continue

      if (isManualPayrollLine(existingLine)) {
        await logAudit(
          tx,
          params.actorUserId,
          auditAction,
          'PayrollRun',
          lockedRun.id,
          {
            companyId: lockedRun.companyId,
            employeeId: params.employeeId,
            exitDate: exitKey,
            month: lockedRun.month,
            year: lockedRun.year,
            status: lockedRun.status,
            impactType,
            reviewRequired: true,
            reason: 'manual_line_preserved',
            autoRecovery: false,
            trigger: params.trigger,
          },
          { companyId: lockedRun.companyId }
        )
        impactedRuns.push({
          runId: lockedRun.id,
          companyId: lockedRun.companyId,
          month: lockedRun.month,
          year: lockedRun.year,
          status: lockedRun.status,
          impactType,
          outcome: 'DRAFT_MANUAL_REVIEW',
        })
        continue
      }

      if (impactType === 'POST_EXIT') {
        await tx.payrollLine.delete({ where: { id: existingLine.id } })
        const agg = await tx.payrollLine.aggregate({
          where: { runId: lockedRun.id },
          _sum: {
            gross: true,
            deductions: true,
            statutory: true,
            net: true,
          },
        })
        await tx.payrollRun.update({
          where: { id: lockedRun.id },
          data: {
            totalGross: agg._sum.gross ?? new Prisma.Decimal('0.00'),
            totalDeductions: agg._sum.deductions ?? new Prisma.Decimal('0.00'),
            totalStatutory: agg._sum.statutory ?? new Prisma.Decimal('0.00'),
            totalNet: agg._sum.net ?? new Prisma.Decimal('0.00'),
          },
        })
        await logAudit(
          tx,
          params.actorUserId,
          auditAction,
          'PayrollRun',
          lockedRun.id,
          {
            companyId: lockedRun.companyId,
            employeeId: params.employeeId,
            exitDate: exitKey,
            month: lockedRun.month,
            year: lockedRun.year,
            status: lockedRun.status,
            impactType,
            action: 'REMOVED_POST_EXIT_LINE',
            autoRecovery: false,
            trigger: params.trigger,
          },
          { companyId: lockedRun.companyId }
        )
        impactedRuns.push({
          runId: lockedRun.id,
          companyId: lockedRun.companyId,
          month: lockedRun.month,
          year: lockedRun.year,
          status: lockedRun.status,
          impactType,
          outcome: 'DRAFT_REMOVED',
        })
        continue
      }

      // MID_MONTH_EXIT on non-manual DRAFT line: recalculate via existing engine rules
      try {
        await recalculateDraftEmployeeLine(tx, {
          run: lockedRun,
          employeeId: params.employeeId,
          userId: params.actorUserId,
          trigger: `BACKDATED_EXIT_${params.trigger}`,
        })
        impactedRuns.push({
          runId: lockedRun.id,
          companyId: lockedRun.companyId,
          month: lockedRun.month,
          year: lockedRun.year,
          status: lockedRun.status,
          impactType,
          outcome: 'DRAFT_RECALCULATED',
        })
      } catch (err) {
        if (err instanceof ApiError || err instanceof PayrollCalculationError) {
          await logAudit(
            tx,
            params.actorUserId,
            auditAction,
            'PayrollRun',
            lockedRun.id,
            {
              companyId: lockedRun.companyId,
              employeeId: params.employeeId,
              exitDate: exitKey,
              month: lockedRun.month,
              year: lockedRun.year,
              status: lockedRun.status,
              impactType,
              reviewRequired: true,
              action: 'DRAFT_RECALC_FAILED',
              autoRecovery: false,
              trigger: params.trigger,
            },
            { companyId: lockedRun.companyId }
          )
          impactedRuns.push({
            runId: lockedRun.id,
            companyId: lockedRun.companyId,
            month: lockedRun.month,
            year: lockedRun.year,
            status: lockedRun.status,
            impactType,
            outcome: 'DRAFT_RECALC_FAILED',
          })
          continue
        }
        throw err
      }
      continue
    }

    if (
      lockedRun.status === PAYROLL_STATUS.LOCKED ||
      lockedRun.status === PAYROLL_STATUS.PROCESSED
    ) {
      const alreadyAudited = await hasExistingBackdatedExitAudit(tx, {
        companyId: lockedRun.companyId,
        entity: 'PayrollRun',
        entityId: lockedRun.id,
        employeeId: params.employeeId,
        exitKey,
        status: lockedRun.status,
      })
      if (!alreadyAudited) {
        await logAudit(
          tx,
          params.actorUserId,
          auditAction,
          'PayrollRun',
          lockedRun.id,
          {
            companyId: lockedRun.companyId,
            employeeId: params.employeeId,
            exitDate: exitKey,
            month: lockedRun.month,
            year: lockedRun.year,
            status: lockedRun.status,
            impactType,
            reviewRequired: true,
            paymentBlocked: true,
            autoRecovery: false,
            trigger: params.trigger,
          },
          { companyId: lockedRun.companyId }
        )
      }
      blockedRunIds.push(lockedRun.id)
      impactedRuns.push({
        runId: lockedRun.id,
        companyId: lockedRun.companyId,
        month: lockedRun.month,
        year: lockedRun.year,
        status: lockedRun.status,
        impactType,
        outcome: 'BLOCKED_FOR_REVIEW',
      })
      continue
    }

    if (lockedRun.status === PAYROLL_STATUS.PAID) {
      const superAdminUserIds = await getSuperAdminUserIds()
      await createDeduplicatedSuperAdminAlert(tx, {
        superAdminUserIds,
        runId: lockedRun.id,
        employeeId: params.employeeId,
        month: lockedRun.month,
        year: lockedRun.year,
        exitKey,
      })
      const alreadyAudited = await hasExistingBackdatedExitAudit(tx, {
        companyId: lockedRun.companyId,
        entity: 'PayrollRun',
        entityId: lockedRun.id,
        employeeId: params.employeeId,
        exitKey,
        status: lockedRun.status,
      })
      if (!alreadyAudited) {
        await logAudit(
          tx,
          params.actorUserId,
          auditAction,
          'PayrollRun',
          lockedRun.id,
          {
            companyId: lockedRun.companyId,
            employeeId: params.employeeId,
            exitDate: exitKey,
            month: lockedRun.month,
            year: lockedRun.year,
            status: lockedRun.status,
            impactType,
            reviewRequired: true,
            autoRecovery: false,
            trigger: params.trigger,
          },
          { companyId: lockedRun.companyId }
        )
      }
      paidAlertRunIds.push(lockedRun.id)
      impactedRuns.push({
        runId: lockedRun.id,
        companyId: lockedRun.companyId,
        month: lockedRun.month,
        year: lockedRun.year,
        status: lockedRun.status,
        impactType,
        outcome: 'PAID_ALERTED',
      })
    }
  }

  // Flag legacy Payroll rows not already covered by PayrollRun(s) for all exiting companies.
  // For multi-company exits, avoid attributing legacy Payroll (no companyId column) to one company.
  const legacyRows = await tx.payroll.findMany({
    where: {
      employeeId: params.employeeId,
      status: {
        in: [PAYROLL_STATUS.LOCKED, PAYROLL_STATUS.PROCESSED, PAYROLL_STATUS.PAID],
      },
      OR: [
        { year: { gt: minExitYear } },
        { year: minExitYear, month: { gte: minExitMonth } },
      ],
    },
    select: { id: true, month: true, year: true, status: true },
  })

  const auditCompanyId = uniqueCompanyIds.length === 1 ? uniqueCompanyIds[0] : null
  for (const legacy of legacyRows) {
    const uncoveredCompanyIds = uniqueCompanyIds.filter(
      (cid) => !coveredRunPeriodKeys.has(`${cid}:${legacy.year}:${legacy.month}`)
    )
    if (uncoveredCompanyIds.length === 0) continue

    let impactType: ExitPayrollImpactType = 'PRE_EXIT'
    let resolvedTz = timeZoneByCompany.get(uncoveredCompanyIds[0]) || DEFAULT_TIMEZONE
    for (const cid of uncoveredCompanyIds) {
      const tz = timeZoneByCompany.get(cid) || DEFAULT_TIMEZONE
      const candidateImpact = classifyExitPayrollImpact(
        legacy.year,
        legacy.month,
        params.exitDate,
        tz
      )
      if (candidateImpact === 'POST_EXIT') {
        impactType = 'POST_EXIT'
        resolvedTz = tz
        break
      }
      if (candidateImpact === 'MID_MONTH_EXIT') {
        impactType = 'MID_MONTH_EXIT'
        resolvedTz = tz
      }
    }
    if (impactType === 'PRE_EXIT') continue

    const exitKey = normalizeDateKey(params.exitDate, resolvedTz)
    const isPaymentBlocked =
      legacy.status === PAYROLL_STATUS.LOCKED || legacy.status === PAYROLL_STATUS.PROCESSED
    const alreadyAudited = await hasExistingBackdatedExitAudit(tx, {
      companyId: auditCompanyId,
      entity: 'Payroll',
      entityId: legacy.id,
      employeeId: params.employeeId,
      exitKey,
      status: legacy.status,
    })
    if (!alreadyAudited) {
      await logAudit(
        tx,
        params.actorUserId,
        auditAction,
        'Payroll',
        legacy.id,
        {
          ...(auditCompanyId
            ? { companyId: auditCompanyId }
            : { affectedCompanyIds: uncoveredCompanyIds }),
          employeeId: params.employeeId,
          exitDate: exitKey,
          month: legacy.month,
          year: legacy.year,
          status: legacy.status,
          impactType,
          reviewRequired: true,
          ...(isPaymentBlocked ? { paymentBlocked: true } : {}),
          autoRecovery: false,
          trigger: params.trigger,
        },
        auditCompanyId ? { companyId: auditCompanyId } : undefined
      )
    }
    if (legacy.status === PAYROLL_STATUS.PAID) {
      const superAdminUserIds = await getSuperAdminUserIds()
      await createDeduplicatedSuperAdminAlert(tx, {
        superAdminUserIds,
        runId: legacy.id,
        employeeId: params.employeeId,
        month: legacy.month,
        year: legacy.year,
        exitKey,
        entity: 'Payroll',
      })
    }
  }

  return { impactedRuns, blockedRunIds, paidAlertRunIds }
}
