'use client'

import { Columns3, RotateCcw } from 'lucide-react'
import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import {
  DEFAULT_VISIBLE_DIRECTORY_COLUMNS,
  DIRECTORY_COLUMN_CATALOG,
  DIRECTORY_COLUMN_KEYS,
  DIRECTORY_COLUMN_STORAGE_KEY,
  type DirectoryOptionalColumnKey,
} from '@/lib/institute/student-directory-policy'

export function parseSafeStoredColumns(raw: string | null): DirectoryOptionalColumnKey[] {
  if (!raw) return [...DEFAULT_VISIBLE_DIRECTORY_COLUMNS]
  try {
    const parsed = JSON.parse(raw) as unknown
    if (!Array.isArray(parsed)) return [...DEFAULT_VISIBLE_DIRECTORY_COLUMNS]
    const allowlist = new Set<string>(DIRECTORY_COLUMN_KEYS)
    const filtered = parsed.filter(
      (item): item is DirectoryOptionalColumnKey =>
        typeof item === 'string' && allowlist.has(item)
    )
    const unique = Array.from(new Set(filtered))
    return unique.length > 0 ? unique : [...DEFAULT_VISIBLE_DIRECTORY_COLUMNS]
  } catch {
    return [...DEFAULT_VISIBLE_DIRECTORY_COLUMNS]
  }
}

export function persistStoredColumns(cols: ReadonlyArray<DirectoryOptionalColumnKey>): void {
  if (typeof window === 'undefined') return
  try {
    window.localStorage.setItem(DIRECTORY_COLUMN_STORAGE_KEY, JSON.stringify(cols))
  } catch {
    // Ignore storage quota / privacy mode errors
  }
}

export function DirectoryColumnsMenu({
  visibleColumns,
  onChangeColumns,
}: {
  visibleColumns: ReadonlyArray<DirectoryOptionalColumnKey>
  onChangeColumns: (next: DirectoryOptionalColumnKey[]) => void
}) {
  const visibleSet = new Set(visibleColumns)

  function handleToggle(key: DirectoryOptionalColumnKey, checked: boolean) {
    if (checked) {
      if (visibleSet.has(key)) return
      onChangeColumns([...visibleColumns, key])
    } else {
      onChangeColumns(visibleColumns.filter((c) => c !== key))
    }
  }

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          type="button"
          variant="outline"
          className="h-11 min-h-11 rounded-[6px] border-[#D4D4D8] dark:border-input bg-card px-3.5 text-[14px] font-medium"
        >
          <Columns3 className="h-4 w-4 mr-2 text-muted-foreground" aria-hidden="true" />
          Columns
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-60 max-h-[70vh] overflow-y-auto">
        <DropdownMenuLabel className="text-xs font-medium text-muted-foreground">
          Visible Columns
        </DropdownMenuLabel>
        <DropdownMenuSeparator />
        {DIRECTORY_COLUMN_CATALOG.map((col) => (
          <DropdownMenuCheckboxItem
            key={col.key}
            checked={visibleSet.has(col.key)}
            onCheckedChange={(checked) => handleToggle(col.key, checked === true)}
            onSelect={(e) => e.preventDefault()}
            className="min-h-9"
          >
            {col.label}
          </DropdownMenuCheckboxItem>
        ))}
        <DropdownMenuSeparator />
        <div className="p-1">
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={() => onChangeColumns([...DEFAULT_VISIBLE_DIRECTORY_COLUMNS])}
            className="w-full justify-start h-9 text-xs text-muted-foreground hover:text-foreground"
          >
            <RotateCcw className="h-3.5 w-3.5 mr-2" aria-hidden="true" />
            Restore Default Columns
          </Button>
        </div>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
