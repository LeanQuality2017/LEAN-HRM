import { describe, it, expect } from 'vitest'
import { FEE_REASON_MIN } from '@/lib/constants'
import { feeRefundSchema, feeVoidSchema } from '@/lib/validation'

describe('FEE_REASON_MIN and fee refund/void reason validation', () => {
  it('exports FEE_REASON_MIN === 10', () => {
    expect(FEE_REASON_MIN).toBe(10)
  })

  it('feeRefundSchema rejects a 9-char reason and accepts a 10-char reason', () => {
    const base = { paymentId: 'pay_123', amount: '100.00' }
    const tooShort = feeRefundSchema.safeParse({ ...base, reason: '123456789' })
    expect(tooShort.success).toBe(false)

    const valid = feeRefundSchema.safeParse({ ...base, reason: '1234567890' })
    expect(valid.success).toBe(true)
  })

  it('feeVoidSchema rejects a 9-char reason and accepts a 10-char reason', () => {
    const tooShort = feeVoidSchema.safeParse({ reason: '123456789' })
    expect(tooShort.success).toBe(false)

    const valid = feeVoidSchema.safeParse({ reason: '1234567890' })
    expect(valid.success).toBe(true)
  })

  it('both schemas reject a 5-char reason padded with whitespace that trims below 10', () => {
    const padded = '     abcde'
    const refundRes = feeRefundSchema.safeParse({
      paymentId: 'pay_123',
      amount: '100.00',
      reason: padded,
    })
    const voidRes = feeVoidSchema.safeParse({ reason: padded })

    expect(refundRes.success).toBe(false)
    expect(voidRes.success).toBe(false)
  })
})
