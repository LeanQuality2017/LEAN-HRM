import { db } from '@/lib/db'
import { ApiError, type AuthContext, getAdministeredCompanyIds } from '@/lib/api-auth'
import { getInstituteScope, assertRecordInInstituteScope } from '@/lib/institute/scope'
import { isInstituteEnabled } from '@/lib/feature-gates'
import { ROLES, HR_ROLES } from '@/lib/constants'

/**
 * Document read authorization.
 *
 * Mirrors the rules already enforced by `GET /api/documents` and
 * `POST /api/documents/presign`:
 * - SUPER_ADMIN            : group-wide
 * - COMPANY_ADMIN / HR     : assigned companies only (UserCompanyScope)
 * - EMPLOYEE               : own documents only
 *
 * Every denial is reported as `404 Document not found` so a caller can never
 * learn whether another employee's document exists (same policy as
 * `assertRecordInInstituteScope`).
 */

const NOT_FOUND_MESSAGE = 'Document not found'

export interface DocumentOwnerRef {
  ownerType: string
  ownerId: string
}

function notFound(): never {
  throw new ApiError(404, NOT_FOUND_MESSAGE)
}

export async function assertDocumentReadable(
  auth: AuthContext,
  document: DocumentOwnerRef
): Promise<void> {
  if (document.ownerType === 'EMPLOYEE') {
    if (auth.role === ROLES.SUPER_ADMIN) return

    if (auth.role === ROLES.EMPLOYEE) {
      if (auth.employeeId && auth.employeeId === document.ownerId) return
      return notFound()
    }



    if (auth.role === ROLES.COMPANY_ADMIN || auth.role === ROLES.HR) {
      const administeredIds = await getAdministeredCompanyIds(auth)
      const inScope =
        (await db.employeeCompanyAssignment.count({
          where: { employeeId: document.ownerId, companyId: { in: administeredIds ?? [] }, isActive: true },
        })) > 0
      if (inScope) return
      return notFound()
    }

    return notFound()
  }

  if (document.ownerType === 'COMPANY') {
    if (auth.role === ROLES.SUPER_ADMIN) return
    if (auth.role === ROLES.COMPANY_ADMIN || auth.role === ROLES.HR) {
      const administeredIds = await getAdministeredCompanyIds(auth)
      if (administeredIds && administeredIds.includes(document.ownerId)) return
    }
    return notFound()
  }

  if (document.ownerType === 'STUDENT') {
    if (!isInstituteEnabled()) {
      throw new ApiError(403, 'Institute module is disabled outside approved demo environments')
    }
    if (!HR_ROLES.includes(auth.role)) return notFound()
    const scopeIds = await getInstituteScope(auth)
    const student = await db.student.findUnique({
      where: { id: document.ownerId },
      select: { id: true, companyId: true },
    })
    // Throws 404 (never 403) when missing or out of scope.
    assertRecordInInstituteScope(student, scopeIds, 'Student')
    return
  }

  if (document.ownerType === 'STUDENT_DRAFT') {
    if (!isInstituteEnabled()) {
      throw new ApiError(403, 'Institute module is disabled outside approved demo environments')
    }
    if (!HR_ROLES.includes(auth.role)) return notFound()
    const scopeIds = await getInstituteScope(auth)
    const draft = await db.studentDraft.findUnique({
      where: { id: document.ownerId },
      select: { id: true, companyId: true },
    })
    assertRecordInInstituteScope(draft, scopeIds, 'Student draft')
    return
  }

  if (document.ownerType === 'AUDIT') {
    if (HR_ROLES.includes(auth.role)) return
    return notFound()
  }

  if (document.ownerType === 'EXTERNAL_CANDIDATE') {
    if (!isInstituteEnabled()) {
      throw new ApiError(403, 'Institute module is disabled outside approved demo environments')
    }
    if (!HR_ROLES.includes(auth.role)) return notFound()
    const scopeIds = await getInstituteScope(auth)
    const candidate = await db.externalCandidate.findUnique({
      where: { id: document.ownerId },
      select: { id: true, companyId: true },
    })
    assertRecordInInstituteScope(candidate, scopeIds, 'External candidate')
    return
  }

  if (document.ownerType === 'PLACEMENT_OFFER') {
    if (!isInstituteEnabled()) {
      throw new ApiError(403, 'Institute module is disabled outside approved demo environments')
    }
    if (!HR_ROLES.includes(auth.role)) return notFound()
    const scopeIds = await getInstituteScope(auth)
    const offer = await db.placementOffer.findUnique({
      where: { id: document.ownerId },
      select: { id: true, companyId: true },
    })
    assertRecordInInstituteScope(offer, scopeIds, 'Placement offer')
    return
  }

  // Unknown owner type: fail closed.
  return notFound()
}
