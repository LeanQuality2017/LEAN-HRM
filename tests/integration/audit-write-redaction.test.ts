import { describe, it, expect, beforeAll, afterAll } from 'vitest'

const testUrl = process.env.TEST_DATABASE_URL?.trim()
if (!testUrl) {
  throw new Error('TEST_DATABASE_URL environment variable is required for integration tests')
}
process.env.DATABASE_URL = testUrl

import { db } from '@/lib/db'
import { logAudit } from '@/lib/audit'
import { AUDIT_ACTIONS } from '@/lib/constants'

describe('Write-time audit log redaction integration (unihr_test)', () => {
  const suffix = `${Date.now()}_${Math.random().toString(36).slice(2, 8)}`
  const userId = `audit_wr_user_${suffix}`
  const rollbackEntityId = `audit_wr_rollback_${suffix}`
  const persistEntityId = `audit_wr_persist_${suffix}`
  const feeEntityId = `audit_wr_fee_${suffix}`

  beforeAll(async () => {
    const rows = (await db.$queryRawUnsafe(
      'SELECT current_database() AS db, current_user AS usr'
    )) as Array<{ db: string; usr: string }>
    expect(rows[0].db).toBe('unihr_test')
    expect(rows[0].usr).toBe('unihr_tester')

    await db.user.create({
      data: {
        id: userId,
        email: `audit_wr_${suffix}@write.test`,
        passwordHash: 'x',
        name: 'Audit Write Redaction Tester',
        role: 'SUPER_ADMIN',
        isActive: true,
      },
    })
  })

  afterAll(async () => {
    await db.auditLog.deleteMany({
      where: {
        OR: [
          { userId },
          { entityId: { in: [rollbackEntityId, persistEntityId, feeEntityId] } },
        ],
      },
    })
    await db.user.deleteMany({ where: { id: userId } })
  })

  it('rolls back audit metadata with the surrounding transaction', async () => {
    await expect(
      db.$transaction(async (tx) => {
        await logAudit(tx, userId, AUDIT_ACTIONS.COMPANY_UPDATE, 'Company', rollbackEntityId, {
          email: 'rollback@example.com',
          password: 'Password123!',
          previousBase: '50000.00',
          reason: 'Must roll back with transaction',
        })
        throw new Error('force transaction rollback')
      })
    ).rejects.toThrow('force transaction rollback')

    const count = await db.auditLog.count({ where: { entityId: rollbackEntityId } })
    expect(count).toBe(0)
  })

  it('persists redacted salary/PII metadata with actor, action, entity and business flags intact', async () => {
    await db.$transaction(async (tx) => {
      await logAudit(tx, userId, AUDIT_ACTIONS.EMPLOYEE_SALARY_UPDATE, 'Employee', persistEntityId, {
        email: 'employee@example.com',
        phone: '9876543210',
        password: 'Password123!',
        bankAccountNumber: '123456789012',
        previousBase: '50000.00',
        newBase: '55000.00',
        salaryReductionConfirmed: true,
        reason: 'Annual revision',
        nested: {
          netPay: '55000.00',
          status: 'ACTIVE',
          email: 'nested@example.com',
        },
      })
    })

    const row = await db.auditLog.findFirst({ where: { entityId: persistEntityId } })
    expect(row).not.toBeNull()
    expect(row?.userId).toBe(userId)
    expect(row?.action).toBe(AUDIT_ACTIONS.EMPLOYEE_SALARY_UPDATE)
    expect(row?.entity).toBe('Employee')

    const meta = JSON.parse(row?.meta ?? '{}') as Record<string, unknown>
    expect(meta).toEqual({
      actorId: userId,
      salaryReductionConfirmed: true,
      reason: 'Annual revision',
      nested: { status: 'ACTIVE' },
    })
    expect(row?.meta).not.toContain('employee@example.com')
    expect(row?.meta).not.toContain('nested@example.com')
    expect(row?.meta).not.toContain('9876543210')
    expect(row?.meta).not.toContain('123456789012')
    expect(row?.meta).not.toContain('50000.00')
    expect(row?.meta).not.toContain('55000.00')
    expect(row?.meta).not.toContain('Password123!')
  })

  it('persists fee-domain amounts and invoice evidence while removing fee metadata secrets', async () => {
    await logAudit(db, userId, AUDIT_ACTIONS.FEE_CREATE, 'FeePayment', feeEntityId, {
      companyId: 'comp_fee',
      studentId: 'student_fee',
      amount: '4000.00',
      totalAmount: '4000.00',
      discountAmount: '100.00',
      invoiceNo: 'YBW/2026-27/000123',
      method: 'UPI',
      status: 'CONFIRMED',
      email: 'student@example.com',
      paymentReference: 'UTR-123',
    })

    const row = await db.auditLog.findFirst({ where: { entityId: feeEntityId } })
    expect(row).not.toBeNull()
    const meta = JSON.parse(row?.meta ?? '{}') as Record<string, unknown>
    expect(meta).toMatchObject({
      companyId: 'comp_fee',
      studentId: 'student_fee',
      amount: '4000.00',
      totalAmount: '4000.00',
      discountAmount: '100.00',
      invoiceNo: 'YBW/2026-27/000123',
      method: 'UPI',
      status: 'CONFIRMED',
      actorId: userId,
    })
    expect(meta).not.toHaveProperty('email')
    expect(meta).not.toHaveProperty('paymentReference')
    expect(row?.meta).not.toContain('student@example.com')
    expect(row?.meta).not.toContain('UTR-123')
  })
})
