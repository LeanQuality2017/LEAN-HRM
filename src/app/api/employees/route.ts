import { Prisma } from '@prisma/client'
import { db } from '@/lib/db'
import { requireAuth, handle, ApiError, getAdministeredCompanyIds, assertCompanyInScope } from '@/lib/api-auth'
import { HR_ROLES, AUDIT_ACTIONS, ROLES, EMPLOYMENT_REASON_MIN, todayISO } from '@/lib/constants'
import { logAudit } from '@/lib/audit'
import { validateBody, employeeCreateSchema, employeeUpdateSchema } from '@/lib/validation'
import { canReadEmployeeSalary, stripSalaryFields } from '@/lib/shared/salary-visibility'
import { serializeMoney } from '@/lib/shared/money'
import { isLoginProvisioned } from '@/lib/account'
import {
  isFutureEffectiveDate,
  parseIsoDateStrict,
  wouldCreateAssignmentCycle,
} from '@/lib/employees/employment-policy'
import {
  lockCompanyHierarchy,
  lockEmployeeEmployment,
  syncLegacyPrimaryDesignation,
  syncLegacyPrimaryManager,
} from '@/lib/employees/employment-service'

// GET /api/employees - list scoped employees (?companyId=)
export async function GET(req: Request) {
  return handle(async () => {
    const auth = await requireAuth()
    const url = new URL(req.url)
    const companyId = url.searchParams.get('companyId')
    const q = url.searchParams.get('q')

    const administeredIds = await getAdministeredCompanyIds(auth)
    if (companyId) {
      assertCompanyInScope(companyId, administeredIds)
    }

    const where: Prisma.EmployeeWhereInput = {}
    if (companyId) {
      where.assignments = { some: { companyId, isActive: true } }
    } else if (administeredIds) {
      where.assignments = { some: { companyId: { in: administeredIds }, isActive: true } }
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
      assignments: {
        where: { isActive: true },
        select: {
          id: true,
          employeeId: true,
          companyId: true,
          isPrimary: true,
          designation: true,
          company: { select: { id: true, name: true, code: true } },
        },
        orderBy: { isPrimary: 'desc' as const },
      },
    } satisfies Prisma.EmployeeSelect

    const data = canIncludeSalary
      ? await db.employee.findMany({
          where,
          orderBy: { employeeCode: 'asc' },
          select: { ...baseEmployeeSelect, baseSalary: true },
        })
      : await db.employee.findMany({
          where,
          orderBy: { employeeCode: 'asc' },
          select: baseEmployeeSelect,
        })

    const sanitized = data.map((emp) => {
      const empCompanyIds = emp.assignments.map((a) => a.companyId)
      const visibleAssignments =
        administeredIds === null
          ? emp.assignments
          : emp.assignments.filter((a) => administeredIds.includes(a.companyId))

      const allowSalary =
        canIncludeSalary &&
        'baseSalary' in emp &&
        canReadEmployeeSalary(auth.role, administeredIds, empCompanyIds)

      const dto: Record<string, unknown> = {
        id: emp.id,
        userId: emp.userId,
        employeeCode: emp.employeeCode,
        designation: emp.designation,
        joinedAt: emp.joinedAt,
        exitDate: emp.exitDate,
        status: emp.status,
        managerId: emp.managerId,
        createdAt: emp.createdAt,
        updatedAt: emp.updatedAt,
        user: emp.user,
        assignments: visibleAssignments,
      }

      if (allowSalary) {
        return { ...dto, baseSalary: Number(emp.baseSalary) }
      }
      return stripSalaryFields(dto)
    })

    return Response.json({ ok: true, data: sanitized })
  })
}

