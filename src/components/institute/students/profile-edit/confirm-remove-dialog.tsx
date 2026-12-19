'use client'

import { Loader2 } from 'lucide-react'
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog'

export function ConfirmRemoveDialog({
  open,
  onOpenChange,
  title,
  description,
  confirmLabel = 'Remove',
  isBusy = false,
  onConfirm,
}: {
  open: boolean
  onOpenChange: (next: boolean) => void
  title: string
  description: string
  confirmLabel?: string
  isBusy?: boolean
  onConfirm: () => void | Promise<void>
}) {
  return (
    <AlertDialog open={open} onOpenChange={(next) => !isBusy && onOpenChange(next)}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{title}</AlertDialogTitle>
          <AlertDialogDescription>{description}</AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel disabled={isBusy} className="min-h-11 rounded-[6px]">
            Cancel
          </AlertDialogCancel>
          <AlertDialogAction
            disabled={isBusy}
            onClick={(e) => {
              e.preventDefault()
              void onConfirm()
            }}
            className="min-h-11 rounded-[6px] bg-destructive text-white hover:bg-destructive/90"
          >
            {isBusy ? (
              <>
                <Loader2
                  className="h-4 w-4 mr-1.5 animate-spin motion-reduce:animate-none"
                  aria-hidden="true"
                />
                Removing...
              </>
            ) : (
              confirmLabel
            )}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}
