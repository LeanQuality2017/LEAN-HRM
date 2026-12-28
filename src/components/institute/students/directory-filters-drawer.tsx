'use client'

import { useEffect, useState } from 'react'
import { X } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetTitle,
} from '@/components/ui/sheet'
import {
  STUDENT_EDUCATION_LEVELS,
  STUDENT_EXPERIENCE_TYPES,
  STUDENT_REGISTRATION_SOURCES,
} from '@/lib/constants'
import {
  MISSING_INFO_FILTER_KEYS,
  MISSING_INFO_FILTER_LABELS,
  type MissingInfoFilterKey,
} from '@/lib/institute/student-completion'
import type {
  StudentDirectoryFilterOptions,
  StudentDirectoryFilters,
} from '@/lib/institute/student-directory-policy'

const ALL_VALUE = '__all__'

const SOURCE_LABELS: Record<string, string> = {
  WALK_IN: 'Walk-in',
  REFERRAL: 'Referral',
  COLLEGE: 'College',
  SOCIAL_MEDIA: 'Social Media',
  WEBSITE: 'Website',
  PLACEMENT_DRIVE: 'Placement Drive',
  OTHER: 'Other',
}

const QUAL_LABELS: Record<string, string> = {
  SSLC: 'SSLC',
  HSC: 'HSC',
  DIPLOMA: 'Diploma',
  UG: 'Undergraduate (UG)',
  PG: 'Postgraduate (PG)',
  OTHER: 'Other',
}

export function countAppliedFilters(filters: StudentDirectoryFilters): number {
  let count = 0
  if (filters.courseId) count++
  if (filters.batchId) count++
  if (filters.trainingStatus) count++
  if (filters.registrationSource) count++
  if (filters.regDateFrom || filters.regDateTo) count++
  if (filters.qualification) count++
  if (filters.experienceType) count++
  if (filters.preferredLocation) count++
  if (filters.skill) count++
  if (filters.hasResume) count++
  if (filters.completionMin !== undefined || filters.completionMax !== undefined) count++
  if (filters.missing && filters.missing.length > 0) count += filters.missing.length
  if (filters.placedJoinedOnly) count++
  return count
}

export function ActiveFilterChips({
  filters,
  options,
  onChange,
  onClearAll,
}: {
  filters: StudentDirectoryFilters
  options: StudentDirectoryFilterOptions
  onChange: (next: StudentDirectoryFilters) => void
  onClearAll: () => void
}) {
  const chips: Array<{ id: string; label: string; onRemove: () => void }> = []

  if (filters.courseId) {
    const course = options.courses.find((c) => c.id === filters.courseId)
    chips.push({
      id: 'courseId',
      label: `Course: ${course?.name ?? filters.courseId}`,
      onRemove: () => {
        onChange({
          ...filters,
          courseId: undefined,
        })
      },
    })
  }
  if (filters.batchId) {
    const batch = options.batches.find((b) => b.id === filters.batchId)
    chips.push({
      id: 'batchId',
      label: `Batch: ${batch?.name ?? filters.batchId}`,
      onRemove: () => onChange({ ...filters, batchId: undefined }),
    })
  }
  if (filters.trainingStatus) {
    chips.push({
      id: 'trainingStatus',
      label: `Training: ${filters.trainingStatus.replaceAll('_', ' ')}`,
      onRemove: () => onChange({ ...filters, trainingStatus: undefined }),
    })
  }
  if (filters.placedJoinedOnly) {
    chips.push({
      id: 'placedJoinedOnly',
      label: 'Outcome: Joined',
      onRemove: () => onChange({ ...filters, placedJoinedOnly: undefined }),
    })
  }
  if (filters.registrationSource) {
    chips.push({
      id: 'registrationSource',
      label: `Source: ${SOURCE_LABELS[filters.registrationSource] ?? filters.registrationSource}`,
      onRemove: () => onChange({ ...filters, registrationSource: undefined }),
    })
  }
  if (filters.regDateFrom || filters.regDateTo) {
    chips.push({
      id: 'regDate',
      label: `Registered: ${filters.regDateFrom || '...'} to ${filters.regDateTo || '...'}`,
      onRemove: () => onChange({ ...filters, regDateFrom: undefined, regDateTo: undefined }),
    })
  }
  if (filters.qualification) {
    chips.push({
      id: 'qualification',
      label: `Qualification: ${QUAL_LABELS[filters.qualification] ?? filters.qualification}`,
      onRemove: () => onChange({ ...filters, qualification: undefined }),
    })
  }
  if (filters.experienceType) {
    chips.push({
      id: 'experienceType',
      label: `Experience: ${filters.experienceType === 'FRESHER' ? 'Fresher' : 'Experienced'}`,
      onRemove: () => onChange({ ...filters, experienceType: undefined }),
    })
  }
  if (filters.preferredLocation) {
    chips.push({
      id: 'preferredLocation',
      label: `Location: ${filters.preferredLocation}`,
      onRemove: () => onChange({ ...filters, preferredLocation: undefined }),
    })
  }
  if (filters.skill) {
    chips.push({
      id: 'skill',
      label: `Skill: ${filters.skill}`,
      onRemove: () => onChange({ ...filters, skill: undefined }),
    })
  }
  if (filters.hasResume) {
    chips.push({
      id: 'hasResume',
      label: `Resume: ${filters.hasResume === 'yes' ? 'Uploaded' : 'Pending'}`,
      onRemove: () => onChange({ ...filters, hasResume: undefined }),
    })
  }
  if (filters.completionMin !== undefined || filters.completionMax !== undefined) {
    chips.push({
      id: 'completion',
      label: `Completion: ${filters.completionMin ?? 0}%–${filters.completionMax ?? 100}%`,
      onRemove: () =>
        onChange({ ...filters, completionMin: undefined, completionMax: undefined }),
    })
  }
  for (const key of filters.missing ?? []) {
    chips.push({
      id: `missing-${key}`,
      label: MISSING_INFO_FILTER_LABELS[key],
      onRemove: () => {
        const nextMissing = (filters.missing ?? []).filter((m) => m !== key)
        onChange({
          ...filters,
          missing: nextMissing.length > 0 ? nextMissing : undefined,
        })
      },
    })
  }

  if (chips.length === 0) return null

  return (
    <div className="flex flex-wrap items-center gap-2" aria-label="Active filters">
      {chips.map((chip) => (
        <span
          key={chip.id}
          className="inline-flex items-center gap-1 rounded-[6px] border border-border bg-card px-2.5 py-1 text-xs font-medium text-foreground"
        >
          <span>{chip.label}</span>
          <button
            type="button"
            onClick={chip.onRemove}
            aria-label={`Remove ${chip.label}`}
            className="ml-0.5 inline-flex h-11 w-11 sm:h-7 sm:w-7 items-center justify-center rounded text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#B45309]/40"
          >
            <X className="h-3 w-3" aria-hidden="true" />
          </button>
        </span>
      ))}
      <button
        type="button"
        onClick={onClearAll}
        className="min-h-11 sm:min-h-7 text-xs font-medium text-[#92400E] dark:text-amber-400 hover:underline px-2 py-1 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#B45309]/40 rounded"
      >
        Clear all
      </button>
    </div>
  )
}

