import { EXCLUDE_OWNER_EMPLOYEE_WHERE } from '@/lib/employees/owner-eligibility'
import { Prisma } from '@prisma/client'
import { db } from '@/lib/db'
import { ApiError, assertCompanyInScope } from '@/lib/api-auth'
import { ASSET_ASSIGNMENT_OUTCOME } from '@/lib/constants'
import { isValidAssetCategory, isValidAssetStatus } from '@/lib/assets/status'

export const ASSET_COMPANY_SELECT = {
  id: true,
  code: true,
  name: true,
} as const satisfies Prisma.CompanySelect

export const ASSET_EMPLOYEE_SELECT = {
  id: true,
  employeeCode: true,
  status: true,
  user: { select: { name: true } },
} as const satisfies Prisma.EmployeeSelect

export const ASSET_SUMMARY_INCLUDE = {
  company: { select: ASSET_COMPANY_SELECT },
} as const satisfies Prisma.AssetInclude

export const ASSET_LIST_INCLUDE = {
  company: { select: ASSET_COMPANY_SELECT },
  assignments: {
    where: { outcome: ASSET_ASSIGNMENT_OUTCOME.ACTIVE },
    take: 1,
    select: {
      id: true,
      employeeId: true,
      issuedAt: true,
      issueCondition: true,
      acknowledgementRef: true,
      employee: {
        select: ASSET_EMPLOYEE_SELECT,
      },
    },
  },
} as const satisfies Prisma.AssetInclude

export const ASSET_DETAIL_INCLUDE = {
  company: { select: ASSET_COMPANY_SELECT },
  assignments: {
    orderBy: { issuedAt: 'desc' },
    include: {
      employee: {
        select: ASSET_EMPLOYEE_SELECT,
      },
      issuedBy: { select: { id: true, name: true } },
      closedBy: { select: { id: true, name: true } },
    },
  },
} as const satisfies Prisma.AssetInclude

export type AssetSummaryDTO = Prisma.AssetGetPayload<{
  include: typeof ASSET_SUMMARY_INCLUDE
}>

export type AssetListItemDTO = Prisma.AssetGetPayload<{
  include: typeof ASSET_LIST_INCLUDE
}>

export type AssetDetailDTO = Prisma.AssetGetPayload<{
  include: typeof ASSET_DETAIL_INCLUDE
}>

export interface AssetCompanyOption {
  id: string
  code: string
  name: string
}

export interface AssetEmployeeOption {
  id: string
  employeeCode: string
  name: string
  companyIds: string[]
}

export interface AssetRowDTO {
  id: string
  companyId: string
  assetTag: string
  category: string
  make: string | null
  model: string
  serialNumber: string | null
  status: string
  condition: string
  notes: string | null
  company: AssetCompanyOption
  assignments: Array<{
    id: string
    employeeId: string
    issuedAt: string
    issueCondition: string
    acknowledgementRef: string | null
    employee: {
      id: string
      employeeCode: string
      status: string
      user: { name: string }
    }
  }>
}

export interface AssetListParams {
  administeredIds: string[] | null
  companyId?: string | null
  status?: string | null
  category?: string | null
  employeeId?: string | null
  q?: string | null
  page: number
  pageSize: number
  skip: number
}

export interface AssetListResult {
  data: AssetListItemDTO[]
  page: number
  pageSize: number
  total: number
}

export interface AssetsPageQueryInput {
  role: string
  administeredCompanyIds: string[] | null
  companyId?: string
  status?: string
  q?: string
}

export interface AssetsPageData {
  companies: AssetCompanyOption[]
  employees: AssetEmployeeOption[]
  assets: AssetRowDTO[]
  filters: {
    companyId: string
    status: string
    q: string
  }
}

function applyAssetSearchFilter(where: Prisma.AssetWhereInput, q: string): void {
  where.OR = [
    { assetTag: { contains: q, mode: 'insensitive' } },
    { make: { contains: q, mode: 'insensitive' } },
    { model: { contains: q, mode: 'insensitive' } },
    { serialNumber: { contains: q, mode: 'insensitive' } },
  ]
}

/**
 * Paginated company-scoped list of assets for GET /api/assets.
 * Out-of-scope companyId fails with 403; empty administeredIds fails closed with [].
 */
export async function listAssets(params: AssetListParams): Promise<AssetListResult> {
  const {
    administeredIds,
    companyId = null,
    status = null,
    category = null,
    employeeId = null,
    q = null,
    page,
    pageSize,
    skip,
  } = params

  if (companyId) {
    assertCompanyInScope(companyId, administeredIds)
  }
  if (status && !isValidAssetStatus(status)) {
    throw new ApiError(400, 'Unknown asset status filter')
  }
  if (category && !isValidAssetCategory(category)) {
    throw new ApiError(400, 'Unknown asset category filter')
  }

  if (administeredIds !== null && administeredIds.length === 0) {
    return { data: [], page, pageSize, total: 0 }
  }

  const where: Prisma.AssetWhereInput = {}
  if (companyId) {
    where.companyId = companyId
  } else if (administeredIds !== null) {
    where.companyId = { in: administeredIds }
  }

  if (status) where.status = status
  if (category) where.category = category
  if (employeeId) {
    where.assignments = {
      some: { employeeId, outcome: ASSET_ASSIGNMENT_OUTCOME.ACTIVE },
    }
  }
  if (q) {
    applyAssetSearchFilter(where, q)
  }

  const [total, rows] = await Promise.all([
    db.asset.count({ where }),
    db.asset.findMany({
      where,
      skip,
      take: pageSize,
      orderBy: [{ createdAt: 'desc' }, { assetTag: 'asc' }],
      include: ASSET_LIST_INCLUDE,
    }),
  ])

  return { data: rows, page, pageSize, total }
}

