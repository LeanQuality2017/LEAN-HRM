'use client'

import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react'
import { AlertCircle, Loader2, RefreshCw } from 'lucide-react'
import { dismissToast } from '@/hooks/use-toast'
import { Button } from '@/components/ui/button'
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetTitle,
} from '@/components/ui/sheet'
import { cn } from '@/lib/utils'
import {
  REG_OUTLINE_BUTTON_CLASS,
  REG_PRIMARY_BUTTON_CLASS,
} from '../form-primitives'

export function StudentSectionDrawer({
  open,
  onOpenChange,
  title,
  description,
  isDirty,
  isSaving,
  saveLabel = 'Save Changes',
  wide = false,
  formError = null,
  isConflict = false,
  onReloadLatest,
  onSubmit,
  children,
}: {
  open: boolean
  onOpenChange: (next: boolean) => void
  title: string
  description?: string
  isDirty: boolean
  isSaving: boolean
  saveLabel?: string
  wide?: boolean
  formError?: string | null
  isConflict?: boolean
  onReloadLatest?: () => void
  onSubmit: () => void | Promise<void>
  children: ReactNode
}) {
  const [confirmDiscard, setConfirmDiscard] = useState(false)
  const formBodyRef = useRef<HTMLDivElement>(null)
  const keepEditingRef = useRef<HTMLButtonElement>(null)
  const wasOpenRef = useRef(false)

  useEffect(() => {
    if (open && !wasOpenRef.current) {
      // Clear lingering page toasts on open so notifications never obscure drawer headers, controls, or save actions
      dismissToast()
    }
    if (!open) {
      setConfirmDiscard(false)
    }
    wasOpenRef.current = open
  }, [open])

  useEffect(() => {
    if (confirmDiscard) {
      window.requestAnimationFrame(() => {
        keepEditingRef.current?.focus()
      })
    }
  }, [confirmDiscard])

  function requestClose() {
    if (isSaving) return
    if (isDirty) {
      setConfirmDiscard(true)
      return
    }
    onOpenChange(false)
  }

  function handleSheetOpenChange(next: boolean) {
    if (next) {
      onOpenChange(true)
      return
    }
    requestClose()
  }

  function handleFormSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    if (!isDirty || isSaving) return
    setConfirmDiscard(false)
    void onSubmit()
  }

  return (
    <Sheet open={open} onOpenChange={handleSheetOpenChange}>
      <SheetContent
        side="right"
        onOpenAutoFocus={(e) => {
          e.preventDefault()
          window.requestAnimationFrame(() => {
            const target = formBodyRef.current?.querySelector<HTMLElement>(
              'input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), button[role="combobox"]:not([disabled])'
            )
            target?.focus()
          })
        }}
        onEscapeKeyDown={(e) => {
          if (isSaving || isDirty) {
            e.preventDefault()
            if (!isSaving && isDirty) setConfirmDiscard(true)
          }
        }}
        onFocusOutside={(e) => {
          // Never auto-close when background UI (toasts, prior AlertDialogs) shifts focus
          e.preventDefault()
        }}
        onInteractOutside={(e) => {
          if (isSaving || isDirty) {
            e.preventDefault()
            if (!isSaving && isDirty) setConfirmDiscard(true)
          }
        }}
        className={cn(
          'w-full max-w-full flex flex-col p-0 gap-0 overflow-x-hidden bg-card text-card-foreground data-[state=open]:duration-150 data-[state=closed]:duration-150 motion-reduce:duration-0',
          wide ? 'sm:w-[520px] sm:max-w-[520px]' : 'sm:w-[460px] sm:max-w-[480px]'
        )}
      >
        <SheetHeader className="border-b border-[#E4E4E7] dark:border-border px-5 py-4 pr-12 sm:px-6 text-left shrink-0">
          <SheetTitle className="text-[18px] font-semibold text-[#09090B] dark:text-foreground">
            {title}
          </SheetTitle>
          <SheetDescription className="text-[13px] text-[#64615D] dark:text-muted-foreground">
            {description || 'Review and update only this section.'}
          </SheetDescription>
        </SheetHeader>

        <form onSubmit={handleFormSubmit} className="flex flex-1 min-h-0 flex-col">
          <div
            ref={formBodyRef}
            className="flex-1 overflow-y-auto px-5 py-5 sm:px-6 space-y-5"
          >
            {formError && (
              <div
                role="alert"
                className="rounded-[6px] border border-[#B91C1C]/35 bg-[#B91C1C]/5 dark:border-destructive/40 dark:bg-destructive/10 px-4 py-3 text-[13px] space-y-2.5"
              >
                <div className="flex items-start gap-2 text-[#B91C1C] dark:text-destructive">
                  <AlertCircle className="h-4 w-4 mt-0.5 shrink-0" aria-hidden="true" />
                  <span className="min-w-0 break-words">{formError}</span>
                </div>
                {isConflict && onReloadLatest && (
                  <div>
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={onReloadLatest}
                      className="h-9 rounded-[6px]"
                    >
                      <RefreshCw className="h-3.5 w-3.5 mr-1.5" aria-hidden="true" />
                      Reload Latest
                    </Button>
                  </div>
                )}
              </div>
            )}

            {children}
          </div>

          {confirmDiscard && (
            <div
              role="alertdialog"
              aria-labelledby="discard-changes-title"
              aria-describedby="discard-changes-desc"
              className="border-t border-[#B45309]/30 bg-amber-50/70 dark:bg-amber-950/30 px-5 py-3.5 sm:px-6 space-y-3 shrink-0"
            >
              <div className="space-y-0.5">
                <p
                  id="discard-changes-title"
                  className="text-[13px] font-semibold text-[#09090B] dark:text-foreground"
                >
                  Discard unsaved changes?
                </p>
                <p
                  id="discard-changes-desc"
                  className="text-[12px] text-[#64615D] dark:text-muted-foreground"
                >
                  Your edits in this section have not been saved yet.
                </p>
              </div>
              <div className="flex flex-wrap items-center justify-end gap-2">
                <Button
                  ref={keepEditingRef}
                  type="button"
                  variant="outline"
                  onClick={() => setConfirmDiscard(false)}
                  className="min-h-10 h-10 rounded-[6px] px-3.5 text-[13px]"
                >
                  Keep Editing
                </Button>
                <Button
                  type="button"
                  variant="destructive"
                  onClick={() => {
                    setConfirmDiscard(false)
                    onOpenChange(false)
                  }}
                  className="min-h-10 h-10 rounded-[6px] px-3.5 text-[13px]"
                >
                  Discard Changes
                </Button>
              </div>
            </div>
          )}

          <SheetFooter className="border-t border-[#E4E4E7] dark:border-border bg-card px-5 py-4 pb-[max(1rem,env(safe-area-inset-bottom))] sm:px-6 flex-row items-center justify-end gap-3 shrink-0">
            <Button
              type="button"
              variant="outline"
              disabled={isSaving}
              onClick={requestClose}
              className={REG_OUTLINE_BUTTON_CLASS}
            >
              Cancel
            </Button>
            <Button
              type="submit"
              disabled={!isDirty || isSaving}
              className={REG_PRIMARY_BUTTON_CLASS}
            >
              {isSaving ? (
                <>
                  <Loader2
                    className="h-4 w-4 mr-2 animate-spin motion-reduce:animate-none"
                    aria-hidden="true"
                  />
                  Saving...
                </>
              ) : (
                saveLabel
              )}
            </Button>
          </SheetFooter>
        </form>
      </SheetContent>
    </Sheet>
  )
}
