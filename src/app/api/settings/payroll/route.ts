import { Prisma } from '@prisma/client'
import { db } from '@/lib/db'
import {
  requireAuth,
  handle,
  ApiError,
  getAdministeredCompanyIds,
  assertCompanyInScope,
} from '@/lib/api-auth'
import { ADMIN_ROLES, AUDIT_ACTIONS } from '@/lib/constants'
import { validateBody } from '@/lib/validation'
import { logAudit } from '@/lib/audit'
import { getCompanyPayrollReadiness } from '@/lib/payroll/readiness'
import {
  AUTO_OVERTIME_PAYMENT_ALLOWED,
  schedulePayrollPolicySchema,
  parseEffectiveMonth,
  isFuturePayrollMonth,
  getCompanyPayrollPolicyState,
  getNextPayrollMonth,
  diffPolicyFields,
  deriveEffectiveLopDivisor,
  resolveEffectivePayRuleFromVersions,
} from '@/lib/payroll/policy'

/**
 * GET /api/settings/payroll?companyId=<id> (or ?company=<code>)
 * Read-only company payroll policy, future scheduled versions, audit history, and readiness aggregates.
 * Strictly SUPER_ADMIN and scoped COMPANY_ADMIN only. HR and EMPLOYEE are denied (403).
 */
export async function GET(req: Request) {
  return handle(async () => {
    const auth = await requireAuth(ADMIN_ROLES)
    const administeredIds = await getAdministeredCompanyIds(auth)

    const url = new URL(req.url)
    const companyIdParam = url.searchParams.get('companyId')?.trim() || null
    const companyCodeParam = url.searchParams.get('company')?.trim().toUpperCase() || null

    if (!companyIdParam && !companyCodeParam) {
      throw new ApiError(400, 'companyId or company query parameter is required')
    }

    const company = companyIdParam
      ? await db.company.findUnique({
          where: { id: companyIdParam },
          select: { id: true, code: true, name: true, type: true, timezone: true, isActive: true },
        })
      : await db.company.findUnique({
          where: { code: companyCodeParam! },
          select: { id: true, code: true, name: true, type: true, timezone: true, isActive: true },
        })

    if (!company) {
      // Avoid leaking existence of out-of-scope companies
      if (administeredIds !== null) {
        throw new ApiError(403, 'Forbidden: company out of scope')
      }
      throw new ApiError(404, 'Company not found')
    }

    assertCompanyInScope(company.id, administeredIds)

    const [policyState, readiness] = await Promise.all([
      getCompanyPayrollPolicyState(db, company.id, company.timezone),
      getCompanyPayrollReadiness(company.id),
    ])

    return Response.json(
      {
        ok: true,
        data: {
          company,
          policyState,
          readiness,
        },
      },
      {
        headers: {
          'Cache-Control': 'no-store, private',
        },
      }
    )
  })
}

/**
 * POST /api/settings/payroll
 * Schedules a future-effective CompanyPayRuleVersion for an authorized company.
 * Does NOT modify historical payroll, existing CompanyPayRule rows, or current-period payroll.
 * Transactional with advisory lock to prevent concurrent duplicate effective periods.
 */
