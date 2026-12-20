import { db } from '@/lib/db'
import {
  requireAuth,
  handle,
  ApiError,
  getAdministeredCompanyIds,
  assertCompanyInScope,
} from '@/lib/api-auth'
import { ADMIN_ROLES, AUDIT_ACTIONS } from '@/lib/constants'
import { logAudit } from '@/lib/audit'
import { validateBody } from '@/lib/validation'
import {
  buildSalaryExportFilename,
  generateSalaryExportCsv,
  generateSalaryExportXlsx,
  loadSalaryExportDataset,
  salaryExportRequestSchema,
} from '@/lib/payroll/salary-export'
import { PRIVATE_NO_STORE_HEADERS } from '@/lib/payroll/salary-structure-api'

/**
 * POST /api/salary-structures/export
 *
 * Authoritative server-side salary structure export (XLSX default, CSV optional).
 * - mode: 'review' -> returns metadata summary + snapshotHash ONLY (zero salary amounts).
 * - mode: 'download' -> revalidates snapshotHash & permissions, logs audit event, streams file bytes.
 *
 * Permission Matrix:
 * - SUPER_ADMIN: authorized companies; ACTIVE, SCHEDULED, and HISTORICAL versions.
 * - COMPANY_ADMIN: administered companies only; ACTIVE and SCHEDULED versions (no HISTORICAL).
 * - HR / EMPLOYEE: strictly denied (403).
 */
export async function POST(req: Request) {
  return handle(async () => {
    const auth = await requireAuth(ADMIN_ROLES)

    const raw = await req.json().catch(() => null)
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
      throw new ApiError(400, 'Invalid JSON body')
    }

    const body = validateBody(salaryExportRequestSchema, raw)
    const administeredIds = await getAdministeredCompanyIds(auth)
    assertCompanyInScope(body.companyId, administeredIds)

    if (body.version === 'HISTORICAL' && auth.role !== 'SUPER_ADMIN') {
      await logAudit(
        db,
        auth.userId,
        AUDIT_ACTIONS.SALARY_STRUCTURE_EXPORT,
        'SalaryStructure',
        null,
        {
          companyId: body.companyId,
          format: body.format,
          scope: body.scope,
          version: body.version,
          selectedColumns: body.columns ?? null,
          reason: body.reason ?? null,
          result: 'DENIED_ROLE',
        }
      )
      throw new ApiError(403, 'Forbidden: Only Super Admin can export historical salary structures')
    }

    const dataset = await loadSalaryExportDataset(body, auth.role)

    if (body.mode === 'review') {
      return Response.json(
        {
          ok: true,
          data: {
            company: dataset.company,
            format: body.format,
            version: dataset.version,
            employeeCount: dataset.employeeCount,
            recordCount: dataset.recordCount,
            selectedColumns: dataset.columns,
            appliedFilters: dataset.appliedFilters,
            reason: body.reason?.trim() || null,
            snapshotHash: dataset.snapshotHash,
            businessDateKey: dataset.businessDateKey,
          },
        },
        { headers: PRIVATE_NO_STORE_HEADERS }
      )
    }

    if (
      body.expectedSnapshotHash &&
      body.expectedSnapshotHash !== dataset.snapshotHash
    ) {
      throw new ApiError(
        409,
        'The eligible salary dataset changed after your review. Please review the updated summary before exporting.'
      )
    }

    if (dataset.recordCount === 0) {
      throw new ApiError(400, 'No approved salary records match the selected export criteria.')
    }

    const filename = buildSalaryExportFilename(
      dataset.company.code,
      dataset.version,
      body.format,
      dataset.businessDateKey
    )

    const fileBuffer =
      body.format === 'xlsx'
        ? generateSalaryExportXlsx(dataset)
        : generateSalaryExportCsv(dataset)

    await logAudit(
      db,
      auth.userId,
      AUDIT_ACTIONS.SALARY_STRUCTURE_EXPORT,
      'SalaryStructure',
      null,
      {
        companyId: dataset.company.id,
        format: body.format,
        scope: body.scope,
        version: dataset.version,
        recordCount: dataset.recordCount,
        employeeCount: dataset.employeeCount,
        selectedColumns: dataset.columns,
        reason: body.reason?.trim() || null,
        result: 'GENERATED',
      }
    )

    const contentType =
      body.format === 'xlsx'
        ? 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
        : 'text/csv; charset=utf-8'

    return new Response(new Uint8Array(fileBuffer), {
      status: 200,
      headers: {
        'Content-Type': contentType,
        'Content-Disposition': `attachment; filename="${filename}"`,
        'Cache-Control': 'private, no-store',
        'X-Export-Filename': filename,
        'X-Export-Record-Count': String(dataset.recordCount),
        'X-Content-Type-Options': 'nosniff',
      },
    })
  })
}
