import type { Prisma } from '@prisma/client'
import { db } from '@/lib/db'
import { ApiError, assertCompanyInScope, getAdministeredCompanyIds, handle } from '@/lib/api-auth'
import { COMPANY_MAIL_FOLDERS, COMPANY_MAIL_STATUS, ROLES } from '@/lib/constants'
import { parsePaginationParams } from '@/lib/pagination'
import { requireActiveEmployeeId, requireCompanyMailActor } from '@/lib/company-mail/authz'

export async function GET(req: Request) {
  return handle(async () => {
    const auth = await requireCompanyMailActor()
    const url = new URL(req.url)
    const { page, pageSize, skip } = parsePaginationParams(url)

    const companyIdParam = url.searchParams.get('companyId')?.trim() || undefined
    const folderParam = url.searchParams.get('folder')?.trim().toUpperCase() || undefined
    const mailAccountIdParam = url.searchParams.get('mailAccountId')?.trim() || undefined
    const queryParam = url.searchParams.get('q')?.trim() || undefined

    if (folderParam && !(COMPANY_MAIL_FOLDERS as readonly string[]).includes(folderParam)) {
      throw new ApiError(400, 'Invalid folder filter; allowed: INBOX, SENT')
    }

    const where: Prisma.CompanyMailMessageWhereInput = {}

    if (auth.role === ROLES.SUPER_ADMIN) {
      const adminCompanyIds = await getAdministeredCompanyIds(auth)
      if (companyIdParam) {
        assertCompanyInScope(companyIdParam, adminCompanyIds)
        where.companyId = companyIdParam
      } else if (adminCompanyIds !== null) {
        where.companyId = { in: adminCompanyIds }
      }
      if (mailAccountIdParam) {
        where.mailAccountId = mailAccountIdParam
      }
    } else {
      // HR, COMPANY_ADMIN, EMPLOYEE: strictly own connected mailbox(es) only
      const employeeId = await requireActiveEmployeeId(auth)
      const ownConnectedAccounts = await db.companyMailAccount.findMany({
        where: {
          employeeId,
          status: COMPANY_MAIL_STATUS.CONNECTED,
          ...(companyIdParam ? { companyId: companyIdParam } : {}),
          ...(mailAccountIdParam ? { id: mailAccountIdParam } : {}),
        },
        select: { id: true, mailboxEmail: true },
      })

      if (ownConnectedAccounts.length === 0) {
        return Response.json({ ok: true, data: [], page, pageSize, total: 0 })
      }

      where.employeeId = employeeId
      where.OR = ownConnectedAccounts.map((acc) => {
        const email = acc.mailboxEmail.trim().toLowerCase()
        return {
          mailAccountId: acc.id,
          OR: [
            { fromAddress: { equals: email, mode: 'insensitive' } },
            { toAddresses: { has: email } },
            { ccAddresses: { has: email } },
          ],
        }
      })
    }

    if (folderParam) {
      where.folder = folderParam
    }

    if (queryParam) {
      const searchFilter: Prisma.CompanyMailMessageWhereInput = {
        OR: [
          { subject: { contains: queryParam, mode: 'insensitive' } },
          { fromAddress: { contains: queryParam, mode: 'insensitive' } },
          { toAddresses: { has: queryParam.toLowerCase() } },
          { ccAddresses: { has: queryParam.toLowerCase() } },
        ],
      }
      where.AND = where.AND ? [...(Array.isArray(where.AND) ? where.AND : [where.AND]), searchFilter] : [searchFilter]
    }

    const [total, items] = await Promise.all([
      db.companyMailMessage.count({ where }),
      db.companyMailMessage.findMany({
        where,
        select: {
          id: true,
          mailAccountId: true,
          companyId: true,
          employeeId: true,
          zohoMessageId: true,
          zohoFolderId: true,
          folder: true,
          fromAddress: true,
          toAddresses: true,
          ccAddresses: true,
          subject: true,
          hasAttachments: true,
          isRead: true,
          messageDate: true,
          syncStatus: true,
          company: { select: { id: true, code: true, name: true } },
          mailAccount: { select: { id: true, mailboxEmail: true, status: true } },
        },
        orderBy: { messageDate: 'desc' },
        skip,
        take: pageSize,
      }),
    ])

    return Response.json({ ok: true, data: items, page, pageSize, total })
  })
}
