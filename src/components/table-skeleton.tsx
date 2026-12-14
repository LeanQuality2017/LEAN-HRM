import * as React from 'react'
import { cn } from '@/lib/utils'
import { Skeleton } from '@/components/ui/skeleton'
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table'

export interface TableSkeletonProps {
  rows?: number
  columns?: number
  className?: string
}

export function TableSkeleton({
  rows = 5,
  columns = 4,
  className,
}: TableSkeletonProps) {
  const safeRows = Math.max(1, rows)
  const safeCols = Math.max(1, columns)

  return (
    <div
      aria-busy="true"
      aria-label="Loading table data"
      className={cn(
        'overflow-x-auto rounded-xl border border-border bg-card',
        className
      )}
    >
      <Table>
        <TableHeader className="bg-muted/80">
          <TableRow>
            {Array.from({ length: safeCols }).map((_, colIdx) => (
              <TableHead key={`sk-head-${colIdx}`} scope="col">
                <Skeleton className="h-3.5 w-20" />
              </TableHead>
            ))}
          </TableRow>
        </TableHeader>
        <TableBody>
          {Array.from({ length: safeRows }).map((_, rowIdx) => (
            <TableRow key={`sk-row-${rowIdx}`}>
              {Array.from({ length: safeCols }).map((_, colIdx) => (
                <TableCell key={`sk-cell-${rowIdx}-${colIdx}`}>
                  <Skeleton
                    className={cn(
                      'h-4',
                      colIdx === 0 ? 'w-32' : colIdx === safeCols - 1 ? 'w-16' : 'w-24'
                    )}
                  />
                </TableCell>
              ))}
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </div>
  )
}
