import { Prisma } from '@prisma/client'
import { db } from '@/lib/db'
import { EXCLUDE_OWNER_EMPLOYEE_WHERE } from '@/lib/employees/owner-eligibility'
import { formatCsvCell } from '@/lib/validation'
import { assertExportRowLimit, MAX_EXPORT_ROWS } from './csv'
import type { DomainExporter } from './types'

const ATTENDANCE_HEADER = ['date', 'employeeCode', 'name', 'company', 'checkIn', 'checkOut', 'status', 'source']

export const attendanceExporter: DomainExporter = {
  type: 'attendance',
  async run(ctx) {
    const where: Prisma.AttendanceWhereInput = {
      employee: EXCLUDE_OWNER_EMPLOYEE_WHERE,
    }
    if (ctx.scopedIds) {
      where.companyId = { in: ctx.scopedIds }
    }
    if (ctx.fromDate && ctx.toDate) {
      where.date = { gte: ctx.fromDate, lte: ctx.toDate }
    }

    const rows = await db.attendance.findMany({
      where,
      orderBy: { date: 'asc' },
      include: {
        employee: { select: { employeeCode: true, user: { select: { name: true } } } },
        company: { select: { name: true } },
      },
      take: MAX_EXPORT_ROWS + 1,
    })

    assertExportRowLimit(rows.length)

    const dataLines = rows.map((r) => [
      formatCsvCell(r.date.toISOString().slice(0, 10)),
      formatCsvCell(r.employee.employeeCode),
      formatCsvCell(r.employee.user.name),
      formatCsvCell(r.company.name),
      formatCsvCell(r.checkIn ? r.checkIn.toISOString() : ''),
      formatCsvCell(r.checkOut ? r.checkOut.toISOString() : ''),
      formatCsvCell(r.isLop ? 'LOP' : r.status),
      formatCsvCell(r.source),
    ].join(','))

    return {
      header: ATTENDANCE_HEADER,
      dataLines,
      rowCount: rows.length,
    }
  },
}
