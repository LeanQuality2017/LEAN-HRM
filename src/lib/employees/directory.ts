import { EXCLUDE_OWNER_EMPLOYEE_WHERE } from '@/lib/employees/owner-eligibility'
import { Prisma } from '@prisma/client'
import { db } from '@/lib/db'
import { ApiError, assertCompanyInScope, getAdministeredCompanyIds, type AuthContext } from '@/lib/api-auth'
import { fmtDate, ROLE_LABELS } from '@/lib/constants'
import { isLoginProvisioned, loginStateLabel } from '@/lib/account'
import { calculateEmployeeProfileCompletion } from '@/lib/employees/profile-completion'
import type { EmployeeAddress, EmergencyContactInput } from '@/lib/employees/registration'
import {
  type EmployeeDirectoryLoginFilter,
  type EmployeeDirectoryQueryInput,
  type EmployeeDirectorySortField,
} from '@/lib/employees/directory-policy'
import type { EmployeeExportRow } from '@/lib/employees/directory-export'

const EXPORT_BATCH_SIZE = 250
const COMPLETION_SCAN_BATCH_SIZE = 500
const MAX_EXPORT_ROWS = 10_000

export interface EmployeeDirectoryRow {
  id: string
  name: string
  employeeCode: string
  email: string
  phone: string | null
  hasPhoto: boolean
  role: string
  roleLabel: string
  assignments: Array<{ id: string; companyId: string; code: string; isPrimary: boolean }>
  companyIds: string[]
  departmentName: string | null
  designation: string
  managerId: string | null
  managerName: string
  employmentType: string | null
  locationName: string | null
  workMode: string | null
  joinedAtIso: string
  joinedAtLabel: string
  probationStatus: string
  loginLabel: string
  loginTone: 'warning' | 'success' | 'destructive'
  loginStatus: EmployeeDirectoryLoginFilter
  status: string
  profileCompletionPct: number
  isProfileComplete: boolean
  isPartialScopeAdmin: boolean
}

export interface DirectoryFilterOptions {
  companies: Array<{ id: string; name: string; code: string }>
  departments: Array<{ id: string; companyId: string; name: string; code: string | null }>
  designations: Array<{ id: string; companyId: string; name: string; code: string | null }>
  locations: Array<{ id: string; companyId: string; name: string; city: string }>
  selectedManager: { id: string; employeeCode: string; name: string; designation: string } | null
}

export interface EmployeeDirectoryResponse {
  rows: EmployeeDirectoryRow[]
  total: number
  page: number
  pageSize: number
  totalPages: number
  filterOptions: DirectoryFilterOptions
}

const DIRECTORY_ROW_SELECT = {
  id: true,
  employeeCode: true,
  designation: true,
  joinedAt: true,
  status: true,
  managerId: true,
  probationStatus: true,
  photoFileKey: true,
  firstName: true,
  lastName: true,
  dateOfBirth: true,
  gender: true,
  permanentAddress: true,
  currentAddress: true,
  sameAsPermanent: true,
  emergencyContacts: true,
  user: {
    select: {
      name: true,
      email: true,
      phone: true,
      role: true,
      isActive: true,
      passwordHash: true,
    },
  },
  assignments: {
    where: { isActive: true },
    orderBy: [{ isPrimary: 'desc' as const }, { createdAt: 'asc' as const }],
    select: {
      id: true,
      companyId: true,
      isPrimary: true,
      designation: true,
      employmentType: true,
      workMode: true,
      joinedAt: true,
      managerId: true,
      company: { select: { id: true, code: true, name: true } },
      department: { select: { id: true, name: true } },
      designationMaster: { select: { id: true, name: true } },
      location: { select: { id: true, name: true, city: true } },
      manager: {
        select: {
          id: true,
          employeeCode: true,
          user: { select: { name: true } },
          assignments: { where: { isActive: true }, select: { companyId: true } },
        },
      },
    },
  },
  manager: {
    select: {
      id: true,
      employeeCode: true,
      user: { select: { name: true } },
      assignments: { where: { isActive: true }, select: { companyId: true } },
    },
  },
} satisfies Prisma.EmployeeSelect

