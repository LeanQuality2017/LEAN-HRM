import { Prisma } from '@prisma/client'
import { db } from '@/lib/db'
import { ApiError } from '@/lib/api-auth'
import { isPayrollEnabled } from '@/lib/feature-gates'
import { formatCsvCell } from '@/lib/validation'
import { serializeMoney, parseEarningsBreakdown } from '@/lib/payroll/money'
import { assertExportRowLimit, MAX_EXPORT_ROWS } from './csv'
import type { DomainExporter } from './types'

const PAYROLL_HEADER = [
  'companyCode',
  'runId',
  'month',
  'year',
  'source',
  'employeeCode',
  'name',
  'basic',
  'allowances',
  'gross',
  'lopDays',
  'lopDeduction',
  'overtime',
  'adjustments',
  'deductions',
  'statutory',
  'tds',
  'netPay',
  'status',
  'paidAt',
  'paymentMode',
  'paymentReference',
  'paidByName',
]

function parseBreakdownExtras(cb: string | null | undefined, isManual?: boolean | null) {
  if (!cb || isManual === true) return { lopDeduction: '', overtime: '', adjustments: '' }
  try {
    const parsed = JSON.parse(cb) as {
      isManual?: boolean
      attendance?: { lopDeduction?: string | number; otAmount?: string | number }
      adjustments?: Array<{ type?: string; amount?: string | number }>
    }
    if (parsed.isManual === true) return { lopDeduction: '', overtime: '', adjustments: '' }
    const lopDeduction = parsed.attendance?.lopDeduction != null ? serializeMoney(parsed.attendance.lopDeduction) : ''
    const overtime = parsed.attendance?.otAmount != null ? serializeMoney(parsed.attendance.otAmount) : ''
    let adjTotal = new Prisma.Decimal('0.00')
    if (Array.isArray(parsed.adjustments) && parsed.adjustments.length > 0) {
      for (const a of parsed.adjustments) {
        const amt = a.amount != null ? new Prisma.Decimal(a.amount.toString()) : new Prisma.Decimal('0.00')
        adjTotal = a.type === 'DEDUCTION' ? adjTotal.sub(amt) : adjTotal.add(amt)
      }
    }
    return {
      lopDeduction,
      overtime,
      adjustments: Array.isArray(parsed.adjustments) && parsed.adjustments.length > 0 ? serializeMoney(adjTotal) : '',
    }
  } catch {
    return { lopDeduction: '', overtime: '', adjustments: '' }
  }
}

