import { db } from '@/lib/db'
import {
  requireAuth,
  handle,
  ApiError,
  getAdministeredCompanyIds,
  assertCompanyInScope,
} from '@/lib/api-auth'
import { getInstituteScope, assertRecordInInstituteScope } from '@/lib/institute/scope'
import { isInstituteEnabled } from '@/lib/feature-gates'
import { HR_ROLES, ROLES } from '@/lib/constants'
import { parsePaginationParams } from '@/lib/pagination'
import type { Prisma } from '@prisma/client'

/**
 * GET /api/documents?ownerType=...&ownerId=...&type=...&page=1&pageSize=25
 * Lists documents with strict tenant scoping and pagination.
 */
export async function GET(req: Request) {
  return handle(async () => {
    const auth = await requireAuth()
    const url = new URL(req.url)
    const { page, pageSize, skip } = parsePaginationParams(url)

    const ownerType = url.searchParams.get('ownerType')
    const ownerId = url.searchParams.get('ownerId')
    const docType = url.searchParams.get('type')

    const where: Prisma.DocumentWhereInput = { deletedAt: null }

    if (docType) {
      where.type = docType
    }

    // Authorization & Scoping
    if (ownerType && ownerId) {
      if (ownerType === 'COMPANY') {
        if (auth.role !== ROLES.SUPER_ADMIN) {
          const administeredIds = await getAdministeredCompanyIds(auth)
          assertCompanyInScope(ownerId, administeredIds)
        }
      } else if (ownerType === 'EMPLOYEE') {
        const isSelf = Boolean(auth.employeeId && auth.employeeId === ownerId)
        if (isSelf) {
          // Self-service read: authenticated staff may list their own employee documents
        } else if (auth.role === ROLES.EMPLOYEE) {
          throw new ApiError(403, 'Forbidden: cannot view documents of another employee')
        } else if (auth.role === ROLES.COMPANY_ADMIN || auth.role === ROLES.HR) {
          const administeredIds = await getAdministeredCompanyIds(auth)
          const inScope = Boolean(
            await db.employeeCompanyAssignment.findFirst({
              where: { employeeId: ownerId, companyId: { in: administeredIds ?? [] }, isActive: true },
              select: { id: true },
            })
          )
          if (!inScope) {
            throw new ApiError(403, 'Forbidden: employee outside administered companies')
          }
        } else if (auth.role !== ROLES.SUPER_ADMIN) {
          throw new ApiError(403, 'Forbidden: cannot view documents of another employee')
        }
      } else if (ownerType === 'STUDENT') {
        if (!isInstituteEnabled()) {
          throw new ApiError(403, 'Institute module is disabled outside approved demo environments')
        }
        const scopeIds = await getInstituteScope(auth)
        const student = await db.student.findUnique({
          where: { id: ownerId },
          select: { id: true, companyId: true },
        })
        assertRecordInInstituteScope(student, scopeIds, 'Student')
      } else if (ownerType === 'STUDENT_DRAFT') {
        if (!isInstituteEnabled()) {
          throw new ApiError(403, 'Institute module is disabled outside approved demo environments')
        }
        const scopeIds = await getInstituteScope(auth)
        const draft = await db.studentDraft.findUnique({
          where: { id: ownerId },
          select: { id: true, companyId: true },
        })
        assertRecordInInstituteScope(draft, scopeIds, 'Student draft')
      } else if (ownerType === 'EXTERNAL_CANDIDATE') {
        if (!isInstituteEnabled()) {
          throw new ApiError(403, 'Institute module is disabled outside approved demo environments')
        }
        const scopeIds = await getInstituteScope(auth)
        const candidate = await db.externalCandidate.findUnique({
          where: { id: ownerId },
          select: { id: true, companyId: true },
        })
        assertRecordInInstituteScope(candidate, scopeIds, 'External candidate')
      } else if (ownerType === 'PLACEMENT_OFFER') {
        if (!isInstituteEnabled()) {
          throw new ApiError(403, 'Institute module is disabled outside approved demo environments')
        }
        const scopeIds = await getInstituteScope(auth)
        const offer = await db.placementOffer.findUnique({
          where: { id: ownerId },
          select: { id: true, companyId: true },
        })
        assertRecordInInstituteScope(offer, scopeIds, 'Placement offer')
      } else if (ownerType === 'AUDIT') {
        if (!HR_ROLES.includes(auth.role)) {
          throw new ApiError(403, 'Forbidden: only HR or Admin can view audit documents')
        }
      } else {
        throw new ApiError(400, 'Invalid document owner type')
      }
      where.ownerType = ownerType
      where.ownerId = ownerId
    } else {
      // General list without specific owner: scope by caller
      if (auth.role === ROLES.SUPER_ADMIN) {
        // all visible
      } else if (auth.role === ROLES.COMPANY_ADMIN || auth.role === ROLES.HR) {
        const administeredIds = await getAdministeredCompanyIds(auth)
        if (!administeredIds || administeredIds.length === 0) {
          if (!auth.employeeId) {
            return Response.json({ ok: true, data: [], total: 0, page, pageSize })
          }
          where.ownerType = 'EMPLOYEE'
          where.ownerId = auth.employeeId
        } else {
          const scopedEmployeeIds = (
            await db.employeeCompanyAssignment.findMany({
              where: { companyId: { in: administeredIds }, isActive: true },
              distinct: ['employeeId'],
              select: { employeeId: true },
            })
          ).map((a) => a.employeeId)
          const employeeIds = auth.employeeId
            ? Array.from(new Set([...scopedEmployeeIds, auth.employeeId]))
            : scopedEmployeeIds

          where.OR = [
            { ownerType: 'COMPANY', ownerId: { in: administeredIds } },
            { ownerType: 'EMPLOYEE', ownerId: { in: employeeIds } },
          ]
        }
      } else if (auth.role === ROLES.EMPLOYEE) {
        if (!auth.employeeId) {
          return Response.json({ ok: true, data: [], total: 0, page, pageSize })
        }
        where.ownerType = 'EMPLOYEE'
        where.ownerId = auth.employeeId
      }
    }

    const [total, documents] = await Promise.all([
      db.document.count({ where }),
      db.document.findMany({
        where,
        skip,
        take: pageSize,
        orderBy: { createdAt: 'desc' },
        select: {
          id: true,
          ownerType: true,
          ownerId: true,
          type: true,
          expiryDate: true,
          fileName: true,
          mime: true,
          size: true,
          uploadedBy: true,
          createdAt: true,
          updatedAt: true,
          uploader: {
            select: {
              id: true,
              name: true,
              email: true,
            },
          },
        },
      }),
    ])

    return Response.json({
      ok: true,
      data: documents,
      page,
      pageSize,
      total,
    })
  })
}
