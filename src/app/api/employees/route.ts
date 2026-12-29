import { Prisma } from '@prisma/client'
import { db } from '@/lib/db'
import {
  requireAuth,
  handle,
  ApiError,
  getAdministeredCompanyIds,
  assertCompanyInScope,
  parseJsonBody,
} from '@/lib/api-auth'
import { HR_ROLES, AUDIT_ACTIONS, ROLES } from '@/lib/constants'
import { logAudit } from '@/lib/audit'
import { validateBody, employeeCreateSchema, employeeUpdateSchema } from '@/lib/validation'
import { parseDiscretePaginationParams } from '@/lib/pagination'
import { canReadEmployeeSalary, stripSalaryFields } from '@/lib/shared/salary-visibility'
import { round, serializeMoney, toDecimal, ZERO } from '@/lib/shared/money'
import { EXCLUDE_OWNER_EMPLOYEE_WHERE } from '@/lib/employees/owner-eligibility'
import {
  lockCompanyHierarchy,
  updateEmployeeLegacy,
} from '@/lib/employees/employment-service'

const EMPLOYEE_SORT_FIELDS = ['employeeCode', 'name', 'designation', 'joinedAt', 'createdAt', 'status'] as const
type EmployeeSortField = (typeof EMPLOYEE_SORT_FIELDS)[number]

function buildEmployeeListOrderBy(
  sortBy: EmployeeSortField,
  sortDir: 'asc' | 'desc'
): Prisma.EmployeeOrderByWithRelationInput[] {
  switch (sortBy) {
    case 'name':
      return [{ user: { name: sortDir } }, { id: 'asc' }]
    case 'designation':
      return [{ designation: sortDir }, { id: 'asc' }]
    case 'joinedAt':
      return [{ joinedAt: sortDir }, { id: 'asc' }]
    case 'createdAt':
      return [{ createdAt: sortDir }, { id: 'asc' }]
    case 'status':
      return [{ status: sortDir }, { employeeCode: 'asc' }, { id: 'asc' }]
    case 'employeeCode':
    default:
      return [{ employeeCode: sortDir }, { id: 'asc' }]
  }
}

