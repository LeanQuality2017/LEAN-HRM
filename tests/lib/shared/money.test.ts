import fs from 'node:fs'
import path from 'node:path'
import { describe, it, expect } from 'vitest'
import * as sharedMoney from '@/lib/shared/money'
import {
  Decimal,
  ZERO,
  ONE,
  HUNDRED,
  toDecimal,
  round,
  ceilRupee,
  add,
  sub,
  mul,
  div,
  max,
  min,
  isZero,
  isNegative,
  isPositive,
  equals,
  formatCurrency,
  serializeMoney,
} from '@/lib/shared/money'
import * as payrollMoney from '@/lib/payroll/money'

describe('Shared Money Primitives (Phase 2B)', () => {
  it('performs deterministic Decimal arithmetic and half-up/ceil rounding', () => {
    expect(ZERO.toFixed(2)).toBe('0.00')
    expect(ONE.toFixed(2)).toBe('1.00')
    expect(HUNDRED.toFixed(2)).toBe('100.00')

    expect(round(toDecimal('10.555')).toFixed(2)).toBe('10.56')
    expect(round(toDecimal('10.554')).toFixed(2)).toBe('10.55')
    expect(ceilRupee(toDecimal('10.01')).toFixed(0)).toBe('11')

    const a = toDecimal('100.25')
    const b = toDecimal('25.50')
    expect(add(a, b).toFixed(2)).toBe('125.75')
    expect(sub(a, b).toFixed(2)).toBe('74.75')
    expect(mul(toDecimal('10.00'), toDecimal('1.5')).toFixed(2)).toBe('15.00')
    expect(div(toDecimal('100.00'), toDecimal('4')).toFixed(2)).toBe('25.00')
    expect(() => div(a, ZERO)).toThrow('Division by zero in payroll calculation')

    expect(equals(max(a, b), a)).toBe(true)
    expect(equals(min(a, b), b)).toBe(true)
    expect(isZero(ZERO)).toBe(true)
    expect(isNegative(toDecimal('-1'))).toBe(true)
    expect(isPositive(ONE)).toBe(true)
    expect(isPositive(ZERO)).toBe(false)
    expect(formatCurrency(new Decimal('1234.5'))).toBe('1234.50')

    expect(serializeMoney(null)).toBe('0.00')
    expect(serializeMoney(undefined)).toBe('0.00')
    expect(serializeMoney('')).toBe('0.00')
    expect(serializeMoney('1234.565')).toBe('1234.57')
    expect(serializeMoney('invalid')).toBe('0.00')
  })

  it('preserves compatibility re-export identity from payroll/money and keeps parseEarningsBreakdown payroll-only', () => {
    const sharedKeys = [
      'Decimal',
      'ZERO',
      'ONE',
      'HUNDRED',
      'toDecimal',
      'round',
      'ceilRupee',
      'add',
      'sub',
      'mul',
      'div',
      'max',
      'min',
      'isZero',
      'isNegative',
      'isPositive',
      'equals',
      'formatCurrency',
      'serializeMoney',
    ] as const

    for (const key of sharedKeys) {
      expect(payrollMoney[key]).toBe(sharedMoney[key])
    }

    expect(typeof payrollMoney.parseEarningsBreakdown).toBe('function')
    expect('parseEarningsBreakdown' in sharedMoney).toBe(false)
  })

  it('enforces shared money boundaries in Institute and Settlement helpers', () => {
    const sharedPath = path.resolve(process.cwd(), 'src/lib/shared/money.ts')
    const sharedSource = fs.readFileSync(sharedPath, 'utf8')
    expect(sharedSource).not.toMatch(/@\/lib\/db/)
    expect(sharedSource).not.toMatch(
      /@\/lib\/(?:attendance|calendar|payroll|settlement|institute|leave|training)/
    )

    const crossDomainFiles = [
      'src/lib/institute/money.ts',
      'src/lib/institute/fee-ledger.ts',
      'src/lib/settlement/final-salary.ts',
      'src/lib/settlement/totals.ts',
      'src/lib/settlement/view.ts',
    ]
    for (const relPath of crossDomainFiles) {
      const source = fs.readFileSync(path.resolve(process.cwd(), relPath), 'utf8')
      expect(source).not.toMatch(/from\s+['"]@\/lib\/payroll\/money['"]/)
      expect(source).toMatch(/from\s+['"]@\/lib\/shared\/money['"]/)
    }
  })
})
