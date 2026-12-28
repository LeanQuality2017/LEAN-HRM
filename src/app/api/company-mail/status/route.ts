import { db } from '@/lib/db'
import { handle } from '@/lib/api-auth'
import { COMPANY_MAIL_FOLDER, ROLES } from '@/lib/constants'
import {
  COMPANY_MAIL_DISCLOSURE_TEXT,
  resolveCompanyMailActor,
} from '@/lib/company-mail/authz'
import { getZohoRegion } from '@/lib/company-mail/zoho'
import {
  getCompanyMailSyncIntervalMs,
  isCompanyMailBackgroundSyncEnabled,
} from '@/lib/company-mail/sync-schedule'

export async function GET() {
  return handle(async () => {
    const actor = await resolveCompanyMailActor()
    const auth = actor.auth

    let zohoRegion: string | null = null
    try {
      zohoRegion = getZohoRegion()
    } catch {
      zohoRegion = null
    }

    const canViewGlobal = auth.role === ROLES.SUPER_ADMIN
    const ownedAccountsWhere = actor.employeeId
      ? { employeeId: actor.employeeId }
      : { employeeId: null, userId: auth.userId }

    const [allCompanies, rawAssignedCompanies, accounts] = await Promise.all([
      canViewGlobal
        ? db.company.findMany({
            where: { isActive: true },
            select: { id: true, code: true, name: true, type: true },
            orderBy: { code: 'asc' },
          })
        : Promise.resolve([]),
      actor.employeeId
        ? db.employeeCompanyAssignment.findMany({
            where: {
              employeeId: actor.employeeId,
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
        : Promise.resolve(null),
      db.companyMailAccount.findMany({
        where: ownedAccountsWhere,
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
      }),
    ])

    const assignedCompanies = rawAssignedCompanies !== null
      ? rawAssignedCompanies
      : actor.isIndependentOwner
        ? allCompanies.map((company, index) => ({
            company,
            isPrimary: index === 0,
          }))
        : []

    const unreadRows = accounts.length
      ? await db.companyMailMessage.groupBy({
          by: ['mailAccountId'],
          where: {
            mailAccountId: { in: accounts.map((account) => account.id) },
            folder: COMPANY_MAIL_FOLDER.INBOX,
            isRead: false,
          },
          _count: { id: true },
        })
      : []
    const unreadByAccountId = new Map(
      unreadRows.map((row) => [row.mailAccountId, row._count.id])
    )
    const accountsWithUnread = accounts.map((account) => ({
      ...account,
      unreadCount: unreadByAccountId.get(account.id) ?? 0,
    }))
    const totalUnread = accountsWithUnread.reduce(
      (sum, account) => sum + account.unreadCount,
      0
    )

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
        accounts: accountsWithUnread,
        allCompanies,
        totalUnread,
        backgroundSync: {
          enabled: isCompanyMailBackgroundSyncEnabled(),
          intervalSeconds: Math.round(getCompanyMailSyncIntervalMs() / 1000),
        },
      },
    })
  })
}