// GET /api/employees - paginated, scoped employees (?companyId=&q=&status=&sortBy=&sortDir=&page=&pageSize=)
export async function GET(req: Request) {
  return handle(async () => {
    const auth = await requireAuth()
    const url = new URL(req.url)
    const { page, pageSize, skip } = parseDiscretePaginationParams(url)
    const companyId = url.searchParams.get('companyId')?.trim() || null
    const q = url.searchParams.get('q')?.trim() || ''
    const statusParam = url.searchParams.get('status')?.trim().toUpperCase() || ''
    const sortByRaw = url.searchParams.get('sortBy')?.trim() || 'employeeCode'
    const sortDirRaw = url.searchParams.get('sortDir')?.trim().toLowerCase() || 'asc'

    if (!(EMPLOYEE_SORT_FIELDS as readonly string[]).includes(sortByRaw)) {
      throw new ApiError(400, `Invalid sortBy; expected ${EMPLOYEE_SORT_FIELDS.join(', ')}`)
    }
    if (sortDirRaw !== 'asc' && sortDirRaw !== 'desc') {
      throw new ApiError(400, 'Invalid sortDir; expected asc or desc')
    }
    if (statusParam && statusParam !== 'ACTIVE' && statusParam !== 'INACTIVE' && statusParam !== 'ALL') {
      throw new ApiError(400, 'Invalid status; expected ACTIVE, INACTIVE, or ALL')
    }

    const administeredIds = await getAdministeredCompanyIds(auth)
    if (companyId) {
      assertCompanyInScope(companyId, administeredIds)
    }

    if (administeredIds !== null && administeredIds.length === 0) {
      return Response.json({ ok: true, data: [], page, pageSize, total: 0 })
    }

    const where: Prisma.EmployeeWhereInput = {
      ...EXCLUDE_OWNER_EMPLOYEE_WHERE,
    }
    if (companyId) {
      where.assignments = { some: { companyId, isActive: true } }
    } else if (administeredIds) {
      where.assignments = { some: { companyId: { in: administeredIds }, isActive: true } }
    }

    if (statusParam === 'ACTIVE' || statusParam === 'INACTIVE') {
      where.status = statusParam
    }

    if (q) {
      where.OR = [
        { employeeCode: { contains: q, mode: 'insensitive' } },
        { designation: { contains: q, mode: 'insensitive' } },
        { user: { name: { contains: q, mode: 'insensitive' } } },
        { user: { email: { contains: q, mode: 'insensitive' } } },
      ]
    }

    const canIncludeSalary = canReadEmployeeSalary(auth.role, administeredIds)
    const orderBy = buildEmployeeListOrderBy(sortByRaw as EmployeeSortField, sortDirRaw)
    const baseEmployeeSelect = {
      id: true,
      userId: true,
      employeeCode: true,
      designation: true,
      joinedAt: true,
      exitDate: true,
      status: true,
      managerId: true,
      createdAt: true,
      updatedAt: true,
      user: { select: { id: true, name: true, email: true, role: true, phone: true, isActive: true } },
      manager: {
        select: {
          id: true,
          assignments: { where: { isActive: true }, select: { companyId: true } },
        },
      },
      assignments: {
        where: { isActive: true },
        select: {
          id: true,
          employeeId: true,
          companyId: true,
          isPrimary: true,
          designation: true,
          managerId: true,
          company: { select: { id: true, name: true, code: true } },
          manager: {
            select: {
              id: true,
              assignments: { where: { isActive: true }, select: { companyId: true } },
            },
          },
        },
        orderBy: { isPrimary: 'desc' as const },
      },
    } satisfies Prisma.EmployeeSelect

    const [total, data] = await Promise.all([
      db.employee.count({ where }),
      canIncludeSalary
        ? db.employee.findMany({
            where,
            orderBy,
            skip,
            take: pageSize,
            select: { ...baseEmployeeSelect, baseSalary: true },
          })
        : db.employee.findMany({
            where,
            orderBy,
            skip,
            take: pageSize,
            select: baseEmployeeSelect,
          }),
    ])

    type AssignmentWithOptionalManager = Prisma.EmployeeGetPayload<{
      select: typeof baseEmployeeSelect
    }>['assignments'][number]
    type EmployeeRowWithOptionalSalary = Prisma.EmployeeGetPayload<{
      select: typeof baseEmployeeSelect
    }> & { baseSalary?: Prisma.Decimal }

    const sanitized = data.map((rawEmp) => {
      const emp: EmployeeRowWithOptionalSalary = rawEmp
      const empCompanyIds = emp.assignments.map((a) => a.companyId)
      const isPartialScopeAdmin =
        administeredIds !== null && !empCompanyIds.every((cid) => administeredIds.includes(cid))

      const visibleAssignments =
        administeredIds === null
          ? emp.assignments
          : emp.assignments.filter((a) => administeredIds.includes(a.companyId))

      const focusAssignment: AssignmentWithOptionalManager | undefined =
        (companyId ? visibleAssignments.find((a) => a.companyId === companyId) : undefined) ??
        visibleAssignments.find((a) => a.isPrimary) ??
        visibleAssignments[0]

      const canFallbackGlobal = !companyId && !isPartialScopeAdmin
      const effectiveManager = focusAssignment?.manager ?? (canFallbackGlobal ? (emp.manager ?? null) : null)
      const managerInScope =
        effectiveManager != null &&
        (administeredIds === null ||
          (effectiveManager.assignments ?? []).some((a) => administeredIds.includes(a.companyId)))
      const visibleManagerId = managerInScope
        ? (focusAssignment?.managerId ?? (canFallbackGlobal ? (emp.managerId ?? null) : null))
        : null

      const canFallbackGlobalDesignation =
        !isPartialScopeAdmin && (!companyId || Boolean(focusAssignment?.isPrimary))
      const visibleDesignation =
        focusAssignment?.designation ??
        (canFallbackGlobalDesignation ? emp.designation : '-')

      const allowSalary =
        canIncludeSalary &&
        emp.baseSalary !== undefined &&
        canReadEmployeeSalary(auth.role, administeredIds, empCompanyIds)

      const dto: Record<string, unknown> = {
        id: emp.id,
        userId: emp.userId,
        employeeCode: emp.employeeCode,
        designation: visibleDesignation,
        joinedAt: emp.joinedAt,
        exitDate: emp.exitDate,
        status: emp.status,
        managerId: visibleManagerId,
        createdAt: emp.createdAt,
        updatedAt: emp.updatedAt,
        user: emp.user,
        assignments: visibleAssignments.map(({ manager: _m, managerId: _mid, ...rest }) => rest),
      }

      if (allowSalary) {
        const baseSalaryFormatted = serializeMoney(emp.baseSalary)
        return {
          ...dto,
          // Backward-compatible numeric field rounded half-up in Decimal space before Number();
          // canonical Guardrail #16 string representation exposed alongside as baseSalaryFormatted.
          baseSalary: Number(baseSalaryFormatted),
          baseSalaryFormatted,
        }
      }
      return stripSalaryFields(dto)
    })

    return Response.json({ ok: true, data: sanitized, page, pageSize, total })
  })
}

