import { z } from 'zod'
import {
  EMPLOYMENT_TYPES,
  PROBATION_STATUSES,
  WORK_MODES,
  type EmploymentType,
  type ProbationStatus,
  type WorkMode,
} from '@/lib/constants'

export const EMPLOYEE_DIRECTORY_PAGE_SIZES = [10, 25, 50, 100] as const
export type EmployeeDirectoryPageSize = (typeof EMPLOYEE_DIRECTORY_PAGE_SIZES)[number]

export const EMPLOYEE_DIRECTORY_STATUS_FILTERS = ['ACTIVE', 'INACTIVE', 'ALL'] as const
export type EmployeeDirectoryStatusFilter = (typeof EMPLOYEE_DIRECTORY_STATUS_FILTERS)[number]

export const EMPLOYEE_DIRECTORY_LOGIN_FILTERS = ['ACTIVE', 'DISABLED', 'NOT_PROVISIONED'] as const
export type EmployeeDirectoryLoginFilter = (typeof EMPLOYEE_DIRECTORY_LOGIN_FILTERS)[number]

export const EMPLOYEE_DIRECTORY_COMPLETION_FILTERS = ['COMPLETE', 'INCOMPLETE'] as const
export type EmployeeDirectoryCompletionFilter =
  (typeof EMPLOYEE_DIRECTORY_COMPLETION_FILTERS)[number]

export const EMPLOYEE_DIRECTORY_SORT_FIELDS = [
  'employeeCode',
  'name',
  'email',
  'designation',
  'joinedAt',
  'status',
] as const
export type EmployeeDirectorySortField = (typeof EMPLOYEE_DIRECTORY_SORT_FIELDS)[number]

export const EMPLOYEE_DIRECTORY_COLUMN_KEYS = [
  'employeeCode',
  'email',
  'phone',
  'company',
  'department',
  'designation',
  'manager',
  'joinedAt',
  'status',
] as const
export type EmployeeDirectoryColumnKey = (typeof EMPLOYEE_DIRECTORY_COLUMN_KEYS)[number]

export const DEFAULT_VISIBLE_EMPLOYEE_COLUMNS: ReadonlyArray<EmployeeDirectoryColumnKey> = [
  'employeeCode',
  'email',
  'phone',
  'company',
  'department',
  'designation',
  'status',
]

export interface EmployeeDirectoryColumnMeta {
  key: EmployeeDirectoryColumnKey
  label: string
  defaultVisible: boolean
  sortField?: EmployeeDirectorySortField
}

export const EMPLOYEE_DIRECTORY_COLUMN_CATALOG: ReadonlyArray<EmployeeDirectoryColumnMeta> = [
  { key: 'employeeCode', label: 'Employee ID', defaultVisible: true, sortField: 'employeeCode' },
  { key: 'email', label: 'Official Email', defaultVisible: true, sortField: 'email' },
  { key: 'phone', label: 'Mobile', defaultVisible: true },
  { key: 'company', label: 'Company', defaultVisible: true },
  { key: 'department', label: 'Department', defaultVisible: true },
  { key: 'designation', label: 'Designation', defaultVisible: true, sortField: 'designation' },
  { key: 'manager', label: 'Reporting Manager', defaultVisible: false },
  { key: 'joinedAt', label: 'Joining Date', defaultVisible: false, sortField: 'joinedAt' },
  { key: 'status', label: 'Employment Status', defaultVisible: true, sortField: 'status' },
]

export const EMPLOYEE_DIRECTORY_COLUMN_STORAGE_KEY = 'unihr.employeeDirectory.visibleColumns.v1'

export interface EmployeeDirectoryQueryInput {
  page: number
  pageSize: EmployeeDirectoryPageSize
  sortBy: EmployeeDirectorySortField
  sortDir: 'asc' | 'desc'
  search?: string
  companyId?: string
  departmentId?: string
  designationId?: string
  managerId?: string
  employmentType?: EmploymentType
  status: EmployeeDirectoryStatusFilter
  probationStatus?: ProbationStatus
  locationId?: string
  workMode?: WorkMode
  joinedFrom?: string
  joinedTo?: string
  loginStatus?: EmployeeDirectoryLoginFilter
  profileCompletion?: EmployeeDirectoryCompletionFilter
}

const isoDateOnlyRegex = /^\d{4}-\d{2}-\d{2}$/

const optionalIdSchema = z.string().trim().min(1).max(64).optional()
const optionalDateSchema = z.string().regex(isoDateOnlyRegex, 'Invalid YYYY-MM-DD date').optional()

