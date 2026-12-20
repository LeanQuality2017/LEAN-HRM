import { db } from '@/lib/db'
import {
  requireAuth,
  handle,
  ApiError,
  getAdministeredCompanyIds,
  assertCompanyInScope,
} from '@/lib/api-auth'
import { ADMIN_ROLES } from '@/lib/constants'
import { serializeMoney } from '@/lib/payroll/money'
import {
  deriveSalaryStructureLifecycleState,
  normalizeComponentCode,
} from '@/lib/payroll/salary-structure'
import { PRIVATE_NO_STORE_HEADERS } from '@/lib/payroll/salary-structure-api'
import { Prisma } from '@prisma/client'

const HUNDRED = new Prisma.Decimal('100')
const TWELVE = new Prisma.Decimal('12')
const ZERO = new Prisma.Decimal('0.00')

/**
 * GET /api/salary-structures/history?companyId=<id>&employeeId=<id>
 * Returns chronological approved salary revision history for ONE employee in ONE company.
 * Strictly SUPER_ADMIN and scoped COMPANY_ADMIN only. HR and EMPLOYEE are denied (403).
 *
 * Never includes rejected proposals or unapproved drafts as historical earned salary.
 * Never fabricates missing actors or timestamps.
 */
export async function GET(req: Request) {
  return handle(async () => {
    const auth = await requireAuth(ADMIN_ROLES)
    const url = new URL(req.url)
    const companyId = url.searchParams.get('companyId')?.trim() || ''
    const employeeId = url.searchParams.get('employeeId')?.trim() || ''

    if (!companyId || !employeeId) {
      throw new ApiError(400, 'companyId and employeeId query parameters are required')
    }

    const administeredIds = await getAdministeredCompanyIds(auth)
    assertCompanyInScope(companyId, administeredIds)

    const [company, employee] = await Promise.all([
      db.company.findUnique({
        where: { id: companyId },
        select: { id: true, code: true, name: true },
      }),
      db.employee.findUnique({
        where: { id: employeeId },
        select: {
          id: true,
          employeeCode: true,
          designation: true,
          user: { select: { name: true } },
          assignments: { select: { companyId: true } },
        },
      }),
    ])

    if (!company) throw new ApiError(404, 'Company not found')
    if (!employee) throw new ApiError(404, 'Employee not found')

    const totalDistinctCompanies = new Set(employee.assignments.map((a) => a.companyId)).size
    const isSingleCompanyEmployee = totalDistinctCompanies <= 1

    // Strict company isolation: only include company-owned structures, plus legacy
    // companyId=null ONLY when employee belongs unambiguously to this single company.
    const structuresAsc = await db.salaryStructure.findMany({
      where: {
        employeeId,
        OR: isSingleCompanyEmployee
          ? [{ companyId }, { companyId: null }]
          : [{ companyId }],
      },
      include: {
        components: true,
        approvedBy: { select: { id: true, name: true } },
      },
      orderBy: [{ effectiveFrom: 'asc' }, { versionNumber: 'asc' }],
    })

    const now = new Date()
    let prevGross: Prisma.Decimal | null = null

    const versionsAsc = structuresAsc.map((s, idx) => {
      let basic = ZERO
      let gross = ZERO
      let fixedDed = ZERO

      const components = s.components.map((c) => {
        const code = normalizeComponentCode(c.code || c.name)
        const isDeduction = c.type.toUpperCase() === 'DEDUCTION'
        if (isDeduction) {
          fixedDed = fixedDed.add(c.amount)
        } else {
          gross = gross.add(c.amount)
          if (code === 'BASIC') basic = basic.add(c.amount)
        }
        return {
          id: c.id,
          code,
          displayName: (c.displayName || c.name).trim(),
          type: isDeduction ? ('DEDUCTION' as const) : ('EARNING' as const),
          calculationType:
            c.calculationType === 'PERCENTAGE'
              ? ('PERCENTAGE' as const)
              : ('FIXED_AMOUNT' as const),
          percentageValue: c.percentageValue ? c.percentageValue.toFixed(4) : null,
          percentageBasis: c.percentageBasis,
          resolvedAmount: serializeMoney(c.amount),
        }
      })

      components.sort((a, b) => {
        if (a.type !== b.type) return a.type === 'EARNING' ? -1 : 1
        if (a.code === 'BASIC') return -1
        if (b.code === 'BASIC') return 1
        return a.displayName.localeCompare(b.displayName)
      })

      const isInitialSetup = idx === 0 || prevGross === null || prevGross.lessThanOrEqualTo(ZERO)
      const incrementAmount = isInitialSetup
        ? null
        : gross.sub(prevGross!).toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP)
      const incrementPercentage = isInitialSetup
        ? null
        : gross
            .sub(prevGross!)
            .div(prevGross!)
            .mul(HUNDRED)
            .toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP)
            .toFixed(2)

      const entry = {
        id: s.id,
        versionNumber: s.versionNumber,
        lifecycleState: deriveSalaryStructureLifecycleState(s, now),
        effectiveFrom: s.effectiveFrom.toISOString().slice(0, 10),
        effectiveTo: s.effectiveTo ? s.effectiveTo.toISOString().slice(0, 10) : null,
        isInitialSetup,
        monthlyBasic: serializeMoney(basic),
        monthlyGross: serializeMoney(gross),
        monthlyFixedDeductions: serializeMoney(fixedDed),
        annualizedGross: serializeMoney(gross.mul(TWELVE)),
        preStatutoryBalance: serializeMoney(gross.sub(fixedDed)),
        previousMonthlyGross: isInitialSetup ? null : serializeMoney(prevGross!),
        incrementAmount: incrementAmount === null ? null : serializeMoney(incrementAmount),
        incrementPercentage,
        approvedByName: s.approvedBy?.name ?? null,
        approvedAt: s.approvedAt ? s.approvedAt.toISOString() : null,
        changeReason: s.changeReason,
        isLegacyUnscoped: s.companyId === null,
        components,
      }

      prevGross = gross
      return entry
    })

    // Return newest first
    const versions = versionsAsc.reverse()

    return Response.json(
      {
        ok: true,
        data: {
          company,
          employee: {
            id: employee.id,
            employeeCode: employee.employeeCode,
            designation: employee.designation,
            name: employee.user.name,
          },
          versions,
        },
      },
      { headers: PRIVATE_NO_STORE_HEADERS }
    )
  })
}