/**
 * Fetches a single asset with full custody history.
 * Missing assets throw 404 before verifying administered company scope (403).
 */
export async function getAssetDetail(
  administeredIds: string[] | null,
  id: string
): Promise<AssetDetailDTO> {
  const asset = await db.asset.findUnique({
    where: { id },
    include: ASSET_DETAIL_INCLUDE,
  })

  if (!asset) {
    throw new ApiError(404, 'Asset not found')
  }
  assertCompanyInScope(asset.companyId, administeredIds)

  return asset
}

/**
 * Loads company-scoped assets, active companies, and assignable employees
 * for the Assets Server Component page.
 */
export async function getAssetsPageData(
  input: AssetsPageQueryInput
): Promise<AssetsPageData> {
  const { role, administeredCompanyIds } = input
  const isSuperAdmin = role === 'SUPER_ADMIN'

  const companyIdFilter = input.companyId?.trim() || ''
  const statusFilter =
    input.status && isValidAssetStatus(input.status) ? input.status : ''
  const q = input.q?.trim() || ''

  const companies = isSuperAdmin
    ? await db.company.findMany({
        where: { isActive: true },
        select: ASSET_COMPANY_SELECT,
        orderBy: { createdAt: 'asc' },
      })
    : administeredCompanyIds && administeredCompanyIds.length > 0
      ? await db.company.findMany({
          where: { id: { in: administeredCompanyIds }, isActive: true },
          select: ASSET_COMPANY_SELECT,
          orderBy: { createdAt: 'asc' },
        })
      : []

  const allowedCompanyIds = companies.map((c) => c.id)
  const hasEmptyAdminScope =
    !isSuperAdmin && (!administeredCompanyIds || administeredCompanyIds.length === 0)

  const where: Prisma.AssetWhereInput = {}
  if (!isSuperAdmin && !hasEmptyAdminScope && administeredCompanyIds) {
    // SSR preserves fallback to all administered companies when filter is out of scope
    if (companyIdFilter && administeredCompanyIds.includes(companyIdFilter)) {
      where.companyId = companyIdFilter
    } else {
      where.companyId = { in: administeredCompanyIds }
    }
  } else if (isSuperAdmin && companyIdFilter) {
    where.companyId = companyIdFilter
  }

  if (statusFilter) {
    where.status = statusFilter
  }
  if (q) {
    applyAssetSearchFilter(where, q)
  }

  const [rawAssets, rawEmployees] = await Promise.all([
    hasEmptyAdminScope
      ? Promise.resolve([])
      : db.asset.findMany({
          where,
          orderBy: [{ createdAt: 'desc' }, { assetTag: 'asc' }],
          take: 100,
          include: ASSET_LIST_INCLUDE,
        }),
    allowedCompanyIds.length > 0
      ? db.employee.findMany({
          where: {
            status: 'ACTIVE',
            ...EXCLUDE_OWNER_EMPLOYEE_WHERE,
            assignments: { some: { companyId: { in: allowedCompanyIds } } },
          },
          orderBy: { employeeCode: 'asc' },
          select: {
            id: true,
            employeeCode: true,
            user: { select: { name: true } },
            assignments: { select: { companyId: true } },
          },
        })
      : Promise.resolve([]),
  ])

  const assets: AssetRowDTO[] = rawAssets.map((a) => ({
    id: a.id,
    companyId: a.companyId,
    assetTag: a.assetTag,
    category: a.category,
    make: a.make,
    model: a.model,
    serialNumber: a.serialNumber,
    status: a.status,
    condition: a.condition,
    notes: a.notes,
    company: a.company,
    assignments: a.assignments.map((asg) => ({
      id: asg.id,
      employeeId: asg.employeeId,
      issuedAt: asg.issuedAt.toISOString(),
      issueCondition: asg.issueCondition,
      acknowledgementRef: asg.acknowledgementRef,
      employee: asg.employee,
    })),
  }))

  const employees: AssetEmployeeOption[] = rawEmployees.map((e) => ({
    id: e.id,
    employeeCode: e.employeeCode,
    name: e.user.name,
    companyIds: e.assignments.map((a) => a.companyId),
  }))

  return {
    companies,
    employees,
    assets,
    filters: {
      companyId: companyIdFilter,
      status: statusFilter,
      q,
    },
  }
}
