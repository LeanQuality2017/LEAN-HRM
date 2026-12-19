'use client'

import * as React from 'react'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'
import { cn } from '@/lib/utils'

export const REG_INPUT_CLASS =
  'h-11 rounded-[6px] scroll-mb-28 border border-[#D4D4D8] dark:border-input bg-card dark:bg-input/30 px-3.5 text-[16px] sm:text-[15px] font-normal text-[#18181B] dark:text-foreground shadow-none placeholder:text-[#71717A] dark:placeholder:text-muted-foreground transition-colors duration-150 ease-out motion-reduce:transition-none focus-visible:border-[#B45309] dark:focus-visible:border-amber-500 focus-visible:ring-2 focus-visible:ring-[#B45309]/20 dark:focus-visible:ring-amber-500/25 aria-invalid:border-[#B91C1C] dark:aria-invalid:border-destructive aria-invalid:ring-[#B91C1C]/20'

export const REG_SELECT_TRIGGER_CLASS =
  'h-11 min-h-11 w-full rounded-[6px] scroll-mb-28 border border-[#D4D4D8] dark:border-input bg-card dark:bg-input/30 px-3.5 text-[16px] sm:text-[15px] font-normal text-[#18181B] dark:text-foreground shadow-none transition-colors duration-150 ease-out motion-reduce:transition-none focus-visible:border-[#B45309] dark:focus-visible:border-amber-500 focus-visible:ring-2 focus-visible:ring-[#B45309]/20 dark:focus-visible:ring-amber-500/25 aria-invalid:border-[#B91C1C] dark:aria-invalid:border-destructive'

export const REG_TEXTAREA_CLASS =
  'min-h-24 rounded-[6px] scroll-mb-28 border border-[#D4D4D8] dark:border-input bg-card dark:bg-input/30 px-3.5 py-2.5 text-[16px] sm:text-[15px] font-normal text-[#18181B] dark:text-foreground shadow-none placeholder:text-[#71717A] dark:placeholder:text-muted-foreground transition-colors duration-150 ease-out motion-reduce:transition-none focus-visible:border-[#B45309] dark:focus-visible:border-amber-500 focus-visible:ring-2 focus-visible:ring-[#B45309]/20 dark:focus-visible:ring-amber-500/25 aria-invalid:border-[#B91C1C] dark:aria-invalid:border-destructive'

export const REG_PRIMARY_BUTTON_CLASS =
  'h-11 min-h-11 rounded-[6px] bg-[#18181B] text-white hover:bg-[#18181B]/90 dark:bg-primary dark:text-primary-foreground dark:hover:bg-primary/90 font-medium px-5 transition-colors duration-150 ease-out motion-reduce:transition-none focus-visible:ring-2 focus-visible:ring-[#B45309]/40'

export const REG_OUTLINE_BUTTON_CLASS =
  'h-11 min-h-11 rounded-[6px] border-[#D4D4D8] dark:border-input bg-card text-[#18181B] dark:text-foreground hover:bg-muted/60 font-medium px-4 transition-colors duration-150 ease-out motion-reduce:transition-none focus-visible:ring-2 focus-visible:ring-[#B45309]/40'

interface FieldWrapperProps {
  id: string
  label: string
  required?: boolean
  hint?: string
  error?: string
  className?: string
  children: React.ReactNode
}

export function FieldWrapper({
  id,
  label,
  required = false,
  hint,
  error,
  className,
  children,
}: FieldWrapperProps) {
  const errorId = `${id}-error`
  return (
    <div className={cn('min-w-0 space-y-1.5', className)}>
      <Label
        htmlFor={id}
        className="block text-[14px] font-medium leading-snug text-[#18181B] dark:text-foreground"
      >
        {label}
        {required && (
          <span className="ml-0.5 text-[#B91C1C] dark:text-destructive" aria-hidden="true">
            *
          </span>
        )}
      </Label>
      {children}
      {hint && !error && (
        <p id={`${id}-hint`} className="text-[12px] font-normal text-[#52525B] dark:text-muted-foreground">
          {hint}
        </p>
      )}
      {error && (
        <p
          id={errorId}
          role="alert"
          className="text-[13px] font-normal text-[#B91C1C] dark:text-destructive"
        >
          {error}
        </p>
      )}
    </div>
  )
}

interface OutlinedInputProps extends React.ComponentProps<typeof Input> {
  id: string
  hasError?: boolean
  hintId?: string
}

export function OutlinedInput({
  id,
  hasError = false,
  hintId,
  className,
  ...props
}: OutlinedInputProps) {
  const describedBy = [hasError ? `${id}-error` : null, !hasError && hintId ? hintId : null]
    .filter(Boolean)
    .join(' ')

  return (
    <Input
      id={id}
      aria-invalid={hasError ? 'true' : 'false'}
      aria-describedby={describedBy || undefined}
      className={cn(REG_INPUT_CLASS, className)}
      {...props}
    />
  )
}

interface OutlinedTextareaProps extends React.ComponentProps<typeof Textarea> {
  id: string
  hasError?: boolean
}

export function OutlinedTextarea({
  id,
  hasError = false,
  className,
  ...props
}: OutlinedTextareaProps) {
  return (
    <Textarea
      id={id}
      aria-invalid={hasError ? 'true' : 'false'}
      aria-describedby={hasError ? `${id}-error` : undefined}
      className={cn(REG_TEXTAREA_CLASS, className)}
      {...props}
    />
  )
}

export function SectionHeading({
  title,
  subtitle,
}: {
  title: string
  subtitle?: string
}) {
  return (
    <div className="space-y-1">
      <h2 className="text-[20px] font-semibold leading-snug tracking-tight text-[#18181B] dark:text-foreground">
        {title}
      </h2>
      {subtitle && (
        <p className="text-[13px] font-normal text-[#52525B] dark:text-muted-foreground">
          {subtitle}
        </p>
      )}
    </div>
  )
}
