import { resolveLegacyCompanyScope } from '@/lib/payroll/eligibility'
import { Prisma } from '@prisma/client'
import { db } from '@/lib/db'
import {
  requireAuth,
  handle,
  ApiError,
  getScopedCompanyIds,
  assertCompanyInScope,
  verifySuperadminStepUp,
  parseJsonBody,
  type AuthContext,
} from '@/lib/api-auth'
import { isPayrollEnabled } from '@/lib/feature-gates'
import { PAYROLL_STATUS, AUDIT_ACTIONS, ROLES } from '@/lib/constants'
import { logAudit } from '@/lib/audit'
import { validateBody, payrollCreateSchema, payrollUpdateSchema } from '@/lib/validation'
import { parsePaginationParams } from '@/lib/pagination'
import { parseEarningsBreakdown, serializeMoney } from '@/lib/payroll'
import {
  generatePayrollRun,
  transitionLegacyPayroll,
  transitionPayrollRun,
} from '@/lib/payroll/run-service'

// GET /api/payroll - list payroll runs and lines, paginated, tenant-scoped
export async function GET(req: Request) {
  return handle(async () => {
    const auth = await requireAuth()
    if (!isPayrollEnabled()) {
      return Response.json({ ok: true, data: [], page: 1, pageSize: 25, total: 0 })
    }

    const url = new URL(req.url)
    const companyId = url.searchParams.get('companyId')
    const month = url.searchParams.get('month')
    const year = url.searchParams.get('year')
    const runId = url.searchParams.get('runId')

    const scopedIds = await getScopedCompanyIds(auth)
    if (companyId) {
      assertCompanyInScope(companyId, scopedIds)
    }

    const isPayrollAdmin = auth.role === ROLES.SUPER_ADMIN || auth.role === ROLES.COMPANY_ADMIN
    if (runId && isPayrollAdmin) {
      const targetRun = await db.payrollRun.findUnique({
        where: { id: runId },
        select: { companyId: true },
      })
      if (targetRun) {
        assertCompanyInScope(targetRun.companyId, scopedIds)
      }
    }
    const { page, pageSize, skip } = parsePaginationParams(url)

    // Build PayrollLine query filter
    const whereLine: Prisma.PayrollLineWhereInput = {}

    if (!isPayrollAdmin) {
      // Non-admin employees, HR, and Managers see ONLY their own PAID payslips
      if (!auth.employeeId) {
        return Response.json({ ok: true, data: [], page, pageSize, total: 0 })
      }
      whereLine.employeeId = auth.employeeId
      whereLine.run = {
        status: PAYROLL_STATUS.PAID,
      }
    } else {
      if (companyId) {
        whereLine.run = { companyId }
      } else if (scopedIds) {
        whereLine.run = { companyId: { in: scopedIds } }
      }
    }

    if (runId) {
      whereLine.runId = runId
    }

    if (month || year) {
      whereLine.run = {
        ...((whereLine.run as Prisma.PayrollRunWhereInput) || {}),
        ...(month ? { month: Number(month) } : {}),
        ...(year ? { year: Number(year) } : {}),
      }
    }

    const [totalLines, lines] = await Promise.all([
      db.payrollLine.count({ where: whereLine }),
      db.payrollLine.findMany({
        where: whereLine,
        skip,
        take: pageSize,
        orderBy: { createdAt: 'desc' },
        include: {
          run: {
            select: {
              id: true,
              companyId: true,
              month: true,
              year: true,
              status: true,
              totalGross: true,
              totalNet: true,
              paymentMode: true,
              paymentReference: true,
              paidBy: { select: { id: true, name: true, email: true } },
            },
          },
          employee: {
            select: {
              id: true,
              employeeCode: true,
              user: { select: { name: true, email: true } },
              assignments: {
                select: {
                  id: true,
                  companyId: true,
                  isPrimary: true,
                  isActive: true,
                  company: { select: { name: true, code: true } },
                },
              },
            },
          },
        },
      }),
    ])

    // If new v2 lines exist, or when filtering by a specific V2 runId, never fall back to legacy rows
    if (totalLines > 0 || runId) {
      const serialized = lines.map((l) => {
        const { basic, allowances } = parseEarningsBreakdown(l.componentBreakdown, {
          isManual: l.isManual,
          gross: l.gross,
        })
        return {
          id: l.id,
          runId: l.runId,
          employeeId: l.employeeId,
          // money fields: string by contract (serializeMoney)
          gross: serializeMoney(l.gross),
          deductions: serializeMoney(l.deductions),
          statutory: serializeMoney(l.statutory),
          net: serializeMoney(l.net),
          // non-money metrics:
          daysPaid: Number(l.daysPaid),
          lopDays: Number(l.lopDays),
          componentBreakdown: l.componentBreakdown,
          // Legacy compatibility properties:
          basic,
          allowances,
          netPay: serializeMoney(l.net),
          status: l.run.status,
          month: l.run.month,
          year: l.run.year,
          paymentMode: l.run.paymentMode,
          paymentReference: l.run.paymentReference,
          paidBy: l.run.paidBy,
          employee: l.employee,
        }
      })

      return Response.json({ ok: true, data: serialized, page, pageSize, total: totalLines })
    }

    // Fallback: Query legacy Payroll table if no v2 lines present yet
    const whereLegacy: Prisma.PayrollWhereInput = {}
    if (!isPayrollAdmin) {
      if (!auth.employeeId) return Response.json({ ok: true, data: [], page, pageSize, total: 0 })
      whereLegacy.employeeId = auth.employeeId
      whereLegacy.status = PAYROLL_STATUS.PAID
    } else {
      if (companyId) {
        whereLegacy.employee = { assignments: { some: { companyId } } }
      } else if (scopedIds) {
        whereLegacy.employee = { assignments: { some: { companyId: { in: scopedIds } } } }
      }
    }

    if (month) whereLegacy.month = Number(month)
    if (year) whereLegacy.year = Number(year)

    const [totalLegacy, legacyData] = await Promise.all([
      db.payroll.count({ where: whereLegacy }),
      db.payroll.findMany({
        where: whereLegacy,
        orderBy: [{ year: 'desc' }, { month: 'desc' }],
        skip,
        take: pageSize,
        include: {
          paidBy: { select: { id: true, name: true, email: true } },
          employee: {
            select: {
              id: true,
              employeeCode: true,
              user: { select: { name: true, email: true } },
              assignments: {
                select: {
                  id: true,
                  companyId: true,
                  isPrimary: true,
                  isActive: true,
                  company: { select: { name: true, code: true } },
                },
              },
            },
          },
        },
      }),
    ])

    const serializedLegacy = legacyData.map((p) => ({
      ...p,
      // money fields: string by contract (serializeMoney)
      basic: serializeMoney(p.basic),
      allowances: serializeMoney(p.allowances),
      deductions: serializeMoney(p.deductions),
      netPay: serializeMoney(p.netPay),
    }))

    return Response.json({ ok: true, data: serializedLegacy, page, pageSize, total: totalLegacy })
  })
}

