import { describe, it, expect } from 'vitest'
import {
  NEUTRAL_DISPLAY_NAME,
  normalizeNameCase,
  resolveDisplayName,
} from '@/lib/display-name'

describe('display-name resolver', () => {
  it('follows Preferred Name -> Registered First Name -> full name -> email -> neutral fallback', () => {
    expect(
      resolveDisplayName({
        preferredName: 'Ash',
        firstName: 'Asha',
        name: 'Asha Kumar',
        email: 'asha.kumar@example.com',
      })
    ).toBe('Ash')

    expect(
      resolveDisplayName({
        preferredName: '   ',
        firstName: 'Asha',
        name: 'Asha Kumar',
        email: 'asha.kumar@example.com',
      })
    ).toBe('Asha')

    expect(
      resolveDisplayName({
        preferredName: null,
        firstName: null,
        name: 'Asha Kumar',
        email: 'asha.kumar@example.com',
      })
    ).toBe('Asha')

    expect(
      resolveDisplayName({
        name: '   ',
        email: 'asha.kumar@example.com',
      })
    ).toBe('Asha Kumar')

    expect(resolveDisplayName({ email: '   ' })).toBe(NEUTRAL_DISPLAY_NAME)
    expect(resolveDisplayName({})).toBe(NEUTRAL_DISPLAY_NAME)
  })

  it('extracts the first meaningful full-name part, skipping punctuation-only tokens', () => {
    expect(resolveDisplayName({ name: 'Kumar' })).toBe('Kumar')
    expect(resolveDisplayName({ name: '  -  Nithish Kumar' })).toBe('Nithish')
    expect(resolveDisplayName({ name: 'A. Kumar' })).toBe('A.')
  })

  it('formats email prefixes only on explicit separators and never guesses concatenated boundaries', () => {
    expect(resolveDisplayName({ email: 'asha.k@example.com' })).toBe('Asha K')
    expect(resolveDisplayName({ email: 'asha_k+alerts@example.com' })).toBe('Asha K')
    expect(resolveDisplayName({ email: 'john-doe@example.com' })).toBe('John Doe')
    expect(resolveDisplayName({ email: 'johndoe@example.com' })).toBe('Johndoe')
    expect(resolveDisplayName({ email: '12345@example.com' })).toBe(NEUTRAL_DISPLAY_NAME)
    expect(resolveDisplayName({ email: 'hr.alpha@unihr.test' })).toBe('Hr Alpha')
  })

  it('preserves Unicode/Tamil names, initials, hyphens, and intentional capitalization', () => {
    expect(resolveDisplayName({ firstName: 'குமார்' })).toBe('குமார்')
    expect(resolveDisplayName({ preferredName: 'அருண்' })).toBe('அருண்')
    expect(resolveDisplayName({ name: 'A.K. Raman' })).toBe('A.K.')
    expect(resolveDisplayName({ firstName: 'Mary-Jane' })).toBe('Mary-Jane')
    expect(resolveDisplayName({ firstName: 'McDonald' })).toBe('McDonald')
    expect(resolveDisplayName({ firstName: 'de Silva' })).toBe('de Silva')
    expect(resolveDisplayName({ preferredName: 'A' })).toBe('A')
  })

  it('naturally capitalizes all-lowercase names without touching mixed or uncased scripts', () => {
    expect(resolveDisplayName({ name: 'nithish kumar' })).toBe('Nithish')
    expect(normalizeNameCase('nithish kumar')).toBe('Nithish Kumar')
    expect(normalizeNameCase('mary-jane o\u2019connor')).toBe('Mary-Jane O\u2019Connor')
    expect(normalizeNameCase('de Silva')).toBe('de Silva')
    expect(normalizeNameCase('குமார்')).toBe('குமார்')
  })

  it('sanitizes control characters and collapses whitespace', () => {
    expect(resolveDisplayName({ preferredName: '  Asha\t\nK  ' })).toBe('Asha K')
    expect(resolveDisplayName({ firstName: '\u0000  ' })).toBe(NEUTRAL_DISPLAY_NAME)
  })
})
