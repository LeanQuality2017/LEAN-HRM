'use client'

import * as React from 'react'
import { ArrowDown, ArrowUp, ArrowUpDown, ChevronLeft, ChevronRight, Search } from 'lucide-react'
import { cn } from '@/lib/utils'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table'

export interface DataTableColumn<T> {
  id: string
  header: React.ReactNode
  cell?: (row: T) => React.ReactNode
  sortValue?: (row: T) => string | number | Date | null | undefined
  sortable?: boolean
  align?: 'left' | 'right' | 'center'
  className?: string
}

export interface DataTableSort {
  id: string
  direction: 'asc' | 'desc'
}

export interface DataTableProps<T> {
  data: T[]
  columns: DataTableColumn<T>[]
  initialSort?: DataTableSort
  searchable?: boolean
  searchPlaceholder?: string
  pagination?: boolean
  pageSize?: number
  pageResetKey?: string
  emptyMessage?: string
  getRowKey?: (row: T, index: number) => string | number
  className?: string
}

function getRawCellValue<T>(row: T, col: DataTableColumn<T>): string | number | Date | null | undefined {
  if (col.sortValue) return col.sortValue(row)
  const record = row as Record<string, unknown>
  const val = record[col.id]
  if (typeof val === 'string' || typeof val === 'number' || val instanceof Date) {
    return val
  }
  return val == null ? null : String(val)
}

function compareValues(
  a: string | number | Date | null | undefined,
  b: string | number | Date | null | undefined,
  direction: 'asc' | 'desc'
): number {
  const dir = direction === 'asc' ? 1 : -1
  if (a == null && b == null) return 0
  if (a == null) return 1
  if (b == null) return -1
  if (a instanceof Date && b instanceof Date) {
    return (a.getTime() - b.getTime()) * dir
  }
  if (typeof a === 'number' && typeof b === 'number') {
    return (a - b) * dir
  }
  return String(a).localeCompare(String(b), undefined, { numeric: true, sensitivity: 'base' }) * dir
}

export function DataTable<T>({
  data,
  columns,
  initialSort,
  searchable = false,
  searchPlaceholder = 'Filter records...',
  pagination = false,
  pageSize = 10,
  pageResetKey,
  emptyMessage = 'No records found.',
  getRowKey,
  className,
}: DataTableProps<T>) {
  const [query, setQuery] = React.useState('')
  const [sort, setSort] = React.useState<DataTableSort | null>(initialSort ?? null)
  const [page, setPage] = React.useState(1)

  const filteredData = React.useMemo(() => {
    const q = query.trim().toLowerCase()
    if (!q) return data
    return data.filter((row) =>
      columns.some((col) => {
        const val = getRawCellValue(row, col)
        return val != null && String(val).toLowerCase().includes(q)
      })
    )
  }, [data, columns, query])

  const sortedData = React.useMemo(() => {
    if (!sort) return filteredData
    const col = columns.find((c) => c.id === sort.id)
    if (!col) return filteredData
    return [...filteredData].sort((a, b) =>
      compareValues(getRawCellValue(a, col), getRawCellValue(b, col), sort.direction)
    )
  }, [filteredData, columns, sort])

  const effectivePageSize = Math.max(1, pageSize)
  const totalPages = Math.max(1, Math.ceil(sortedData.length / effectivePageSize))
  const currentPage = Math.min(page, totalPages)

  React.useEffect(() => {
    setPage(1)
  }, [query, sort, pageResetKey])

  const visibleRows = React.useMemo(() => {
    if (!pagination) return sortedData
    const start = (currentPage - 1) * effectivePageSize
    return sortedData.slice(start, start + effectivePageSize)
  }, [pagination, sortedData, currentPage, effectivePageSize])

  function toggleSort(colId: string) {
    setSort((prev) => {
      if (!prev || prev.id !== colId) {
        return { id: colId, direction: 'asc' }
      }
      if (prev.direction === 'asc') {
        return { id: colId, direction: 'desc' }
      }
      return null
    })
  }

  return (
    <div className={cn('space-y-3', className)}>
      {searchable && (
        <div className="relative max-w-sm">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
          <Input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={searchPlaceholder}
            aria-label={searchPlaceholder}
            className="pl-9"
          />
        </div>
      )}

      <div className="overflow-x-auto max-h-[70vh] overflow-y-auto rounded-xl border border-border bg-card">
        <Table>
          <TableHeader className="sticky top-0 z-10 bg-muted/80 backdrop-blur">
            <TableRow>
              {columns.map((col) => {
                const isSorted = sort?.id === col.id
                const ariaSort = col.sortable
                  ? isSorted
                    ? sort.direction === 'asc'
                      ? 'ascending'
                      : 'descending'
                    : 'none'
                  : undefined
                const alignClass =
                  col.align === 'right'
                    ? 'text-right'
                    : col.align === 'center'
                      ? 'text-center'
                      : 'text-left'

                return (
                  <TableHead
                    key={col.id}
                    scope="col"
                    aria-sort={ariaSort}
                    className={cn(alignClass, col.className)}
                  >
                    {col.sortable ? (
                      <button
                        type="button"
                        onClick={() => toggleSort(col.id)}
                        className={cn(
                          'inline-flex items-center gap-1.5 font-medium text-muted-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring rounded-sm',
                          col.align === 'right' && 'flex-row-reverse'
                        )}
                      >
                        <span>{col.header}</span>
                        {isSorted ? (
                          sort.direction === 'asc' ? (
                            <ArrowUp className="h-3.5 w-3.5 text-primary" />
                          ) : (
                            <ArrowDown className="h-3.5 w-3.5 text-primary" />
                          )
                        ) : (
                          <ArrowUpDown className="h-3.5 w-3.5 opacity-50" />
                        )}
                      </button>
                    ) : (
                      col.header
                    )}
                  </TableHead>
                )
              })}
            </TableRow>
          </TableHeader>
          <TableBody>
            {visibleRows.length === 0 ? (
              <TableRow>
                <TableCell
                  colSpan={Math.max(1, columns.length)}
                  className="py-10 text-center text-sm text-muted-foreground"
                >
                  {emptyMessage}
                </TableCell>
              </TableRow>
            ) : (
              visibleRows.map((row, index) => {
                const key = getRowKey ? getRowKey(row, index) : index
                return (
                  <TableRow key={key}>
                    {columns.map((col) => {
                      const alignClass =
                        col.align === 'right'
                          ? 'text-right tabular-nums'
                          : col.align === 'center'
                            ? 'text-center'
                            : 'text-left'
                      const raw = getRawCellValue(row, col)
                      return (
                        <TableCell
                          key={col.id}
                          className={cn(alignClass, col.className)}
                        >
                          {col.cell ? col.cell(row) : (raw == null ? '—' : String(raw))}
                        </TableCell>
                      )
                    })}
                  </TableRow>
                )
              })
            )}
          </TableBody>
        </Table>
      </div>

      {pagination && sortedData.length > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground tabular-nums">
          <span>
            Page {currentPage} of {totalPages} ({sortedData.length} total)
          </span>
          <div className="flex items-center gap-1.5">
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => setPage((p) => Math.max(1, p - 1))}
              disabled={currentPage <= 1}
              aria-label="Previous page"
            >
              <ChevronLeft className="h-4 w-4" />
              Prev
            </Button>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
              disabled={currentPage >= totalPages}
              aria-label="Next page"
            >
              Next
              <ChevronRight className="h-4 w-4" />
            </Button>
          </div>
        </div>
      )}
    </div>
  )
}
