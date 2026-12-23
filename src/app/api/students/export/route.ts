import { db } from '@/lib/db'
import { logAudit } from '@/lib/audit'
import { AUDIT_ACTIONS } from '@/lib/constants'
import { requireAuth, handle, ApiError } from '@/lib/api-auth'
import { assertRecordInInstituteScope } from '@/lib/institute/scope'
import { requireStudentManagementScope } from '@/lib/institute/student-policy'
import {
  MISSING_INFO_FILTER_KEYS,
  type MissingInfoFilterKey,
} from '@/lib/institute/student-completion'
import {
  queryStudentsForExport,
  resolveStudentExportColumns,
  studentDirectoryQuerySchema,
} from '@/lib/institute/student-directory'
import {
  generateStudentsCsv,
  generateStudentsXlsx,
} from '@/lib/institute/student-export'

// GET /api/students/export - authenticated, company-scoped CSV or genuine XLSX student export
export async function GET(req: Request) {
  return handle(async () => {
    const auth = await requireAuth()
    const scopeIds = await requireStudentManagementScope(auth)

    const sp = new URL(req.url).searchParams
    const rawFormat = (sp.get('format') || 'csv').toLowerCase()
    if (rawFormat !== 'csv' && rawFormat !== 'xlsx') {
      throw new ApiError(400, 'Invalid format; expected csv or xlsx')
    }

    const rawTab = (sp.get('tab') || 'active').toLowerCase()
    if (rawTab === 'drafts') {
      throw new ApiError(400, 'Draft records cannot be exported as official student records')
    }
    if (rawTab !== 'active' && rawTab !== 'archived') {
      throw new ApiError(400, 'Invalid tab parameter; expected active or archived')
    }

    const rawScope = (sp.get('scope') || 'filtered').toLowerCase()
    if (rawScope !== 'selected' && rawScope !== 'filtered') {
      throw new ApiError(400, 'Invalid export scope; expected selected or filtered')
    }

    const selectedIdsRaw = sp.get('ids') || ''
    const selectedIds = selectedIdsRaw
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean)

    if (rawScope === 'selected') {
      if (selectedIds.length === 0) {
        throw new ApiError(400, 'Select at least one student to export')
      }
      if (selectedIds.length > 500) {
        throw new ApiError(400, 'Too many selected IDs in a single export request')
      }

      const targetRows = await db.student.findMany({
        where: { id: { in: selectedIds } },
        select: { id: true, companyId: true, archivedAt: true },
      })
      for (const row of targetRows) {
        assertRecordInInstituteScope(row, scopeIds, 'Student')
        const isArchived = row.archivedAt !== null
        if (rawTab === 'active' && isArchived) {
          throw new ApiError(400, 'Archived students cannot be exported under the Active view')
        }
        if (rawTab === 'archived' && !isArchived) {
          throw new ApiError(400, 'Active students cannot be exported under the Archived view')
        }
      }
      if (targetRows.length !== new Set(selectedIds).size) {
        throw new ApiError(404, 'One or more selected students were not found')
      }
    }

    const missingRaw = sp.get('missing')
    const missingList = missingRaw
      ? missingRaw
          .split(',')
          .map((s) => s.trim())
          .filter((s): s is MissingInfoFilterKey =>
            (MISSING_INFO_FILTER_KEYS as ReadonlyArray<string>).includes(s)
          )
      : undefined

    const parsedFilters = studentDirectoryQuerySchema.safeParse({
      tab: rawTab,
      page: 1,
      pageSize: 20,
      sortBy: sp.get('sortBy') || undefined,
      sortDir: sp.get('sortDir') || undefined,
      search: sp.get('search') || undefined,
      courseId: sp.get('courseId') || undefined,
      batchId: sp.get('batchId') || undefined,
      trainingStatus: sp.get('trainingStatus') || undefined,
      registrationSource: sp.get('registrationSource') || undefined,
      regDateFrom: sp.get('regDateFrom') || undefined,
      regDateTo: sp.get('regDateTo') || undefined,
      qualification: sp.get('qualification') || undefined,
      experienceType: sp.get('experienceType') || undefined,
      preferredLocation: sp.get('preferredLocation') || undefined,
      skill: sp.get('skill') || undefined,
      hasResume: sp.get('hasResume') || undefined,
      completionMin: sp.get('completionMin') || undefined,
      completionMax: sp.get('completionMax') || undefined,
      missing: missingList && missingList.length > 0 ? missingList : undefined,
      placedJoinedOnly: sp.get('placedJoinedOnly') === '1' ? true : undefined,
    })

    if (!parsedFilters.success) {
      throw new ApiError(400, parsedFilters.error.issues[0]?.message ?? 'Invalid export filters')
    }

    const requestedCols = (sp.get('columns') || '')
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean)

    const columns = resolveStudentExportColumns(requestedCols)
    const rows = await queryStudentsForExport(scopeIds, {
      tab: rawTab,
      scope: rawScope,
      selectedIds,
      filters: parsedFilters.data,
    })

    await logAudit(
      db,
      auth.userId,
      AUDIT_ACTIONS.EXPORT,
      'Student',
      undefined,
      `Exported ${rows.length} ${rawTab} student(s) (${rawScope}, ${rawFormat.toUpperCase()})`
    )

    const dateStamp = new Date().toISOString().slice(0, 10)
    const baseFilename = `students-${rawTab}-${dateStamp}`

    if (rawFormat === 'xlsx') {
      const buffer = generateStudentsXlsx(
        rows,
        columns,
        rawTab === 'archived' ? 'Archived Students' : 'Active Students'
      )
      return new Response(new Uint8Array(buffer), {
        status: 200,
        headers: {
          'Content-Type':
            'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
          'Content-Disposition': `attachment; filename="${baseFilename}.xlsx"`,
          'Cache-Control': 'private, no-store',
          'X-Content-Type-Options': 'nosniff',
        },
      })
    }

    const csvBuffer = generateStudentsCsv(rows, columns)
    return new Response(new Uint8Array(csvBuffer), {
      status: 200,
      headers: {
        'Content-Type': 'text/csv; charset=utf-8',
        'Content-Disposition': `attachment; filename="${baseFilename}.csv"`,
        'Cache-Control': 'private, no-store',
        'X-Content-Type-Options': 'nosniff',
      },
    })
  })
}