export async function POST(req: Request) {
  return handle(async () => {
    const auth = await requireAuth(ADMIN_ROLES)
    const raw = await req.json().catch(() => null)
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
      throw new ApiError(400, 'Invalid JSON body')
    }

    const body = validateBody(schedulePayrollPolicySchema, raw)
    const administeredIds = await getAdministeredCompanyIds(auth)
    assertCompanyInScope(body.companyId, administeredIds)

    const company = await db.company.findUnique({
      where: { id: body.companyId },
      select: { id: true, code: true, name: true, timezone: true },
    })
    if (!company) {
      throw new ApiError(404, 'Company not found')
    }

    const now = new Date()
    if (!isFuturePayrollMonth(body.effectiveMonth, now, company.timezone)) {
      const nextAllowed = getNextPayrollMonth(now, company.timezone)
      throw new ApiError(
        400,
        `Effective period must be in a future payroll month (${nextAllowed} or later). Current and historical payroll periods cannot be altered.`,
        { field: 'effectiveMonth', minEffectiveMonth: nextAllowed }
      )
    }

    const effectiveFrom = parseEffectiveMonth(body.effectiveMonth)
    const lopDivisorDecimal =
      body.workingDaysBasis === 'FIXED_30' || !body.lopDivisor
        ? null
        : new Prisma.Decimal(body.lopDivisor)
    const otMultiplierDecimal = new Prisma.Decimal(body.otMultiplier)
    if (!AUTO_OVERTIME_PAYMENT_ALLOWED && otMultiplierDecimal.greaterThan(0)) {
      throw new ApiError(
        400,
        'Automatic overtime payment is disabled by approved organization policy. OT multiplier must be 0.00.',
        { field: 'otMultiplier' }
      )
    }

    const created = await db.$transaction(async (tx) => {
      // Serialize concurrent policy scheduling per company inside PostgreSQL
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`company_pay_rule_version:${company.id}`}))`

      // Prevent duplicate version for the same payroll period
      const duplicate = await tx.companyPayRuleVersion.findUnique({
        where: {
          companyId_effectiveFrom: {
            companyId: company.id,
            effectiveFrom,
          },
        },
        select: { id: true },
      })
      if (duplicate) {
        throw new ApiError(
          409,
          `A payroll policy is already scheduled for ${body.effectiveMonth}. Choose a different future month.`,
          { field: 'effectiveMonth' }
        )
      }

      // Compute audit diff against the policy effective immediately prior to effectiveFrom
      const [existingVersions, legacyRule] = await Promise.all([
        tx.companyPayRuleVersion.findMany({
          where: { companyId: company.id },
          orderBy: [{ effectiveFrom: 'desc' }, { createdAt: 'desc' }],
        }),
        tx.companyPayRule.findUnique({
          where: { companyId: company.id },
        }),
      ])

      const year = effectiveFrom.getUTCFullYear()
      const month = effectiveFrom.getUTCMonth() + 1
      const priorResolved = resolveEffectivePayRuleFromVersions(
        existingVersions,
        legacyRule,
        year,
        month
      )

      const version = await tx.companyPayRuleVersion.create({
        data: {
          companyId: company.id,
          workingDaysBasis: body.workingDaysBasis,
          lopDeductionMode: body.lopDeductionMode,
          lopDivisor: lopDivisorDecimal,
          otMultiplier: otMultiplierDecimal,
          payrollCutoffDay: body.payrollCutoffDay,
          regularisationWindowDays: body.regularisationWindowDays,
          currency: body.currency,
          timezone: body.timezone,
          effectiveFrom,
          changeReason: body.changeReason,
          createdById: auth.userId,
        },
        select: {
          id: true,
          companyId: true,
          workingDaysBasis: true,
          lopDeductionMode: true,
          lopDivisor: true,
          otMultiplier: true,
          payrollCutoffDay: true,
          regularisationWindowDays: true,
          currency: true,
          timezone: true,
          effectiveFrom: true,
          changeReason: true,
          createdAt: true,
        },
      })

      const newSnapshot = {
        workingDaysBasis: version.workingDaysBasis,
        lopDeductionMode: version.lopDeductionMode,
        lopDivisor: version.lopDivisor ? version.lopDivisor.toFixed(2) : null,
        effectiveLopDivisor: deriveEffectiveLopDivisor(version.workingDaysBasis, version.lopDivisor),
        otMultiplier: version.otMultiplier.toFixed(2),
        payrollCutoffDay: version.payrollCutoffDay,
        regularisationWindowDays: version.regularisationWindowDays,
        currency: version.currency,
        timezone: version.timezone,
      }

      const changedFields = diffPolicyFields(priorResolved, newSnapshot)

      await logAudit(
        tx,
        auth.userId,
        AUDIT_ACTIONS.PAYROLL_POLICY_SCHEDULE,
        'CompanyPayRuleVersion',
        version.id,
        {
          companyId: company.id,
          companyCode: company.code,
          effectiveMonth: body.effectiveMonth,
          changeReason: body.changeReason,
          changedFields,
          previousConfig: priorResolved
            ? {
                workingDaysBasis: priorResolved.workingDaysBasis,
                lopDeductionMode: priorResolved.lopDeductionMode,
                effectiveLopDivisor: priorResolved.effectiveLopDivisor,
                otMultiplier: priorResolved.otMultiplier,
                payrollCutoffDay: priorResolved.payrollCutoffDay,
                regularisationWindowDays: priorResolved.regularisationWindowDays,
                currency: priorResolved.currency,
                timezone: priorResolved.timezone,
              }
            : null,
          newConfig: {
            workingDaysBasis: newSnapshot.workingDaysBasis,
            lopDeductionMode: newSnapshot.lopDeductionMode,
            effectiveLopDivisor: newSnapshot.effectiveLopDivisor,
            otMultiplier: newSnapshot.otMultiplier,
            payrollCutoffDay: newSnapshot.payrollCutoffDay,
            regularisationWindowDays: newSnapshot.regularisationWindowDays,
            currency: newSnapshot.currency,
            timezone: newSnapshot.timezone,
          },
        }
      )

      return {
        ...version,
        effectiveMonth: body.effectiveMonth,
        lopDivisor: newSnapshot.lopDivisor,
        effectiveLopDivisor: newSnapshot.effectiveLopDivisor,
        otMultiplier: newSnapshot.otMultiplier,
        changedFields,
      }
    })

    return Response.json(
      { ok: true, data: created },
      { status: 201, headers: { 'Cache-Control': 'no-store, private' } }
    )
  })
}