// POST /api/payroll - generate payroll run through engine (HR+)
export async function POST(req: Request) {
  return handle(async () => {
    const auth = await requireAuth([ROLES.SUPER_ADMIN, ROLES.COMPANY_ADMIN])
    if (!isPayrollEnabled()) {
      throw new ApiError(
        403,
        'Payroll generation is disabled outside approved demo environments until durable legal-entity and pay rules are configured'
      )
    }

    const body = validateBody(payrollCreateSchema, await parseJsonBody(req))
    const month = Number(body.month)
    const year = Number(body.year)

    const scopedIds = await getScopedCompanyIds(auth)
    if (body.companyId) {
      assertCompanyInScope(body.companyId, scopedIds)
    }

    const { run, linesCreated, skipped } = await generatePayrollRun({
      auth,
      scopedIds,
      companyId: body.companyId,
      month,
      year,
    })

    return Response.json({
      ok: true,
      data: {
        id: run.id,
        companyId: run.companyId,
        month: run.month,
        year: run.year,
        status: run.status,
        // money fields: string by contract (serializeMoney)
        totalGross: serializeMoney(run.totalGross),
        totalDeductions: serializeMoney(run.totalDeductions),
        totalStatutory: serializeMoney(run.totalStatutory),
        totalNet: serializeMoney(run.totalNet),
        created: linesCreated,
        skipped,
      },
    })
  })
}

