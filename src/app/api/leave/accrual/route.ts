import { EXCLUDE_OWNER_EMPLOYEE_WHERE } from '@/lib/employees/owner-eligibility'
import { db } from '@/lib/db'
import {
  requireAuth,
  handle,
  ApiError,
  getScopedCompanyIds,
  assertCompanyInScope,
} from '@/lib/api-auth'
import { HR_ROLES, AUDIT_ACTIONS, LEAVE_ACCRUAL_RUN_STATUS } from '@/lib/constants'
import { validateBody, leaveAccrualRunSchema } from '@/lib/validation'
import { logAudit } from '@/lib/audit'
import { redactErrorForLog } from '@/lib/log-safe'
import { toZonedParts } from '@/lib/shared/timezone'
import {
  formatAccrualPeriod,
  getConfiguredLedgerStartPeriod,
  isPeriodBeforeStart,
  requireConfiguredLedgerStartPeriod,
} from '@/lib/leave/accrual'
import { LeaveBalanceError } from '@/lib/leave/errors'
import {
  LeaveAccrualRunError,
  reconcileLeaveBalanceLedger,
  runMonthlyAccrual,
  type MonthlyAccrualResult,
} from '@/lib/leave/accrual-runner'

function hasRunModel(client: unknown): boolean {
  if (!client || typeof client !== 'object') return false
  const candidate = (client as { leaveAccrualRun?: { create?: unknown; update?: unknown } }).leaveAccrualRun
  return Boolean(candidate && typeof candidate.create === 'function' && typeof candidate.update === 'function')
}

function hasLedgerModel(client: unknown): boolean {
  if (!client || typeof client !== 'object') return false
  const candidate = (
    client as {
      leaveAccrualLedger?: { create?: unknown; findFirst?: unknown; findMany?: unknown; count?: unknown; groupBy?: unknown }
    }
  ).leaveAccrualLedger
  return Boolean(
    candidate &&
      typeof candidate.create === 'function' &&
      typeof candidate.findFirst === 'function' &&
      typeof candidate.findMany === 'function' &&
      typeof candidate.count === 'function' &&
      typeof candidate.groupBy === 'function'
  )
}

// GET /api/leave/accrual?companyId=&year= - list current LeaveBalance rows for scoped company + year
export async function GET(req: Request) {
  return handle(async () => {
    const auth = await requireAuth(HR_ROLES)
    const scopedIds = await getScopedCompanyIds(auth)
    const { searchParams } = new URL(req.url)

    const companyId = searchParams.get('companyId')?.trim() || ''
    if (!companyId) {
      throw new ApiError(400, 'companyId is required')
    }
    assertCompanyInScope(companyId, scopedIds)

    const company = await db.company.findUnique({
      where: { id: companyId },
      select: { id: true, isActive: true, timezone: true },
    })
    if (!company || !company.isActive) {
      throw new ApiError(404, 'Company not found')
    }

    const tz = company.timezone || 'Asia/Kolkata'
    const currentYear = toZonedParts(new Date().toISOString(), tz).year
    const yearParam = searchParams.get('year')?.trim()
    let year = currentYear
    if (yearParam) {
      const parsed = Number(yearParam)
      if (!Number.isInteger(parsed) || parsed < 2000 || parsed > 2100) {
        throw new ApiError(400, 'year must be an integer between 2000 and 2100')
      }
      year = parsed
    }

    const rows = await db.leaveBalance.findMany({
      where: {
        year,
        leaveType: { companyId },
        employee: EXCLUDE_OWNER_EMPLOYEE_WHERE,
      },
      select: {
        employeeId: true,
        credited: true,
        used: true,
        carriedForward: true,
        lapsed: true,
        lastAccruedMonth: true,
        employee: {
          select: {
            employeeCode: true,
            user: { select: { name: true } },
          },
        },
        leaveType: {
          select: { name: true },
        },
      },
      orderBy: [
        { employee: { employeeCode: 'asc' } },
        { leaveType: { name: 'asc' } },
      ],
      take: 500,
    })

    const data = rows.map((r) => ({
      employeeId: r.employeeId,
      employeeCode: r.employee.employeeCode,
      employeeName: r.employee.user.name,
      leaveTypeName: r.leaveType.name,
      credited: r.credited.toFixed(2),
      used: r.used.toFixed(2),
      carriedForward: r.carriedForward.toFixed(2),
      lapsed: r.lapsed.toFixed(2),
      lastAccruedMonth: r.lastAccruedMonth,
    }))

    return Response.json({ ok: true, data, year, companyId })
  })
}

