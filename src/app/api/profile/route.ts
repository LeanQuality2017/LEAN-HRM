import { z } from 'zod'
import { db } from '@/lib/db'
import { requireAuth, handle, ApiError } from '@/lib/api-auth'
import { logAudit } from '@/lib/audit'
import { AUDIT_ACTIONS } from '@/lib/constants'
import { validateBody } from '@/lib/validation'
import {
  normalizeEmail,
  normalizeMobile,
  normalizeText,
  emergencyContactCompleteSchema,
} from '@/lib/employees/registration'

const mobileRegex = /^\+?\d{7,15}$/

const profilePatchSchema = z
  .object({
    name: z.string().trim().max(120).optional(),
    phone: z.string().trim().max(24).nullish(),
    preferredName: z.string().trim().max(100).nullish(),
    personalEmail: z.string().trim().max(160).nullish(),
    alternatePhone: z.string().trim().max(24).nullish(),
    emergencyContacts: z
      .array(emergencyContactCompleteSchema)
      .min(1, 'At least one emergency contact is required')
      .max(5, 'Maximum 5 emergency contacts allowed')
      .optional(),
  })
  .strict()

// PATCH /api/profile - hardened self-service profile endpoint (E02D.1).
// - Employees: allowed direct edits ONLY for preferredName, personalEmail,
//   alternatePhone, and emergencyContacts. Name and primary mobile (phone)
//   require a Profile Change Request.
// - Non-employee staff accounts (no Employee record): preserves name and phone editing
//   with normalization, duplicate-phone check, and audit logging.
export async function PATCH(req: Request) {
  return handle(async () => {
    const auth = await requireAuth()
    const body = validateBody(profilePatchSchema, await req.json())

    const user = await db.user.findUnique({
      where: { id: auth.userId },
      select: {
        id: true,
        name: true,
        email: true,
        phone: true,
        employee: {
          select: {
            id: true,
            employeeCode: true,
            personalEmail: true,
            alternatePhone: true,
          },
        },
      },
    })
    if (!user) throw new ApiError(404, 'User not found')

    if (user.employee) {
      // Employees must use the approval workflow for name and primary mobile changes
      if (body.name !== undefined || body.phone !== undefined) {
        throw new ApiError(
          403,
          'Full name and primary mobile require HR approval. Please submit a profile change request.'
        )
      }

      const employeeUpdate: Record<string, unknown> = {}
      const changedFields: string[] = []

      if (body.preferredName !== undefined) {
        employeeUpdate.preferredName = normalizeText(body.preferredName) || null
        changedFields.push('preferredName')
      }

      if (body.personalEmail !== undefined) {
        const normalizedPersonal = normalizeEmail(body.personalEmail)
        if (normalizedPersonal) {
          if (!z.string().email().safeParse(normalizedPersonal).success) {
            throw new ApiError(400, 'Enter a valid personal email address')
          }
          if (normalizedPersonal === normalizeEmail(user.email)) {
            throw new ApiError(400, 'Personal email must be different from official email')
          }
        }
        employeeUpdate.personalEmail = normalizedPersonal || null
        changedFields.push('personalEmail')
      }

      if (body.alternatePhone !== undefined) {
        const normalizedAlt = normalizeMobile(body.alternatePhone)
        if (normalizedAlt) {
          if (!mobileRegex.test(normalizedAlt)) {
            throw new ApiError(400, 'Enter a valid alternate mobile number (7–15 digits)')
          }
          if (user.phone && normalizedAlt === normalizeMobile(user.phone)) {
            throw new ApiError(400, 'Alternate mobile must be different from primary mobile')
          }
        }
        employeeUpdate.alternatePhone = normalizedAlt || null
        changedFields.push('alternatePhone')
      }

      if (body.emergencyContacts !== undefined) {
        employeeUpdate.emergencyContacts = body.emergencyContacts.map((c) => ({
          name: normalizeText(c.name),
          relationship: normalizeText(c.relationship),
          mobile: normalizeMobile(c.mobile),
        }))
        changedFields.push('emergencyContacts')
      }

      if (changedFields.length === 0) {
        throw new ApiError(400, 'Nothing to update')
      }

      await db.$transaction(async (tx) => {
        await tx.employee.update({
          where: { id: user.employee!.id },
          data: employeeUpdate,
        })
        await logAudit(
          tx,
          auth.userId,
          AUDIT_ACTIONS.EMPLOYEE_PROFILE_UPDATE,
          'Employee',
          user.employee!.id,
          {
            source: 'self_service',
            changedFields,
          }
        )
      })

      return Response.json({ ok: true })
    }

    // Non-employee staff account: preserve name and phone self-service with normalization
    if (
      body.preferredName !== undefined ||
      body.personalEmail !== undefined ||
      body.alternatePhone !== undefined ||
      body.emergencyContacts !== undefined
    ) {
      throw new ApiError(400, 'Extended employee profile fields apply only to employee records')
    }

    const userUpdate: Record<string, unknown> = {}
    const changedFields: string[] = []

    if (body.name !== undefined) {
      const normalizedName = normalizeText(body.name)
      if (!normalizedName) throw new ApiError(400, 'Name is required')
      userUpdate.name = normalizedName
      changedFields.push('name')
    }

    if (body.phone !== undefined) {
      const normalizedPhone = normalizeMobile(body.phone)
      if (normalizedPhone && !mobileRegex.test(normalizedPhone)) {
        throw new ApiError(400, 'Enter a valid mobile number (7–15 digits)')
      }
      if (normalizedPhone) {
        const candidates = await db.user.findMany({
          where: { id: { not: auth.userId }, phone: { not: null } },
          select: { id: true, phone: true },
        })
        if (candidates.some((u) => normalizeMobile(u.phone) === normalizedPhone)) {
          throw new ApiError(409, 'Phone number already exists.')
        }
      }
      userUpdate.phone = normalizedPhone || null
      changedFields.push('phone')
    }

    if (changedFields.length === 0) {
      throw new ApiError(400, 'Nothing to update')
    }

    await db.$transaction(async (tx) => {
      await tx.user.update({ where: { id: auth.userId }, data: userUpdate })
      await logAudit(tx, auth.userId, AUDIT_ACTIONS.EMPLOYEE_PROFILE_UPDATE, 'User', auth.userId, {
        source: 'self_service_staff',
        changedFields,
      })
    })

    return Response.json({ ok: true })
  })
}
