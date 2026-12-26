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
  PROFILE_CHANGE_REQUEST_STATUSES,
  PROFILE_CHANGE_SECTION,
  PROFILE_CHANGE_SECTIONS,
  ROLES,
} from '@/lib/constants'
import { validateBody } from '@/lib/validation'
import {
  addressSectionSchema,
  buildSectionBaseline,
  canAdminFullyScopeEmployee,
  changedFieldKeys,
  contactApprovalSectionSchema,
  normalizeAddressForCompare,
  personalSectionSchema,
} from '@/lib/employees/profile-policy'
import { copyAddress, normalizeMobile } from '@/lib/employees/registration'

const createChangeRequestSchema = z.object({
  employeeId: z.string().trim().min(1).optional(),
  section: z.enum(PROFILE_CHANGE_SECTIONS),
  proposedData: z.record(z.string(), z.unknown()),
})

const REQUEST_SELECT = {
  id: true,
  employeeId: true,
  companyId: true,
  requestedById: true,
  reviewedById: true,
  section: true,
  status: true,
  proposedData: true,
  baselineData: true,
  version: true,
  decisionReason: true,
  submittedAt: true,
  reviewedAt: true,
  createdAt: true,
  updatedAt: true,
  employee: {
    select: {
      id: true,
      employeeCode: true,
      user: { select: { id: true, name: true, email: true } },
      assignments: {
        where: { isActive: true },
        select: {
          companyId: true,
          isPrimary: true,
          company: { select: { id: true, code: true, name: true } },
        },
        orderBy: { isPrimary: 'desc' as const },
      },
    },
  },
  company: { select: { id: true, code: true, name: true } },
  requestedBy: { select: { id: true, name: true, role: true } },
  reviewedBy: { select: { id: true, name: true, role: true } },
} satisfies Prisma.EmployeeProfileChangeRequestSelect

function isUniqueViolation(err: unknown): boolean {
  return err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002'
}

// GET /api/profile-change-requests - strictly scoped list
export async function GET(req: Request) {
  return handle(async () => {
    const auth = await requireAuth()
    const url = new URL(req.url)
    const employeeIdParam = url.searchParams.get('employeeId')?.trim()
    const statusParam = url.searchParams.get('status')?.trim().toUpperCase()
    const sectionParam = url.searchParams.get('section')?.trim().toUpperCase()
    const page = Math.max(1, Number.parseInt(url.searchParams.get('page') || '1', 10) || 1)
    const pageSize = Math.min(50, Math.max(1, Number.parseInt(url.searchParams.get('pageSize') || '20', 10) || 20))

    const isAdmin = HR_ROLES.includes(auth.role)
    const administeredIds = isAdmin ? await getAdministeredCompanyIds(auth) : null
    const where: Prisma.EmployeeProfileChangeRequestWhereInput = {}

    if (statusParam && (PROFILE_CHANGE_REQUEST_STATUSES as readonly string[]).includes(statusParam)) {
      where.status = statusParam
    }
    if (sectionParam && (PROFILE_CHANGE_SECTIONS as readonly string[]).includes(sectionParam)) {
      where.section = sectionParam
    }

    if (!isAdmin) {
      if (!auth.employeeId) {
        return Response.json({ ok: true, data: [], page, pageSize, total: 0 })
      }
      if (employeeIdParam && employeeIdParam !== auth.employeeId) {
        throw new ApiError(403, 'Forbidden: you can only view your own profile change requests')
      }
      where.employeeId = auth.employeeId
    } else if (administeredIds !== null) {
      // E02D.2: Enforce full-scope visibility BEFORE pagination/count in PostgreSQL.
      // Preserve own-request visibility for HR/Company Admin users who are also employees.
      const fullScopeEmployeeFilter: Prisma.EmployeeProfileChangeRequestWhereInput =
        administeredIds.length > 0
          ? {
              employee: {
                AND: [
                  { assignments: { some: { companyId: { in: administeredIds }, isActive: true } } },
                  { assignments: { none: { companyId: { notIn: administeredIds }, isActive: true } } },
                ],
              },
            }
          : { id: '__none__' }

      if (employeeIdParam) {
        where.employeeId = employeeIdParam
        if (employeeIdParam !== auth.employeeId) {
          if (administeredIds.length === 0) {
            return Response.json({ ok: true, data: [], page, pageSize, total: 0 })
          }
          where.employee = fullScopeEmployeeFilter.employee
        }
      } else {
        if (administeredIds.length === 0 && !auth.employeeId) {
          return Response.json({ ok: true, data: [], page, pageSize, total: 0 })
        }
        where.OR = auth.employeeId
          ? [{ employeeId: auth.employeeId }, fullScopeEmployeeFilter]
          : [fullScopeEmployeeFilter]
      }
    } else if (employeeIdParam) {
      where.employeeId = employeeIdParam
    }

    const [total, items] = await Promise.all([
      db.employeeProfileChangeRequest.count({ where }),
      db.employeeProfileChangeRequest.findMany({
        where,
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        skip: (page - 1) * pageSize,
        take: pageSize,
        select: REQUEST_SELECT,
      }),
    ])

    const sanitized = items.map((item) => ({
      ...item,
      employee: {
        id: item.employee.id,
        employeeCode: item.employee.employeeCode,
        name: item.employee.user.name,
        email: item.employee.user.email,
        assignments:
          !isAdmin || administeredIds === null || item.employeeId === auth.employeeId
            ? item.employee.assignments
            : item.employee.assignments.filter((a) => administeredIds.includes(a.companyId)),
      },
    }))

    return Response.json({
      ok: true,
      data: sanitized,
      page,
      pageSize,
      total,
    })
  })
}

