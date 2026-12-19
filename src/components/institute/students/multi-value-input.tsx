'use client'

import { useState, type KeyboardEvent } from 'react'
import { Plus, X } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { OutlinedInput, REG_OUTLINE_BUTTON_CLASS } from './form-primitives'

export function MultiValueInput({
  id,
  label,
  placeholder,
  values,
  suggestions = [],
  error,
  onChange,
}: {
  id: string
  label: string
  placeholder: string
  values: string[]
  suggestions?: readonly string[]
  error?: string
  onChange: (next: string[]) => void
}) {
  const [draftValue, setDraftValue] = useState('')
  const [localError, setLocalError] = useState<string | null>(null)

  function addValue(raw: string) {
    const cleaned = raw.trim().replace(/\s+/g, ' ')
    if (!cleaned) return
    if (cleaned.length > 80) {
      setLocalError('Maximum 80 characters allowed per entry')
      return
    }
    const exists = values.some((v) => v.toLowerCase() === cleaned.toLowerCase())
    if (exists) {
      setLocalError(`"${cleaned}" is already added`)
      return
    }
    if (values.length >= 50) {
      setLocalError('Maximum 50 entries allowed')
      return
    }
    setLocalError(null)
    onChange([...values, cleaned])
    setDraftValue('')
  }

  function removeValue(target: string) {
    onChange(values.filter((v) => v !== target))
  }

  function handleKeyDown(e: KeyboardEvent<HTMLInputElement>) {
    if (e.key === 'Enter' || e.key === ',') {
      e.preventDefault()
      addValue(draftValue)
    }
  }

  const normalizedQuery = draftValue.trim().toLowerCase()
  const filteredSuggestions = suggestions
    .filter((s) => !values.some((v) => v.toLowerCase() === s.toLowerCase()))
    .filter((s) => !normalizedQuery || s.toLowerCase().includes(normalizedQuery))
    .slice(0, 6)

  const displayError = localError || error

  return (
    <div className="space-y-2">
      <label
        htmlFor={id}
        className="block text-[14px] font-medium leading-snug text-[#18181B] dark:text-foreground"
      >
        {label}
      </label>

      <div className="flex gap-2">
        <OutlinedInput
          id={id}
          type="text"
          value={draftValue}
          placeholder={placeholder}
          hasError={Boolean(displayError)}
          onChange={(e) => {
            setDraftValue(e.target.value)
            if (localError) setLocalError(null)
          }}
          onKeyDown={handleKeyDown}
        />
        <Button
          type="button"
          variant="outline"
          onClick={() => addValue(draftValue)}
          className={REG_OUTLINE_BUTTON_CLASS}
          aria-label={`Add ${label}`}
        >
          <Plus className="h-4 w-4 mr-1" aria-hidden="true" />
          Add
        </Button>
      </div>

      {displayError && (
        <p role="alert" className="text-[13px] text-[#B91C1C] dark:text-destructive">
          {displayError}
        </p>
      )}

      {filteredSuggestions.length > 0 && (
        <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
          <span className="text-[12px] text-[#52525B] dark:text-muted-foreground mr-1">
            Suggestions:
          </span>
          {filteredSuggestions.map((suggestion) => (
            <button
              key={suggestion}
              type="button"
              onClick={() => addValue(suggestion)}
              className="inline-flex items-center rounded-[6px] border border-[#D4D4D8] dark:border-border bg-card px-2.5 py-1 text-[12px] font-medium text-[#52525B] dark:text-muted-foreground hover:text-[#18181B] dark:hover:text-foreground hover:border-[#18181B]/40 transition-colors duration-150 motion-reduce:transition-none focus-visible:outline-2 focus-visible:outline-[#B45309] min-h-8"
            >
              + {suggestion}
            </button>
          ))}
        </div>
      )}

      {values.length > 0 && (
        <ul className="flex flex-wrap gap-2 pt-1" aria-label={label}>
          {values.map((val) => (
            <li
              key={val}
              className="inline-flex items-center gap-1.5 rounded-[6px] border border-[#D4D4D8] dark:border-border bg-muted/40 pl-3 pr-1.5 py-1 text-[13px] font-medium text-[#18181B] dark:text-foreground"
            >
              <span>{val}</span>
              <button
                type="button"
                onClick={() => removeValue(val)}
                aria-label={`Remove ${val}`}
                className="inline-flex h-7 w-7 items-center justify-center rounded-[4px] text-[#52525B] hover:text-[#B91C1C] hover:bg-muted focus-visible:outline-2 focus-visible:outline-[#B45309]"
              >
                <X className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}
