import { Prisma } from '@prisma/client'
import { z } from 'zod'
import { db } from '@/lib/db'
import { requireAuth, handle, ApiError } from '@/lib/api-auth'
import { logAudit } from '@/lib/audit'
import { AUDIT_ACTIONS, EMPLOYEE_DRAFT_STATUS, ROLES } from '@/lib/constants'
import { validateBody } from '@/lib/validation'
import {
  mergeDraftPayload,
  normalizeMobile,
  parseIsoDateOnly,
  validateCompleteRegistration,
  type EmployeeRegistrationPayload,
} from '@/lib/employees/registration'

const submitSchema = z.object({
  expectedVersion: z.number().int().min(1),
  data: z.record(z.string(), z.unknown()).optional(),
})

function isUniqueViolation(err: unknown): boolean {
  return err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002'
}

// POST /api/employee-drafts/[id]/submit - SUPER_ADMIN only atomic final registration
// Creates an inactive, unprovisioned EMPLOYEE account (integrated with E02B activation workflow).
// Never sends invitations, never sets passwords, never creates payroll records.
export async function POST(
  req: Request,
  context: { params: Promise<{ id: string }> }
) {
  return handle(async () => {
    const auth = await requireAuth([ROLES.SUPER_ADMIN])
    const { id } = await context.params
    if (!id) throw new ApiError(400, 'Draft id is required')

    const body = validateBody(submitSchema, await req.json())

    try {
      const result = await db.$transaction(async (tx) => {
        const draft = await tx.employeeRegistrationDraft.findUnique({
          where: { id },
        })
        if (!draft) throw new ApiError(404, 'Draft not found')
        if (draft.status !== EMPLOYEE_DRAFT_STATUS.DRAFT) {
          throw new ApiError(409, 'This draft has already been submitted', {
            convertedEmployeeId: draft.convertedEmployeeId,
          })
        }
        if (draft.version !== body.expectedVersion) {
          throw new ApiError(
            409,
            'Draft was updated in another tab or session. Reload the latest version before registering.',
            { code: 'STALE_DRAFT', currentVersion: draft.version }
          )
        }

        const mergedInput = body.data
          ? mergeDraftPayload(draft.payload, body.data as EmployeeRegistrationPayload)
          : draft.payload

        const validated = validateCompleteRegistration(mergedInput)
        if (!validated.ok) {
          throw new ApiError(400, validated.message, { fieldErrors: validated.fieldErrors })
        }
        const reg = validated.data

        // Verify all selected companies exist and are active
        const companies = await tx.company.findMany({
          where: { id: { in: reg.normalizedCompanyIds }, isActive: true },
          select: { id: true, code: true, name: true },
        })
        if (companies.length !== reg.normalizedCompanyIds.length) {
          throw new ApiError(400, 'One or more selected companies are invalid or inactive')
        }

        // Acquire deterministic transaction-scoped advisory locks in sorted order
        // to serialize concurrent registrations for the same code, email, or mobile.
        const lockKeys = [
          `e02c:code:${reg.employeeCode}`,
          `e02c:email:${reg.officialEmail}`,
          `e02c:mobile:${reg.primaryMobile}`,
        ].sort()
        for (const key of lockKeys) {
          await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${key}))`
        }

        // Duplicate checks inside the locked transaction
        const [codeHit, emailHit, mobileCandidates] = await Promise.all([
          tx.employee.findUnique({ where: { employeeCode: reg.employeeCode }, select: { id: true } }),
          tx.user.findUnique({ where: { email: reg.officialEmail }, select: { id: true } }),
          tx.user.findMany({
            where: { phone: { not: null } },
            select: { id: true, phone: true },
          }),
        ])

        const duplicateErrors: Record<string, string> = {}
        if (codeHit) {
          duplicateErrors.employeeCode = 'Employee ID is already in use'
        }
        if (emailHit) {
          duplicateErrors.officialEmail = 'Official email is already in use'
        }
        const mobileHit = mobileCandidates.some(
          (u) => normalizeMobile(u.phone) === reg.primaryMobile
        )
        if (mobileHit) {
          duplicateErrors.primaryMobile = 'Primary mobile number is already in use'
        }

        if (Object.keys(duplicateErrors).length > 0) {
          const firstMsg = Object.values(duplicateErrors)[0]
          throw new ApiError(409, firstMsg, { fieldErrors: duplicateErrors })
        }

        // Claim the draft atomically before creating User/Employee so concurrent double-submits fail cleanly
        const claimed = await tx.employeeRegistrationDraft.updateMany({
          where: {
            id: draft.id,
            status: EMPLOYEE_DRAFT_STATUS.DRAFT,
            version: body.expectedVersion,
          },
          data: {
            status: EMPLOYEE_DRAFT_STATUS.CONVERTED,
            currentStep: 5,
            reservedCode: reg.employeeCode,
            officialEmail: reg.officialEmail,
            primaryMobile: reg.primaryMobile,
            displayName: reg.displayName,
            submittedAt: new Date(),
            version: { increment: 1 },
            updatedById: auth.userId,
          },
        })
        if (claimed.count === 0) {
          throw new ApiError(409, 'Draft was already submitted or modified concurrently')
        }

        // Create inactive, unprovisioned EMPLOYEE User (integrates with E02B activation workflow)
        const user = await tx.user.create({
          data: {
            email: reg.officialEmail,
            name: reg.displayName,
            passwordHash: '',
            role: ROLES.EMPLOYEE,
            phone: reg.primaryMobile,
            isActive: false,
            mustChangePassword: false,
          },
          select: { id: true },
        })

        const dobDate = parseIsoDateOnly(reg.dateOfBirth)
        if (!dobDate) throw new ApiError(400, 'Invalid date of birth')

        const employee = await tx.employee.create({
          data: {
            userId: user.id,
            employeeCode: reg.employeeCode,
            designation: 'Employee',
            status: 'ACTIVE',
            baseSalary: 0,
            firstName: reg.firstName,
            middleName: reg.middleName || null,
            lastName: reg.lastName,
            preferredName: reg.preferredName || null,
            dateOfBirth: dobDate,
            gender: reg.gender,
            maritalStatus: reg.maritalStatus ?? null,
            bloodGroup: reg.bloodGroup ?? null,
            personalEmail: reg.personalEmail || null,
            alternatePhone: reg.alternateMobile || null,
            permanentAddress: { ...reg.permanentAddress } satisfies Prisma.InputJsonObject,
            currentAddress: { ...reg.resolvedCurrentAddress } satisfies Prisma.InputJsonObject,
            sameAsPermanent: reg.sameAsPermanent,
            emergencyContacts: reg.emergencyContacts.map((c) => ({
              name: c.name,
              relationship: c.relationship,
              mobile: c.mobile,
            })) satisfies Prisma.InputJsonArray,
            photoFileKey: draft.photoFileKey,
            photoMime: draft.photoMime,
          },
          select: { id: true, employeeCode: true },
        })

        await tx.employeeCompanyAssignment.createMany({
          data: reg.normalizedCompanyIds.map((companyId) => ({
            employeeId: employee.id,
            companyId,
            isPrimary: companyId === reg.primaryCompanyId,
          })),
        })

        await tx.employeeRegistrationDraft.update({
          where: { id: draft.id },
          data: { convertedEmployeeId: employee.id },
        })

        // Audit strictly WITHOUT sensitive personal field values (no DOB, mobile, address, email, emergency contacts)
        await logAudit(tx, auth.userId, AUDIT_ACTIONS.EMPLOYEE_REGISTER, 'Employee', employee.id, {
          employeeCode: employee.employeeCode,
          draftId: draft.id,
          primaryCompanyId: reg.primaryCompanyId,
          companyIds: reg.normalizedCompanyIds,
          hasPhoto: Boolean(draft.photoFileKey),
          emergencyContactCount: reg.emergencyContacts.length,
          loginProvisioned: false,
          role: ROLES.EMPLOYEE,
        })

        return {
          employeeId: employee.id,
          userId: user.id,
          employeeCode: employee.employeeCode,
          displayName: reg.displayName,
          primaryCompanyId: reg.primaryCompanyId,
          companyIds: reg.normalizedCompanyIds,
          loginProvisioned: false,
        }
      })

      return Response.json({ ok: true, data: result }, { status: 201 })
    } catch (err) {
      if (isUniqueViolation(err)) {
        throw new ApiError(409, 'Employee ID or official email is already in use')
      }
      throw err
    }
  })
}
