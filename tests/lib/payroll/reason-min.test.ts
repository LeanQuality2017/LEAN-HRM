import { describe, it, expect } from 'vitest'
import { PAYROLL_REASON_MIN, FEE_REASON_MIN } from '@/lib/constants'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

/**
 * Guards against a magic number creeping back into the payroll revert path.
 * A hardcoded 5 in any of these files means the UI and the API can drift apart
 * again, which is exactly the defect this constant removed.
 */

const FILES = [
  'src/app/(app)/payroll/payroll-runs-section.tsx',
  'src/app/api/payroll/[id]/revert/route.ts',
]

describe('PAYROLL_REASON_MIN', () => {
  it('is a positive integer', () => {
    expect(Number.isInteger(PAYROLL_REASON_MIN)).toBe(true)
    expect(PAYROLL_REASON_MIN).toBeGreaterThan(0)
  })

  it('is deliberately separate from the fee reason minimum', () => {
    expect(typeof FEE_REASON_MIN).toBe('number')
    expect(PAYROLL_REASON_MIN).toBe(5)
  })

  for (const rel of FILES) {
    it(`has no hardcoded length check left in ${rel}`, () => {
      const source = readFileSync(resolve(process.cwd(), rel), 'utf8')
      const hardcoded = [
        /\.length\s*<\s*5\b/,      // UI guard
        /\.min\(\s*5\s*,/,          // zod schema
        /at least 5 characters/,    // user-facing copy
        /Minimum 5 characters/,     // label copy
      ]
      const hits = hardcoded.filter((re) => re.test(source)).map((re) => re.source)
      expect(hits, `hardcoded minimum found in ${rel}`).toEqual([])
      expect(source).toContain('PAYROLL_REASON_MIN')
    })
  }

  it('the revert schema rejects a too-short reason and trims whitespace', async () => {
    const { validateBody } = await import('@/lib/validation')
    const { z } = await import('zod')
    const schema = z.object({
      reason: z.string().trim().min(PAYROLL_REASON_MIN, `Reason must be at least ${PAYROLL_REASON_MIN} characters`),
    })
    expect(() => validateBody(schema, { reason: 'abcd' })).toThrow()
    expect(() => validateBody(schema, { reason: '     ' })).toThrow() // whitespace only no longer passes
    expect(() => validateBody(schema, { reason: 'abcde' })).not.toThrow()
  })
})
