import { describe, it, expect } from 'vitest'
import { formatCsvCell } from '@/lib/validation'

describe('FIX 1.4: CSV Formula Injection Sanitization (formatCsvCell)', () => {
  it('prefixes " =1+1" (leading whitespace followed by =) with a single quote', () => {
    expect(formatCsvCell(' =1+1')).toBe("' =1+1")
  })

  it('prefixes "\\t=1+1" (tab followed by =) with a single quote', () => {
    expect(formatCsvCell('\t=1+1')).toBe("'\t=1+1")
  })

  it('prefixes "\\tabc" (raw string starting with tab) with a single quote', () => {
    expect(formatCsvCell('\tabc')).toBe("'\tabc")
  })

  it('prefixes "\\r=1" (raw string starting with carriage return) with a single quote', () => {
    expect(formatCsvCell('\r=1')).toBe('"\'\r=1"')
  })

  it('prefixes "@SUM(1)" with a single quote', () => {
    expect(formatCsvCell('@SUM(1)')).toBe("'@SUM(1)")
  })

  it('prefixes "-1+1" (expression starting with -) with a single quote', () => {
    expect(formatCsvCell('-1+1')).toBe("'-1+1")
  })

  it('does NOT mangle normal negative numbers in numeric columns (number type)', () => {
    expect(formatCsvCell(-42)).toBe('-42')
    expect(formatCsvCell(-42.5)).toBe('-42.5')
  })

  it('does NOT mangle legitimate negative numeric strings', () => {
    expect(formatCsvCell('-42.50')).toBe('-42.50')
    expect(formatCsvCell('-100')).toBe('-100')
  })

  it('prefixes leading quotes followed by =, +, -, @ as dangerous', () => {
    expect(formatCsvCell("'=1+1")).toBe("''=1+1")
    expect(formatCsvCell(' "=1+1')).toBe('"\' ""=1+1"')
  })
})
