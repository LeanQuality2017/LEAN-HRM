import { db } from '@/lib/db'
import { requireAuth, handle, ApiError, getScopedCompanyIds, assertCompanyInScope } from '@/lib/api-auth'
import { HR_ROLES, AUDIT_ACTIONS } from '@/lib/constants'
import { logAudit } from '@/lib/audit'
import { validateBody, shiftBulkAssignSchema } from '@/lib/validation'
import { isOwnerRole } from '@/lib/employees/owner-eligibility'

// GET /api/shift-assignments?shiftId= - list assignments for a shift
export async function GET(req: Request) {
  return handle(async () => {
    const auth = await requireAuth(HR_ROLES)
    const url = new URL(req.url)
    const shiftId = url.searchParams.get('shiftId')
    if (!shiftId) throw new ApiError(400, 'shiftId required')

    const shift = await db.shift.findUnique({ where: { id: shiftId } })
    if (!shift) throw new ApiError(404, 'Shift not found')

    const scopedIds = await getScopedCompanyIds(auth)
    assertCompanyInScope(shift.companyId, scopedIds)

    const data = await db.employeeShiftAssignment.findMany({
      where: { shiftId },
      orderBy: [{ effectiveFrom: 'desc' }],
      include: {
        employee: {
          select: {
            id: true,
            employeeCode: true,
            user: { select: { name: true } },
          },
        },
      },
    })

    return Response.json({ ok: true, data })
  })
}

// POST /api/shift-assignments - bulk assign employees to a shift
export async function POST(req: Request) {
  return handle(async () => {
    const auth = await requireAuth(HR_ROLES)
    const body = validateBody(shiftBulkAssignSchema, await req.json())
    const scopedIds = await getScopedCompanyIds(auth)

    const dateKey = body.effectiveFrom.split('T')[0]
    const effectiveFromDate = new Date(`${dateKey}T00:00:00.000Z`)
    const dayBeforeDate = new Date(effectiveFromDate.getTime() - 24 * 60 * 60 * 1000)
    const uniqueEmployeeIds = Array.from(new Set(body.employeeIds))

    const result = await db.$transaction(async (tx) => {
      const shift = await tx.shift.findUnique({ where: { id: body.shiftId } })
      if (!shift) throw new ApiError(404, 'Shift not found')

      assertCompanyInScope(shift.companyId, scopedIds)

      const employees = await tx.employee.findMany({
        where: { id: { in: uniqueEmployeeIds } },
        select: {
          id: true,
          user: { select: { role: true } },
          assignments: { where: { isActive: true }, select: { companyId: true } },
          shiftAssignments: {
            where: { effectiveTo: null },
            select: { id: true, shiftId: true },
          },
        },
      })

      if (employees.length !== uniqueEmployeeIds.length) {
        throw new ApiError(403, 'One or more employees are outside your companies')
      }

      if (employees.some((emp) => isOwnerRole(emp.user?.role))) {
        throw new ApiError(403, 'Forbidden: business owner accounts are excluded from shift assignments')
      }

      for (const emp of employees) {
        if (scopedIds !== null && !emp.assignments.some((a) => scopedIds.includes(a.companyId))) {
          throw new ApiError(403, 'One or more employees are outside your companies')
        }
        if (!emp.assignments.some((a) => a.companyId === shift.companyId)) {
          throw new ApiError(400, 'One or more employees are not actively assigned to the shift company')
        }
      }

      let assigned = 0
      const skipped: Array<{ employeeId: string; reason: string }> = []

      for (const emp of employees) {
        const openAssignments = emp.shiftAssignments
        if (openAssignments.some((a) => a.shiftId === shift.id)) {
          skipped.push({ employeeId: emp.id, reason: 'Already on this shift' })
          continue
        }

        if (!body.replaceOpenAssignment && openAssignments.length > 0) {
          skipped.push({ employeeId: emp.id, reason: 'Already has an open shift assignment' })
          continue
        }

        if (body.replaceOpenAssignment && openAssignments.length > 0) {
          // Close prior open assignments without deleting history
          await tx.employeeShiftAssignment.updateMany({
            where: { id: { in: openAssignments.map((a) => a.id) }, effectiveTo: null },
            data: { effectiveTo: dayBeforeDate },
          })
        }

        await tx.employeeShiftAssignment.create({
          data: {
            employeeId: emp.id,
            shiftId: shift.id,
            effectiveFrom: effectiveFromDate,
            effectiveTo: null,
          },
        })

        await logAudit(tx, auth.userId, AUDIT_ACTIONS.EMPLOYEE_ASSIGN, 'EmployeeShiftAssignment', emp.id, {
          shiftId: shift.id,
          shiftName: shift.name,
          employeeId: emp.id,
          effectiveFrom: dateKey,
          bulk: true,
        })

        assigned += 1
      }

      return { assigned, skipped }
    })

    return Response.json({ ok: true, data: result })
  })
}
