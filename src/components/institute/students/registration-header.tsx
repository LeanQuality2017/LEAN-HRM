'use client'

import Link from 'next/link'
import { ArrowLeft, Eye, Save } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { DraftSaveStatus } from './draft-save-status'
import { REG_OUTLINE_BUTTON_CLASS } from './form-primitives'
import type { SaveStatus } from './use-student-draft'

export function RegistrationHeader({
  title,
  studentCode,
  saveStatus,
  lastSavedAt,
  saveErrorMessage,
  isSubmitting,
  isCompleted,
  onOpenPreview,
  onSaveDraft,
  onNavigateBack,
}: {
  title: string
  studentCode: string
  saveStatus: SaveStatus
  lastSavedAt: Date | null
  saveErrorMessage: string | null
  isSubmitting: boolean
  isCompleted: boolean
  onOpenPreview: () => void
  onSaveDraft: () => void
  onNavigateBack?: () => void
}) {
  return (
    <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
      <div className="min-w-0 space-y-1">
        <div className="lg:hidden">
          <Link
            href="/institute/students"
            onClick={(e) => {
              if (!onNavigateBack) return
              e.preventDefault()
              onNavigateBack()
            }}
            className="inline-flex items-center gap-1.5 text-[13px] font-medium text-[#52525B] dark:text-muted-foreground hover:text-[#18181B] dark:hover:text-foreground min-h-11"
          >
            <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
            Students
          </Link>
        </div>
        <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
          <h1 className="text-[26px] font-semibold leading-tight tracking-tight text-[#18181B] dark:text-foreground">
            {title}
          </h1>
          {studentCode.trim() && (
            <span className="font-mono text-[13px] text-[#52525B] dark:text-muted-foreground">
              {studentCode.trim()}
            </span>
          )}
        </div>
      </div>

      {!isCompleted && (
        <div className="flex flex-col items-start sm:items-end gap-1.5 shrink-0">
          <div className="flex flex-wrap items-center gap-2.5">
            <Button
              type="button"
              variant="outline"
              onClick={onOpenPreview}
              className={REG_OUTLINE_BUTTON_CLASS}
            >
              <Eye className="h-4 w-4 mr-1.5" aria-hidden="true" />
              Preview
            </Button>
            <Button
              type="button"
              variant="outline"
              onClick={onSaveDraft}
              disabled={saveStatus === 'saving' || isSubmitting}
              className={REG_OUTLINE_BUTTON_CLASS}
            >
              <Save className="h-4 w-4 mr-1.5" aria-hidden="true" />
              Save Draft
            </Button>
          </div>
          <DraftSaveStatus
            status={saveStatus}
            lastSavedAt={lastSavedAt}
            errorMessage={saveErrorMessage}
            onRetry={onSaveDraft}
          />
        </div>
      )}
    </div>
  )
}