export const employeeDirectoryQuerySchema = z
  .object({
    page: z.coerce.number().int().min(1).max(10000).default(1),
    pageSize: z.coerce
      .number()
      .int()
      .refine(
        (n): n is EmployeeDirectoryPageSize =>
          (EMPLOYEE_DIRECTORY_PAGE_SIZES as ReadonlyArray<number>).includes(n),
        'Invalid pageSize; expected 10, 25, 50, or 100'
      )
      .default(25),
    sortBy: z.enum(EMPLOYEE_DIRECTORY_SORT_FIELDS).default('employeeCode'),
    sortDir: z.enum(['asc', 'desc']).default('asc'),
    search: z.string().trim().max(120).optional(),
    companyId: optionalIdSchema,
    departmentId: optionalIdSchema,
    designationId: optionalIdSchema,
    managerId: optionalIdSchema,
    employmentType: z.enum(EMPLOYMENT_TYPES).optional(),
    status: z.enum(EMPLOYEE_DIRECTORY_STATUS_FILTERS).default('ACTIVE'),
    probationStatus: z.enum(PROBATION_STATUSES).optional(),
    locationId: optionalIdSchema,
    workMode: z.enum(WORK_MODES).optional(),
    joinedFrom: optionalDateSchema,
    joinedTo: optionalDateSchema,
    loginStatus: z.enum(EMPLOYEE_DIRECTORY_LOGIN_FILTERS).optional(),
    profileCompletion: z.enum(EMPLOYEE_DIRECTORY_COMPLETION_FILTERS).optional(),
  })
  .superRefine((data, ctx) => {
    if (data.joinedFrom && data.joinedTo && data.joinedFrom > data.joinedTo) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['joinedFrom'],
        message: 'joinedFrom cannot be after joinedTo',
      })
    }
  })

export const DEFAULT_EMPLOYEE_DIRECTORY_QUERY: EmployeeDirectoryQueryInput = {
  page: 1,
  pageSize: 25,
  sortBy: 'employeeCode',
  sortDir: 'asc',
  status: 'ACTIVE',
}

function firstParam(
  raw: Record<string, string | string[] | undefined>,
  key: string
): string | undefined {
  const val = raw[key]
  const picked = Array.isArray(val) ? val[0] : val
  const trimmed = picked?.trim()
  return trimmed ? trimmed : undefined
}

/**
 * Tolerant SSR URL searchParams parser: falls back to safe defaults on invalid
 * URL values (e.g. page=abc or pageSize=999) instead of throwing on page load.
 */
export function parseEmployeeDirectorySearchParams(
  raw: Record<string, string | string[] | undefined>
): EmployeeDirectoryQueryInput {
  const candidate = {
    page: firstParam(raw, 'page'),
    pageSize: firstParam(raw, 'pageSize'),
    sortBy: firstParam(raw, 'sortBy'),
    sortDir: firstParam(raw, 'sortDir'),
    search: firstParam(raw, 'search'),
    companyId: firstParam(raw, 'companyId'),
    departmentId: firstParam(raw, 'departmentId'),
    designationId: firstParam(raw, 'designationId'),
    managerId: firstParam(raw, 'managerId'),
    employmentType: firstParam(raw, 'employmentType'),
    status: firstParam(raw, 'status'),
    probationStatus: firstParam(raw, 'probationStatus'),
    locationId: firstParam(raw, 'locationId'),
    workMode: firstParam(raw, 'workMode'),
    joinedFrom: firstParam(raw, 'joinedFrom'),
    joinedTo: firstParam(raw, 'joinedTo'),
    loginStatus: firstParam(raw, 'loginStatus'),
    profileCompletion: firstParam(raw, 'profileCompletion'),
  }

  const strict = employeeDirectoryQuerySchema.safeParse(candidate)
  if (strict.success) {
    return strict.data
  }

  const pageNum = Number(candidate.page)
  const page = Number.isInteger(pageNum) && pageNum >= 1 && pageNum <= 10000 ? pageNum : 1

  const sizeNum = Number(candidate.pageSize)
  const pageSize: EmployeeDirectoryPageSize = (
    EMPLOYEE_DIRECTORY_PAGE_SIZES as ReadonlyArray<number>
  ).includes(sizeNum)
    ? (sizeNum as EmployeeDirectoryPageSize)
    : 25

  const sortBy = (EMPLOYEE_DIRECTORY_SORT_FIELDS as ReadonlyArray<string>).includes(
    candidate.sortBy ?? ''
  )
    ? (candidate.sortBy as EmployeeDirectorySortField)
    : 'employeeCode'

  const sortDir = candidate.sortDir === 'desc' ? 'desc' : 'asc'

  const status = (EMPLOYEE_DIRECTORY_STATUS_FILTERS as ReadonlyArray<string>).includes(
    candidate.status ?? ''
  )
    ? (candidate.status as EmployeeDirectoryStatusFilter)
    : 'ACTIVE'

  const joinedFrom =
    candidate.joinedFrom && isoDateOnlyRegex.test(candidate.joinedFrom)
      ? candidate.joinedFrom
      : undefined
  const joinedTo =
    candidate.joinedTo && isoDateOnlyRegex.test(candidate.joinedTo)
      ? candidate.joinedTo
      : undefined

  return {
    page,
    pageSize,
    sortBy,
    sortDir,
    status,
    ...(candidate.search ? { search: candidate.search.slice(0, 120) } : {}),
    ...(candidate.companyId ? { companyId: candidate.companyId.slice(0, 64) } : {}),
    ...(candidate.departmentId ? { departmentId: candidate.departmentId.slice(0, 64) } : {}),
    ...(candidate.designationId ? { designationId: candidate.designationId.slice(0, 64) } : {}),
    ...(candidate.managerId ? { managerId: candidate.managerId.slice(0, 64) } : {}),
    ...((EMPLOYMENT_TYPES as ReadonlyArray<string>).includes(candidate.employmentType ?? '')
      ? { employmentType: candidate.employmentType as EmploymentType }
      : {}),
    ...((PROBATION_STATUSES as ReadonlyArray<string>).includes(candidate.probationStatus ?? '')
      ? { probationStatus: candidate.probationStatus as ProbationStatus }
      : {}),
    ...(candidate.locationId ? { locationId: candidate.locationId.slice(0, 64) } : {}),
    ...((WORK_MODES as ReadonlyArray<string>).includes(candidate.workMode ?? '')
      ? { workMode: candidate.workMode as WorkMode }
      : {}),
    ...(joinedFrom && (!joinedTo || joinedFrom <= joinedTo) ? { joinedFrom } : {}),
    ...(joinedTo && (!joinedFrom || joinedFrom <= joinedTo) ? { joinedTo } : {}),
    ...((EMPLOYEE_DIRECTORY_LOGIN_FILTERS as ReadonlyArray<string>).includes(
      candidate.loginStatus ?? ''
    )
      ? { loginStatus: candidate.loginStatus as EmployeeDirectoryLoginFilter }
      : {}),
    ...((EMPLOYEE_DIRECTORY_COMPLETION_FILTERS as ReadonlyArray<string>).includes(
      candidate.profileCompletion ?? ''
    )
      ? { profileCompletion: candidate.profileCompletion as EmployeeDirectoryCompletionFilter }
      : {}),
  }
}