export function DirectoryFiltersDrawer({
  open,
  onOpenChange,
  appliedFilters,
  options,
  filteredTotal,
  onApply,
  onClearAll,
}: {
  open: boolean
  onOpenChange: (next: boolean) => void
  appliedFilters: StudentDirectoryFilters
  options: StudentDirectoryFilterOptions
  filteredTotal: number
  onApply: (next: StudentDirectoryFilters) => void
  onClearAll: () => void
}) {
  const [draft, setDraft] = useState<StudentDirectoryFilters>(appliedFilters)

  useEffect(() => {
    if (open) {
      setDraft(appliedFilters)
    }
  }, [open, appliedFilters])

  const filteredBatches = draft.courseId
    ? options.batches.filter((b) => b.courseId === draft.courseId)
    : options.batches

  function handleCourseChange(val: string) {
    const nextCourseId = val === ALL_VALUE ? undefined : val
    const nextBatches = nextCourseId
      ? options.batches.filter((b) => b.courseId === nextCourseId)
      : options.batches
    const keepBatch =
      draft.batchId && nextBatches.some((b) => b.id === draft.batchId)
        ? draft.batchId
        : undefined
    setDraft((prev) => ({ ...prev, courseId: nextCourseId, batchId: keepBatch }))
  }

  function toggleMissingKey(key: MissingInfoFilterKey, checked: boolean) {
    setDraft((prev) => {
      const current = new Set<MissingInfoFilterKey>(prev.missing ?? [])
      if (checked) current.add(key)
      else current.delete(key)
      const list = Array.from(current)
      return { ...prev, missing: list.length > 0 ? list : undefined }
    })
  }

  const inputClass =
    'h-11 w-full rounded-[6px] border-[#D4D4D8] dark:border-input bg-card dark:bg-input/30 px-3 text-[15px]'

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent
        side="right"
        className="w-full sm:max-w-[440px] flex flex-col p-0 gap-0 data-[state=open]:duration-150 data-[state=closed]:duration-150"
      >
        <SheetHeader className="border-b border-border/70 px-6 py-4 pr-12 text-left">
          <SheetTitle className="text-[18px] font-semibold">Filter Students</SheetTitle>
          <SheetDescription className="text-[13px]">
            Refine the active directory ({filteredTotal} currently shown).
          </SheetDescription>
        </SheetHeader>

        <div className="flex-1 overflow-y-auto px-6 py-5 space-y-5">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div className="space-y-1.5">
              <Label htmlFor="filter-course">Course</Label>
              <Select
                value={draft.courseId ?? ALL_VALUE}
                onValueChange={handleCourseChange}
              >
                <SelectTrigger id="filter-course" className={inputClass}>
                  <SelectValue placeholder="All Courses" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value={ALL_VALUE}>All Courses</SelectItem>
                  {options.courses.map((course) => (
                    <SelectItem key={course.id} value={course.id}>
                      {course.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="filter-batch">Batch</Label>
              <Select
                value={draft.batchId ?? ALL_VALUE}
                onValueChange={(v) =>
                  setDraft((prev) => ({
                    ...prev,
                    batchId: v === ALL_VALUE ? undefined : v,
                  }))
                }
              >
                <SelectTrigger id="filter-batch" className={inputClass}>
                  <SelectValue placeholder="All Batches" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value={ALL_VALUE}>All Batches</SelectItem>
                  {filteredBatches.map((batch) => (
                    <SelectItem key={batch.id} value={batch.id}>
                      {batch.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="filter-training-status">Training Status</Label>
              <Select
                value={draft.trainingStatus ?? ALL_VALUE}
                onValueChange={(v) =>
                  setDraft((prev) => ({
                    ...prev,
                    trainingStatus:
                      v === ALL_VALUE
                        ? undefined
                        : (v as StudentDirectoryFilters['trainingStatus']),
                  }))
                }
              >
                <SelectTrigger id="filter-training-status" className={inputClass}>
                  <SelectValue placeholder="All Training Statuses" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value={ALL_VALUE}>All Training Statuses</SelectItem>
                  <SelectItem value="IN_TRAINING">In Training</SelectItem>
                  <SelectItem value="ACTIVE">Active Enrollment</SelectItem>
                  <SelectItem value="COMPLETED">Completed Batch</SelectItem>
                  <SelectItem value="DROPPED">Dropped Batch</SelectItem>
                  <SelectItem value="UNASSIGNED">Training Unassigned</SelectItem>
                </SelectContent>
              </Select>
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="filter-source">Registration Source</Label>
              <Select
                value={draft.registrationSource ?? ALL_VALUE}
                onValueChange={(v) =>
                  setDraft((prev) => ({
                    ...prev,
                    registrationSource: v === ALL_VALUE ? undefined : v,
                  }))
                }
              >
                <SelectTrigger id="filter-source" className={inputClass}>
                  <SelectValue placeholder="All Sources" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value={ALL_VALUE}>All Sources</SelectItem>
                  {STUDENT_REGISTRATION_SOURCES.map((src) => (
                    <SelectItem key={src} value={src}>
                      {SOURCE_LABELS[src] ?? src}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="filter-reg-from">Registered From</Label>
              <Input
                id="filter-reg-from"
                type="date"
                value={draft.regDateFrom ?? ''}
                onChange={(e) =>
                  setDraft((prev) => ({
                    ...prev,
                    regDateFrom: e.target.value || undefined,
                  }))
                }
                className={inputClass}
              />
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="filter-reg-to">Registered To</Label>
              <Input
                id="filter-reg-to"
                type="date"
                value={draft.regDateTo ?? ''}
                onChange={(e) =>
                  setDraft((prev) => ({
                    ...prev,
                    regDateTo: e.target.value || undefined,
                  }))
                }
                className={inputClass}
              />
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="filter-qualification">Qualification</Label>
              <Select
                value={draft.qualification ?? ALL_VALUE}
                onValueChange={(v) =>
                  setDraft((prev) => ({
                    ...prev,
                    qualification: v === ALL_VALUE ? undefined : v,
                  }))
                }
              >
                <SelectTrigger id="filter-qualification" className={inputClass}>
                  <SelectValue placeholder="All Qualifications" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value={ALL_VALUE}>All Qualifications</SelectItem>
                  {STUDENT_EDUCATION_LEVELS.map((lvl) => (
                    <SelectItem key={lvl} value={lvl}>
                      {QUAL_LABELS[lvl] ?? lvl}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="filter-experience">Experience Type</Label>
              <Select
                value={draft.experienceType ?? ALL_VALUE}
                onValueChange={(v) =>
                  setDraft((prev) => ({
                    ...prev,
                    experienceType:
                      v === ALL_VALUE
                        ? undefined
                        : (v as StudentDirectoryFilters['experienceType']),
                  }))
                }
              >
                <SelectTrigger id="filter-experience" className={inputClass}>
                  <SelectValue placeholder="All" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value={ALL_VALUE}>All</SelectItem>
                  {STUDENT_EXPERIENCE_TYPES.map((exp) => (
                    <SelectItem key={exp} value={exp}>
                      {exp === 'FRESHER' ? 'Fresher' : 'Experienced'}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="filter-location">Preferred Location</Label>
              <Input
                id="filter-location"
                value={draft.preferredLocation ?? ''}
                placeholder="e.g. Chennai"
                onChange={(e) =>
                  setDraft((prev) => ({
                    ...prev,
                    preferredLocation: e.target.value.trimStart() || undefined,
                  }))
                }
                className={inputClass}
              />
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="filter-skill">Technical Skill</Label>
              <Input
                id="filter-skill"
                value={draft.skill ?? ''}
                placeholder="e.g. React"
                onChange={(e) =>
                  setDraft((prev) => ({
                    ...prev,
                    skill: e.target.value.trimStart() || undefined,
                  }))
                }
                className={inputClass}
              />
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="filter-resume">Resume Availability</Label>
              <Select
                value={draft.hasResume ?? ALL_VALUE}
                onValueChange={(v) =>
                  setDraft((prev) => ({
                    ...prev,
                    hasResume:
                      v === ALL_VALUE ? undefined : (v as 'yes' | 'no'),
                  }))
                }
              >
                <SelectTrigger id="filter-resume" className={inputClass}>
                  <SelectValue placeholder="Any" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value={ALL_VALUE}>Any</SelectItem>
                  <SelectItem value="yes">Resume Uploaded</SelectItem>
                  <SelectItem value="no">Resume Pending</SelectItem>
                </SelectContent>
              </Select>
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="filter-completion-min">Profile Completion %</Label>
              <div className="grid grid-cols-2 gap-2">
                <Input
                  id="filter-completion-min"
                  type="number"
                  min={0}
                  max={100}
                  aria-label="Minimum completion percentage"
                  placeholder="Min %"
                  value={draft.completionMin ?? ''}
                  onChange={(e) => {
                    const raw = e.target.value.trim()
                    const num = raw === '' ? undefined : Math.max(0, Math.min(100, Number(raw)))
                    setDraft((prev) => ({
                      ...prev,
                      completionMin: Number.isFinite(num) ? num : undefined,
                    }))
                  }}
                  className={inputClass}
                />
                <Input
                  id="filter-completion-max"
                  type="number"
                  min={0}
                  max={100}
                  aria-label="Maximum completion percentage"
                  placeholder="Max %"
                  value={draft.completionMax ?? ''}
                  onChange={(e) => {
                    const raw = e.target.value.trim()
                    const num = raw === '' ? undefined : Math.max(0, Math.min(100, Number(raw)))
                    setDraft((prev) => ({
                      ...prev,
                      completionMax: Number.isFinite(num) ? num : undefined,
                    }))
                  }}
                  className={inputClass}
                />
              </div>
            </div>
          </div>

          <div className="space-y-2.5 pt-1">
            <div id="filter-missing-heading" className="text-[14px] font-medium">
              Missing Information
            </div>
            <div
              className="space-y-1.5"
              role="group"
              aria-labelledby="filter-missing-heading"
            >
              {MISSING_INFO_FILTER_KEYS.map((key) => {
                const checked = (draft.missing ?? []).includes(key)
                const checkId = `filter-missing-${key}`
                return (
                  <label
                    key={key}
                    htmlFor={checkId}
                    className="flex min-h-10 items-center gap-2.5 rounded-[6px] px-2 py-1 text-[14px] hover:bg-muted/50 cursor-pointer"
                  >
                    <Checkbox
                      id={checkId}
                      checked={checked}
                      onCheckedChange={(state) => toggleMissingKey(key, state === true)}
                    />
                    <span>{MISSING_INFO_FILTER_LABELS[key]}</span>
                  </label>
                )
              })}
            </div>
          </div>
        </div>

        <SheetFooter className="border-t border-border/70 px-6 py-4 flex-row justify-between gap-3">
          <Button
            type="button"
            variant="outline"
            onClick={() => {
              setDraft({})
              onClearAll()
              onOpenChange(false)
            }}
            className="h-11 min-h-11 rounded-[6px]"
          >
            Clear All
          </Button>
          <Button
            type="button"
            onClick={() => {
              const sanitized: StudentDirectoryFilters = {
                ...draft,
                preferredLocation: draft.preferredLocation?.trim() || undefined,
                skill: draft.skill?.trim() || undefined,
              }
              onApply(sanitized)
              onOpenChange(false)
            }}
            className="h-11 min-h-11 rounded-[6px] bg-[#18181B] text-white hover:bg-[#18181B]/90 dark:bg-primary dark:text-primary-foreground px-5"
          >
            Apply Filters
          </Button>
        </SheetFooter>
      </SheetContent>
    </Sheet>
  )
}
