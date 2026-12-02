import { describe, expect, it } from 'vitest'
import { Prisma } from '@prisma/client'
import { fmtMoney } from '@/lib/constants'
import {
  computeAveragePlacementSalary,
  parseCourseCreateFee,
  parseCourseUpdateFee,
  parseNonNegativeMoney,
  parsePlacementSalary,
} from '@/lib/institute/money'
import {
  courseCreateSchema,
  courseUpdateSchema,
  placementCreateSchema,
  placementUpdateSchema,
} from '@/lib/validation'

const courseInput = { name: 'Python', code: 'PY' }
const placementInput = { studentId: 'student_1', companyName: 'Acme', role: 'Developer' }

function expectDecimal(value: Prisma.Decimal | null | undefined, expected: string): void {
  expect(value).toBeInstanceOf(Prisma.Decimal)
  expect(value?.toFixed(2)).toBe(expected)
}

describe('Institute money', () => {
  describe('computeAveragePlacementSalary', () => {
    it('averages only recorded salaries and formats the result', () => {
      const average = computeAveragePlacementSalary([
        { salary: new Prisma.Decimal('30000') },
        { salary: new Prisma.Decimal('40000') },
        { salary: null },
      ])

      expect(average).toBe('35000.00')
      expect(fmtMoney(average)).toBe('₹35,000.00')
    })

    it('returns null when no salary is recorded', () => {
      expect(computeAveragePlacementSalary([{ salary: null }, { salary: null }])).toBeNull()
      expect(computeAveragePlacementSalary([])).toBeNull()
    })

    it('rounds repeating thirds half-up to two decimal places', () => {
      expect(computeAveragePlacementSalary([
        { salary: '10000.00' },
        { salary: '10000.00' },
        { salary: '10001.00' },
      ])).toBe('10000.33')
      expect(computeAveragePlacementSalary([
        { salary: '10000.00' },
        { salary: '10000.00' },
        { salary: '10002.00' },
      ])).toBe('10000.67')
    })
  })

  describe('input parsers and schemas', () => {
    it.each([
      ['45000.10', '45000.10'],
      [4999.99, '4999.99'],
      [5000, '5000.00'],
      ['0', '0.00'],
      [0, '0.00'],
    ])('accepts %j without floating-point conversion', (input, expected) => {
      expectDecimal(parseNonNegativeMoney(input), expected)
      expectDecimal(courseCreateSchema.parse({ ...courseInput, fee: input }).fee, expected)
      expectDecimal(courseUpdateSchema.parse({ fee: input }).fee, expected)
      expectDecimal(placementCreateSchema.parse({ ...placementInput, salary: input }).salary, expected)
      expectDecimal(placementUpdateSchema.parse({ salary: input }).salary, expected)
    })

    it('applies course create and update blank/omitted semantics', () => {
      expectDecimal(parseCourseCreateFee(undefined), '0.00')
      expectDecimal(courseCreateSchema.parse({ ...courseInput, fee: '  ' }).fee, '0.00')
      expectDecimal(courseCreateSchema.parse(courseInput).fee, '0.00')

      expect(parseCourseUpdateFee(undefined)).toBeUndefined()
      expect(courseUpdateSchema.parse({}).fee).toBeUndefined()
      expect(courseUpdateSchema.safeParse({ fee: '' }).success).toBe(false)
      expect(courseUpdateSchema.safeParse({ fee: null }).success).toBe(false)
      expect(courseCreateSchema.safeParse({ ...courseInput, fee: null }).success).toBe(false)
    })

    it('applies placement create and update blank/null/omitted semantics', () => {
      expect(parsePlacementSalary(undefined)).toBeUndefined()
      expect(placementCreateSchema.parse({ ...placementInput, salary: '' }).salary).toBeNull()
      expect(placementCreateSchema.parse({ ...placementInput, salary: null }).salary).toBeNull()
      expect(placementCreateSchema.parse(placementInput).salary).toBeNull()

      expect(placementUpdateSchema.parse({}).salary).toBeUndefined()
      expect(placementUpdateSchema.parse({ salary: '' }).salary).toBeNull()
      expect(placementUpdateSchema.parse({ salary: null }).salary).toBeNull()
    })

    it.each([
      '-1',
      '10.999',
      10.999,
      '1e5',
      'not-a-number',
      '10000000000.00',
    ])('rejects invalid or out-of-range input %j in every money schema', (input) => {
      expect(() => parseNonNegativeMoney(input)).toThrow()
      expect(courseCreateSchema.safeParse({ ...courseInput, fee: input }).success).toBe(false)
      expect(courseUpdateSchema.safeParse({ fee: input }).success).toBe(false)
      expect(placementCreateSchema.safeParse({ ...placementInput, salary: input }).success).toBe(false)
      expect(placementUpdateSchema.safeParse({ salary: input }).success).toBe(false)
    })
  })
})