type DirectoryDbRow = Prisma.EmployeeGetPayload<{ select: typeof DIRECTORY_ROW_SELECT }>

const COMPLETION_SCAN_SELECT = {
  id: true,
  employeeCode: true,
  firstName: true,
  lastName: true,
  dateOfBirth: true,
  gender: true,
  permanentAddress: true,
  currentAddress: true,
  sameAsPermanent: true,
  emergencyContacts: true,
  user: { select: { email: true, phone: true } },
} satisfies Prisma.EmployeeSelect

type CompletionScanRow = Prisma.EmployeeGetPayload<{ select: typeof COMPLETION_SCAN_SELECT }>

function computeCompletion(row: Pick<
  CompletionScanRow,
  | 'employeeCode'
  | 'firstName'
  | 'lastName'
  | 'dateOfBirth'
  | 'gender'
  | 'permanentAddress'
  | 'currentAddress'
  | 'sameAsPermanent'
  | 'emergencyContacts'
  | 'user'
>) {
  return calculateEmployeeProfileCompletion({
    employeeCode: row.employeeCode,
    firstName: row.firstName,
    lastName: row.lastName,
    dateOfBirth: row.dateOfBirth,
    gender: row.gender,
    officialEmail: row.user.email,
    primaryMobile: row.user.phone,
    permanentAddress: (row.permanentAddress as EmployeeAddress | null) ?? null,
    currentAddress: (row.currentAddress as EmployeeAddress | null) ?? null,
    sameAsPermanent: row.sameAsPermanent,
    emergencyContacts: (row.emergencyContacts as EmergencyContactInput[] | null) ?? null,
  })
}

function parseDayStartUtc(isoDate: string): Date {
  return new Date(`${isoDate}T00:00:00.000Z`)
}

function parseDayEndUtc(isoDate: string): Date {
  return new Date(`${isoDate}T23:59:59.999Z`)
}

export function buildEmployeeDirectoryOrderBy(
  sortBy: EmployeeDirectorySortField,
  sortDir: 'asc' | 'desc'
): Prisma.EmployeeOrderByWithRelationInput[] {
  switch (sortBy) {
    case 'name':
      return [{ user: { name: sortDir } }, { id: 'asc' }]
    case 'email':
      return [{ user: { email: sortDir } }, { id: 'asc' }]
    case 'designation':
      return [{ designation: sortDir }, { id: 'asc' }]
    case 'joinedAt':
      return [{ joinedAt: sortDir }, { id: 'asc' }]
    case 'status':
      return [{ status: sortDir }, { employeeCode: 'asc' }, { id: 'asc' }]
    case 'employeeCode':
    default:
      return [{ employeeCode: sortDir }, { id: 'asc' }]
  }
}