// POST /api/employees - create an employee profile without a login.
// Login credentials are provisioned only by SUPER_ADMIN via /api/users.
export async function POST(req: Request) {
  return handle(async () => {
    const auth = await requireAuth(HR_ROLES)
    const body = validateBody(employeeCreateSchema, await parseJsonBody(req))

    // Role assignment rules:
    // SUPER_ADMIN may assign any staff role.
    // COMPANY_ADMIN may create only HR/EMPLOYEE within own scope.
    // Any attempt by HR or lower to specify role -> 403.
    const targetRole = body.role ?? 'EMPLOYEE'
    if (targetRole === ROLES.SUPER_ADMIN) {
      throw new ApiError(
        403,
        'Forbidden: Super Admin owner accounts are independent of employee records. Use Accounts > Add Super Admin.'
      )
    }
    if (auth.role === 'SUPER_ADMIN') {
      // Allowed (HR, COMPANY_ADMIN, EMPLOYEE)
    } else if (auth.role === 'COMPANY_ADMIN') {
      if (!['HR', 'EMPLOYEE'].includes(targetRole)) {
        throw new ApiError(403, 'Forbidden: Company Admin may create only HR or Employee roles')
      }
    } else {
      if (body.role && body.role !== 'EMPLOYEE') {
        throw new ApiError(403, 'Forbidden: HR cannot specify user roles')
      }
    }

    if (!body.name || !body.email || !body.companyId || !body.employeeCode) {
      throw new ApiError(400, 'name, email, companyId, employeeCode required')
    }

    if (auth.role === ROLES.HR && body.baseSalary !== undefined) {
      throw new ApiError(403, 'Forbidden: HR cannot set employee salary')
    }

    const administeredIds = await getAdministeredCompanyIds(auth)
    assertCompanyInScope(body.companyId, administeredIds)

    const companyIds = Array.from(new Set([body.companyId, ...(body.companyIds ?? [])]))
    for (const cid of companyIds) {
      assertCompanyInScope(cid, administeredIds)
    }

    // Strict Administrative Scope Provisioning:
    // When creating HR or COMPANY_ADMIN, require explicit administeredCompanyIds array
    let adminScopes: string[] = []
    if (targetRole === 'COMPANY_ADMIN' || targetRole === 'HR') {
      if (!Array.isArray(body.administeredCompanyIds) || body.administeredCompanyIds.length === 0) {
        throw new ApiError(400, 'administeredCompanyIds array is required when creating administrative roles')
      }
      adminScopes = Array.from(new Set(body.administeredCompanyIds))
      for (const cid of adminScopes) {
        assertCompanyInScope(cid, administeredIds)
      }
    }

    if (!body.designation || !body.designation.trim()) {
      throw new ApiError(400, 'Designation is required.')
    }

    const email = body.email.toLowerCase().trim()
    const exists = await db.user.findUnique({ where: { email } })
    if (exists) throw new ApiError(409, 'A user with this email already exists')
    const codeExists = await db.employee.findUnique({ where: { employeeCode: body.employeeCode } })
    if (codeExists) throw new ApiError(409, 'Employee code already in use')

    if (body.phone && body.phone.trim()) {
      const phoneExists = await db.user.findFirst({ where: { phone: body.phone.trim() } })
      if (phoneExists) throw new ApiError(409, 'Phone number already exists.')
    }

    // Wrapped in transaction
    const result = await db.$transaction(async (tx) => {
      if (body.managerId) {
        await lockCompanyHierarchy(tx, body.companyId)
        const manager = await tx.employeeCompanyAssignment.findFirst({
          where: { companyId: body.companyId, employeeId: body.managerId, isActive: true },
          select: { id: true },
        })
        if (!manager) throw new ApiError(400, 'Manager must be assigned to the primary company')
      }
      // Unprovisioned identity: no usable password and inactive login.
      // It keeps the employee profile addressable without granting access.
      const user = await tx.user.create({
        data: {
          email,
          name: body.name,
          passwordHash: '',
          role: targetRole,
          phone: body.phone ?? null,
          isActive: false,
        },
      })

      // Transactionally populate UserCompanyScope for administrative accounts
      if (targetRole === 'COMPANY_ADMIN' || targetRole === 'HR') {
        await tx.userCompanyScope.createMany({
          data: adminScopes.map((cid: string) => ({
            userId: user.id,
            companyId: cid,
          })),
        })
      }

      const employee = await tx.employee.create({
        data: {
          userId: user.id,
          employeeCode: body.employeeCode,
          designation: body.designation ?? 'Employee',
          baseSalary:
            auth.role === ROLES.HR
              ? ZERO
              : body.baseSalary != null
                ? round(toDecimal(body.baseSalary))
                : ZERO,
          joinedAt: body.joinedAt ? new Date(body.joinedAt) : new Date(),
          managerId: body.managerId || null,
        },
      })

      await tx.employeeCompanyAssignment.createMany({
        data: companyIds.map((companyId) => ({
          employeeId: employee.id,
          companyId,
          isPrimary: companyId === body.companyId,
          managerId: companyId === body.companyId ? employee.managerId : null,
          designation: companyId === body.companyId ? employee.designation : null,
        })),
      })

      await logAudit(tx, auth.userId, AUDIT_ACTIONS.EMPLOYEE_CREATE, 'Employee', employee.id, {
        employeeCode: body.employeeCode,
        role: targetRole,
        companyIds,
        administeredCompanyIds: adminScopes.length > 0 ? adminScopes : undefined,
        loginProvisioned: false,
      })

      return { userId: user.id, employeeId: employee.id }
    })

    return Response.json({ ok: true, data: result }, { status: 201 })
  })
}

// PATCH /api/employees?id= - update employee/user/assignments (HR+)
export async function PATCH(req: Request) {
  return handle(async () => {
    const auth = await requireAuth(HR_ROLES)
    const url = new URL(req.url)
    const id = url.searchParams.get('id')
    if (!id) throw new ApiError(400, 'id required')
    const body = validateBody(employeeUpdateSchema, await parseJsonBody(req))

    if (auth.role === ROLES.HR && body.baseSalary !== undefined) {
      throw new ApiError(403, 'Forbidden: HR cannot modify employee salary')
    }

    // E02D.2: ALL roles (including SUPER_ADMIN) must use the dedicated profile change-request
    // or Super Admin correction workflow (/api/employees/[id]/profile/correct) for name and
    // primary mobile. Never allow legacy PATCH /api/employees to bypass mandatory reason or
    // own-profile approval restrictions.
    if (body.name !== undefined || body.phone !== undefined) {
      throw new ApiError(
        403,
        'Forbidden: name and primary mobile must be updated through the profile change-request or Super Admin correction workflow.'
      )
    }

    const administeredIds = await getAdministeredCompanyIds(auth)
    await updateEmployeeLegacy({ auth, id, body, administeredIds })
    return Response.json({ ok: true })
  })
}
