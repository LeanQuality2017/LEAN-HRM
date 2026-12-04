import { Prisma } from '@prisma/client'
import { db } from '@/lib/db'
import { ApiError, assertCompanyInScope, getScopedCompanyIds, type AuthContext } from '@/lib/api-auth'

/**
 * Shared read shape for settlement case APIs. Amount-bearing relations are
 * loaded server-side and stripped by serializeFullAndFinalCase for HR.
 */
export const fullAndFinalCaseViewInclude = {
  company: { select: { name: true, code: true, timezone: true } },
  employee: {
    select: {
      id: true,
      employeeCode: true,
      designation: true,
      joinedAt: true,
      exitDate: true,
      user: { select: { name: true, email: true } },
    },
  },
  createdBy: { select: { id: true, name: true } },
  preparedBy: { select: { id: true, name: true } },
  approvedBy: { select: { id: true, name: true } },
  paidBy: { select: { id: true, name: true } },
  overlapReviewedBy: { select: { id: true, name: true } },
  lineItems: {
    orderBy: { createdAt: 'asc' },
    include: { createdBy: { select: { id: true, name: true } } },
  },
} satisfies Prisma.FullAndFinalCaseInclude

export type FullAndFinalCaseWithView = Prisma.FullAndFinalCaseGetPayload<{
  include: typeof fullAndFinalCaseViewInclude
}>

/** Loads a case and enforces company scope. Returns 404 outside scope. */
export async function loadFullAndFinalCaseForAuth(
  auth: AuthContext,
  id: string
): Promise<FullAndFinalCaseWithView> {
  const scopedIds = await getScopedCompanyIds(auth)
  const row = await db.fullAndFinalCase.findUnique({
    where: { id },
    include: fullAndFinalCaseViewInclude,
  })
  if (!row) {
    throw new ApiError(404, 'Settlement case not found')
  }
  try {
    assertCompanyInScope(row.companyId, scopedIds)
  } catch (err) {
    if (err instanceof ApiError) {
      throw new ApiError(404, 'Settlement case not found')
    }
    throw err
  }
  return row
}
