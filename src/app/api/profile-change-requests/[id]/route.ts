import { Prisma } from '@prisma/client'
import { z } from 'zod'
import { db } from '@/lib/db'
import {
  requireAuth,
  handle,
  ApiError,
  getAdministeredCompanyIds,
} from '@/lib/api-auth'
import { logAudit } from '@/lib/audit'
import {
  AUDIT_ACTIONS,
  HR_ROLES,
  PROFILE_CHANGE_REQUEST_STATUS,
  PROFILE_CHANGE_SECTION,
  ROLES,
  type ProfileChangeSection,
} from '@/lib/constants'
import { validateBody } from '@/lib/validation'
import {
  buildSectionBaseline,
  canAdminFullyScopeEmployee,
  changedFieldKeys,
  snapshotsMatch,
} from '@/lib/employees/profile-policy'
import {
  buildDisplayName,
  normalizeMobile,
  parseIsoDateOnly,
} from '@/lib/employees/registration'

const patchSchema = z.object({
  action: z.enum(['APPROVE', 'REJECT', 'CANCEL']),
  version: z.number().int().min(1, 'version is required'),
  decisionReason: z.string().trim().max(1000).optional(),
})

// PATCH /api/profile-change-requests/[id]
// - CANCEL: requester or SUPER_ADMIN only
// - APPROVE / REJECT: scoped HR_ROLES with shared-employee full-scope check & self-approval block
export async function PATCH(
  req: Request,
  context: { params: Promise<{ id: string }> }
) {
  return handle(async () => {
    const auth = await requireAuth()
    const body = validateBody(patchSchema, await req.json())
    const { id } = await context.params

    const existing = await db.employeeProfileChangeRequest.findUnique({
      where: { id },
      include: {
        employee: {
          select: {
            id: true,
            userId: true,
            employeeCode: true,
            firstName: true,
            middleName: true,
            lastName: true,
            preferredName: true,
            dateOfBirth: true,
            gender: true,
            maritalStatus: true,
            bloodGroup: true,
            permanentAddress: true,
            currentAddress: true,
            sameAsPermanent: true,
            user: { select: { id: true, name: true, email: true, phone: true } },
            assignments: { where: { isActive: true }, select: { companyId: true } },
          },
        },
      },
    })
    if (!existing) throw new ApiError(404, 'Profile change request not found')

    if (existing.status !== PROFILE_CHANGE_REQUEST_STATUS.PENDING) {
      throw new ApiError(409, 'Only pending profile change requests can be updated')
    }
    if (body.version !== existing.version) {
      throw new ApiError(409, 'This request was modified concurrently. Refresh and try again.')
    }

    const isSuperAdmin = auth.role === ROLES.SUPER_ADMIN
    const isAdmin = HR_ROLES.includes(auth.role)

    if (body.action === 'CANCEL') {
      if (!isSuperAdmin && existing.requestedById !== auth.userId) {
        throw new ApiError(403, 'Forbidden: only the requester or Super Admin can cancel this request')
      }

      const updated = await db.$transaction(async (tx) => {
        if (!isSuperAdmin && existing.employee.userId !== auth.userId) {
          await tx.$queryRaw<Array<{ id: string }>>`
            SELECT id FROM "EmployeeCompanyAssignment"
            WHERE "employeeId" = ${existing.employeeId}
            FOR SHARE
          `
          await tx.$queryRaw<Array<{ id: string }>>`
            SELECT id FROM "UserCompanyScope"
            WHERE "userId" = ${auth.userId}
            FOR SHARE
          `
          const [freshAssignments, freshScopes] = await Promise.all([
            tx.employeeCompanyAssignment.findMany({
              where: { employeeId: existing.employeeId, isActive: true },
              select: { companyId: true },
            }),
            tx.userCompanyScope.findMany({
              where: { userId: auth.userId },
              select: { companyId: true },
            }),
          ])
          if (
            !canAdminFullyScopeEmployee(
              freshScopes.map((s) => s.companyId),
              freshAssignments.map((a) => a.companyId)
            )
          ) {
            throw new ApiError(
              403,
              'Forbidden: cannot approve or reject global profile changes for a shared employee without administrative scope over all assigned companies'
            )
          }
        }

        const res = await tx.employeeProfileChangeRequest.updateMany({
          where: {
            id: existing.id,
            status: PROFILE_CHANGE_REQUEST_STATUS.PENDING,
            version: body.version,
          },
          data: {
            status: PROFILE_CHANGE_REQUEST_STATUS.CANCELLED,
            decisionReason: body.decisionReason?.trim() || null,
            version: { increment: 1 },
          },
        })
        if (res.count === 0) {
          throw new ApiError(409, 'This request was modified concurrently. Refresh and try again.')
        }

        await logAudit(
          tx,
          auth.userId,
          AUDIT_ACTIONS.PROFILE_CHANGE_REQUEST_CANCEL,
          'EmployeeProfileChangeRequest',
          existing.id,
          {
            employeeId: existing.employeeId,
            companyId: existing.companyId,
            section: existing.section,
          }
        )

        return tx.employeeProfileChangeRequest.findUnique({ where: { id: existing.id } })
      })

      return Response.json({ ok: true, data: updated })
    }

    // APPROVE / REJECT require HR_ROLES
    if (!isAdmin) {
      throw new ApiError(403, 'Forbidden: only authorized HR or Admin reviewers can decide change requests')
    }

    // Prevent self-approval / self-rejection
    if (
      existing.requestedById === auth.userId ||
      existing.employee.userId === auth.userId
    ) {
      throw new ApiError(403, 'Forbidden: you cannot review your own profile change request')
    }

    // Enforce company scope & shared-employee global-field rule
    if (!isSuperAdmin) {
      const administeredIds = await getAdministeredCompanyIds(auth)
      const empCompanyIds = existing.employee.assignments.map((a) => a.companyId)
      const hasInScope =
        administeredIds !== null && empCompanyIds.some((cid) => administeredIds.includes(cid))
      if (!hasInScope) {
        throw new ApiError(403, 'Forbidden: employee outside administered companies')
      }
      const coversAll =
        administeredIds !== null && empCompanyIds.every((cid) => administeredIds.includes(cid))
      if (!coversAll) {
        throw new ApiError(
          403,
          'Forbidden: cannot approve or reject global profile changes for a shared employee without administrative scope over all assigned companies'
        )
      }
    }

    const now = new Date()

    if (body.action === 'REJECT') {
      const reason = body.decisionReason?.trim() ?? ''
      if (reason.length < 5) {
        throw new ApiError(400, 'A rejection reason of at least 5 characters is required')
      }

      const updated = await db.$transaction(async (tx) => {
        if (!isSuperAdmin) {
          await tx.$queryRaw<Array<{ id: string }>>`
            SELECT id FROM "EmployeeCompanyAssignment"
            WHERE "employeeId" = ${existing.employeeId}
            FOR SHARE
          `
          await tx.$queryRaw<Array<{ id: string }>>`
            SELECT id FROM "UserCompanyScope"
            WHERE "userId" = ${auth.userId}
            FOR SHARE
          `
          const [freshAssignments, freshScopes] = await Promise.all([
            tx.employeeCompanyAssignment.findMany({
              where: { employeeId: existing.employeeId, isActive: true },
              select: { companyId: true },
            }),
            tx.userCompanyScope.findMany({
              where: { userId: auth.userId },
              select: { companyId: true },
            }),
          ])
          if (
            !canAdminFullyScopeEmployee(
              freshScopes.map((s) => s.companyId),
              freshAssignments.map((a) => a.companyId)
            )
          ) {
            throw new ApiError(
              403,
              'Forbidden: cannot approve or reject global profile changes for a shared employee without administrative scope over all assigned companies'
            )
          }
        }

        const res = await tx.employeeProfileChangeRequest.updateMany({
          where: {
            id: existing.id,
            status: PROFILE_CHANGE_REQUEST_STATUS.PENDING,
            version: body.version,
          },
          data: {
            status: PROFILE_CHANGE_REQUEST_STATUS.REJECTED,
            decisionReason: reason,
            reviewedById: auth.userId,
            reviewedAt: now,
            version: { increment: 1 },
          },
        })
        if (res.count === 0) {
          throw new ApiError(409, 'This request was modified concurrently. Refresh and try again.')
        }

        await logAudit(
          tx,
          auth.userId,
          AUDIT_ACTIONS.PROFILE_CHANGE_REQUEST_REJECT,
          'EmployeeProfileChangeRequest',
          existing.id,
          {
            employeeId: existing.employeeId,
            companyId: existing.companyId,
            section: existing.section,
            hasReason: true,
          }
        )

        return tx.employeeProfileChangeRequest.findUnique({ where: { id: existing.id } })
      })

      await db.notification
        .create({
          data: {
            userId: existing.employee.userId,
            title: 'Profile change request rejected',
            message: `Your ${existing.section.toLowerCase()} change request was rejected: ${reason}`,
            link: '/profile?tab=requests',
          },
        })
        .catch(() => {})

      return Response.json({ ok: true, data: updated })
    }

    // APPROVE — apply changes atomically with assignment/scope locks, stale-baseline, and concurrency guards
    const result = await db.$transaction(async (tx) => {
      // Lock bound rows in deterministic order to prevent concurrent assignment/scope changes
      // or profile modifications from racing against approval.
      await tx.$queryRaw<Array<{ id: string }>>`
        SELECT id FROM "Employee" WHERE id = ${existing.employeeId} FOR UPDATE
      `
      await tx.$queryRaw<Array<{ id: string }>>`
        SELECT id FROM "User" WHERE id = ${existing.employee.userId} FOR UPDATE
      `
      await tx.$queryRaw<Array<{ id: string }>>`
        SELECT id FROM "EmployeeCompanyAssignment"
        WHERE "employeeId" = ${existing.employeeId}
        FOR SHARE
      `
      if (!isSuperAdmin) {
        await tx.$queryRaw<Array<{ id: string }>>`
          SELECT id FROM "UserCompanyScope"
          WHERE "userId" = ${auth.userId}
          FOR SHARE
        `
        const [freshAssignments, freshScopes] = await Promise.all([
          tx.employeeCompanyAssignment.findMany({
            where: { employeeId: existing.employeeId, isActive: true },
            select: { companyId: true },
          }),
          tx.userCompanyScope.findMany({
            where: { userId: auth.userId },
            select: { companyId: true },
          }),
        ])
        if (
          !canAdminFullyScopeEmployee(
            freshScopes.map((s) => s.companyId),
            freshAssignments.map((a) => a.companyId)
          )
        ) {
          throw new ApiError(
            403,
            'Forbidden: cannot approve or reject global profile changes for a shared employee without administrative scope over all assigned companies'
          )
        }
      }

      const claim = await tx.employeeProfileChangeRequest.updateMany({
        where: {
          id: existing.id,
          status: PROFILE_CHANGE_REQUEST_STATUS.PENDING,
          version: body.version,
        },
        data: {
          status: PROFILE_CHANGE_REQUEST_STATUS.APPROVED,
          decisionReason: body.decisionReason?.trim() || null,
          reviewedById: auth.userId,
          reviewedAt: now,
          version: { increment: 1 },
        },
      })
      if (claim.count === 0) {
        throw new ApiError(409, 'This request was already reviewed or modified concurrently.')
      }

      // Reload current approved employee values inside the transaction
      const freshEmployee = await tx.employee.findUnique({
        where: { id: existing.employeeId },
        select: {
          id: true,
          userId: true,
          firstName: true,
          middleName: true,
          lastName: true,
          preferredName: true,
          dateOfBirth: true,
          gender: true,
          maritalStatus: true,
          bloodGroup: true,
          permanentAddress: true,
          currentAddress: true,
          sameAsPermanent: true,
          user: { select: { id: true, name: true, email: true, phone: true } },
        },
      })
      if (!freshEmployee) {
        throw new ApiError(404, 'Employee not found')
      }

      const section = existing.section as ProfileChangeSection
      const currentBaseline = buildSectionBaseline(section, freshEmployee)
      const storedBaseline = (existing.baselineData ?? {}) as Record<string, unknown>

      if (!snapshotsMatch(storedBaseline, currentBaseline)) {
        throw new ApiError(
          409,
          'Stale change request: the employee profile changed after this request was submitted. Reject this request and ask for a fresh submission.'
        )
      }

      const proposed = (existing.proposedData ?? {}) as Record<string, unknown>
      const changedFields = changedFieldKeys(currentBaseline, proposed)

      if (section === PROFILE_CHANGE_SECTION.PERSONAL) {
        const firstName = String(proposed.firstName ?? '')
        const middleName = proposed.middleName ? String(proposed.middleName) : null
        const lastName = String(proposed.lastName ?? '')
        const dobDate = parseIsoDateOnly(typeof proposed.dateOfBirth === 'string' ? proposed.dateOfBirth : null)
        if (!firstName || !lastName || !dobDate) {
          throw new ApiError(400, 'Invalid proposed personal data')
        }
        const displayName = buildDisplayName({ firstName, middleName, lastName })

        // NOTE: preferredName is SELF_EDIT and intentionally NEVER overwritten by PERSONAL request approval.
        await tx.employee.update({
          where: { id: freshEmployee.id },
          data: {
            firstName,
            middleName,
            lastName,
            dateOfBirth: dobDate,
            gender: typeof proposed.gender === 'string' ? proposed.gender : null,
            maritalStatus: typeof proposed.maritalStatus === 'string' ? proposed.maritalStatus : null,
            bloodGroup: typeof proposed.bloodGroup === 'string' ? proposed.bloodGroup : null,
          },
        })
        await tx.user.update({
          where: { id: freshEmployee.userId },
          data: { name: displayName },
        })
      } else if (section === PROFILE_CHANGE_SECTION.CONTACT) {
        const nextMobile = normalizeMobile(typeof proposed.primaryMobile === 'string' ? proposed.primaryMobile : '')
        if (!nextMobile) throw new ApiError(400, 'Invalid proposed primary mobile')

        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`e02c:mobile:${nextMobile}`}))`
        const mobileCandidates = await tx.user.findMany({
          where: { id: { not: freshEmployee.userId }, phone: { not: null } },
          select: { id: true, phone: true },
        })
        if (mobileCandidates.some((u) => normalizeMobile(u.phone) === nextMobile)) {
          throw new ApiError(409, 'Primary mobile number is now in use by another account')
        }

        await tx.user.update({
          where: { id: freshEmployee.userId },
          data: { phone: nextMobile },
        })
      } else {
        await tx.employee.update({
          where: { id: freshEmployee.id },
          data: {
            permanentAddress: (proposed.permanentAddress ?? Prisma.JsonNull) as Prisma.InputJsonValue,
            currentAddress: (proposed.currentAddress ?? Prisma.JsonNull) as Prisma.InputJsonValue,
            sameAsPermanent: Boolean(proposed.sameAsPermanent),
          },
        })
      }

      // Audit strictly WITHOUT raw sensitive personal values
      await logAudit(
        tx,
        auth.userId,
        AUDIT_ACTIONS.PROFILE_CHANGE_REQUEST_APPROVE,
        'EmployeeProfileChangeRequest',
        existing.id,
        {
          employeeId: existing.employeeId,
          companyId: existing.companyId,
          section,
          changedFields,
        }
      )

      return tx.employeeProfileChangeRequest.findUnique({ where: { id: existing.id } })
    })

    await db.notification
      .create({
        data: {
          userId: existing.employee.userId,
          title: 'Profile change request approved',
          message: `Your ${existing.section.toLowerCase()} change request has been approved and applied.`,
          link: '/profile?tab=requests',
        },
      })
      .catch(() => {})

    return Response.json({ ok: true, data: result })
  })
}