// Read identifiers only before step-up. Never trust a body companyId or guess
// which employer owns a shared employee's legacy payroll.
async function paymentAuditCompany(id: string | null, runId: string | null) {
  if (runId) {
    const run = await db.payrollRun.findUnique({ where: { id: runId }, select: { companyId: true } })
    return run?.companyId ?? null
  }
  if (!id) return null
  if (!id.startsWith('line_')) {
    const run = await db.payrollRun.findUnique({ where: { id }, select: { companyId: true } })
    if (run) return run.companyId
  }
  const legacy = await db.payroll.findUnique({
    where: { id },
    select: {
      year: true, month: true,
      employee: { select: {
        status: true, joinedAt: true, exitDate: true,
        assignments: { select: { companyId: true, isActive: true, joinedAt: true, endedAt: true } },
      } },
    },
  })
  if (!legacy) return null
  return resolveLegacyCompanyScope(legacy.employee.assignments, legacy.employee, legacy).targetCompanyId
}

async function assertPaidStepUp(
  auth: AuthContext,
  rawBody: Record<string, unknown>,
  parsedEmail: string | undefined,
  entityId: string,
  companyId: string | null,
  req: Request
): Promise<void> {
  if (auth.role !== ROLES.SUPER_ADMIN) {
    await logAudit(db, auth.userId, AUDIT_ACTIONS.STEP_UP_FAILURE, 'Payroll', entityId, {
      companyId,
      reason: 'Only SUPER_ADMIN can mark payroll as PAID',
    }).catch(() => {})
    throw new ApiError(403, 'Forbidden: only Super Admin can mark payroll as PAID')
  }

  // Passwords must NEVER travel in headers; x-step-up-email and x-step-up-password are rejected.
  const stepUpEmail =
    typeof rawBody.email === 'string'
      ? rawBody.email.trim()
      : typeof parsedEmail === 'string'
        ? parsedEmail.trim()
        : ''
  const stepUpPassword = typeof rawBody.password === 'string' ? rawBody.password : ''

  if (!stepUpEmail || !stepUpPassword) {
    await logAudit(db, auth.userId, AUDIT_ACTIONS.STEP_UP_FAILURE, 'Payroll', entityId, {
      companyId,
      reason: 'Missing step-up credentials in request body',
    }).catch(() => {})
    throw new ApiError(
      403,
      'Forbidden: step-up authentication required (email and password must be provided in request body)'
    )
  }

  try {
    await verifySuperadminStepUp(auth, stepUpEmail, stepUpPassword, req, companyId)
  } catch (err) {
    if (err instanceof ApiError && err.status === 401) {
      throw new ApiError(403, err.message)
    }
    throw err
  }
}

