import {
  FULL_AND_FINAL_LINE_CATEGORIES,
  FULL_AND_FINAL_LINE_TYPE,
  FULL_AND_FINAL_STATUS,
  type FullAndFinalLineCategory,
  type FullAndFinalLineType,
} from '@/lib/constants'

export const FULL_AND_FINAL_STATUS_LABEL: Record<string, string> = {
  [FULL_AND_FINAL_STATUS.DRAFT]: 'Draft',
  [FULL_AND_FINAL_STATUS.PREPARED]: 'Prepared',
  [FULL_AND_FINAL_STATUS.APPROVED]: 'Approved',
  [FULL_AND_FINAL_STATUS.PAID]: 'Paid',
}

export const FULL_AND_FINAL_CATEGORY_LABEL: Record<FullAndFinalLineCategory, string> = {
  LEAVE_ENCASHMENT: 'Leave encashment',
  GRATUITY: 'Gratuity',
  BONUS: 'Bonus',
  NOTICE_PERIOD_RECOVERY: 'Notice period recovery',
  ASSET_RECOVERY: 'Asset recovery',
  LOAN_RECOVERY: 'Loan recovery',
  OTHER: 'Other',
}

export const FULL_AND_FINAL_LINE_TYPE_LABEL: Record<FullAndFinalLineType, string> = {
  [FULL_AND_FINAL_LINE_TYPE.ADDITION]: 'Addition',
  [FULL_AND_FINAL_LINE_TYPE.DEDUCTION]: 'Deduction',
}

export const FULL_AND_FINAL_CATEGORY_OPTIONS = FULL_AND_FINAL_LINE_CATEGORIES.map((value) => ({
  value,
  label: FULL_AND_FINAL_CATEGORY_LABEL[value],
}))

export function fullAndFinalStatusLabel(status: string): string {
  return FULL_AND_FINAL_STATUS_LABEL[status] ?? status
}

/**
 * Text-only status treatment. Settlement screens use a register, not pills.
 */
export function fullAndFinalStatusClass(status: string): string {
  switch (status) {
    case FULL_AND_FINAL_STATUS.DRAFT:
      return 'text-muted-foreground'
    case FULL_AND_FINAL_STATUS.PREPARED:
      return 'text-foreground font-medium'
    case FULL_AND_FINAL_STATUS.APPROVED:
      return 'text-foreground font-semibold'
    case FULL_AND_FINAL_STATUS.PAID:
      return 'text-emerald-700 font-medium'
    default:
      return 'text-muted-foreground'
  }
}

export function fullAndFinalCategoryLabel(category: string): string {
  return (
    FULL_AND_FINAL_CATEGORY_LABEL[category as FullAndFinalLineCategory] ??
    category.replaceAll('_', ' ').toLowerCase()
  )
}

export function fullAndFinalLineTypeLabel(type: string): string {
  return FULL_AND_FINAL_LINE_TYPE_LABEL[type as FullAndFinalLineType] ?? type
}
