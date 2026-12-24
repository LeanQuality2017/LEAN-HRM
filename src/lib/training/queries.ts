import { EXCLUDE_OWNER_EMPLOYEE_WHERE } from '@/lib/employees/owner-eligibility'
import { Prisma } from '@prisma/client'
import { db } from '@/lib/db'
import { assertCompanyInScope } from '@/lib/api-auth'
import { ApiError } from '@/lib/api-auth'
import {
  TRAINING_CATEGORIES,
  TRAINING_STATUS,
  TRAINING_STATUSES,
} from '@/lib/constants'
import {
  deriveTrainingComplianceState,
  type DerivedComplianceState,
} from '@/lib/training/status'

export const TRAINING_RECORD_INCLUDE = {
  company: { select: { id: true, code: true, name: true } },
  employee: {
    select: {
      id: true,
      employeeCode: true,
      status: true,
      user: { select: { name: true } },
    },
  },
} as const satisfies Prisma.EmployeeTrainingInclude

export type TrainingRecordWithRelations = Prisma.EmployeeTrainingGetPayload<{
  include: typeof TRAINING_RECORD_INCLUDE
}>

export interface TrainingRecordDTO extends TrainingRecordWithRelations {
  complianceState: DerivedComplianceState
}

export interface TrainingCompanyOption {
  id: string
  code: string
  name: string
}

export interface TrainingEmployeeOption {
  id: string
  employeeCode: string
  name: string
  companyIds: string[]
}

export interface TrainingRowDTO {
  id: string
  companyId: string
  employeeId: string
  courseName: string
  category: string
  isMandatory: boolean
  status: string
  complianceState: DerivedComplianceState
  dueDate: string | null
  completedAt: string | null
  expiresAt: string | null
  provider: string | null
  certificateRef: string | null
  company: TrainingCompanyOption
  employee: {
    id: string
    employeeCode: string
    status: string
    user: { name: string }
  }
}

export interface TrainingListParams {
  administeredIds: string[] | null
  companyId?: string | null
  status?: string | null
  category?: string | null
  mandatory?: string | null
  complianceState?: string | null
  employeeId?: string | null
  q?: string | null
  page: number
  pageSize: number
  skip: number
}

export interface TrainingListResult {
  data: TrainingRecordDTO[]
  page: number
  pageSize: number
  total: number
}

export interface TrainingPageQueryInput {
  role: string
  administeredCompanyIds: string[] | null
  companyId?: string
  status?: string
  complianceState?: string
  q?: string
}

export interface TrainingPageData {
  companies: TrainingCompanyOption[]
  employees: TrainingEmployeeOption[]
  rows: TrainingRowDTO[]
  filters: {
    companyId: string
    status: string
    complianceState: string
    q: string
  }
}

const VALID_COMPLIANCE_FILTERS = ['OVERDUE', 'EXPIRED', 'EXPIRING_SOON'] as const

function applyTrainingFilters(
  where: Prisma.EmployeeTrainingWhereInput,
  filters: {
    status?: string | null
    category?: string | null
    mandatory?: string | null
    complianceState?: string | null
    employeeId?: string | null
    q?: string | null
  },
  now: Date
): void {
  const expiringHorizon = new Date(now.getTime() + 30 * 24 * 60 * 60 * 1000)

  if (filters.status) where.status = filters.status
  if (filters.category) where.category = filters.category
  if (filters.mandatory === 'true') where.isMandatory = true
  if (filters.mandatory === 'false') where.isMandatory = false
  if (filters.employeeId) where.employeeId = filters.employeeId

  if (filters.complianceState === 'OVERDUE') {
    where.status = { in: [TRAINING_STATUS.ASSIGNED, TRAINING_STATUS.IN_PROGRESS] }
    where.dueDate = { lt: now }
  } else if (filters.complianceState === 'EXPIRED') {
    where.status = TRAINING_STATUS.COMPLETED
    where.expiresAt = { lt: now }
  } else if (filters.complianceState === 'EXPIRING_SOON') {
    where.status = TRAINING_STATUS.COMPLETED
    where.expiresAt = { gte: now, lte: expiringHorizon }
  }

  if (filters.q) {
    where.OR = [
      { courseName: { contains: filters.q, mode: 'insensitive' } },
      { provider: { contains: filters.q, mode: 'insensitive' } },
      { certificateRef: { contains: filters.q, mode: 'insensitive' } },
      { employee: { employeeCode: { contains: filters.q, mode: 'insensitive' } } },
      { employee: { user: { name: { contains: filters.q, mode: 'insensitive' } } } },
    ]
  }
}

/**
 * Paginated company-scoped list of employee training records for the Training API.
 */