// POST /api/employees - create an employee profile without a login.
// Login credentials are provisioned only by SUPER_ADMIN via /api/users.
export async function POST(req: Request) {
  return handle(async () => {
    const auth = await requireAuth(HR_ROLES)
    const body = validateBody(employeeCreateSchema, await req.json())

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
          baseSalary: auth.role === ROLES.HR ? 0 : (Number(body.baseSalary) || 0),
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
    const body = validateBody(employeeUpdateSchema, await req.json())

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

    await db.$transaction(async (tx) => {
      // Serialize legacy employee/employment mutations and re-read active assignments
      // only after acquiring the lock so stale state cannot be mutated.
      await lockEmployeeEmployment(tx, id)

      const employee = await tx.employee.findUnique({
        where: { id },
        select: {
          id: true,
          userId: true,
          managerId: true,
          designation: true,
          baseSalary: true,
          user: { select: { id: true, role: true, isActive: true, passwordHash: true, tokenVersion: true } },
          assignments: {
            where: { isActive: true },
            orderBy: { createdAt: 'asc' },
            select: {
              id: true,
              companyId: true,
              isPrimary: true,
              managerId: true,
              designation: true,
              designationId: true,
            },
          },
        },
      })
      if (!employee) throw new ApiError(404, 'Employee not found')

      const currentAssignmentCompanyIds = employee.assignments.map((a) => a.companyId)

      // Section 6.C: Target Current Company Verification
      // Verify that the employee currently belongs to at least one company within caller's administered scope
      if (administeredIds) {
        const hasCurrentAdministeredCompany = currentAssignmentCompanyIds.some((cid) => administeredIds.includes(cid))
        if (!hasCurrentAdministeredCompany) {
          throw new ApiError(403, 'Forbidden: employee out of administrative scope')
        }
      }

      // Correction C: Complete NEW-01 Self-Edit Restrictions (ALL roles including SUPER_ADMIN for baseSalary)
      const isSelf = auth.userId === employee.userId || (auth.employeeId && auth.employeeId === employee.id)
      if (isSelf && body.baseSalary !== undefined) {
        throw new ApiError(403, `Forbidden: ${auth.role} cannot self-modify sensitive field 'baseSalary'`)
      }
      if (isSelf && auth.role !== 'SUPER_ADMIN') {
        const forbiddenSelfFields = [
          'baseSalary',
          'designation',
          'status',
          'role',
          'companyIds',
          'administeredCompanyIds',
          'managerId',
          'isActive',
          'name',
          'phone',
        ] as const
        for (const field of forbiddenSelfFields) {
          if (body[field] !== undefined) {
            throw new ApiError(403, `Forbidden: ${auth.role} cannot self-modify sensitive field '${field}'`)
          }
        }
      }

      // Correction D: Global-Field Protection for Shared Employees
      // Identify all mutable global Employee and User fields
      const globalFields = [
        'baseSalary',
        'designation',
        'status',
        'managerId',
        'name',
        'phone',
        'role',
        'isActive',
        'administeredCompanyIds',
      ] as const

      const hasGlobalMutation = globalFields.some((f) => body[f] !== undefined)
      const isPartialScopeAdmin =
        administeredIds !== null &&
        !currentAssignmentCompanyIds.every((cid) => administeredIds.includes(cid))

      if (hasGlobalMutation && isPartialScopeAdmin) {
        throw new ApiError(
          403,
          'Forbidden: cannot modify global employee fields for a shared employee without administrative scope over all assigned companies'
        )
      }

      // Role changes & Scope Synchronization check:
      if (auth.role === ROLES.HR && body.role !== undefined) {
        throw new ApiError(403, 'Forbidden: HR cannot modify user roles')
      }
      // Only SUPER_ADMIN may directly activate or deactivate login accounts
      if (body.isActive !== undefined && auth.role !== ROLES.SUPER_ADMIN) {
        throw new ApiError(403, 'Forbidden: only Super Admin can activate or deactivate login accounts')
      }

      if (body.isActive === true && !isLoginProvisioned(employee.user.passwordHash)) {
        throw new ApiError(409, 'This account has no login password. Provision it via /api/users first.')
      }

      const currentRole = employee.user.role
      const newRole = body.role
      let syncAdminScopes: string[] | null = null

      if (newRole !== undefined && newRole !== currentRole) {
        if (newRole === ROLES.SUPER_ADMIN && currentRole !== ROLES.SUPER_ADMIN) {
          throw new ApiError(
            403,
            'Forbidden: ordinary employees cannot be converted into Super Admin owner accounts.'
          )
        }
        if (auth.role === 'SUPER_ADMIN') {
          // Allowed
        } else if (auth.role === 'COMPANY_ADMIN') {
          if (!['HR', 'EMPLOYEE'].includes(newRole)) {
            throw new ApiError(403, 'Forbidden: Company Admin may patch only HR or Employee roles')
          }
          if (currentRole === 'SUPER_ADMIN' || currentRole === 'COMPANY_ADMIN') {
            throw new ApiError(403, 'Forbidden: Cannot modify Admin accounts')
          }
        } else {
          throw new ApiError(403, 'Forbidden: HR cannot modify user roles')
        }

        // Section 6.A (TS-03): Promotion to administrative role requires explicit administeredCompanyIds
        if (newRole === 'COMPANY_ADMIN' || newRole === 'HR') {
          if (!Array.isArray(body.administeredCompanyIds) || body.administeredCompanyIds.length === 0) {
            throw new ApiError(400, 'administeredCompanyIds array is required when promoting to administrative role')
          }
          syncAdminScopes = Array.from(new Set(body.administeredCompanyIds))
          for (const cid of syncAdminScopes) {
            assertCompanyInScope(cid, administeredIds)
          }
        }
      } else if (body.administeredCompanyIds !== undefined) {
        // Direct administrative scope modification without role change
        const effectiveRole = newRole ?? currentRole
        if (effectiveRole === 'COMPANY_ADMIN' || effectiveRole === 'HR') {
          syncAdminScopes = Array.from(new Set(body.administeredCompanyIds))
          for (const cid of syncAdminScopes) {
            assertCompanyInScope(cid, administeredIds)
          }
        }
      }

      // Concurrent-safe protection: prevent deactivating or demoting the last active SUPER_ADMIN
      const isSuperAdminDeactivation =
        employee.user.role === ROLES.SUPER_ADMIN &&
        employee.user.isActive &&
        body.isActive === false
      const isSuperAdminDemotion =
        employee.user.role === ROLES.SUPER_ADMIN &&
        employee.user.isActive &&
        newRole !== undefined &&
        newRole !== ROLES.SUPER_ADMIN

      if (isSuperAdminDeactivation || isSuperAdminDemotion) {
        const activeSuperAdmins = await tx.$queryRaw<Array<{ id: string }>>`
          SELECT id FROM "User"
          WHERE role = 'SUPER_ADMIN' AND "isActive" = true
          FOR UPDATE
        `
        if (
          activeSuperAdmins.length <= 1 &&
          activeSuperAdmins.some((u) => u.id === employee.userId)
        ) {
          throw new ApiError(409, 'Cannot deactivate or demote the last active Super Admin')
        }
      }

      // Correction D / E03.1: Scoped assignment updates preserving historical rows (no physical delete)
      let toDeleteCompanyIds: string[] = []
      let toAddCompanyIds: string[] = []

      if (Array.isArray(body.companyIds)) {
        const requestedCompanyIds = Array.from(new Set(body.companyIds))
        const currentOutsideScopeCompanyIds = currentAssignmentCompanyIds.filter(
          (cid) => administeredIds !== null && !administeredIds.includes(cid)
        )

        // Reject attempts to add an assignment to a company outside caller's administrative scope
        for (const cid of requestedCompanyIds) {
          if (!currentOutsideScopeCompanyIds.includes(cid)) {
            assertCompanyInScope(cid, administeredIds)
          }
        }

        if (administeredIds === null) {
          // SUPER_ADMIN has global scope over all companies
          toDeleteCompanyIds = currentAssignmentCompanyIds.filter((cid) => !requestedCompanyIds.includes(cid))
          toAddCompanyIds = requestedCompanyIds.filter((cid) => !currentAssignmentCompanyIds.includes(cid))
        } else {
          // Partial-scope administrator:
          // Caller may only add or remove assignments within companies they are authorized to administer.
          // All assignments outside caller's administrative scope are preserved.
          const requestedInScope = requestedCompanyIds.filter((cid) => administeredIds.includes(cid))
          toDeleteCompanyIds = currentAssignmentCompanyIds.filter(
            (cid) => administeredIds.includes(cid) && !requestedInScope.includes(cid)
          )
          toAddCompanyIds = requestedInScope.filter((cid) => !currentAssignmentCompanyIds.includes(cid))
        }
      }

      const initialPrimaryAssignment = employee.assignments.find((a) => a.isPrimary) ?? null

      if (Array.isArray(body.companyIds)) {
        if (toDeleteCompanyIds.length > 0) {
          const removingPrimary = employee.assignments.some(
            (a) => a.isPrimary && toDeleteCompanyIds.includes(a.companyId)
          )
          if (removingPrimary && auth.role !== ROLES.SUPER_ADMIN) {
            throw new ApiError(
              403,
              'Forbidden: removing a primary company assignment requires Super Admin approval'
            )
          }
          await tx.employeeCompanyAssignment.updateMany({
            where: { employeeId: id, companyId: { in: toDeleteCompanyIds }, isActive: true },
            data: { isActive: false, isPrimary: false, endedAt: new Date() },
          })
        }
        if (toAddCompanyIds.length > 0) {
          for (const cid of toAddCompanyIds) {
            await tx.employeeCompanyAssignment.upsert({
              where: { employeeId_companyId: { employeeId: id, companyId: cid } },
              create: { employeeId: id, companyId: cid, isPrimary: false, isActive: true },
              update: { isActive: true, endedAt: null },
            })
          }
        }

        // Ensure at least one remaining ACTIVE assignment is designated as primary
        const remaining = await tx.employeeCompanyAssignment.findMany({
          where: { employeeId: id, isActive: true },
          orderBy: { createdAt: 'asc' },
          select: { id: true, isPrimary: true },
        })
        if (remaining.length > 0 && !remaining.some((a) => a.isPrimary)) {
          await tx.employeeCompanyAssignment.update({
            where: { id: remaining[0].id },
            data: { isPrimary: true },
          })
        }
      }

      const primaryAssignment = await tx.employeeCompanyAssignment.findFirst({
        where: { employeeId: id, isPrimary: true, isActive: true },
        select: {
          id: true,
          companyId: true,
          managerId: true,
          designation: true,
          designationId: true,
        },
      })

      const primaryChanged =
        (initialPrimaryAssignment?.id ?? null) !== (primaryAssignment?.id ?? null)

      // Keep legacy Employee fields aligned with the active primary assignment ONLY when
      // the primary assignment actually changed. Unrelated saves must not clear managers.
      if (primaryChanged) {
        if (body.managerId === undefined) {
          if (primaryAssignment) {
            await syncLegacyPrimaryManager(tx, id)
          } else {
            await tx.employee.update({ where: { id }, data: { managerId: null } })
          }
        }
        if (body.designation === undefined && primaryAssignment) {
          await syncLegacyPrimaryDesignation(tx, id)
        }
      }

      // Resolve base effective legacy fields for change detection
      const legacyState = await tx.employee.findUnique({
        where: { id },
        select: { managerId: true, designation: true },
      })
      const currentManagerId = primaryAssignment
        ? (primaryAssignment.managerId ?? legacyState?.managerId ?? null)
        : null
      const currentDesignation = primaryAssignment
        ? (primaryAssignment.designation ?? legacyState?.designation ?? null)
        : (legacyState?.designation ?? null)

      let normalizedManagerId: string | null | undefined = undefined
      if (body.managerId !== undefined) {
        const trimmedManagerId = body.managerId?.trim() ?? ''
        normalizedManagerId = trimmedManagerId ? trimmedManagerId : null
      }
      const requestedDesignation =
        body.designation !== undefined ? body.designation.trim() : undefined

      const managerChanged =
        normalizedManagerId !== undefined && normalizedManagerId !== currentManagerId
      const designationChanged =
        requestedDesignation !== undefined && requestedDesignation !== currentDesignation

      if ((managerChanged || designationChanged) && !primaryAssignment) {
        throw new ApiError(400, 'Employee has no active primary company assignment')
      }

      // Validate replacement reporting manager against the active primary company graph.
      if (managerChanged && normalizedManagerId !== null) {
        if (normalizedManagerId === id) {
          throw new ApiError(400, 'Employee cannot report to themselves')
        }
        if (!primaryAssignment) {
          throw new ApiError(400, 'Employee has no active primary company assignment')
        }
        await lockCompanyHierarchy(tx, primaryAssignment.companyId)
        const candidateManager = await tx.employee.findUnique({
          where: { id: normalizedManagerId },
          select: {
            id: true,
            assignments: {
              where: { isActive: true },
              select: { companyId: true },
            },
          },
        })
        if (!candidateManager) {
          throw new ApiError(400, 'Selected reporting manager not found')
        }
        if (administeredIds !== null) {
          const managerInScope = candidateManager.assignments.some((a) =>
            administeredIds.includes(a.companyId)
          )
          if (!managerInScope) {
            throw new ApiError(403, 'Forbidden: reporting manager is outside administrative scope')
          }
        }
        const managerInPrimaryCompany = candidateManager.assignments.some(
          (a) => a.companyId === primaryAssignment.companyId
        )
        if (!managerInPrimaryCompany) {
          throw new ApiError(
            400,
            'Selected reporting manager must be an active employee of the primary company'
          )
        }
        const companyAssignments = await tx.employeeCompanyAssignment.findMany({
          where: { companyId: primaryAssignment.companyId, isActive: true },
          select: {
            employeeId: true,
            managerId: true,
            isPrimary: true,
            employee: { select: { managerId: true } },
          },
        })
        const edges = companyAssignments.map((a) => ({
          employeeId: a.employeeId,
          managerId: a.managerId ?? (a.isPrimary ? a.employee.managerId : null),
        }))
        if (wouldCreateAssignmentCycle(id, normalizedManagerId, edges)) {
          throw new ApiError(400, 'Reporting cycle detected: selected manager reports to this employee')
        }
      }

      let effectiveDateObj: Date | null = null
      let changeReason = ''
      let isFutureChange = false

      if (managerChanged || designationChanged) {
        const rawEffectiveDate = body.effectiveDate?.trim() ?? ''
        effectiveDateObj = parseIsoDateStrict(rawEffectiveDate)
        if (!effectiveDateObj) {
          throw new ApiError(
            400,
            'Valid effective date (YYYY-MM-DD) is required for manager or designation changes'
          )
        }
        changeReason = body.reason?.trim() ?? ''
        if (changeReason.length < EMPLOYMENT_REASON_MIN) {
          throw new ApiError(
            400,
            `A change reason of at least ${EMPLOYMENT_REASON_MIN} characters is required for manager or designation changes`
          )
        }
        isFutureChange = isFutureEffectiveDate(rawEffectiveDate, todayISO())
      }

      const employmentChanges: Array<{
        changeType: string
        previousValue: Prisma.InputJsonValue
        newValue: Prisma.InputJsonValue
      }> = []

      if (managerChanged) {
        employmentChanges.push({
          changeType: 'MANAGER_CHANGE',
          previousValue: { managerId: currentManagerId },
          newValue: { managerId: normalizedManagerId ?? null },
        })
      }
      if (designationChanged) {
        employmentChanges.push({
          changeType: 'DESIGNATION_CHANGE',
          previousValue: {
            designationId: primaryAssignment!.designationId,
            designation: currentDesignation,
          },
          newValue: {
            designationId: null,
            designation: requestedDesignation ?? null,
          },
        })
      }

      if (employmentChanges.length > 0 && primaryAssignment && effectiveDateObj) {
        if (!isFutureChange) {
          await tx.employeeCompanyAssignment.update({
            where: { id: primaryAssignment.id },
            data: {
              ...(managerChanged ? { managerId: normalizedManagerId ?? null } : {}),
              ...(designationChanged
                ? { designation: requestedDesignation ?? null, designationId: null }
                : {}),
            },
          })
          if (managerChanged) {
            await syncLegacyPrimaryManager(tx, id)
          }
          if (designationChanged) {
            await syncLegacyPrimaryDesignation(tx, id)
          }
        }

        for (const change of employmentChanges) {
          await tx.employmentChangeRecord.create({
            data: {
              employeeId: employee.id,
              companyId: primaryAssignment.companyId,
              assignmentId: primaryAssignment.id,
              changeType: change.changeType,
              previousValue: change.previousValue,
              newValue: change.newValue,
              effectiveDate: effectiveDateObj,
              appliedAt: isFutureChange ? null : new Date(),
              reason: changeReason,
              actorUserId: auth.userId,
            },
          })
        }

        await logAudit(
          tx,
          auth.userId,
          AUDIT_ACTIONS.EMPLOYMENT_ASSIGNMENT_UPDATE,
          'EmployeeCompanyAssignment',
          primaryAssignment.id,
          {
            employeeId: employee.id,
            companyId: primaryAssignment.companyId,
            effectiveDate: body.effectiveDate,
            scheduled: isFutureChange,
            changeTypes: employmentChanges.map((c) => c.changeType),
            via: 'legacy-employee-patch',
          }
        )
      }

      const employeeUpdateData: Prisma.EmployeeUncheckedUpdateInput = {}
      if (body.status !== undefined) employeeUpdateData.status = body.status
      if (body.baseSalary != null && auth.role !== ROLES.HR) {
        employeeUpdateData.baseSalary = new Prisma.Decimal(String(body.baseSalary))
      }
      if (Object.keys(employeeUpdateData).length > 0) {
        await tx.employee.update({ where: { id }, data: employeeUpdateData })
      }

      const userUpdate: Record<string, unknown> = {}
      if (body.role !== undefined) userUpdate.role = body.role
      if (body.isActive !== undefined) {
        userUpdate.isActive = Boolean(body.isActive)
        if (body.isActive === false && employee.user.isActive) {
          userUpdate.tokenVersion = { increment: 1 }
        }
      }
      if (Object.keys(userUpdate).length > 0) {
        await tx.user.update({ where: { id: employee.userId }, data: userUpdate })
      }

      // Correction B: Transactional Scope Synchronization:
      // Promotion: assign new scopes
      // Demotion: whenever transitioning from HR or COMPANY_ADMIN to ANY non-administrative role,
      // revoke all UserCompanyScope records in the same transaction
      if (newRole !== undefined && newRole !== currentRole) {
        if (newRole === 'COMPANY_ADMIN' || newRole === 'HR') {
          await tx.userCompanyScope.deleteMany({ where: { userId: employee.userId } })
          if (syncAdminScopes && syncAdminScopes.length > 0) {
            await tx.userCompanyScope.createMany({
              data: syncAdminScopes.map((cid: string) => ({ userId: employee.userId, companyId: cid })),
            })
          }
        } else if (currentRole === 'COMPANY_ADMIN' || currentRole === 'HR') {
          // Demoted to non-administrative role (EMPLOYEE, STUDENT, etc.)
          await tx.userCompanyScope.deleteMany({ where: { userId: employee.userId } })
        }
      } else if (syncAdminScopes !== null) {
        await tx.userCompanyScope.deleteMany({ where: { userId: employee.userId } })
        if (syncAdminScopes.length > 0) {
          await tx.userCompanyScope.createMany({
            data: syncAdminScopes.map((cid: string) => ({ userId: employee.userId, companyId: cid })),
          })
        }
      }

      if (body.baseSalary != null && auth.role !== ROLES.HR) {
        const prevBase = new Prisma.Decimal(employee.baseSalary.toString())
        const nextBase = new Prisma.Decimal(String(body.baseSalary))
        if (!prevBase.equals(nextBase)) {
          await logAudit(tx, auth.userId, AUDIT_ACTIONS.EMPLOYEE_SALARY_UPDATE, 'Employee', id, {
            employeeId: id,
            previousBase: serializeMoney(prevBase),
            newBase: serializeMoney(nextBase),
          })
        }
      }
      if (body.role !== undefined) {
        await logAudit(tx, auth.userId, AUDIT_ACTIONS.USER_ROLE_CHANGE, 'User', employee.userId, {
          employeeId: id,
          newRole: body.role,
          administeredCompanyIds: syncAdminScopes ?? undefined,
        })
      }
      if (body.isActive === false && employee.user.isActive) {
        await logAudit(tx, auth.userId, AUDIT_ACTIONS.USER_DEACTIVATE, 'User', employee.userId, {
          employeeId: id,
        })
      } else if (body.isActive === true && !employee.user.isActive) {
        await logAudit(tx, auth.userId, AUDIT_ACTIONS.USER_ACTIVATE, 'User', employee.userId, {
          employeeId: id,
        })
      }
    })
    return Response.json({ ok: true })
  })
}