export async function buildEmployeeDirectoryWhere(
  administeredIds: string[] | null,
  query: EmployeeDirectoryQueryInput
): Promise<Prisma.EmployeeWhereInput> {
  if (administeredIds !== null && administeredIds.length === 0) {
    return { id: '__none__' }
  }

  if (query.companyId) {
    assertCompanyInScope(query.companyId, administeredIds)
  }

  const andClauses: Prisma.EmployeeWhereInput[] = [EXCLUDE_OWNER_EMPLOYEE_WHERE]

  // Status filter (defaults to ACTIVE)
  if (query.status !== 'ALL') {
    andClauses.push({ status: query.status })
  }

  // Probation status filter
  if (query.probationStatus) {
    andClauses.push({ probationStatus: query.probationStatus })
  }

  // Login activation status filter
  if (query.loginStatus === 'NOT_PROVISIONED') {
    andClauses.push({ user: { passwordHash: '' } })
  } else if (query.loginStatus === 'ACTIVE') {
    andClauses.push({ user: { passwordHash: { not: '' }, isActive: true } })
  } else if (query.loginStatus === 'DISABLED') {
    andClauses.push({ user: { passwordHash: { not: '' }, isActive: false } })
  }

  // Profile completion SQL pre-filter for COMPLETE
  if (query.profileCompletion === 'COMPLETE') {
    andClauses.push({
      firstName: { not: null },
      lastName: { not: null },
      dateOfBirth: { not: null },
      gender: { not: null },
      user: { phone: { not: null } },
      permanentAddress: { not: Prisma.DbNull },
      emergencyContacts: { not: Prisma.DbNull },
    })
  }

  // Same-assignment filter for tenant scope + all company-specific filters
  const assignmentMatch: Prisma.EmployeeCompanyAssignmentWhereInput = {
    isActive: true,
  }
  if (query.companyId) {
    assignmentMatch.companyId = query.companyId
  } else if (administeredIds !== null) {
    assignmentMatch.companyId = { in: administeredIds }
  }

  if (query.departmentId) {
    assignmentMatch.departmentId = query.departmentId
  }
  if (query.designationId) {
    const desig = await db.designation.findUnique({
      where: { id: query.designationId },
      select: { id: true, name: true },
    })
    if (desig) {
      assignmentMatch.OR = [
        { designationId: desig.id },
        { designationId: null, designation: { equals: desig.name, mode: 'insensitive' } },
      ]
    } else {
      assignmentMatch.designationId = query.designationId
    }
  }
  if (query.managerId) {
    assignmentMatch.managerId = query.managerId
  }
  if (query.employmentType) {
    assignmentMatch.employmentType = query.employmentType
  }
  if (query.locationId) {
    assignmentMatch.locationId = query.locationId
  }
  if (query.workMode) {
    assignmentMatch.workMode = query.workMode
  }

  // Joining date range
  if (query.joinedFrom || query.joinedTo) {
    const dateRange: Prisma.DateTimeFilter = {}
    if (query.joinedFrom) dateRange.gte = parseDayStartUtc(query.joinedFrom)
    if (query.joinedTo) dateRange.lte = parseDayEndUtc(query.joinedTo)

    if (query.companyId) {
      assignmentMatch.AND = [
        {
          OR: [
            { joinedAt: dateRange },
            { joinedAt: null, employee: { joinedAt: dateRange } },
          ],
        },
      ]
    } else {
      andClauses.push({ joinedAt: dateRange })
    }
  }

  andClauses.push({ assignments: { some: assignmentMatch } })

  // Search across Employee ID, name, official email, mobile, designation
  const q = query.search?.trim()
  if (q) {
    const scopedCompanyFilter = query.companyId
      ? { companyId: query.companyId }
      : administeredIds !== null
        ? { companyId: { in: administeredIds } }
        : {}
    andClauses.push({
      OR: [
        { employeeCode: { contains: q, mode: 'insensitive' } },
        { designation: { contains: q, mode: 'insensitive' } },
        { firstName: { contains: q, mode: 'insensitive' } },
        { middleName: { contains: q, mode: 'insensitive' } },
        { lastName: { contains: q, mode: 'insensitive' } },
        { preferredName: { contains: q, mode: 'insensitive' } },
        { user: { name: { contains: q, mode: 'insensitive' } } },
        { user: { email: { contains: q, mode: 'insensitive' } } },
        { user: { phone: { contains: q, mode: 'insensitive' } } },
        {
          assignments: {
            some: {
              isActive: true,
              ...scopedCompanyFilter,
              OR: [
                { designation: { contains: q, mode: 'insensitive' } },
                { designationMaster: { name: { contains: q, mode: 'insensitive' } } },
              ],
            },
          },
        },
      ],
    })
  }

  return andClauses.length === 1 ? andClauses[0] : { AND: andClauses }
}

