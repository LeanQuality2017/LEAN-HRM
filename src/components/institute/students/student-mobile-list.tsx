'use client'

import Link from 'next/link'
import { Eye, MoreVertical } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import type { StudentDirectoryRow } from '@/lib/institute/student-directory'
import { StudentAvatar } from './student-avatar'

export interface StudentRowActionsCallbacks {
  onSelectChange: (studentId: string, checked: boolean) => void
  onOpenPreview: (studentId: string) => void
  onViewDetails: (student: StudentDirectoryRow) => void
  onEdit: (student: StudentDirectoryRow) => void
  onCopyText: (value: string, label: string) => void
  onArchive: (student: StudentDirectoryRow) => void
  onRestore: (student: StudentDirectoryRow) => void
}

export function StudentRowOverflowMenu({
  row,
  callbacks,
}: {
  row: StudentDirectoryRow
  callbacks: StudentRowActionsCallbacks
}) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          type="button"
          variant="ghost"
          size="icon"
          onClick={(e) => e.stopPropagation()}
          className="h-11 w-11 min-h-11 min-w-11 text-muted-foreground hover:text-foreground"
          aria-label={`More actions for ${row.name}`}
        >
          <MoreVertical className="h-4 w-4" aria-hidden="true" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-48">
        <DropdownMenuItem
          onSelect={() => callbacks.onViewDetails(row)}
          className="min-h-10"
        >
          View Details
        </DropdownMenuItem>
        {!row.archivedAt && (
          <DropdownMenuItem
            onSelect={() => callbacks.onEdit(row)}
            className="min-h-10"
          >
            Edit
          </DropdownMenuItem>
        )}
        <DropdownMenuItem
          onSelect={() => callbacks.onCopyText(row.code, 'Student ID')}
          className="min-h-10"
        >
          Copy Student ID
        </DropdownMenuItem>
        {row.phone && (
          <DropdownMenuItem
            onSelect={() => callbacks.onCopyText(row.phone!, 'Mobile Number')}
            className="min-h-10"
          >
            Copy Mobile Number
          </DropdownMenuItem>
        )}
        <DropdownMenuSeparator />
        {row.archivedAt ? (
          <DropdownMenuItem
            onSelect={() => callbacks.onRestore(row)}
            className="min-h-10"
          >
            Restore Student
          </DropdownMenuItem>
        ) : (
          <DropdownMenuItem
            onSelect={() => callbacks.onArchive(row)}
            className="min-h-10 text-[#B91C1C] dark:text-destructive focus:text-[#B91C1C]"
          >
            Archive Student
          </DropdownMenuItem>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

export function StudentMobileList({
  rows,
  selectedIds,
  callbacks,
  getStudentProfileHref,
}: {
  rows: ReadonlyArray<StudentDirectoryRow>
  selectedIds: ReadonlySet<string>
  callbacks: StudentRowActionsCallbacks
  getStudentProfileHref?: (studentId: string) => string
}) {
  if (rows.length === 0) {
    return null
  }

  return (
    <div
      className="md:hidden divide-y divide-border/70 rounded-[8px] border border-border/70 bg-card"
      data-testid="student-mobile-list"
    >
      {rows.map((row) => {
        const isSelected = selectedIds.has(row.id)
        const courseLabel = row.courseName
          ? row.courseCount > 1
            ? `${row.courseName} (+${row.courseCount - 1})`
            : row.courseName
          : 'No course'

        return (
          <div key={row.id} className="px-3.5 py-3 space-y-2">
            <div className="flex items-start gap-2.5">
              <label className="flex h-11 w-9 shrink-0 items-center justify-center cursor-pointer -ml-1">
                <Checkbox
                  checked={isSelected}
                  onCheckedChange={(checked) =>
                    callbacks.onSelectChange(row.id, checked === true)
                  }
                  aria-label={`Select ${row.name}`}
                />
              </label>

              <div className="pt-1 shrink-0">
                <StudentAvatar gender={row.gender} name={row.name} size={36} />
              </div>

              <div className="min-w-0 flex-1 pt-0.5">
                <Link
                  href={
                    getStudentProfileHref
                      ? getStudentProfileHref(row.id)
                      : `/institute/students/${encodeURIComponent(row.id)}`
                  }
                  className="text-left text-[15px] font-medium text-foreground hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#B45309]/40 rounded truncate block max-w-full"
                >
                  {row.name}
                </Link>
                <p className="mt-0.5 text-[12px] text-muted-foreground truncate">
                  <span className="font-mono">{row.code}</span>
                  <span> · {courseLabel}</span>
                </p>
                <p className="mt-0.5 text-[12px] text-muted-foreground truncate">
                  <span className="font-mono">{row.phone || '—'}</span>
                  <span> · {row.status.replaceAll('_', ' ')}</span>
                </p>
              </div>

              <StudentRowOverflowMenu row={row} callbacks={callbacks} />
            </div>

            <div className="flex items-center justify-between gap-3 pl-11">
              <div className="flex items-center gap-2 min-w-0 flex-1">
                <span className="text-[12px] font-medium tabular-nums text-foreground shrink-0">
                  Profile {row.completionPercentage}%
                </span>
                <div
                  className="h-1 flex-1 max-w-[96px] overflow-hidden rounded-full bg-muted"
                  aria-hidden="true"
                >
                  <div
                    className="h-full bg-[#92400E] dark:bg-amber-500"
                    style={{ width: `${row.completionPercentage}%` }}
                  />
                </div>
              </div>

              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => callbacks.onOpenPreview(row.id)}
                className="h-11 min-h-11 rounded-[6px] px-3 text-[13px] font-medium"
              >
                <Eye className="h-3.5 w-3.5 mr-1.5" aria-hidden="true" />
                Preview
              </Button>
            </div>
          </div>
        )
      })}
    </div>
  )
}
