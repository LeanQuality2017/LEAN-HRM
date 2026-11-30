import { describe, it, expect } from 'vitest'
import { Prisma } from '@prisma/client'
import {
  indiaFinancialYear,
  netConfirmedFromRows,
  normalizeReference,
  parseFeeAmount,
} from '@/lib/institute/fee-ledger'
import { serializeMoney } from '@/lib/payroll/money'

describe('Batch 3B-1 fee ledger helpers', () => {
  it('computes India FY April-March in Asia/Kolkata', () => {
    expect(indiaFinancialYear(new Date('2026-04-01T00:00:00+05:30'))).toBe('2026-27')
    expect(indiaFinancialYear(new Date('2026-03-31T23:00:00+05:30'))).toBe('2025-26')
    expect(indiaFinancialYear(new Date('2026-01-15T12:00:00+05:30'))).toBe('2025-26')
  })

  it('parses fee amounts without float money', () => {
    expect(serializeMoney(parseFeeAmount('1000'))).toBe('1000.00')
    expect(serializeMoney(parseFeeAmount(2500))).toBe('2500.00')
    expect(serializeMoney(parseFeeAmount('10.50'))).toBe('10.50')
    expect(() => parseFeeAmount('10.555')).toThrow()
    expect(() => parseFeeAmount(10.5)).toThrow()
    expect(() => parseFeeAmount('0')).toThrow()
    expect(() => parseFeeAmount('-1')).toThrow()
  })

  it('nets confirmed payments minus confirmed refunds', () => {
    const net = netConfirmedFromRows([
      { kind: 'PAYMENT', status: 'CONFIRMED', amount: new Prisma.Decimal('10000.00') },
      { kind: 'PAYMENT', status: 'PENDING', amount: new Prisma.Decimal('2000.00') },
      { kind: 'REFUND', status: 'CONFIRMED', amount: new Prisma.Decimal('1500.00') },
      { kind: 'REFUND', status: 'VOID', amount: new Prisma.Decimal('1500.00') },
      { kind: 'PAYMENT', status: 'BOUNCED', amount: new Prisma.Decimal('500.00') },
    ])
    expect(serializeMoney(net)).toBe('8500.00')
  })

  it('normalizes UPI/bank references', () => {
    expect(normalizeReference('  abc 123 ')).toBe('ABC123')
  })
})