function serializeDirectoryRow(
  emp: DirectoryDbRow,
  administeredIds: string[] | null,
  selectedCompanyId?: string
): EmployeeDirectoryRow {
  const empCompanyIds = emp.assignments.map((a) => a.companyId)
  const isPartialScopeAdmin =
    administeredIds !== null && !empCompanyIds.every((cid) => administeredIds.includes(cid))

  const visibleAssignments =
    administeredIds === null
      ? emp.assignments
      : emp.assignments.filter((a) => administeredIds.includes(a.companyId))

  const focusAssignment =
    (selectedCompanyId
      ? visibleAssignments.find((a) => a.companyId === selectedCompanyId)
      : undefined) ??
    visibleAssignments.find((a) => a.isPrimary) ??
    visibleAssignments[0]

  // Never fall back to global emp.manager when a company filter is active OR when the admin
  // has partial scope over a shared employee (emp.manager belongs to the primary assignment,
  // which may be an out-of-scope company).
  const canFallbackGlobal = !selectedCompanyId && !isPartialScopeAdmin
  const effectiveManager = focusAssignment?.manager ?? (canFallbackGlobal ? emp.manager : null)
  const managerInScope =
    effectiveManager !== null &&
    effectiveManager !== undefined &&
    (administeredIds === null ||
      effectiveManager.assignments.some((a) => administeredIds.includes(a.companyId)))
  const visibleManagerName = managerInScope ? effectiveManager.user.name : '-'
  const visibleManagerId = managerInScope
    ? (focusAssignment?.managerId ?? (canFallbackGlobal ? emp.managerId : null))
    : null

  const canFallbackGlobalDesignation =
    !isPartialScopeAdmin && (!selectedCompanyId || Boolean(focusAssignment?.isPrimary))
  const visibleDesignation =
    focusAssignment?.designationMaster?.name ??
    focusAssignment?.designation ??
    (canFallbackGlobalDesignation ? emp.designation : '-')

  const provisioned = isLoginProvisioned(emp.user.passwordHash)
  const loginStatus: EmployeeDirectoryLoginFilter = !provisioned
    ? 'NOT_PROVISIONED'
    : emp.user.isActive
      ? 'ACTIVE'
      : 'DISABLED'
  const loginTone: EmployeeDirectoryRow['loginTone'] = !provisioned
    ? 'warning'
    : emp.user.isActive
      ? 'success'
      : 'destructive'

  const effectiveJoinedAt = focusAssignment?.joinedAt ?? emp.joinedAt
  const completion = computeCompletion(emp)

  return {
    id: emp.id,
    name: emp.user.name,
    employeeCode: emp.employeeCode,
    email: emp.user.email,
    phone: emp.user.phone,
    hasPhoto: Boolean(emp.photoFileKey),
    role: emp.user.role,
    roleLabel: ROLE_LABELS[emp.user.role] ?? emp.user.role,
    assignments: visibleAssignments.map((a) => ({
      id: a.id,
      companyId: a.companyId,
      code: a.company.code,
      isPrimary: a.isPrimary,
    })),
    companyIds: visibleAssignments.map((a) => a.companyId),
    departmentName: focusAssignment?.department?.name ?? null,
    designation: visibleDesignation,
    managerId: visibleManagerId,
    managerName: visibleManagerName,
    employmentType: focusAssignment?.employmentType ?? null,
    locationName: focusAssignment?.location
      ? `${focusAssignment.location.name} (${focusAssignment.location.city})`
      : null,
    workMode: focusAssignment?.workMode ?? null,
    joinedAtIso: effectiveJoinedAt.toISOString().slice(0, 10),
    joinedAtLabel: fmtDate(effectiveJoinedAt),
    probationStatus: emp.probationStatus,
    loginLabel: loginStateLabel(emp.user.passwordHash, emp.user.isActive),
    loginTone,
    loginStatus,
    status: emp.status,
    profileCompletionPct: completion.percentage,
    isProfileComplete: completion.isComplete,
    isPartialScopeAdmin,
  }
}