// PATCH /api/payroll?id=&runId= - update run/process (COMPANY_ADMIN in scope, SUPER_ADMIN) or mark PAID (SUPER_ADMIN + step-up)
export async function PATCH(req: Request) {
  return handle(async () => {
    const auth = await requireAuth([ROLES.SUPER_ADMIN, ROLES.COMPANY_ADMIN])
    if (!isPayrollEnabled()) {
      throw new ApiError(
        403,
        'Payroll modification is disabled outside approved demo environments until durable legal-entity and pay rules are configured'
      )
    }

    const url = new URL(req.url)
    const rawId = url.searchParams.get('id')
    const rawRunId = url.searchParams.get('runId')
    const id = rawId?.trim() || null
    const runId = rawRunId?.trim() || null

    if (rawRunId !== null && !runId) {
      throw new ApiError(400, 'id or runId required')
    }
    if (!id && !runId) {
      throw new ApiError(400, 'id or runId required')
    }
    if (id && runId && id !== runId) {
      throw new ApiError(400, 'Conflicting id and runId parameters')
    }

    const rawJson = await parseJsonBody(req)
    const rawBody =
      rawJson && typeof rawJson === 'object' && !Array.isArray(rawJson)
        ? (rawJson as Record<string, unknown>)
        : {}
    const body = validateBody(payrollUpdateSchema, rawBody)

    if (body.status === PAYROLL_STATUS.PAID) {
      const companyId = await paymentAuditCompany(id, runId)
      await assertPaidStepUp(auth, rawBody, body.email, runId || id || 'unknown', companyId, req)
    }

    const scopedIds = await getScopedCompanyIds(auth)

    // Case 1: Operating on explicit runId (must resolve only an authorized PayrollRun)
    if (runId) {
      const existingRun = await db.payrollRun.findUnique({
        where: { id: runId },
        include: { lines: true },
      })
      if (!existingRun) {
        throw new ApiError(404, 'Payroll run not found')
      }
      if (scopedIds) {
        assertCompanyInScope(existingRun.companyId, scopedIds)
      }

      const { updatedRun, manualEmployeeCodes } = await transitionPayrollRun({
        auth,
        existingRun,
        body,
      })

      return Response.json({
        ok: true,
        data: {
          ...updatedRun,
          // money fields: string by contract (serializeMoney)
          totalGross: serializeMoney(updatedRun.totalGross),
          totalDeductions: serializeMoney(updatedRun.totalDeductions),
          totalStatutory: serializeMoney(updatedRun.totalStatutory),
          totalNet: serializeMoney(updatedRun.totalNet),
          manualLinesPreserved: manualEmployeeCodes.length,
          manualEmployeeCodes,
        },
      })
    }

    // Case 2: Operating via id (may be a PayrollRun id or legacy Payroll / PayrollLine id)
    const targetId = id!
    const existingRun = !targetId.startsWith('line_')
      ? await db.payrollRun.findUnique({
          where: { id: targetId },
          include: { lines: true },
        })
      : null

    if (existingRun) {
      if (scopedIds) {
        assertCompanyInScope(existingRun.companyId, scopedIds)
      }

      const { updatedRun, manualEmployeeCodes } = await transitionPayrollRun({
        auth,
        existingRun,
        body,
      })

      return Response.json({
        ok: true,
        data: {
          ...updatedRun,
          // money fields: string by contract (serializeMoney)
          totalGross: serializeMoney(updatedRun.totalGross),
          totalDeductions: serializeMoney(updatedRun.totalDeductions),
          totalStatutory: serializeMoney(updatedRun.totalStatutory),
          totalNet: serializeMoney(updatedRun.totalNet),
          manualLinesPreserved: manualEmployeeCodes.length,
          manualEmployeeCodes,
        },
      })
    }

    // Case 3: Operating on single legacy Payroll or PayrollLine record
    const updatedRec = await transitionLegacyPayroll({
      auth,
      scopedIds,
      targetId,
      body,
    })

    return Response.json({
      ok: true,
      data: {
        ...updatedRec,
        // money fields: string by contract (serializeMoney)
        basic: serializeMoney(updatedRec.basic),
        allowances: serializeMoney(updatedRec.allowances),
        deductions: serializeMoney(updatedRec.deductions),
        netPay: serializeMoney(updatedRec.netPay),
      },
    })
  })
}
