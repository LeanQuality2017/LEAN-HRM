import { db } from '@/lib/db'
import { requireAuth, handle, ApiError, getScopedCompanyIds, assertCompanyInScope } from '@/lib/api-auth'
import { AUDIT_ACTIONS } from '@/lib/constants'
import { logAudit } from '@/lib/audit'
import { validateBody, assignmentCreateSchema, assignmentUpdateSchema } from '@/lib/validation'
import { lockEmployeeEmployment, syncLegacyPrimaryFields } from '@/lib/employees/employment-service'

// POST /api/assignments - assign employee to company (Admin only)
// E03.1: company transfers / primary changes require SUPER_ADMIN. Historical assignments are preserved.
export async function POST(req: Request) {
  return handle(async () => {
    const auth = await requireAuth(['SUPER_ADMIN', 'COMPANY_ADMIN'])
    const body = validateBody(assignmentCreateSchema, await req.json())
    const { employeeId, companyId, isPrimary, designation } = body

    const scopedIds = await getScopedCompanyIds(auth)
    assertCompanyInScope(companyId, scopedIds)

    const company = await db.company.findUnique({ where: { id: companyId } })
    if (!company) throw new ApiError(404, 'Company not found')
    if (!company.isActive) throw new ApiError(400, 'Cannot assign employee to an inactive company')

    const assignment = await db.$transaction(async (tx) => {
      await lockEmployeeEmployment(tx, employeeId)

      const employee = await tx.employee.findUnique({
        where: { id: employeeId },
        include: { assignments: { where: { isActive: true } } },
      })
      if (!employee) throw new ApiError(404, 'Employee not found')

      // Authority over the employee: Caller must administer at least one of the employee's active companies
      if (scopedIds !== null) {
        const hasAuthorityOverEmployee = employee.assignments.some((a) => scopedIds.includes(a.companyId))
        if (!hasAuthorityOverEmployee) {
          throw new ApiError(403, 'Forbidden: cannot assign employee without administrative authority over that employee')
        }
      }

      const currentPrimary = employee.assignments.find((a) => a.isPrimary)
      // Block setting primary=false on existing primary (indirect transfer / zero-primary state)
      if (isPrimary === false && currentPrimary && currentPrimary.companyId === companyId) {
        throw new ApiError(
          400,
          'Cannot unset the primary company directly. Use the Super Admin company transfer workflow.'
        )
      }

      // Changing an employee's primary company assignment requires SUPER_ADMIN approval.
      if (isPrimary && auth.role !== 'SUPER_ADMIN') {
        if (!currentPrimary || currentPrimary.companyId !== companyId) {
          throw new ApiError(
            403,
            'Forbidden: company transfers and primary company changes require Super Admin approval'
          )
        }
      }

      // If setting as primary, clear other primary flags for this employee
      if (isPrimary) {
        await tx.employeeCompanyAssignment.updateMany({
          where: { employeeId },
          data: { isPrimary: false },
        })
      }

      const shouldBePrimary = !currentPrimary || (isPrimary ?? currentPrimary.companyId === companyId)

      const res = await tx.employeeCompanyAssignment.upsert({
        where: {
          employeeId_companyId: {
            employeeId,
            companyId,
          },
        },
        create: {
          employeeId,
          companyId,
          isPrimary: shouldBePrimary,
          isActive: true,
          designation: designation?.trim() || employee.designation,
        },
        update: {
          isActive: true,
          endedAt: null,
          isPrimary: shouldBePrimary,
          designation: designation?.trim() || undefined,
        },
      })

      if (shouldBePrimary) {
        await syncLegacyPrimaryFields(tx, employeeId)
      }

      await logAudit(tx, auth.userId, AUDIT_ACTIONS.EMPLOYEE_ASSIGN, 'EmployeeCompanyAssignment', res.id, {
        employeeId,
        companyId,
        isPrimary: res.isPrimary,
      })

      return res
    })

    return Response.json({ ok: true, data: assignment }, { status: 201 })
  })
}