export async function getEmployeeDirectoryFilterOptions(
  administeredIds: string[] | null,
  selectedManagerId?: string
): Promise<DirectoryFilterOptions> {
  if (administeredIds !== null && administeredIds.length === 0) {
    return {
      companies: [],
      departments: [],
      designations: [],
      locations: [],
      selectedManager: null,
    }
  }

  const companyScopeWhere =
    administeredIds !== null ? { companyId: { in: administeredIds } } : {}

  const [companies, departments, designations, locations, selectedManager] = await Promise.all([
    administeredIds === null
      ? db.company.findMany({
          select: { id: true, name: true, code: true },
          orderBy: { createdAt: 'asc' },
        })
      : db.company.findMany({
          where: { id: { in: administeredIds } },
          select: { id: true, name: true, code: true },
          orderBy: { createdAt: 'asc' },
        }),
    db.department.findMany({
      where: { isActive: true, ...companyScopeWhere },
      select: { id: true, companyId: true, name: true, code: true },
      orderBy: [{ name: 'asc' }, { id: 'asc' }],
    }),
    db.designation.findMany({
      where: { isActive: true, ...companyScopeWhere },
      select: { id: true, companyId: true, name: true, code: true },
      orderBy: [{ name: 'asc' }, { id: 'asc' }],
    }),
    db.officeLocation.findMany({
      where: { isActive: true, ...companyScopeWhere },
      select: { id: true, companyId: true, name: true, city: true },
      orderBy: [{ name: 'asc' }, { id: 'asc' }],
    }),
    selectedManagerId
      ? db.employee.findFirst({
          where: {
            id: selectedManagerId,
            ...(administeredIds !== null
              ? { assignments: { some: { companyId: { in: administeredIds }, isActive: true } } }
              : {}),
          },
          select: {
            id: true,
            employeeCode: true,
            designation: true,
            user: { select: { name: true } },
          },
        })
      : Promise.resolve(null),
  ])

  return {
    companies,
    departments,
    designations,
    locations,
    selectedManager: selectedManager
      ? {
          id: selectedManager.id,
          employeeCode: selectedManager.employeeCode,
          name: selectedManager.user.name,
          designation: selectedManager.designation,
        }
      : null,
  }
}

async function scanCompletionFilteredIds(
  where: Prisma.EmployeeWhereInput,
  orderBy: Prisma.EmployeeOrderByWithRelationInput[],
  wantComplete: boolean
): Promise<string[]> {
  const matchedIds: string[] = []
  let scannedCount = 0
  let cursorId: string | undefined

  while (scannedCount < MAX_EXPORT_ROWS) {
    const batch = await db.employee.findMany({
      where,
      orderBy,
      ...(cursorId ? { cursor: { id: cursorId }, skip: 1 } : {}),
      take: COMPLETION_SCAN_BATCH_SIZE,
      select: COMPLETION_SCAN_SELECT,
    })
    if (batch.length === 0) break

    for (const row of batch) {
      if (
        !wantComplete &&
        (!row.firstName ||
          !row.lastName ||
          !row.dateOfBirth ||
          !row.gender ||
          !row.user.phone ||
          row.permanentAddress === null ||
          row.emergencyContacts === null)
      ) {
        matchedIds.push(row.id)
        continue
      }
      const complete = computeCompletion(row).isComplete
      if (complete === wantComplete) {
        matchedIds.push(row.id)
      }
    }

    scannedCount += batch.length
    cursorId = batch[batch.length - 1].id
    if (batch.length < COMPLETION_SCAN_BATCH_SIZE) break
  }

  if (scannedCount >= MAX_EXPORT_ROWS && cursorId) {
    const extra = await db.employee.findMany({
      where,
      orderBy,
      cursor: { id: cursorId },
      skip: 1,
      take: 1,
      select: { id: true },
    })
    if (extra.length > 0) {
      throw new ApiError(
        400,
        'Profile completion filter exceeds the 10,000-row limit. Please narrow your filters.'
      )
    }
  }

  return matchedIds
}

