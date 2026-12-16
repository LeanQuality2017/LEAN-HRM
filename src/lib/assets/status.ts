import {
  ASSET_ASSIGNMENT_OUTCOME,
  ASSET_CATEGORIES,
  ASSET_STATUS,
  ASSET_STATUSES,
  AUDIT_ACTIONS,
} from '@/lib/constants'

export function isValidAssetStatus(status: string): boolean {
  return (ASSET_STATUSES as readonly string[]).includes(status)
}

export function isValidAssetCategory(category: string): boolean {
  return (ASSET_CATEGORIES as readonly string[]).includes(category)
}

/**
 * Pure guard for metadata PATCH requests on an Asset.
 * Custody status transitions must flow through the dedicated issue/return endpoints.
 */
export function getAssetMetadataStatusError(
  currentStatus: string,
  nextStatus: string | undefined
): string | null {
  if (nextStatus === undefined) {
    return null
  }
  if (currentStatus === ASSET_STATUS.ISSUED) {
    return 'Cannot change status of an issued asset directly; return or mark lost first'
  }
  if (currentStatus === ASSET_STATUS.LOST) {
    return 'Lost asset status cannot be changed via metadata update'
  }
  return null
}

export interface AssetReturnInput {
  outcome: string
  returnCondition?: string | null
  nextAssetStatus?: string
  closeNotes?: string | null
}

export interface AssetReturnPlan {
  isLost: boolean
  nextAssetStatus: string
  returnedAt: Date | null
  lostAt: Date | null
  returnCondition: string | null
  closeNotes: string | null
  auditAction: typeof AUDIT_ACTIONS.ASSET_MARKED_LOST | typeof AUDIT_ACTIONS.ASSET_RETURNED
}

/**
 * Pure transition plan for closing an ACTIVE AssetAssignment as RETURNED or LOST.
 */
export function resolveAssetReturnPlan(
  input: AssetReturnInput,
  now: Date = new Date()
): AssetReturnPlan {
  const isLost = input.outcome === ASSET_ASSIGNMENT_OUTCOME.LOST
  return {
    isLost,
    nextAssetStatus: isLost
      ? ASSET_STATUS.LOST
      : (input.nextAssetStatus ?? ASSET_STATUS.AVAILABLE),
    returnedAt: isLost ? null : now,
    lostAt: isLost ? now : null,
    returnCondition: isLost ? null : (input.returnCondition ?? null),
    closeNotes: input.closeNotes ?? null,
    auditAction: isLost ? AUDIT_ACTIONS.ASSET_MARKED_LOST : AUDIT_ACTIONS.ASSET_RETURNED,
  }
}
