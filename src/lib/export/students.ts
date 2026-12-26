import { Prisma } from '@prisma/client'
import { db } from '@/lib/db'
import { ApiError } from '@/lib/api-auth'
import { isInstituteEnabled } from '@/lib/feature-gates'
import { formatCsvCell } from '@/lib/validation'
import { getOptionalInstituteScope, buildInstituteCompanyFilter } from '@/lib/institute/scope'
import { assertExportRowLimit, MAX_EXPORT_ROWS } from './csv'
import type { DomainExporter } from './types'

const STUDENTS_HEADER = ['code', 'name', 'email', 'phone', 'qualification', 'status', 'course', 'batch', 'enrolledAt']

export const studentsExporter: DomainExporter = {
  type: 'students',
  async run(ctx) {
    if (!isInstituteEnabled()) {
      throw new ApiError(403, 'Forbidden: institute student export is disabled outside approved demo environments')
    }

    const viewParam = ctx.searchParams.get('view') ?? 'active'
    if (viewParam !== 'active' && viewParam !== 'archived' && viewParam !== 'all') {
      throw new ApiError(400, 'Invalid view parameter; expected active, archived, or all')
    }

    const instituteScope = await getOptionalInstituteScope(ctx.auth)
    if (instituteScope !== null && instituteScope.length === 0) {
      return {
        header: STUDENTS_HEADER,
        dataLines: [],
        rowCount: 0,
      }
    }

    const where: Prisma.StudentWhereInput = {
      ...buildInstituteCompanyFilter(instituteScope),
      ...(viewParam === 'active'
        ? { archivedAt: null }
        : viewParam === 'archived'
          ? { archivedAt: { not: null } }
          : {}),
    }
    if (ctx.fromDate && ctx.toDate) {
      where.createdAt = { gte: ctx.fromDate, lte: ctx.toDate }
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
      take: MAX_EXPORT_ROWS + 1,
    })

    assertExportRowLimit(rows.length)

    const dataLines = rows.map((r) => {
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

    return {
      header: STUDENTS_HEADER,
      dataLines,
      rowCount: rows.length,
    }
  },
}
