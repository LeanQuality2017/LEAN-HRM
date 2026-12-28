import { ApiError } from '@/lib/api-auth'

export interface PaginationParams {
  page: number
  pageSize: number
  skip: number
}

export const DISCRETE_PAGE_SIZES = [10, 25, 50, 100] as const
export type DiscretePageSize = (typeof DISCRETE_PAGE_SIZES)[number]

// Parse page (default 1) and pageSize (default 25, cap 100) from URL query
export function parsePaginationParams(url: URL): PaginationParams {
  const pageParam = url.searchParams.get('page')
  const pageSizeParam = url.searchParams.get('pageSize')

  const page = Math.max(1, parseInt(pageParam || '1', 10) || 1)
  const pageSize = Math.min(100, Math.max(1, parseInt(pageSizeParam || '25', 10) || 25))
  const skip = (page - 1) * pageSize

  return { page, pageSize, skip }
}

/**
 * Strict discrete pagination parser for API-04 and standardized list routes.
 * Defaults to page=1, pageSize=25; rejects non-positive/non-integer pages or
 * unsupported pageSize values with HTTP 400 rather than silently clamping.
 */
export function parseDiscretePaginationParams(
  url: URL,
  options?: {
    defaultPageSize?: number
    allowedPageSizes?: readonly number[]
    maxPage?: number
  }
): PaginationParams {
  const allowed = options?.allowedPageSizes ?? DISCRETE_PAGE_SIZES
  const defaultPageSize = options?.defaultPageSize ?? 25
  const maxPage = options?.maxPage ?? 10000

  const pageRaw = url.searchParams.get('page')
  let page = 1
  if (pageRaw !== null && pageRaw.trim() !== '') {
    if (!/^\d+$/.test(pageRaw.trim())) {
      throw new ApiError(400, 'Invalid page parameter; expected a positive integer')
    }
    const parsedPage = Number(pageRaw.trim())
    if (!Number.isSafeInteger(parsedPage) || parsedPage < 1 || parsedPage > maxPage) {
      throw new ApiError(400, `Invalid page parameter; expected 1..${maxPage}`)
    }
    page = parsedPage
  }

  const pageSizeRaw = url.searchParams.get('pageSize')
  let pageSize = defaultPageSize
  if (pageSizeRaw !== null && pageSizeRaw.trim() !== '') {
    if (!/^\d+$/.test(pageSizeRaw.trim())) {
      throw new ApiError(
        400,
        `Invalid pageSize; expected ${allowed.join(', ')}`
      )
    }
    const parsedSize = Number(pageSizeRaw.trim())
    if (!allowed.includes(parsedSize)) {
      throw new ApiError(
        400,
        `Invalid pageSize; expected ${allowed.join(', ')}`
      )
    }
    pageSize = parsedSize
  }

  return {
    page,
    pageSize,
    skip: (page - 1) * pageSize,
  }
}

