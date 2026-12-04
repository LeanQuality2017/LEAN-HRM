import {
  FULL_AND_FINAL_LINE_CATEGORIES,
  FULL_AND_FINAL_LINE_TYPE,
  FULL_AND_FINAL_LINE_TYPES,
  type FullAndFinalLineCategory,
  type FullAndFinalLineType,
} from '@/lib/constants'

/**
 * Manual settlement components are entered by SUPER_ADMIN only and are never
 * derived from a formula. Categories that can only ever be one direction are
 * pinned so a recovery cannot be recorded as an addition (or vice versa).
 */
const CATEGORY_DIRECTION: Record<FullAndFinalLineCategory, FullAndFinalLineType | null> = {
  LEAVE_ENCASHMENT: FULL_AND_FINAL_LINE_TYPE.ADDITION,
  GRATUITY: FULL_AND_FINAL_LINE_TYPE.ADDITION,
  BONUS: FULL_AND_FINAL_LINE_TYPE.ADDITION,
  NOTICE_PERIOD_RECOVERY: FULL_AND_FINAL_LINE_TYPE.DEDUCTION,
  ASSET_RECOVERY: FULL_AND_FINAL_LINE_TYPE.DEDUCTION,
  LOAN_RECOVERY: FULL_AND_FINAL_LINE_TYPE.DEDUCTION,
  OTHER: null,
}

export function isFullAndFinalLineCategory(value: string): value is FullAndFinalLineCategory {
  return (FULL_AND_FINAL_LINE_CATEGORIES as readonly string[]).includes(value)
}

export function isFullAndFinalLineType(value: string): value is FullAndFinalLineType {
  return (FULL_AND_FINAL_LINE_TYPES as readonly string[]).includes(value)
}

/**
 * Returns the only direction a category may use, or null when the category
 * accepts either direction (OTHER).
 */
export function directionForCategory(category: string): FullAndFinalLineType | null {
  if (!isFullAndFinalLineCategory(category)) {
    throw new Error(`Unknown full and final line item category: ${category}`)
  }
  return CATEGORY_DIRECTION[category]
}

/**
 * Validates the explicit direction of a manual settlement line. Both the type
 * and the category are required; nothing is inferred from labels or amounts.
 */
export function assertLineItemDirection(category: string, type: string): void {
  if (!isFullAndFinalLineType(type)) {
    throw new Error(`Unknown full and final line item type: ${type}`)
  }
  const required = directionForCategory(category)
  if (required !== null && required !== type) {
    throw new Error(`Category ${category} must use type ${required}`)
  }
}
