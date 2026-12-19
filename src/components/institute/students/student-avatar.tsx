'use client'

import { cn } from '@/lib/utils'

export type StudentAvatarVariant = 'male' | 'female' | 'neutral'

export function resolveStudentAvatarVariant(
  gender: string | null | undefined
): StudentAvatarVariant {
  if (gender === 'MALE') return 'male'
  if (gender === 'FEMALE') return 'female'
  return 'neutral'
}

export interface StudentAvatarProps {
  gender: string | null | undefined
  name?: string
  size?: 36 | 48 | 72
  decorative?: boolean
  className?: string
}

/**
 * Reusable vector student avatar mapped strictly to backend gender values.
 * Uses local inline SVGs with neutral brand-aligned tones (zero external URLs).
 */
export function StudentAvatar({
  gender,
  name,
  size = 36,
  decorative = true,
  className,
}: StudentAvatarProps) {
  const variant = resolveStudentAvatarVariant(gender)
  const label = name ? `${name} avatar` : 'Student avatar'

  return (
    <span
      data-avatar-variant={variant}
      role={decorative ? undefined : 'img'}
      aria-hidden={decorative ? true : undefined}
      aria-label={decorative ? undefined : label}
      style={{ width: size, height: size }}
      className={cn(
        'inline-flex shrink-0 items-center justify-center overflow-hidden rounded-full border border-border/70 bg-[#F4F4F5] text-[#3F3F46] dark:bg-zinc-800 dark:text-zinc-200 select-none',
        className
      )}
    >
      <svg
        viewBox="0 0 40 40"
        width={size}
        height={size}
        fill="none"
        xmlns="http://www.w3.org/2000/svg"
        className="h-full w-full"
        aria-hidden="true"
      >
        {variant === 'male' && (
          <>
            <circle cx="20" cy="20" r="20" className="fill-[#F4F4F5] dark:fill-zinc-800" />
            <path
              d="M9.5 36.5C10.8 30.6 14.9 27.5 20 27.5C25.1 27.5 29.2 30.6 30.5 36.5"
              className="fill-[#27272A] dark:fill-zinc-300"
            />
            <path
              d="M17.2 27.5L20 30.5L22.8 27.5"
              className="stroke-[#D4D4D8] dark:stroke-zinc-600"
              strokeWidth="1.2"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
            <circle cx="20" cy="17.5" r="5.6" className="fill-[#E4C9B0] dark:fill-[#D6B79C]" />
            <path
              d="M14.2 16.5C14.2 12.6 16.9 10.6 20.1 10.6C23.5 10.6 25.8 12.7 25.8 16.3C24.7 14.7 22.8 14.1 20.1 14.1C17.4 14.1 15.4 14.8 14.2 16.5Z"
              className="fill-[#27272A] dark:fill-zinc-900"
            />
          </>
        )}

        {variant === 'female' && (
          <>
            <circle cx="20" cy="20" r="20" className="fill-[#F4F4F5] dark:fill-zinc-800" />
            <path
              d="M13.2 17.6C13.2 12.4 16.2 9.8 20 9.8C23.8 9.8 26.8 12.4 26.8 17.6V24.8C26.8 25.4 26.3 25.8 25.7 25.8H14.3C13.7 25.8 13.2 25.4 13.2 24.8V17.6Z"
              className="fill-[#3F3F46] dark:fill-zinc-900"
            />
            <path
              d="M9.5 36.5C10.9 30.8 15 27.6 20 27.6C25 27.6 29.1 30.8 30.5 36.5"
              className="fill-[#78350F] dark:fill-amber-700"
            />
            <circle cx="20" cy="17.8" r="5.3" className="fill-[#E4C9B0] dark:fill-[#D6B79C]" />
            <path
              d="M14.7 17.1C15.5 14.5 17.8 13.5 20.6 13.7C22.9 13.9 24.5 15 25.3 17C24.7 13.2 22.7 11.4 20 11.4C17.2 11.4 15.2 13.3 14.7 17.1Z"
              className="fill-[#3F3F46] dark:fill-zinc-900"
            />
          </>
        )}

        {variant === 'neutral' && (
          <>
            <circle cx="20" cy="20" r="20" className="fill-[#F4F4F5] dark:fill-zinc-800" />
            <circle
              cx="20"
              cy="15.8"
              r="5.3"
              className="fill-[#52525B] dark:fill-zinc-300"
            />
            <path
              d="M10.2 35.2C11.4 29.8 15.2 26.8 20 26.8C24.8 26.8 28.6 29.8 29.8 35.2"
              className="fill-[#52525B] dark:fill-zinc-300"
            />
          </>
        )}
      </svg>
    </span>
  )
}
