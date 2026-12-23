import { Prisma } from '@prisma/client'
import { db } from '@/lib/db'
import {
  assertCompanyInScope,
  getAdministeredCompanyIds,
  getEmployedCompanyIds,
  type AuthContext,
} from '@/lib/api-auth'

export const ANNOUNCEMENT_LIST_INCLUDE = {
  company: { select: { name: true, code: true } },
  createdBy: { select: { name: true } },
} as const satisfies Prisma.AnnouncementInclude

export const ANNOUNCEMENT_PAGE_INCLUDE = {
  company: { select: { code: true } },
  createdBy: { select: { name: true } },
} as const satisfies Prisma.AnnouncementInclude

export const DASHBOARD_ANNOUNCEMENT_INCLUDE = {
  company: { select: { code: true } },
} as const satisfies Prisma.AnnouncementInclude

export type AnnouncementListItemDTO = Prisma.AnnouncementGetPayload<{
  include: typeof ANNOUNCEMENT_LIST_INCLUDE
}>

export type AnnouncementPageItemDTO = Prisma.AnnouncementGetPayload<{
  include: typeof ANNOUNCEMENT_PAGE_INCLUDE
}>

export type DashboardAnnouncementDTO = Prisma.AnnouncementGetPayload<{
  include: typeof DASHBOARD_ANNOUNCEMENT_INCLUDE
}>

export interface AnnouncementCompanyOption {
  id: string
  name: string
}

export interface AnnouncementListParams {
  scopedIds: string[] | null
  companyId?: string | null
}

export interface AnnouncementsPageQueryInput {
  userId: string
  role: string
  employeeId: string | null | undefined
}

export interface AnnouncementsPageData {
  isSuperAdmin: boolean
  canPost: boolean
  announcements: AnnouncementPageItemDTO[]
  companies: AnnouncementCompanyOption[]
}

/**
 * Lists up to 50 non-archived announcements visible to the caller's scope.
 */
export async function listAnnouncements({
  scopedIds,
  companyId,
}: AnnouncementListParams): Promise<AnnouncementListItemDTO[]> {
  if (companyId) {
    assertCompanyInScope(companyId, scopedIds)
  }

  const where: Prisma.AnnouncementWhereInput = { archivedAt: null }
  if (companyId) {
    where.companyId = companyId
  } else if (scopedIds) {
    where.OR = [
      { companyId: null },
      { companyId: { in: scopedIds } },
    ]
  }

  return db.announcement.findMany({
    where,
    orderBy: { createdAt: 'desc' },
    take: 50,
    include: ANNOUNCEMENT_LIST_INCLUDE,
  })
}

/**
 * Loads up to 4 latest non-archived announcements for the Dashboard feed
 * using the caller's existing dashboard scope rules.
 */
export async function getDashboardAnnouncements(
  auth: AuthContext,
  selectedCompanyId?: string | null
): Promise<DashboardAnnouncementDTO[]> {
  let announcementWhere: Prisma.AnnouncementWhereInput = {}
  if (auth.role === 'SUPER_ADMIN') {
    announcementWhere = selectedCompanyId
      ? { OR: [{ companyId: null }, { companyId: selectedCompanyId }] }
      : {} // Group scope sees all announcements
  } else if (auth.role === 'COMPANY_ADMIN' || auth.role === 'HR') {
    const adminCids = await getAdministeredCompanyIds(auth)
    if (adminCids && adminCids.length > 0) {
      const scopedCids =
        selectedCompanyId && adminCids.includes(selectedCompanyId)
          ? [selectedCompanyId]
          : adminCids
      announcementWhere = { OR: [{ companyId: null }, { companyId: { in: scopedCids } }] }
    } else {
      announcementWhere = { companyId: null }
    }
  } else {
    // EMPLOYEE
    const employedCids = await getEmployedCompanyIds(auth)
    if (employedCids.length > 0) {
      announcementWhere = { OR: [{ companyId: null }, { companyId: { in: employedCids } }] }
    } else {
      announcementWhere = { companyId: null }
    }
  }

  return db.announcement.findMany({
    where: { ...announcementWhere, archivedAt: null },
    orderBy: { createdAt: 'desc' },
    take: 4,
    include: DASHBOARD_ANNOUNCEMENT_INCLUDE,
  })
}

/**
 * Loads announcements and audience companies for the /announcements page.
 * Preserves separation of duties: HR/COMPANY_ADMIN use UserCompanyScope;
 * non-admin staff use active EmployeeCompanyAssignment rows.
 */
export async function getAnnouncementsPageData({
  userId,
  role,
  employeeId,
}: AnnouncementsPageQueryInput): Promise<AnnouncementsPageData> {
  const isSuperAdmin = role === 'SUPER_ADMIN'
  const canPost = ['SUPER_ADMIN', 'COMPANY_ADMIN', 'HR'].includes(role)

  const companyScope = isSuperAdmin
    ? null
    : canPost
      ? (await db.userCompanyScope.findMany({ where: { userId }, select: { companyId: true } })).map((s) => s.companyId)
      : employeeId
        ? (await db.employeeCompanyAssignment.findMany({ where: { employeeId, isActive: true }, select: { companyId: true } })).map((a) => a.companyId)
        : []

  const scopeWhere: Prisma.AnnouncementWhereInput = isSuperAdmin
    ? {}
    : companyScope
      ? { OR: [{ companyId: null }, { companyId: { in: companyScope } }] }
      : {}

  const announcements = await db.announcement.findMany({
    where: { ...scopeWhere, archivedAt: null },
    orderBy: { createdAt: 'desc' },
    take: 50,
    include: ANNOUNCEMENT_PAGE_INCLUDE,
  })

  const companies = canPost
    ? role === 'SUPER_ADMIN'
      ? await db.company.findMany({ select: { id: true, name: true }, orderBy: { createdAt: 'asc' } })
      : await db.company.findMany({ where: { id: { in: companyScope?.length ? companyScope : [''] } }, select: { id: true, name: true } })
    : []

  return {
    isSuperAdmin,
    canPost,
    announcements,
    companies,
  }
}
