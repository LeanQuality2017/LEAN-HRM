'use client'

import { Pencil, Plus } from 'lucide-react'
import { cn } from '@/lib/utils'

export function SectionEditButton({
  label = 'Edit',
  ariaLabel,
  icon = 'pencil',
  onClick,
  className,
}: {
  label?: string
  ariaLabel: string
  icon?: 'pencil' | 'plus'
  onClick: () => void
  className?: string
}) {
  const Icon = icon === 'plus' ? Plus : Pencil
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={ariaLabel}
      className={cn(
        'inline-flex items-center gap-1.5 min-h-11 sm:min-h-9 rounded-[6px] px-2.5 text-[13px] font-medium text-[#64615D] dark:text-muted-foreground hover:text-[#09090B] dark:hover:text-foreground hover:bg-muted/60 transition-colors duration-150 ease-out motion-reduce:transition-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#B45309] dark:focus-visible:outline-amber-400',
        className
      )}
    >
      <Icon className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
      <span>{label}</span>
    </button>
  )
}