// POST /api/leave/accrual - manual, audited, idempotent monthly leave accrual trigger
export async function POST(req: Request) {
  return handle(async () => {
    const auth = await requireAuth(HR_ROLES)
    const raw = await req.json().catch(() => null)
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
      throw new ApiError(400, 'Invalid JSON body')
    }

    const body = validateBody(leaveAccrualRunSchema, raw)
    const scopedIds = await getScopedCompanyIds(auth)
    assertCompanyInScope(body.companyId, scopedIds)

    const company = await db.company.findUnique({
      where: { id: body.companyId },
      select: { id: true, isActive: true, timezone: true },
    })
    if (!company || !company.isActive) {
      throw new ApiError(404, 'Company not found')
    }

    const tz = company.timezone || 'Asia/Kolkata'
    const nowZoned = toZonedParts(new Date().toISOString(), tz)
    if (
      body.year > nowZoned.year ||
      (body.year === nowZoned.year && body.month > nowZoned.month)
    ) {
      throw new ApiError(400, 'Cannot run accrual for a future period')
    }

    const dryRun = body.dryRun === true

    try {
      const startPeriod = dryRun
        ? getConfiguredLedgerStartPeriod()
        : requireConfiguredLedgerStartPeriod()
      if (startPeriod && isPeriodBeforeStart({ year: body.year, month: body.month }, startPeriod)) {
        throw new ApiError(
          400,
          `Accrual period ${formatAccrualPeriod({ year: body.year, month: body.month })} precedes configured ledger start period ${formatAccrualPeriod(startPeriod)}`
        )
      }
    } catch (err) {
      if (err instanceof LeaveBalanceError) {
        throw new ApiError(500, err.message)
      }
      throw err
    }

    let result: MonthlyAccrualResult
    let runId: string | undefined

    if (dryRun) {
      if (!hasLedgerModel(db)) {
        throw new ApiError(500, 'LeaveAccrualLedger model is required for leave accrual preview')
      }
      result = await runMonthlyAccrual({
        companyId: body.companyId,
        year: body.year,
        month: body.month,
        dryRun: true,
      })
    } else {
      if (!hasRunModel(db) || !hasLedgerModel(db)) {
        throw new ApiError(500, 'LeaveAccrualRun and LeaveAccrualLedger models are required for live leave accrual')
      }

      try {
        const recon = await reconcileLeaveBalanceLedger({
          companyId: body.companyId,
          year: body.year,
        })
        if (recon.mismatches.length > 0) {
          throw new ApiError(
            409,
            `Leave balances for ${body.companyId} (${body.year}) do not reconcile with LeaveAccrualLedger (${recon.mismatches.length} mismatch(es)). Snapshot opening legacy balances before running live accrual.`
          )
        }
      } catch (err) {
        if (err instanceof LeaveBalanceError) {
          throw new ApiError(500, err.message)
        }
        throw err
      }

      const runRow = await db.leaveAccrualRun.create({
        data: {
          companyId: body.companyId,
          year: body.year,
          month: body.month,
          dryRun: false,
          status: LEAVE_ACCRUAL_RUN_STATUS.RUNNING,
          startedById: auth.userId,
        },
        select: { id: true },
      })
      runId = runRow.id

      try {
        result = await runMonthlyAccrual({
          companyId: body.companyId,
          year: body.year,
          month: body.month,
          runId,
          actorUserId: auth.userId,
        })
      } catch (err) {
        if (err instanceof LeaveAccrualRunError) {
          const safeErr = redactErrorForLog(err.cause)
          const failStatus =
            err.writtenRecords > 0
              ? LEAVE_ACCRUAL_RUN_STATUS.PARTIAL_FAILED
              : LEAVE_ACCRUAL_RUN_STATUS.FAILED

          if (runId && hasRunModel(db)) {
            await db.leaveAccrualRun
              .update({
                where: { id: runId },
                data: {
                  status: failStatus,
                  totalEmployees: err.partialResult.totalEmployees,
                  processedRecords: err.partialResult.processedRecords,
                  creditedRecords: err.partialResult.creditedRecords,
                  skippedRecords: err.partialResult.skippedRecords,
                  writtenRecords: err.writtenRecords,
                  errorSummary: typeof safeErr.message === 'string' ? safeErr.message : 'Accrual run failed',
                  finishedAt: new Date(),
                },
              })
              .catch((runErr) => {
                console.error('[LEAVE_ACCRUAL_RUN_UPDATE_FAILED]', {
                  runId,
                  companyId: body.companyId,
                  year: body.year,
                  month: body.month,
                  error: redactErrorForLog(runErr),
                })
              })
          }

          if (err.writtenRecords > 0) {
            await logAudit(db, auth.userId, AUDIT_ACTIONS.LEAVE_ACCRUAL_RUN, 'Company', body.companyId, {
              dryRun: false,
              partial: true,
              runId,
              writtenRecords: err.writtenRecords,
              ...err.partialResult,
              error: safeErr.message,
              errorCode: safeErr.code,
            }).catch((auditErr) => {
              console.error('[LEAVE_ACCRUAL_AUDIT_FAILED]', {
                runId,
                writtenRecords: err.writtenRecords,
                ...err.partialResult,
                error: redactErrorForLog(auditErr),
              })
            })
          }
          throw err.cause
        }

        if (runId && hasRunModel(db)) {
          const safeErr = redactErrorForLog(err)
          await db.leaveAccrualRun
            .update({
              where: { id: runId },
              data: {
                status: LEAVE_ACCRUAL_RUN_STATUS.FAILED,
                errorSummary: typeof safeErr.message === 'string' ? safeErr.message : 'Accrual run failed',
                finishedAt: new Date(),
              },
            })
            .catch((runErr) => {
              console.error('[LEAVE_ACCRUAL_RUN_UPDATE_FAILED]', {
                runId,
                companyId: body.companyId,
                year: body.year,
                month: body.month,
                error: redactErrorForLog(runErr),
              })
            })
        }
        if (err instanceof LeaveBalanceError) {
          throw new ApiError(err.message.includes('do not reconcile') ? 409 : 500, err.message)
        }
        throw err
      }

      if (runId && hasRunModel(db)) {
        const writtenCount = await db.leaveAccrualLedger.count({ where: { runId } })
        await db.leaveAccrualRun
          .update({
            where: { id: runId },
            data: {
              status: LEAVE_ACCRUAL_RUN_STATUS.COMPLETED,
              totalEmployees: result.totalEmployees,
              processedRecords: result.processedRecords,
              creditedRecords: result.creditedRecords,
              skippedRecords: result.skippedRecords,
              writtenRecords: writtenCount,
              finishedAt: new Date(),
            },
          })
          .catch((runErr) => {
            console.error('[LEAVE_ACCRUAL_RUN_UPDATE_FAILED]', {
              runId,
              companyId: body.companyId,
              year: body.year,
              month: body.month,
              error: redactErrorForLog(runErr),
            })
            throw runErr
          })
      }
    }

    await logAudit(db, auth.userId, AUDIT_ACTIONS.LEAVE_ACCRUAL_RUN, 'Company', body.companyId, {
      dryRun,
      ...(runId ? { runId } : {}),
      ...result,
    }).catch((auditErr) => {
      console.error('[LEAVE_ACCRUAL_AUDIT_FAILED]', {
        dryRun,
        ...(runId ? { runId } : {}),
        ...result,
        error: redactErrorForLog(auditErr),
      })
      throw auditErr
    })

    return Response.json({ ok: true, data: { ...result, dryRun } })
  })
}