// PATCH /api/assignments - update assignment (Admin only)
// E03.1: blocks unsetting primary directly and restricts primary company changes to SUPER_ADMIN.
export async function PATCH(req: Request) {
  return handle(async () => {
    const auth = await requireAuth(['SUPER_ADMIN', 'COMPANY_ADMIN'])
    const body = validateBody(assignmentUpdateSchema, await req.json())
    const { id, employeeId, companyId, isPrimary, designation } = body

    const updated = await db.$transaction(async (tx) => {
      const includeQuery = { employee: { include: { assignments: { where: { isActive: true } } } } }
      // Resolve identity first, then read mutable state only after obtaining the lock.
      const ownerId = id
        ? (await tx.employeeCompanyAssignment.findUnique({ where: { id }, select: { employeeId: true } }))?.employeeId
        : employeeId
      if (!ownerId || (!id && !companyId)) throw new ApiError(404, 'Assignment not found')
      await lockEmployeeEmployment(tx, ownerId)
      const existing = await tx.employeeCompanyAssignment.findUnique({
        where: id ? { id } : { employeeId_companyId: { employeeId: ownerId, companyId: companyId! } },
        include: includeQuery,
      })
      if (!existing || existing.employeeId !== ownerId) throw new ApiError(404, 'Assignment not found')
      if (!existing.isActive) throw new ApiError(400, 'Cannot modify an inactive company assignment')

      const scopedIds = await getScopedCompanyIds(auth)
      assertCompanyInScope(existing.companyId, scopedIds)

      if (isPrimary === false && existing.isPrimary) {
        throw new ApiError(
          400,
          'Cannot unset the primary company directly. Use the Super Admin company transfer workflow.'
        )
      }

      // Changing an employee's primary company assignment requires SUPER_ADMIN approval.
      if (isPrimary && auth.role !== 'SUPER_ADMIN') {
        const currentPrimary = existing.employee.assignments.find((a) => a.isPrimary && a.id !== existing.id)
        if (!currentPrimary || currentPrimary.companyId !== existing.companyId) {
          throw new ApiError(
            403,
            'Forbidden: company transfers and primary company changes require Super Admin approval'
          )
        }
      }

      if (isPrimary) {
        await tx.employeeCompanyAssignment.updateMany({
          where: { employeeId: existing.employeeId },
          data: { isPrimary: false },
        })
      }

      const row = await tx.employeeCompanyAssignment.update({
        where: { id: existing.id },
        data: {
          isPrimary: isPrimary !== undefined ? Boolean(isPrimary) : undefined,
          designation: designation?.trim() || undefined,
        },
      })

      if (row.isPrimary) {
        await syncLegacyPrimaryFields(tx, existing.employeeId)
      }

      await logAudit(tx, auth.userId, AUDIT_ACTIONS.EMPLOYEE_ASSIGN, 'EmployeeCompanyAssignment', row.id, {
        employeeId: row.employeeId,
        companyId: row.companyId,
        previousIsPrimary: existing.isPrimary,
        isPrimary: row.isPrimary,
        designationChanged: designation !== undefined,
      })

      return row
    })

    return Response.json({ ok: true, data: updated })
  })
}

// DELETE /api/assignments - deactivate assignment while preserving historical record (Admin only)
// E03.1: no physical delete; primary removal/transfer restricted to SUPER_ADMIN only.
export async function DELETE(req: Request) {
  return handle(async () => {
    const auth = await requireAuth(['SUPER_ADMIN', 'COMPANY_ADMIN'])
    const url = new URL(req.url)
    const id = url.searchParams.get('id')
    const employeeId = url.searchParams.get('employeeId')
    const companyId = url.searchParams.get('companyId')

    await db.$transaction(async (tx) => {
      // Resolve identity first, then read mutable state only after obtaining the lock.
      const ownerId = id
        ? (await tx.employeeCompanyAssignment.findUnique({ where: { id }, select: { employeeId: true } }))?.employeeId
        : employeeId
      if (!ownerId || (!id && !companyId)) throw new ApiError(404, 'Assignment not found')
      await lockEmployeeEmployment(tx, ownerId)
      const assignment = await tx.employeeCompanyAssignment.findUnique({
        where: id ? { id } : { employeeId_companyId: { employeeId: ownerId, companyId: companyId! } },
      })
      if (!assignment || assignment.employeeId !== ownerId) throw new ApiError(404, 'Assignment not found')
      if (!assignment.isActive) throw new ApiError(400, 'Cannot modify an inactive company assignment')

      const scopedIds = await getScopedCompanyIds(auth)
      assertCompanyInScope(assignment.companyId, scopedIds)

      // Removing a primary assignment causes an indirect company transfer -> SUPER_ADMIN only
      if (assignment.isPrimary && auth.role !== 'SUPER_ADMIN') {
        throw new ApiError(
          403,
          'Forbidden: removing a primary company assignment requires Super Admin approval'
        )
      }

      // Soft-deactivate to preserve employment history instead of physical delete
      await tx.employeeCompanyAssignment.update({
        where: { id: assignment.id },
        data: {
          isActive: false,
          isPrimary: false,
          endedAt: new Date(),
        },
      })

      // If deactivated assignment was primary, promote another ACTIVE assignment (never inactive!)
      if (assignment.isPrimary) {
        const remaining = await tx.employeeCompanyAssignment.findFirst({
          where: { employeeId: assignment.employeeId, isActive: true },
          orderBy: { createdAt: 'asc' },
        })
        if (remaining) {
          await tx.employeeCompanyAssignment.update({
            where: { id: remaining.id },
            data: { isPrimary: true },
          })
        }
        await syncLegacyPrimaryFields(tx, assignment.employeeId)
      }

      await logAudit(tx, auth.userId, AUDIT_ACTIONS.EMPLOYEE_UNASSIGN, 'EmployeeCompanyAssignment', assignment.id, {
        employeeId: assignment.employeeId,
        companyId: assignment.companyId,
        preservedHistory: true,
      })
    })

    return Response.json({ ok: true })
  })
}