export async function listTrainingRecords(
  params: TrainingListParams
): Promise<TrainingListResult> {
  const {
    administeredIds,
    companyId = null,
    status = null,
    category = null,
    mandatory = null,
    complianceState = null,
    employeeId = null,
    q = null,
    page,
    pageSize,
    skip,
  } = params

  if (companyId) {
    assertCompanyInScope(companyId, administeredIds)
  }
  if (status && !(TRAINING_STATUSES as readonly string[]).includes(status)) {
    throw new ApiError(400, 'Unknown training status filter')
  }
  if (category && !(TRAINING_CATEGORIES as readonly string[]).includes(category)) {
    throw new ApiError(400, 'Unknown training category filter')
  }

  if (administeredIds !== null && administeredIds.length === 0) {
    return { data: [], page, pageSize, total: 0 }
  }

  const now = new Date()
  const where: Prisma.EmployeeTrainingWhereInput = {}
  if (companyId) {
    where.companyId = companyId
  } else if (administeredIds !== null) {
    where.companyId = { in: administeredIds }
  }

  applyTrainingFilters(
    where,
    { status, category, mandatory, complianceState, employeeId, q },
    now
  )

  const [total, rows] = await Promise.all([
    db.employeeTraining.count({ where }),
    db.employeeTraining.findMany({
      where,
      skip,
      take: pageSize,
      orderBy: [{ createdAt: 'desc' }],
      include: TRAINING_RECORD_INCLUDE,
    }),
  ])

  const data: TrainingRecordDTO[] = rows.map((row) => ({
    ...row,
    complianceState: deriveTrainingComplianceState(row, now),
  }))

  return { data, page, pageSize, total }
}

/**
 * Loads company-scoped training rows, active companies, and assignable employees
 * for the Training Server Component page.
 */
export async function getTrainingPageData(
  input: TrainingPageQueryInput
): Promise<TrainingPageData> {
  const { role, administeredCompanyIds } = input
  const isSuperAdmin = role === 'SUPER_ADMIN'

  const companyIdFilter = input.companyId?.trim() || ''
  const statusFilter =
    input.status && (TRAINING_STATUSES as readonly string[]).includes(input.status)
      ? input.status
      : ''
  const complianceFilter =
    input.complianceState &&
    (VALID_COMPLIANCE_FILTERS as readonly string[]).includes(input.complianceState)
      ? input.complianceState
      : ''
  const q = input.q?.trim() || ''

  const companies = isSuperAdmin
    ? await db.company.findMany({
        where: { isActive: true },
        select: { id: true, code: true, name: true },
        orderBy: { createdAt: 'asc' },
      })
    : administeredCompanyIds && administeredCompanyIds.length > 0
      ? await db.company.findMany({
          where: { id: { in: administeredCompanyIds }, isActive: true },
          select: { id: true, code: true, name: true },
          orderBy: { createdAt: 'asc' },
        })
      : []

  const allowedCompanyIds = companies.map((c) => c.id)
  const now = new Date()

  const hasEmptyAdminScope =
    !isSuperAdmin && (!administeredCompanyIds || administeredCompanyIds.length === 0)

  const where: Prisma.EmployeeTrainingWhereInput = {}
  if (!isSuperAdmin && !hasEmptyAdminScope && administeredCompanyIds) {
    if (companyIdFilter && administeredCompanyIds.includes(companyIdFilter)) {
      where.companyId = companyIdFilter
    } else {
      where.companyId = { in: administeredCompanyIds }
    }
  } else if (isSuperAdmin && companyIdFilter) {
    where.companyId = companyIdFilter
  }

  applyTrainingFilters(
    where,
    { status: statusFilter, complianceState: complianceFilter, q },
    now
  )

  const [rawRows, rawEmployees] = await Promise.all([
    hasEmptyAdminScope
      ? Promise.resolve([])
      : db.employeeTraining.findMany({
          where,
          orderBy: [{ createdAt: 'desc' }],
          take: 100,
          include: TRAINING_RECORD_INCLUDE,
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

  const rows: TrainingRowDTO[] = rawRows.map((r) => ({
    id: r.id,
    companyId: r.companyId,
    employeeId: r.employeeId,
    courseName: r.courseName,
    category: r.category,
    isMandatory: r.isMandatory,
    status: r.status,
    complianceState: deriveTrainingComplianceState(r, now),
    dueDate: r.dueDate ? r.dueDate.toISOString() : null,
    completedAt: r.completedAt ? r.completedAt.toISOString() : null,
    expiresAt: r.expiresAt ? r.expiresAt.toISOString() : null,
    provider: r.provider,
    certificateRef: r.certificateRef,
    company: r.company,
    employee: r.employee,
  }))

  const employees: TrainingEmployeeOption[] = rawEmployees.map((e) => ({
    id: e.id,
    employeeCode: e.employeeCode,
    name: e.user.name,
    companyIds: e.assignments.map((a) => a.companyId),
  }))

  return {
    companies,
    employees,
    rows,
    filters: {
      companyId: companyIdFilter,
      status: statusFilter,
      complianceState: complianceFilter,
      q,
    },
  }
}
