import { db } from '@/lib/db'
import { handle } from '@/lib/api-auth'
import { ROLES } from '@/lib/constants'
import { COMPANY_MAIL_DISCLOSURE_TEXT, requireCompanyMailActor } from '@/lib/company-mail/authz'
import { getZohoRegion } from '@/lib/company-mail/zoho'

export async function GET() {
  return handle(async () => {
    const auth = await requireCompanyMailActor()

    let zohoRegion: string | null = null
    try {
      zohoRegion = getZohoRegion()
    } catch {
      zohoRegion = null
    }

    const assignedCompanies = auth.employeeId
      ? await db.employeeCompanyAssignment.findMany({
          where: {
            employeeId: auth.employeeId,
            company: { isActive: true },
          },
          select: {
            isPrimary: true,
            company: {
              select: { id: true, code: true, name: true, type: true },
            },
          },
          orderBy: [{ isPrimary: 'desc' }, { company: { code: 'asc' } }],
        })
      : []

    const accounts = auth.employeeId
      ? await db.companyMailAccount.findMany({
          where: { employeeId: auth.employeeId },
          select: {
            id: true,
            companyId: true,
            mailboxEmail: true,
            zohoRegion: true,
            status: true,
            connectedAt: true,
            lastSyncedAt: true,
            lastSyncStatus: true,
            lastSyncError: true,
            disconnectedAt: true,
            company: {
              select: { id: true, code: true, name: true },
            },
          },
          orderBy: { createdAt: 'asc' },
        })
      : []

    const canViewGlobal = auth.role === ROLES.SUPER_ADMIN
    const allCompanies = canViewGlobal
      ? await db.company.findMany({
          where: { isActive: true },
          select: { id: true, code: true, name: true, type: true },
          orderBy: { code: 'asc' },
        })
      : []

    return Response.json({
      ok: true,
      data: {
        disclosureText: COMPANY_MAIL_DISCLOSURE_TEXT,
        zohoRegion,
        canViewGlobal,
        assignedCompanies: assignedCompanies.map((a) => ({
          ...a.company,
          isPrimary: a.isPrimary,
        })),
        accounts,
        allCompanies,
      },
    })
  })
}
