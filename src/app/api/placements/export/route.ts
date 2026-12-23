import { Prisma } from '@prisma/client'
import { db } from '@/lib/db'
import { requireAuth, handle, ApiError } from '@/lib/api-auth'
import { ADMIN_ROLES, AUDIT_ACTIONS, PLACEMENT_REFERRAL_STATUSES } from '@/lib/constants'
import { logAudit } from '@/lib/audit'
import { generateXlsxBuffer, type XlsxColumnDef } from '@/lib/shared/xlsx'
import { serializeMoney } from '@/lib/shared/money'
import { getPlacementActor, requirePlacementScope } from '@/lib/institute/placement-service'
import {
  buildPlacementExportSheet,
  getAuthorizedPlacementExportColumns,
  type PlacementExportRow,
} from '@/lib/institute/placement-export'
import { buildPlacementReferralSearchWhere } from '@/lib/institute/placement-query'

// GET /api/placements/export - Excel export restricted to Company Admin and Super Admin
export async function GET(req: Request) {
  return handle(async () => {
    const auth = await requireAuth(ADMIN_ROLES)
    const scopeIds = await requirePlacementScope(auth)
    const url = new URL(req.url)
    const companyId = url.searchParams.get('companyId')?.trim() ?? ''
    const status = url.searchParams.get('status')?.trim() ?? ''
    const hiringCompanyId = url.searchParams.get('hiringCompanyId')?.trim() ?? ''
    const q = url.searchParams.get('q')?.trim() ?? ''

    if (companyId && scopeIds !== null && !scopeIds.includes(companyId)) {
      throw new ApiError(403, 'Forbidden: company out of scope')
    }
    if (status && !(PLACEMENT_REFERRAL_STATUSES as readonly string[]).includes(status)) {
      throw new ApiError(400, 'Invalid referral status filter')
    }

    const actor = getPlacementActor(auth, scopeIds)
    const columnScopeId = companyId || scopeIds?.[0] || 'institute'
    const columns = getAuthorizedPlacementExportColumns(actor, columnScopeId)
    if (columns.length === 0) {
      throw new ApiError(403, 'Forbidden: placement export requires Company Admin or Super Admin')
    }

    const where: Prisma.PlacementReferralWhereInput = {
      ...(scopeIds === null ? {} : { companyId: { in: scopeIds } }),
      ...(companyId ? { companyId } : {}),
      ...(status ? { status } : {}),
      ...(hiringCompanyId ? { hiringCompanyId } : {}),
      ...(q ? buildPlacementReferralSearchWhere(q) : {}),
    }

    const rows = await db.placementReferral.findMany({
      where,
      orderBy: [{ referredAt: 'desc' }, { createdAt: 'desc' }],
      take: 10001,
      include: {
        student: { select: { code: true, name: true } },
        externalCandidate: { select: { code: true, name: true } },
        hiringCompany: { select: { name: true } },
        offers: {
          orderBy: { createdAt: 'desc' },
          select: { status: true, annualCtcInr: true },
        },
      },
    })
    if (rows.length > 10000) {
      throw new ApiError(400, 'Export exceeds maximum limit of 10,000 rows. Please narrow filters.')
    }

    const exportRows: PlacementExportRow[] = rows.map((referral) => {
      const acceptedOffer = referral.offers.find((offer) => offer.status === 'OFFER_ACCEPTED')
      const displayOffer = acceptedOffer ?? referral.offers[0] ?? null
      return {
        studentCode: referral.student?.code ?? referral.externalCandidate?.code ?? '',
        studentName: referral.student?.name ?? referral.externalCandidate?.name ?? '',
        hiringCompany: referral.hiringCompany?.name ?? referral.companyName,
        roleTitle: referral.role,
        status: referral.status,
        offerStatus: displayOffer?.status ?? '',
        actualJoiningDate: referral.actualJoiningDate,
        annualCtcInr:
          displayOffer?.annualCtcInr != null ? serializeMoney(displayOffer.annualCtcInr) : null,
      }
    })

    const sheet = buildPlacementExportSheet(exportRows, columns)
    const keys = sheet.header.map((_, index) => `c${index}`)
    const xlsxColumns: XlsxColumnDef<Record<string, string>>[] = sheet.header.map(
      (header, index) => ({
        key: keys[index],
        header,
        type: 'text',
        getValue: (row) => row[keys[index]] ?? '',
      })
    )
    const xlsxRows: Record<string, string>[] = sheet.rows.map((values) =>
      Object.fromEntries(values.map((value, index) => [keys[index], value]))
    )
    const buffer = generateXlsxBuffer(xlsxRows, xlsxColumns, 'Placements')

    await logAudit(db, auth.userId, AUDIT_ACTIONS.PLACEMENT_EXPORT, 'PlacementExport', null, {
      companyId: companyId || null,
      status: status || null,
      hiringCompanyId: hiringCompanyId || null,
      searchApplied: Boolean(q),
      rowCount: rows.length,
      columnCount: columns.length,
      includesSalary: columns.includes('annualCtcInr'),
      format: 'xlsx',
    })

    const dateStamp = new Date().toISOString().slice(0, 10)
    const filename = `unihr-placements-${dateStamp}.xlsx`
    return new Response(new Uint8Array(buffer), {
      status: 200,
      headers: {
        'Content-Type':
          'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        'Content-Disposition': `attachment; filename="${filename}"`,
        'Cache-Control': 'private, no-store',
        'X-Export-Filename': filename,
        'X-Export-Record-Count': String(rows.length),
        'X-Content-Type-Options': 'nosniff',
      },
    })
  })
}
