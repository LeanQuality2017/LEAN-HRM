import { Prisma } from '@prisma/client'
import { db } from '@/lib/db'
import { requireAuth, handle, ApiError, getScopedCompanyIds } from '@/lib/api-auth'
import { isPayrollEnabled, isInstituteEnabled } from '@/lib/feature-gates'
import { HR_ROLES, AUDIT_ACTIONS } from '@/lib/constants'
import { logAudit } from '@/lib/audit'
import { EXPORT_TYPES, exportQuerySchema, formatCsvCell } from '@/lib/validation'
import { getOptionalInstituteScope, buildInstituteCompanyFilter } from '@/lib/institute/scope'
import { serializeMoney } from '@/lib/shared/money'

// NOTE: Auth: HR_ROLES only (SUPER_ADMIN, COMPANY_ADMIN, HR).
// EMPLOYEE and MANAGER roles are rejected with HTTP 403 Forbidden.

export async function GET(req: Request, { params }: { params: Promise<{ type: string }> }) {
  return handle(async () => {
    // 1. Authorize caller - strictly HR_ROLES (SUPER_ADMIN, COMPANY_ADMIN, HR)
    const auth = await requireAuth(HR_ROLES)
    const { type } = await params

    if (!EXPORT_TYPES.includes(type as (typeof EXPORT_TYPES)[number])) {
      throw new ApiError(404, `Unknown export type: ${type}`)
    }

    const scopedIds = await getScopedCompanyIds(auth)
    const url = new URL(req.url)
    const rawFrom = url.searchParams.get('from') || undefined
    const rawTo = url.searchParams.get('to') || undefined

    const queryParsed = exportQuerySchema.safeParse({ from: rawFrom, to: rawTo })
    if (!queryParsed.success) {
      const issue = queryParsed.error.issues[0]
      throw new ApiError(400, `Invalid query parameter: ${issue?.message || 'invalid date'}`)
    }

    const { from, to } = queryParsed.data

    // Attendance and Fees require date range
    if (type === 'attendance' || type === 'fees') {
      if (!from || !to) {
        throw new ApiError(400, `from and to query parameters (YYYY-MM-DD) are required for ${type} export`)
      }
    }

    let fromDate: Date | undefined
    let toDate: Date | undefined

    if (from && to) {
      if (from > to) {
        throw new ApiError(400, 'from date cannot be after to date')
      }
      fromDate = new Date(`${from}T00:00:00.000Z`)
      toDate = new Date(`${to}T23:59:59.999Z`)

      const diffDays = Math.round((new Date(to).getTime() - new Date(from).getTime()) / 86400000) + 1
      if (diffDays > 366) {
        throw new ApiError(400, 'Date range cannot exceed 366 days')
      }
    }

    let header: string[] = []
    let dataLines: string[] = []
    let rowCount = 0

    if (type === 'attendance') {
      header = ['date', 'employeeCode', 'name', 'company', 'checkIn', 'checkOut', 'status', 'source']
      const where: Prisma.AttendanceWhereInput = {}
      if (scopedIds) {
        where.companyId = { in: scopedIds }
      }
      if (fromDate && toDate) {
        where.date = { gte: fromDate, lte: toDate }
      }

      const rows = await db.attendance.findMany({
        where,
        orderBy: { date: 'asc' },
        include: {
          employee: { select: { employeeCode: true, user: { select: { name: true } } } },
          company: { select: { name: true } },
        },
        take: 10001,
      })

      if (rows.length > 10000) {
        throw new ApiError(400, 'Export exceeds maximum limit of 10,000 rows. Please select a narrower date range.')
      }

      rowCount = rows.length
      dataLines = rows.map((r) => [
        formatCsvCell(r.date.toISOString().slice(0, 10)),
        formatCsvCell(r.employee.employeeCode),
        formatCsvCell(r.employee.user.name),
        formatCsvCell(r.company.name),
        formatCsvCell(r.checkIn ? r.checkIn.toISOString() : ''),
        formatCsvCell(r.checkOut ? r.checkOut.toISOString() : ''),
        formatCsvCell(r.isLop ? 'LOP' : r.status),
        formatCsvCell(r.source),
      ].join(','))
    } else if (type === 'payroll') {
      if (auth.role !== 'SUPER_ADMIN' && auth.role !== 'COMPANY_ADMIN') {
        throw new ApiError(403, 'Forbidden: Only Super Admin and Company Admin can export payroll')
      }
      if (!isPayrollEnabled()) {
        throw new ApiError(
          403,
          'Forbidden: payroll export is disabled outside approved demo environments until durable legal-entity and pay rules are configured'
        )
      }
      header = ['month', 'year', 'employeeCode', 'name', 'basic', 'allowances', 'deductions', 'netPay', 'status', 'paidAt', 'paymentMode', 'paymentReference', 'paidByName']
      const where: Prisma.PayrollWhereInput = {}
      if (scopedIds) {
        where.employee = { assignments: { some: { companyId: { in: scopedIds } } } }
      }
      if (fromDate && toDate) {
        where.createdAt = { gte: fromDate, lte: toDate }
      }

      const rows = await db.payroll.findMany({
        where,
        orderBy: [{ year: 'desc' }, { month: 'desc' }],
        include: {
          employee: { select: { employeeCode: true, user: { select: { name: true } } } },
          paidBy: { select: { name: true } },
        },
        take: 10001,
      })

      if (rows.length > 10000) {
        throw new ApiError(400, 'Export exceeds maximum limit of 10,000 rows. Please select a narrower date range.')
      }

      rowCount = rows.length
      dataLines = rows.map((r) => [
        formatCsvCell(r.month),
        formatCsvCell(r.year),
        formatCsvCell(r.employee.employeeCode),
        formatCsvCell(r.employee.user.name),
        formatCsvCell(serializeMoney(r.basic)),
        formatCsvCell(serializeMoney(r.allowances)),
        formatCsvCell(serializeMoney(r.deductions)),
        formatCsvCell(serializeMoney(r.netPay)),
        formatCsvCell(r.status),
        formatCsvCell(r.paidAt ? r.paidAt.toISOString() : ''),
        formatCsvCell(r.paymentMode ?? ''),
        formatCsvCell(r.paymentReference ?? ''),
        formatCsvCell(r.paidBy?.name ?? ''),
      ].join(','))
    } else if (type === 'students') {
      if (!isInstituteEnabled()) {
        throw new ApiError(403, 'Forbidden: institute student export is disabled outside approved demo environments')
      }
      header = ['code', 'name', 'email', 'phone', 'qualification', 'status', 'course', 'batch', 'enrolledAt']

      const viewParam = url.searchParams.get('view') ?? 'active'
      if (viewParam !== 'active' && viewParam !== 'archived' && viewParam !== 'all') {
        throw new ApiError(400, 'Invalid view parameter; expected active, archived, or all')
      }

      const instituteScope = await getOptionalInstituteScope(auth)
      if (instituteScope !== null && instituteScope.length === 0) {
        rowCount = 0
        dataLines = []
      } else {
        const where: Prisma.StudentWhereInput = {
          ...buildInstituteCompanyFilter(instituteScope),
          ...(viewParam === 'active'
            ? { archivedAt: null }
            : viewParam === 'archived'
              ? { archivedAt: { not: null } }
              : {}),
        }
        if (fromDate && toDate) {
          where.createdAt = { gte: fromDate, lte: toDate }
        }

        const rows = await db.student.findMany({
          where,
          orderBy: { code: 'asc' },
          include: {
            enrollments: {
              include: {
                batch: {
                  include: {
                    course: true,
                  },
                },
              },
              orderBy: { enrolledAt: 'desc' },
            },
          },
          take: 10001,
        })

        if (rows.length > 10000) {
          throw new ApiError(400, 'Export exceeds maximum limit of 10,000 rows. Please select a narrower date range.')
        }

        rowCount = rows.length
        dataLines = rows.map((r) => {
          const primaryEnroll = r.enrollments[0]
          return [
            formatCsvCell(r.code),
            formatCsvCell(r.name),
            formatCsvCell(r.email || ''),
            formatCsvCell(r.phone || ''),
            formatCsvCell(r.qualification || ''),
            formatCsvCell(r.status),
            formatCsvCell(primaryEnroll?.batch?.course?.name || ''),
            formatCsvCell(primaryEnroll?.batch?.name || ''),
            formatCsvCell(
              primaryEnroll?.enrolledAt
                ? primaryEnroll.enrolledAt.toISOString().slice(0, 10)
                : r.createdAt.toISOString().slice(0, 10)
            ),
          ].join(',')
        })
      }
    } else if (type === 'fees') {
      if (!isInstituteEnabled()) {
        throw new ApiError(403, 'Forbidden: institute fee export is disabled outside approved demo environments')
      }
      header = ['receiptNo', 'kind', 'status', 'paidAt', 'studentCode', 'studentName', 'amount', 'method', 'reference', 'receivedBy', 'note']

      const instituteScope = await getOptionalInstituteScope(auth)
      if (instituteScope !== null && instituteScope.length === 0) {
        rowCount = 0
        dataLines = []
      } else {
        const where: Prisma.FeePaymentWhereInput = {
          ...buildInstituteCompanyFilter(instituteScope),
          paidAt: { gte: fromDate!, lte: toDate! },
        }

        const rows = await db.feePayment.findMany({
          where,
          orderBy: { paidAt: 'desc' },
          include: {
            student: { select: { code: true, name: true } },
            receivedBy: { select: { name: true } },
          },
          take: 10001,
        })

        if (rows.length > 10000) {
          throw new ApiError(400, 'Export exceeds maximum limit of 10,000 rows. Please select a narrower date range.')
        }

        rowCount = rows.length
        dataLines = rows.map((r) => [
          formatCsvCell(r.invoiceNo),
          formatCsvCell(r.kind),
          formatCsvCell(r.status),
          formatCsvCell(r.paidAt.toISOString()),
          formatCsvCell(r.student.code),
          formatCsvCell(r.student.name),
          formatCsvCell(serializeMoney(r.amount)),
          formatCsvCell(r.method),
          formatCsvCell(r.referenceDisplay || r.reference || ''),
          formatCsvCell(r.receivedBy?.name || ''),
          formatCsvCell(r.note || ''),
        ].join(','))
      }
    }

    // 2. Audit log row for export action
    await logAudit(db, auth.userId, AUDIT_ACTIONS.EXPORT, 'Export', null, {
      type,
      from: from || null,
      to: to || null,
      rowCount,
    })

    // 3. Output CSV with UTF-8 BOM (\ufeff) and attachment header
    const csvContent = '\ufeff' + [header.join(','), ...dataLines].join('\r\n')
    const filename = from && to ? `unihr-${type}-${from}_${to}.csv` : `unihr-${type}-all.csv`

    return new Response(csvContent, {
      status: 200,
      headers: {
        'Content-Type': 'text/csv; charset=utf-8',
        'Content-Disposition': `attachment; filename="${filename}"`,
      },
    })
  })
}