// POST /api/profile-change-requests - submit a sensitive profile change request
export async function POST(req: Request) {
  return handle(async () => {
    const auth = await requireAuth()
    const body = validateBody(createChangeRequestSchema, await req.json())

    const targetEmployeeId = body.employeeId || auth.employeeId
    if (!targetEmployeeId) {
      throw new ApiError(400, 'Employee profile is required to submit a profile change request')
    }

    const employee = await db.employee.findUnique({
      where: { id: targetEmployeeId },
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
        assignments: {
          where: { isActive: true },
          select: { companyId: true, isPrimary: true },
          orderBy: { isPrimary: 'desc' },
        },
      },
    })
    if (!employee) throw new ApiError(404, 'Employee not found')

    const isSelf = auth.userId === employee.userId || auth.employeeId === employee.id
    const isAdmin = HR_ROLES.includes(auth.role)

    if (!isSelf && !isAdmin) {
      throw new ApiError(403, 'Forbidden: cannot submit profile change requests for another employee')
    }

    const empCompanyIds = employee.assignments.map((a) => a.companyId)
    if (empCompanyIds.length === 0) {
      throw new ApiError(400, 'Employee has no company assignment')
    }

    if (!isSelf && auth.role !== ROLES.SUPER_ADMIN) {
      const administeredIds = await getAdministeredCompanyIds(auth)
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
          'Forbidden: cannot submit global profile changes for a shared employee without administrative scope over all assigned companies'
        )
      }
    }

    const primaryCompanyId =
      employee.assignments.find((a) => a.isPrimary)?.companyId || empCompanyIds[0]

    // Check for duplicate PENDING request for the same employee + section
    const existingPending = await db.employeeProfileChangeRequest.findFirst({
      where: {
        employeeId: employee.id,
        section: body.section,
        status: PROFILE_CHANGE_REQUEST_STATUS.PENDING,
      },
      select: { id: true },
    })
    if (existingPending) {
      throw new ApiError(
        409,
        `A pending ${body.section.toLowerCase()} change request already exists. Wait for review or cancel it first.`
      )
    }

    const baselineData = buildSectionBaseline(body.section, employee)
    let proposedNormalized: Record<string, unknown>

    if (body.section === PROFILE_CHANGE_SECTION.PERSONAL) {
      const parsed = personalSectionSchema.safeParse(body.proposedData)
      if (!parsed.success) {
        throw new ApiError(400, parsed.error.issues[0]?.message || 'Invalid personal details')
      }
      proposedNormalized = {
        firstName: parsed.data.firstName,
        middleName: parsed.data.middleName || null,
        lastName: parsed.data.lastName,
        dateOfBirth: parsed.data.dateOfBirth,
        gender: parsed.data.gender,
        maritalStatus: parsed.data.maritalStatus ?? null,
        bloodGroup: parsed.data.bloodGroup ?? null,
      }
    } else if (body.section === PROFILE_CHANGE_SECTION.CONTACT) {
      const parsed = contactApprovalSectionSchema.safeParse(body.proposedData)
      if (!parsed.success) {
        throw new ApiError(400, parsed.error.issues[0]?.message || 'Invalid primary mobile')
      }
      const nextMobile = normalizeMobile(parsed.data.primaryMobile)
      const mobileCandidates = await db.user.findMany({
        where: { id: { not: employee.userId }, phone: { not: null } },
        select: { id: true, phone: true },
      })
      if (mobileCandidates.some((u) => normalizeMobile(u.phone) === nextMobile)) {
        throw new ApiError(409, 'Primary mobile number is already in use by another account')
      }
      proposedNormalized = {
        primaryMobile: nextMobile,
      }
    } else {
      const parsed = addressSectionSchema.safeParse(body.proposedData)
      if (!parsed.success) {
        throw new ApiError(400, parsed.error.issues[0]?.message || 'Invalid address details')
      }
      const perm = normalizeAddressForCompare(copyAddress(parsed.data.permanentAddress))
      const curr = parsed.data.sameAsPermanent
        ? perm
        : normalizeAddressForCompare(copyAddress(parsed.data.currentAddress as Record<string, string>))
      proposedNormalized = {
        permanentAddress: perm,
        currentAddress: curr,
        sameAsPermanent: Boolean(parsed.data.sameAsPermanent),
      }
    }

    const changedFields = changedFieldKeys(baselineData, proposedNormalized)
    if (changedFields.length === 0) {
      throw new ApiError(400, 'No changes detected compared to current approved profile')
    }

    try {
      const created = await db.$transaction(async (tx) => {
        const reqRow = await tx.employeeProfileChangeRequest.create({
          data: {
            employeeId: employee.id,
            companyId: primaryCompanyId,
            requestedById: auth.userId,
            section: body.section,
            status: PROFILE_CHANGE_REQUEST_STATUS.PENDING,
            proposedData: proposedNormalized as Prisma.InputJsonObject,
            baselineData: baselineData as Prisma.InputJsonObject,
            version: 1,
          },
          select: REQUEST_SELECT,
        })

        // Audit strictly WITHOUT raw sensitive personal values
        await logAudit(
          tx,
          auth.userId,
          AUDIT_ACTIONS.PROFILE_CHANGE_REQUEST_CREATE,
          'EmployeeProfileChangeRequest',
          reqRow.id,
          {
            employeeId: employee.id,
            companyId: primaryCompanyId,
            section: body.section,
            changedFields,
          }
        )

        // Lock eligible reviewers FOR KEY SHARE in deterministic id order so concurrent
        // user deletions in parallel tests/requests cannot cause a P2003 FK race in createMany.
        const eligibleUsers = await tx.$queryRaw<Array<{ id: string; role: string }>>`
          SELECT u."id", u."role"
          FROM "User" u
          WHERE u."isActive" = true
            AND u."id" <> ${auth.userId}
            AND (
              u."role" = ${ROLES.SUPER_ADMIN}
              OR (
                u."role" IN (${ROLES.COMPANY_ADMIN}, ${ROLES.HR})
                AND EXISTS (
                  SELECT 1
                  FROM "UserCompanyScope" s
                  WHERE s."userId" = u."id"
                    AND s."companyId" = ANY(${empCompanyIds}::text[])
                )
              )
            )
          ORDER BY u."id" ASC
          FOR KEY SHARE OF u
        `

        const superAdminIds = eligibleUsers
          .filter((u) => u.role === ROLES.SUPER_ADMIN)
          .map((u) => u.id)
        const candidateAdminIds = eligibleUsers
          .filter((u) => u.role !== ROLES.SUPER_ADMIN)
          .map((u) => u.id)

        const candidateScopes =
          candidateAdminIds.length > 0
            ? await tx.userCompanyScope.findMany({
                where: { userId: { in: candidateAdminIds } },
                select: { userId: true, companyId: true },
              })
            : []

        const scopesByAdmin = new Map<string, string[]>()
        for (const row of candidateScopes) {
          const list = scopesByAdmin.get(row.userId) ?? []
          list.push(row.companyId)
          scopesByAdmin.set(row.userId, list)
        }

        const fullScopeAdminIds = candidateAdminIds.filter((id) =>
          canAdminFullyScopeEmployee(scopesByAdmin.get(id) ?? [], empCompanyIds)
        )

        const recipientIds = Array.from(new Set([...superAdminIds, ...fullScopeAdminIds]))
        if (recipientIds.length > 0) {
          await tx.notification.createMany({
            data: recipientIds.map((userId) => ({
              userId,
              title: 'Profile change request submitted',
              message: `${employee.user.name} (${employee.employeeCode}) requested changes to ${body.section.toLowerCase()} details.`,
              link: `/employees/${employee.id}?tab=requests`,
            })),
          })
        }

        return reqRow
      })

      return Response.json({ ok: true, data: created }, { status: 201 })
    } catch (err) {
      if (isUniqueViolation(err)) {
        throw new ApiError(
          409,
          `A pending ${body.section.toLowerCase()} change request already exists.`
        )
      }
      throw err
    }
  })
}