export const payrollExporter: DomainExporter = {
  type: 'payroll',
  async run(ctx) {
    if (ctx.auth.role !== 'SUPER_ADMIN' && ctx.auth.role !== 'COMPANY_ADMIN') {
      throw new ApiError(403, 'Forbidden: Only Super Admin and Company Admin can export payroll')
    }
    if (!isPayrollEnabled()) {
      throw new ApiError(
        403,
        'Forbidden: payroll export is disabled outside approved demo environments until durable legal-entity and pay rules are configured'
      )
    }

    const companyIdFilter = ctx.searchParams.get('companyId') || undefined
    if (companyIdFilter && ctx.scopedIds && !ctx.scopedIds.includes(companyIdFilter)) {
      throw new ApiError(403, 'Forbidden: company out of scope')
    }

    const periodFilter = (() => {
      if (!ctx.from || !ctx.to) return null
      const [fy, fm] = ctx.from.split('-').map(Number)
      const [ty, tm] = ctx.to.split('-').map(Number)
      const fromYm = fy * 100 + fm
      const toYm = ty * 100 + tm
      return {
        inRange: (year: number, month: number) => {
          const ym = year * 100 + month
          return ym >= fromYm && ym <= toYm
        },
        runWhere: {
          AND: [
            { OR: [{ year: { gt: fy } }, { year: fy, month: { gte: fm } }] },
            { OR: [{ year: { lt: ty } }, { year: ty, month: { lte: tm } }] },
          ],
        } satisfies Prisma.PayrollRunWhereInput,
      }
    })()

    const lineWhere: Prisma.PayrollLineWhereInput = {
      run: {
        ...(companyIdFilter
          ? { companyId: companyIdFilter }
          : ctx.scopedIds
            ? { companyId: { in: ctx.scopedIds } }
            : {}),
        ...(periodFilter ? periodFilter.runWhere : {}),
      },
    }

    const v2Lines = await db.payrollLine.findMany({
      where: lineWhere,
      orderBy: [{ run: { year: 'desc' } }, { run: { month: 'desc' } }, { employee: { employeeCode: 'asc' } }],
      include: {
        run: {
          select: {
            id: true,
            companyId: true,
            month: true,
            year: true,
            status: true,
            paidAt: true,
            paymentMode: true,
            paymentReference: true,
            company: { select: { code: true } },
            paidBy: { select: { name: true } },
          },
        },
        employee: { select: { id: true, employeeCode: true, user: { select: { name: true } } } },
      },
      take: MAX_EXPORT_ROWS + 1,
    })

    assertExportRowLimit(v2Lines.length)

    const v2Keys = new Set<string>()
    const v2DataLines = v2Lines.map((l) => {
      v2Keys.add(`${l.employeeId}:${l.run.year}:${l.run.month}`)
      const earnings = parseEarningsBreakdown(l.componentBreakdown, {
        isManual: l.isManual,
        gross: l.gross,
      })
      const extras = parseBreakdownExtras(l.componentBreakdown, l.isManual)
      return [
        formatCsvCell(l.run.company.code),
        formatCsvCell(l.run.id),
        formatCsvCell(l.run.month),
        formatCsvCell(l.run.year),
        formatCsvCell('V2'),
        formatCsvCell(l.employee.employeeCode),
        formatCsvCell(l.employee.user.name),
        formatCsvCell(earnings.basic ?? ''),
        formatCsvCell(earnings.allowances ?? ''),
        formatCsvCell(serializeMoney(l.gross)),
        formatCsvCell(l.lopDays.toFixed(2)),
        formatCsvCell(extras.lopDeduction),
        formatCsvCell(extras.overtime),
        formatCsvCell(extras.adjustments),
        formatCsvCell(serializeMoney(l.deductions)),
        formatCsvCell(serializeMoney(l.statutory)),
        formatCsvCell(l.tds != null ? serializeMoney(l.tds) : ''),
        formatCsvCell(serializeMoney(l.net)),
        formatCsvCell(l.run.status),
        formatCsvCell(l.run.paidAt ? l.run.paidAt.toISOString() : ''),
        formatCsvCell(l.run.paymentMode ?? ''),
        formatCsvCell(l.run.paymentReference ?? ''),
        formatCsvCell(l.run.paidBy?.name ?? ''),
      ].join(',')
    })

    // Include historical legacy-only periods that have no V2 PayrollLine (no duplicates)
    const legacyWhere: Prisma.PayrollWhereInput = {}
    if (companyIdFilter) {
      legacyWhere.employee = { assignments: { some: { companyId: companyIdFilter } } }
    } else if (ctx.scopedIds) {
      legacyWhere.employee = { assignments: { some: { companyId: { in: ctx.scopedIds } } } }
    }
    const legacyCandidates = await db.payroll.findMany({
      where: legacyWhere,
      orderBy: [{ year: 'desc' }, { month: 'desc' }],
      include: {
        employee: { select: { id: true, employeeCode: true, user: { select: { name: true } } } },
        paidBy: { select: { name: true } },
      },
      take: MAX_EXPORT_ROWS + 1,
    })

    const legacyOnlyRows = legacyCandidates.filter((r) => {
      if (v2Keys.has(`${r.employeeId}:${r.year}:${r.month}`)) return false
      if (periodFilter && !periodFilter.inRange(r.year, r.month)) return false
      return true
    })

    assertExportRowLimit(v2DataLines.length + legacyOnlyRows.length)

    const legacyDataLines = legacyOnlyRows.map((r) => {
      const legacyGross = new Prisma.Decimal(r.basic.toString()).add(new Prisma.Decimal(r.allowances.toString()))
      return [
        formatCsvCell(''),
        formatCsvCell(''),
        formatCsvCell(r.month),
        formatCsvCell(r.year),
        formatCsvCell('LEGACY'),
        formatCsvCell(r.employee.employeeCode),
        formatCsvCell(r.employee.user.name),
        formatCsvCell(serializeMoney(r.basic)),
        formatCsvCell(serializeMoney(r.allowances)),
        formatCsvCell(serializeMoney(legacyGross)),
        formatCsvCell(''),
        formatCsvCell(''),
        formatCsvCell(''),
        formatCsvCell(''),
        formatCsvCell(serializeMoney(r.deductions)),
        formatCsvCell(''),
        formatCsvCell(''),
        formatCsvCell(serializeMoney(r.netPay)),
        formatCsvCell(r.status),
        formatCsvCell(r.paidAt ? r.paidAt.toISOString() : ''),
        formatCsvCell(r.paymentMode ?? ''),
        formatCsvCell(r.paymentReference ?? ''),
        formatCsvCell(r.paidBy?.name ?? ''),
      ].join(',')
    })

    const dataLines = [...v2DataLines, ...legacyDataLines]
    return {
      header: PAYROLL_HEADER,
      dataLines,
      rowCount: dataLines.length,
    }
  },
}