export async function queryEmployeeDirectory(
  auth: AuthContext,
  query: EmployeeDirectoryQueryInput,
  options?: { includeFilterOptions?: boolean }
): Promise<EmployeeDirectoryResponse> {
  const administeredIds = await getAdministeredCompanyIds(auth)
  const where = await buildEmployeeDirectoryWhere(administeredIds, query)
  const orderBy = buildEmployeeDirectoryOrderBy(query.sortBy, query.sortDir)

  const filterOptionsPromise =
    options?.includeFilterOptions !== false
      ? getEmployeeDirectoryFilterOptions(administeredIds, query.managerId)
      : Promise.resolve({
          companies: [],
          departments: [],
          designations: [],
          locations: [],
          selectedManager: null,
        })

  let total = 0
  let totalPages = 1
  let safePage = 1
  let pagedDbRows: DirectoryDbRow[] = []

  if (query.profileCompletion) {
    const matchingIds = await scanCompletionFilteredIds(
      where,
      orderBy,
      query.profileCompletion === 'COMPLETE'
    )
    total = matchingIds.length
    totalPages = Math.max(1, Math.ceil(total / query.pageSize))
    safePage = Math.min(query.page, totalPages)
    const start = (safePage - 1) * query.pageSize
    const pageIds = matchingIds.slice(start, start + query.pageSize)

    if (pageIds.length > 0) {
      const unordered = await db.employee.findMany({
        where: { id: { in: pageIds } },
        select: DIRECTORY_ROW_SELECT,
      })
      const byId = new Map(unordered.map((r) => [r.id, r]))
      pagedDbRows = pageIds
        .map((id) => byId.get(id))
        .filter((r): r is DirectoryDbRow => r !== undefined)
    }
  } else {
    total = await db.employee.count({ where })
    totalPages = Math.max(1, Math.ceil(total / query.pageSize))
    safePage = Math.min(query.page, totalPages)
    const skip = (safePage - 1) * query.pageSize

    pagedDbRows = await db.employee.findMany({
      where,
      orderBy,
      skip,
      take: query.pageSize,
      select: DIRECTORY_ROW_SELECT,
    })
  }

  const filterOptions = await filterOptionsPromise
  const rows = pagedDbRows.map((emp) =>
    serializeDirectoryRow(emp, administeredIds, query.companyId)
  )

  return {
    rows,
    total,
    page: safePage,
    pageSize: query.pageSize,
    totalPages,
    filterOptions,
  }
}

export async function queryEmployeesForExport(
  auth: AuthContext,
  query: EmployeeDirectoryQueryInput
): Promise<EmployeeExportRow[]> {
  const administeredIds = await getAdministeredCompanyIds(auth)
  const where = await buildEmployeeDirectoryWhere(administeredIds, query)
  const orderBy = buildEmployeeDirectoryOrderBy(query.sortBy, query.sortDir)

  const exportRows: EmployeeExportRow[] = []
  let cursorId: string | undefined
  let truncated = false

  while (true) {
    const batch = await db.employee.findMany({
      where,
      orderBy,
      ...(cursorId ? { cursor: { id: cursorId }, skip: 1 } : {}),
      take: EXPORT_BATCH_SIZE,
      select: DIRECTORY_ROW_SELECT,
    })
    if (batch.length === 0) break

    for (const emp of batch) {
      const serialized = serializeDirectoryRow(emp, administeredIds, query.companyId)
      if (query.profileCompletion === 'COMPLETE' && !serialized.isProfileComplete) {
        continue
      }
      if (query.profileCompletion === 'INCOMPLETE' && serialized.isProfileComplete) {
        continue
      }
      if (exportRows.length >= MAX_EXPORT_ROWS) {
        truncated = true
        break
      }
      exportRows.push({
        employeeCode: serialized.employeeCode,
        name: serialized.name,
        email: serialized.email,
        phone: serialized.phone,
        companyCodes: serialized.assignments.map((a) => a.code),
        departmentName: serialized.departmentName,
        designation: serialized.designation,
        managerName: serialized.managerName === '-' ? null : serialized.managerName,
        employmentType: serialized.employmentType,
        locationName: serialized.locationName,
        workMode: serialized.workMode,
        joinedAtIso: serialized.joinedAtIso,
        probationStatus: serialized.probationStatus,
        status: serialized.status,
        loginLabel: serialized.loginLabel,
        profileCompletionPct: serialized.profileCompletionPct,
      })
    }

    if (truncated) break
    cursorId = batch[batch.length - 1].id
    if (batch.length < EXPORT_BATCH_SIZE) break
  }

  if (truncated) {
    throw new ApiError(
      400,
      'Export exceeds maximum limit of 10,000 rows. Please narrow your filters.'
    )
  }

  return exportRows
}