export function buildEmployeeDirectorySearchParams(
  query: EmployeeDirectoryQueryInput
): URLSearchParams {
  const sp = new URLSearchParams()
  if (query.page > 1) sp.set('page', String(query.page))
  if (query.pageSize !== 25) sp.set('pageSize', String(query.pageSize))
  if (query.sortBy !== 'employeeCode') sp.set('sortBy', query.sortBy)
  if (query.sortDir !== 'asc') sp.set('sortDir', query.sortDir)
  if (query.status !== 'ACTIVE') sp.set('status', query.status)
  if (query.search?.trim()) sp.set('search', query.search.trim())
  if (query.companyId) sp.set('companyId', query.companyId)
  if (query.departmentId) sp.set('departmentId', query.departmentId)
  if (query.designationId) sp.set('designationId', query.designationId)
  if (query.managerId) sp.set('managerId', query.managerId)
  if (query.employmentType) sp.set('employmentType', query.employmentType)
  if (query.probationStatus) sp.set('probationStatus', query.probationStatus)
  if (query.locationId) sp.set('locationId', query.locationId)
  if (query.workMode) sp.set('workMode', query.workMode)
  if (query.joinedFrom) sp.set('joinedFrom', query.joinedFrom)
  if (query.joinedTo) sp.set('joinedTo', query.joinedTo)
  if (query.loginStatus) sp.set('loginStatus', query.loginStatus)
  if (query.profileCompletion) sp.set('profileCompletion', query.profileCompletion)
  return sp
}

export function countActiveDirectoryFilters(query: EmployeeDirectoryQueryInput): number {
  let count = 0
  if (query.companyId) count++
  if (query.departmentId) count++
  if (query.designationId) count++
  if (query.managerId) count++
  if (query.employmentType) count++
  if (query.status !== 'ACTIVE') count++
  if (query.probationStatus) count++
  if (query.locationId) count++
  if (query.workMode) count++
  if (query.joinedFrom || query.joinedTo) count++
  if (query.loginStatus) count++
  if (query.profileCompletion) count++
  return count
}

/**
 * Canonical string key for comparing two employee directory queries
 * regardless of object identity or key insertion order.
 */
export function getEmployeeDirectoryQueryKey(query: EmployeeDirectoryQueryInput): string {
  return buildEmployeeDirectorySearchParams(query).toString()
}

/**
 * Determines whether an incoming server refresh payload (e.g. from router.refresh())
 * may safely replace the client's current directory rows without overwriting a
 * newer search, filter, sort, pagination state, or in-flight request.
 */
export function shouldApplyEmployeeDirectoryRefresh(params: {
  initialQueryKey: string
  activeQueryKey: string
  hasInFlightRequest: boolean
}): boolean {
  if (params.hasInFlightRequest) return false
  return params.initialQueryKey === params.activeQueryKey
}

/**
 * Validates returnTo URL for Back navigation from employee details.
 * Prevents open redirects by allowing only relative `/employees` paths.
 */
export function sanitizeEmployeeReturnTo(raw: string | null | undefined): string {
  if (!raw) return '/employees'
  const trimmed = raw.trim()
  if (
    trimmed === '/employees' ||
    trimmed.startsWith('/employees?') ||
    trimmed.startsWith('/employees/')
  ) {
    if (!trimmed.startsWith('//') && !trimmed.includes('://')) {
      return trimmed
    }
  }
  return '/employees'
}
